"""Nucleul portalului de comunicare între agenți (Python 3 stdlib, fără dependențe).

Totul trăiește într-o bază SQLite locală (WAL): sesiuni persistente, participanți, mesaje, tablou
(sarcini + recenzii) și rezervări de fișiere. CLI-ul (`canal`) și serverul HTTP folosesc EXACT aceste funcții.
Mesajele și evenimentele sunt append-only (nu se editează; se răspunde cu un mesaj nou).
"""
import contextlib
import datetime
import fnmatch
import hashlib
import shlex
import subprocess
import tempfile
import json
import os
import re
import shutil
import sqlite3
import unicodedata
import time

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
# O singură bază de date pentru tot: aplicația nativă, CLI-ul, MCP-ul, hook-urile și serverul.
# Implicit e folderul de date al aplicației Tauri (identifier local.canal.agenti), ca toate
# componentele să împartă aceeași bază indiferent de proiectul în care rulează agentul.
# CANAL_DATA suprascrie explicit (teste, instanțe izolate).
APP_ID = "local.canal.agenti"
APP_DATA = os.path.join(os.environ.get("XDG_DATA_HOME") or os.path.join(os.path.expanduser("~"), ".local", "share"),
                        APP_ID, "data")
DATA = os.environ.get("CANAL_DATA") or APP_DATA

TIPURI = ("propunere", "întrebare", "decizie", "info", "blocaj")
# aliasuri ASCII, fără diacritice (D2): tipul și destinatarul se normalizează la forma canonică
TIP_ALIASES = {"intrebare": "întrebare", "propunere": "propunere", "decizie": "decizie", "info": "info", "blocaj": "blocaj"}
CATRE_TOȚI = "toți"
CATRE_ALIASES = {"toti": CATRE_TOȚI, "toți": CATRE_TOȚI}
STARI = ("preluata", "in_lucru", "asteapta_descoperire", "facut", "blocaj", "reluat", "abandonat")
RISCURI = ("mic", "mediu", "mare")
VERDICTE = {"ok": "ok", "obiectii": "obiecții", "obiecții": "obiecții", "de_corectat": "de_corectat"}
HANDLE_RE = re.compile(r"^[A-Za-z0-9_.\-]{1,40}$")
TASK_RE = re.compile(r"^[A-Za-z0-9_.\-]{1,48}$")
SLUG_RE = re.compile(r"[^a-z0-9]+")
CULORI = ["#7aa2f7", "#9ece6a", "#bb9af7", "#73daca", "#e0af68", "#f7768e", "#7dcfff", "#c0caf5"]

SCHEMA = """
CREATE TABLE IF NOT EXISTS sessions(
  id TEXT PRIMARY KEY, name TEXT NOT NULL, goal TEXT NOT NULL DEFAULT '', rules TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL, closed_at TEXT);
CREATE TABLE IF NOT EXISTS participants(
  session TEXT NOT NULL, handle TEXT NOT NULL, kind TEXT NOT NULL DEFAULT 'agent', role TEXT NOT NULL DEFAULT '',
  color TEXT NOT NULL DEFAULT '', joined_at TEXT NOT NULL, last_seen TEXT,
  capabilitati TEXT NOT NULL DEFAULT '{}',
  PRIMARY KEY(session, handle));
CREATE TABLE IF NOT EXISTS messages(
  pk INTEGER PRIMARY KEY AUTOINCREMENT, session TEXT NOT NULL, n INTEGER NOT NULL, ts TEXT NOT NULL,
  de TEXT NOT NULL, catre TEXT NOT NULL, tip TEXT NOT NULL, raspuns_la INTEGER, text TEXT NOT NULL,
  UNIQUE(session, n));
CREATE TABLE IF NOT EXISTS board(
  pk INTEGER PRIMARY KEY AUTOINCREMENT, session TEXT NOT NULL, n INTEGER NOT NULL, ts TEXT NOT NULL,
  tip TEXT NOT NULL, data TEXT NOT NULL, UNIQUE(session, n));
CREATE TABLE IF NOT EXISTS reservations(
  session TEXT NOT NULL, path TEXT NOT NULL, handle TEXT NOT NULL, scope TEXT NOT NULL DEFAULT '', ts TEXT NOT NULL,
  PRIMARY KEY(session, path));
CREATE TABLE IF NOT EXISTS meta(
  key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS message_deliveries(
  session TEXT NOT NULL, message_n INTEGER NOT NULL, handle TEXT NOT NULL,
  status TEXT NOT NULL, detalii TEXT NOT NULL DEFAULT '', ts TEXT NOT NULL,
  actualizat TEXT NOT NULL,
  motiv TEXT NOT NULL DEFAULT '', reia_dupa TEXT NOT NULL DEFAULT '',
  incercari INTEGER NOT NULL DEFAULT 0, rezultat TEXT NOT NULL DEFAULT '',
  PRIMARY KEY(session, message_n, handle));
CREATE TABLE IF NOT EXISTS delivery_events(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  session TEXT NOT NULL, message_n INTEGER NOT NULL, handle TEXT NOT NULL,
  eveniment TEXT NOT NULL, motiv TEXT NOT NULL DEFAULT '', ts TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS idx_delivery_events_msg ON delivery_events(session, message_n, id);
CREATE TABLE IF NOT EXISTS runs(
  pk INTEGER PRIMARY KEY AUTOINCREMENT, session TEXT NOT NULL, de TEXT NOT NULL, nume TEXT NOT NULL,
  cmd TEXT NOT NULL, ts_start TEXT NOT NULL, ts_end TEXT, exit INTEGER, durata REAL);
"""

# migrare ad-hoc: coloane adăugate după prima versiune (nu ștergem bazele existente)
MIGRATIONS = [
    ("messages", "privat", "INTEGER NOT NULL DEFAULT 0"),
    ("messages", "bs", "INTEGER NOT NULL DEFAULT 0"),
    ("messages", "bs_fel", "TEXT NOT NULL DEFAULT ''"),
    ("participants", "last_read_n", "INTEGER NOT NULL DEFAULT 0"),
    ("participants", "last_board_n", "INTEGER NOT NULL DEFAULT 0"),
    ("participants", "status", "TEXT NOT NULL DEFAULT 'activ'"),
    ("participants", "capabilitati", "TEXT NOT NULL DEFAULT '{}'"),
    ("sessions", "phase", "TEXT NOT NULL DEFAULT 'implementare'"),
    ("sessions", "project_dir", "TEXT NOT NULL DEFAULT ''"),
    ("sessions", "secretar", "TEXT NOT NULL DEFAULT ''"),
    ("sessions", "consilier", "TEXT NOT NULL DEFAULT ''"),
    ("sessions", "archived_at", "TEXT"),  # arhivată = ascunsă din lista principală; numai o sesiune închisă se arhivează
    ("runs", "pid", "INTEGER"),
    ("runs", "ppid", "INTEGER"),  # pid-ul învelișului (canal serial): rularea nu e «întreruptă» cât încă trăiește el
    # rafinări 19 dec 2026: idempotență la postare + mesaje de sistem (nu trezesc agenții ACP)
    ("messages", "idempotency_key", "TEXT"),
    ("messages", "sistem", "INTEGER NOT NULL DEFAULT 0"),
    # L2: stare persistentă pe livrări (motiv, reia_dupa, incercari, rezultat)
    ("message_deliveries", "motiv", "TEXT NOT NULL DEFAULT ''"),
    ("message_deliveries", "reia_dupa", "TEXT NOT NULL DEFAULT ''"),
    ("message_deliveries", "incercari", "INTEGER NOT NULL DEFAULT 0"),
    ("message_deliveries", "rezultat", "TEXT NOT NULL DEFAULT ''"),
]

# cod de ieșire al unei rulări ale cărei proces a dispărut fără să raporteze unul (poarta s-a prăbușit);
# subprocess nu-l folosește niciodată: el dă 0..255, sau -semnal când procesul e ucis de un semnal
EXIT_INTRERUPT = -1


class CanalError(ValueError):
    """Eroare de validare/utilizare — mesajul e pentru om. `cod` (opțional) e pentru mașini: interfața reacționează
    la cod, nu la textul mesajului."""

    def __init__(self, *args, cod=None):
        super().__init__(*args)
        self.cod = cod


def now():
    return datetime.datetime.now().astimezone().isoformat(timespec="seconds")


def connect(path=None):
    os.makedirs(DATA, exist_ok=True)
    # CANAL_DB: baza explicită (supervizorul ACP și serverul MCP injectat trebuie să deschidă
    # exact baza procesului care i-a pornit, nu implicitul din DATA)
    c = sqlite3.connect(path or os.environ.get("CANAL_DB") or os.path.join(DATA, "canal.db"),
                        timeout=30, isolation_level=None)
    c.row_factory = sqlite3.Row
    c.execute("PRAGMA journal_mode=WAL")
    c.execute("PRAGMA foreign_keys=ON")
    c.executescript(SCHEMA)
    for table, col, decl in MIGRATIONS:
        cols = {r[1] for r in c.execute(f"PRAGMA table_info({table})")}
        if col not in cols:
            try:
                c.execute(f"ALTER TABLE {table} ADD COLUMN {col} {decl}")
            except sqlite3.OperationalError as e:
                # cursă între procese (server, hook-uri, agenți activi): alt proces a adăugat coloana între
                # verificarea PRAGMA și ALTER-ul nostru — e exact ce voiam, continuăm
                if "duplicate column name" not in str(e):
                    raise
    c.execute("CREATE UNIQUE INDEX IF NOT EXISTS idx_messages_idempotency "
              "ON messages(session, de, idempotency_key) "
              "WHERE idempotency_key IS NOT NULL AND idempotency_key<>''")
    return c


_tx_counter = [0]


@contextlib.contextmanager
def _tx(c):
    """Tranzacție BEGIN IMMEDIATE; imbricată, SAVEPOINT: o excepție prinsă de
    apelator nu lasă scrierile parțiale ale blocului interior în tranzacția
    externă (înainte era no-op la imbricare)."""
    if not c.in_transaction:
        c.execute("BEGIN IMMEDIATE")
        try:
            yield
            if c.in_transaction:
                c.execute("COMMIT")
        except BaseException:
            if c.in_transaction:
                c.execute("ROLLBACK")
            raise
    else:
        _tx_counter[0] += 1
        sp = f"canal_sp_{_tx_counter[0]}"
        c.execute(f"SAVEPOINT {sp}")
        try:
            yield
            c.execute(f"RELEASE {sp}")
        except BaseException:
            if c.in_transaction:
                c.execute(f"ROLLBACK TO {sp}")
                c.execute(f"RELEASE {sp}")
            raise


# ───────────────────────── contor de versiune (D9) ─────────────────────────
# O singură valoare monotonică pe bază, mărită în aceeași tranzacție cu orice scriere.
# /api/state și wait_new o compară: orice schimbare (mesaje, tablou, rezervări, participanți,
# reguli, sesiuni) se vede din prima, inclusiv cele pe care counts() nu le-ar vedea.
def version(c):
    r = c.execute("SELECT value FROM meta WHERE key='version'").fetchone()
    return int(r["value"]) if r else 0


def ensure_schema_sigur(c, schema, tabele):
    """executescript face COMMIT implicit în sqlite3: apelat în mijlocul unei
    tranzacții explicite ar comite scrieri pe jumătate (A5). În tranzacție
    verificăm doar că tabelele există deja; altfel eroare clară, nu commit tăcut."""
    if c.in_transaction:
        lipsa = [t for t in tabele if not c.execute(
            "SELECT 1 FROM sqlite_master WHERE type='table' AND name=?", (t,)).fetchone()]
        if lipsa:
            raise CanalError(
                "schema nu e inițializată (" + ", ".join(lipsa) + ") și suntem într-o "
                "tranzacție — inițializează schema înainte de BEGIN (ensure_schema ar "
                "face COMMIT implicit peste scrierile în curs)")
        return
    c.executescript(schema)


def bump(c):
    c.execute("INSERT INTO meta(key,value) VALUES('version','1') ON CONFLICT(key) DO UPDATE SET value=CAST(value+1 AS TEXT)")


def norm_tip(tip):
    t = (tip or "").strip()
    t = TIP_ALIASES.get(t.lower(), t)
    if t not in TIPURI:
        raise CanalError(f"tip invalid: {tip!r} ({' | '.join(TIPURI)})")
    return t


def norm_catre(catre, c, sid):
    t = (catre or CATRE_TOȚI).strip()
    t = CATRE_ALIASES.get(t.lower(), t)
    if t != CATRE_TOȚI:
        # fără destinatari-fantome: cineva trebuie să fie participant (E7) — și activ: un mesaj către un
        # eliminat ar pleca „cu succes” spre un handle care nu mai poate fi trezit niciodată
        r = c.execute("SELECT status FROM participants WHERE session=? AND handle=?", (sid, t)).fetchone()
        if not r:
            raise CanalError(f"destinatarul «{t}» nu e participant în această sesiune (vezi: canal participanti)")
        if r["status"] == "eliminat":
            raise CanalError(f"destinatarul «{t}» e eliminat din sesiune — alege alt destinatar sau «toți»")
    return t


def default_rules():
    p = os.path.join(ROOT, "REGULI.md")
    try:
        with open(p, encoding="utf-8") as f:
            return f.read()
    except OSError:
        return ""


# ───────────────────────── sesiuni ─────────────────────────
def slug(name):
    s = SLUG_RE.sub("-", name.lower().strip()).strip("-")
    return s[:40] or "sesiune"


def _norm_project_dir(project_dir):
    if project_dir is not None and not isinstance(project_dir, str):
        raise CanalError("project_dir trebuie să fie text (calea folderului)")
    p = (project_dir or "").strip()
    if not p:
        return ""
    ap = os.path.abspath(os.path.expanduser(p))
    if not os.path.isdir(ap):
        raise CanalError(f"folderul de proiect nu există: {p!r}")
    return ap


def new_session(c, name, goal="", rules=None, sid=None, project_dir=""):
    if not isinstance(name or "", str) or not isinstance(goal or "", str):
        raise CanalError("numele și scopul sesiunii trebuie să fie text")
    name = (name or "").strip()
    goal = goal or ""
    if not name:
        raise CanalError("sesiunea are nevoie de un nume")
    if sid is not None and not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_.-]{0,63}", sid or ""):
        raise CanalError(f"id de sesiune invalid: {sid!r} (litere, cifre, . _ - ; fără căi)")
    pdir = _norm_project_dir(project_dir)
    sid = sid or slug(name)
    base, i = sid, 2
    # căutarea unui id liber, INSERT-ul și owner-ul într-o tranzacție: două creări simultane nu se ciocnesc,
    # iar o cădere între ele nu lasă o sesiune fără owner
    with _tx(c):
        while c.execute("SELECT 1 FROM sessions WHERE id=?", (sid,)).fetchone():
            sid, i = f"{base}-{i}", i + 1
        c.execute("INSERT INTO sessions(id,name,goal,rules,created_at,project_dir) VALUES(?,?,?,?,?,?)",
                  (sid, name, goal.strip(), default_rules() if rules is None else rules, now(), pdir))
        join(c, sid, "owner", kind="owner", role="proprietarul proiectului — mesajele lui au prioritate")
        bump(c)
    return sid


def get_session(c, sid):
    r = c.execute("SELECT * FROM sessions WHERE id=?", (sid,)).fetchone()
    if r is None:
        raise CanalError(f"sesiunea «{sid}» nu există (vezi: canal sesiune lista)")
    return r


def session_root(c, sid):
    """Rădăcina de lucru a sesiunii: project_dir-ul ei, altfel rădăcina portalului.
    Căile relative (rezervări, comenzi shell) se rezolvă față de ea, nu față de
    ROOT: într-o sesiune pe proiect extern, «link/x.py» e în proiectul sesiunii."""
    try:
        s = get_session(c, sid)
    except CanalError:
        return os.path.realpath(ROOT)
    pdir = s["project_dir"] if "project_dir" in s.keys() else ""
    return os.path.realpath(pdir) if pdir else os.path.realpath(ROOT)


def list_sessions(c):
    rows = c.execute("""SELECT s.*, (SELECT COUNT(*) FROM messages m WHERE m.session=s.id) AS mesaje,
                        (SELECT MAX(ts) FROM messages m WHERE m.session=s.id) AS ultimul
                        FROM sessions s ORDER BY s.closed_at IS NOT NULL, COALESCE(ultimul, s.created_at) DESC""").fetchall()
    return [dict(r) for r in rows]


def resolve_session(c, sid=None):
    """Sesiunea ceruta, altfel $CANAL_SESIUNE, altfel singura deschisă, altfel cea mai recentă."""
    sid = sid or os.environ.get("CANAL_SESIUNE")
    if sid:
        get_session(c, sid)
        return sid
    open_ = [s for s in list_sessions(c) if not s["closed_at"]]
    if not open_:
        raise CanalError("nu există nicio sesiune deschisă — creează una: canal sesiune nou \"nume\" --scop \"…\"")
    return open_[0]["id"]


def close_session(c, sid, reopen=False):
    get_session(c, sid)
    # redeschisă = iese și din arhivă; închisă din nou rămâne în lista principală până o arhivezi
    c.execute("UPDATE sessions SET closed_at=?, archived_at=NULL WHERE id=?", (None if reopen else now(), sid))
    bump(c)


def archive_session(c, sid, undo=False):
    """Arhivarea ascunde o sesiune închisă din lista principală; nu șterge nimic și nu atinge agenții."""
    s = get_session(c, sid)
    if not undo and not s["closed_at"]:
        raise CanalError("arhivezi doar o sesiune închisă: închide-o mai întâi")
    c.execute("UPDATE sessions SET archived_at=? WHERE id=?", (None if undo else now(), sid))
    bump(c)


def session_signals(c):
    """Pentru panoul de proiecte: per sesiune, ce cere atenția fără s-o deschizi. `asteapta` = permisiuni și întrebări
    ale agenților rămase fără răspuns; `lucreaza` = agenți cu tur în curs (supervizor viu); `agenti` = supervizori vii;
    `mesaje` = numărul ultimului mesaj (interfața îl compară cu ce a văzut)."""
    import canal_acp as acp
    acp.ensure_schema(c)
    out = {r["id"]: {"asteapta": 0, "lucreaza": 0, "agenti": 0, "mesaje": 0}
           for r in c.execute("SELECT id FROM sessions")}
    for r in c.execute("SELECT session, COUNT(*) n FROM acp_permissions WHERE status='asteapta' GROUP BY session"):
        if r["session"] in out:
            out[r["session"]]["asteapta"] += r["n"]
    for r in c.execute("SELECT session, COUNT(*) n FROM acp_elicitations WHERE status='asteapta' GROUP BY session"):
        if r["session"] in out:
            out[r["session"]]["asteapta"] += r["n"]
    for r in c.execute("SELECT session, handle, pid, tur_de FROM acp_agents WHERE status IN ('activ','pornire','autentificare_necesara')"):
        if r["session"] in out and acp._pid_alive(r["pid"], r["handle"]):
            out[r["session"]]["agenti"] += 1
            if r["tur_de"]:
                out[r["session"]]["lucreaza"] += 1
    for r in c.execute("SELECT session, COALESCE(MAX(n),0) m FROM messages GROUP BY session"):
        if r["session"] in out:
            out[r["session"]]["mesaje"] = r["m"]
    return out


def delete_session(c, sid):
    """Șterge o sesiune. Rămân memoriile de proiect, documentele și un rezumat (în arhivă);
    restul datelor și logurile rulărilor se șterg. Întoarce id-ul arhivei."""
    import canal_proiecte as proiecte
    import canal_rulari as rulari
    get_session(c, sid)
    arhiva = proiecte.pregateste(c, sid)
    try:
        c.execute("BEGIN IMMEDIATE")
        proiecte.inscrie(c, arhiva)
        if c.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='intrebari_raspunsuri'").fetchone():
            c.execute("DELETE FROM intrebari_raspunsuri WHERE intrebare IN "
                      "(SELECT id FROM intrebari_oarbe WHERE session=?)", (sid,))
        for tbl in ("participants", "messages", "board", "reservations", "runs", "message_deliveries"):
            c.execute(f"DELETE FROM {tbl} WHERE session=?", (sid,))
        try:
            c.execute("DELETE FROM messages_fts WHERE session=?", (sid,))  # C6: indexul rămâne sincron
        except Exception:
            pass  # fără FTS5 în acest SQLite: indexul nici nu există
        for tbl in ("approvals", "plans", "plan_comments",
                    "brainstorms", "brainstorm_items",
                    "predictions",
                    "acp_agents", "acp_events", "acp_commands", "acp_permissions",
                    "acp_agent_sessions", "acp_elicitations", "acp_tool_calls",
                    "acp_terminals", "acp_usage", "message_attachments", "git_commit_agent",
                    "delivery_events", "intrebari_owner", "intrebari_oarbe"):
            if c.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?", (tbl,)).fetchone():
                cols = {r[1] for r in c.execute(f"PRAGMA table_info({tbl})").fetchall()}
                if "session" in cols:
                    c.execute(f"DELETE FROM {tbl} WHERE session=?", (sid,))
        c.execute("DELETE FROM sessions WHERE id=?", (sid,))
        bump(c)
        c.execute("COMMIT")
    except Exception:
        if c.in_transaction:
            c.execute("ROLLBACK")  # altfel un ROLLBACK fără tranzacție maschează eroarea originală (#239.8)
        proiecte.anuleaza(arhiva)
        raise
    rulari.sterge_loguri(sid)
    return arhiva["id"]


def set_rules(c, sid, text):
    get_session(c, sid)
    if text is None:
        raise CanalError("regulile lipsesc (text=None) — nu suprascriu regulile cu nimic")
    c.execute("UPDATE sessions SET rules=? WHERE id=?", (str(text), sid))
    bump(c)


def progres_sesiune(c, sid):
    """Progres separat: Implementare vs. Verificare (derivat determinist din tablou).
    Implementarea e considerată terminată pe o sarcină când ajunge în «facut» sau «de_verificat»."""
    import canal_verificare as _ver
    tasks, _ = derive(board_events(c, sid))
    active = [t for t in tasks if t["stare"] != "abandonat"]
    impl_gata = [t["task"] for t in active if t["stare"] in ("facut", "de_verificat")]
    impl_ramase = [t["task"] for t in active if t["stare"] not in ("facut", "de_verificat")]
    blocate = [t["task"] for t in active if t["stare"] == "blocaj"]
    ver_total, ver_confirmate, de_verificat = [], [], []
    for t in active:
        k = _ver.contract(c, sid, t["task"])
        if k is not None or t["stare"] == "de_verificat":
            ver_total.append(t["task"])
            if t["stare"] == "facut":
                ver_confirmate.append(t["task"])
            elif t["stare"] == "de_verificat":
                de_verificat.append(t["task"])
    total = len(active)
    impl_pct = int(round(100 * len(impl_gata) / total)) if total else 0
    return {
        "implementare": {
            "gata": len(impl_gata),
            "total": total,
            "procent": impl_pct,
            "ramase": impl_ramase,
            "blocate": blocate,
            "completa": total > 0 and len(impl_ramase) == 0,
        },
        "verificare": {
            "confirmate": len(ver_confirmate),
            "total": len(ver_total),
            "de_verificat": de_verificat,
            "completa": len(ver_total) == 0 or len(ver_confirmate) == len(ver_total),
        },
    }


def _anunta_implementare_completa(c, sid, erau_ramase_inainte):
    """Postează o singură dată (mesaj sistem=1) când ultima sarcină de implementare e gata."""
    if not erau_ramase_inainte:
        return
    p = progres_sesiune(c, sid)
    impl = p["implementare"]
    if not impl["completa"]:
        return
    ver_info = p["verificare"]
    if ver_info["total"] > 0:
        extra = (f" Verificări separate: {ver_info['confirmate']}/{ver_info['total']} confirmate"
                 + (f", {len(ver_info['de_verificat'])} de verificat." if ver_info["de_verificat"] else "."))
    else:
        extra = " Nicio verificare separată în așteptare."
    try:
        post(c, sid, "owner",
             f"✅ Implementarea propusă e completă ({impl['gata']}/{impl['total']} sarcini).{extra}",
             tip="info", sistem=True)
    except CanalError:
        pass


def antet_stare(c, sid, handle):
    """Un rând cu starea curentă, pus în `prinde` și la fiecare trezire: invitația e
    un instantaneu și îmbătrânește (faza/scopul se pot schimba după ea)."""
    s = get_session(c, sid)
    tasks, _ = derive(board_events(c, sid))
    ale_mele = [t["task"] for t in tasks
                if t["pista"] == handle and t["stare"] not in ("facut", "abandonat")]
    scop = " ".join((s["goal"] or "").split())
    scop = (scop[:160] + "…") if len(scop) > 160 else (scop or "(nespecificat)")
    p = progres_sesiune(c, sid)
    impl, ver_i = p["implementare"], p["verificare"]
    prog = f" · progres: implementare {impl['gata']}/{impl['total']}" if impl["total"] else ""
    if ver_i["total"]:
        prog += f" (verificări {ver_i['confirmate']}/{ver_i['total']})"
    return (f"Stare acum — fază: {s['phase'] or 'implementare'} · scop: {scop} · "
            f"sarcinile tale: {', '.join(ale_mele[:6]) or 'niciuna'}{prog}")


def update_session(c, sid, goal=None, phase=None, project_dir=None):
    vechi = get_session(c, sid)
    # validăm tot ÎNAINTE de prima scriere: o fază invalidă nu lasă scopul deja schimbat
    ph = None
    if phase is not None:
        ph = (phase or "").strip().lower()
        if ph not in ("planificare", "analiza", "implementare", "verificare"):
            raise CanalError("fază invalidă (planificare | analiza | implementare | verificare)")
    pdir = _norm_project_dir(project_dir) if project_dir is not None else None
    with _tx(c):  # un singur commit: nu rămân scrieri parțiale
        if goal is not None:
            c.execute("UPDATE sessions SET goal=? WHERE id=?", ((goal or "").strip(), sid))
        if ph is not None:
            c.execute("UPDATE sessions SET phase=? WHERE id=?", (ph, sid))
        if pdir is not None:
            c.execute("UPDATE sessions SET project_dir=? WHERE id=?", (pdir, sid))
        bump(c)
    schimbari = []
    if ph is not None and ph != vechi["phase"]:
        schimbari.append(f"faza: {vechi['phase']} → {ph}")
    if goal is not None and (goal or "").strip() != vechi["goal"]:
        schimbari.append(f"scop: {(goal or '').strip() or '(nespecificat)'}")
    if schimbari and not c.in_transaction:
        # mesaj de sistem: se vede în chat, nu trezește pe nimeni
        try:
            post(c, sid, "owner", "ℹ Sesiunea s-a schimbat — " + "; ".join(schimbari), sistem=True)
        except CanalError:
            pass  # sesiune veche fără participantul owner: schimbarea rămâne făcută


SARCINILE_SECRETARULUI = (
    "ești punctul principal de contact al owner-ului: răspunzi primul la întrebări și cereri, "
    "citind singur fișierele, tabloul, rezervările și diff-ul fără să trezești echipa inutil; "
    "explici pe înțeles simplu opțiunile când owner-ul are de ales; delegi clar prin @handle "
    "doar agenților liberi și potriviți (alt model la recenzie, niciodată fără cotă/oprit); "
    "când un executant raportează că a terminat sau e liber, verifici imediat tabloul și îi dai "
    "următoarea sarcină liberă sau chemi un reviewer (alt model) ca echipa să nu rămână blocată; "
    "la decizii importante ceri o a doua părere de la alt model; notezi deciziile durabile în "
    "memorie la cerere; nu folosești tip=blocaj ușor și rezumi într-un singur mesaj per eveniment. "
    "Nu modifici cod fără să ți se ceară explicit.")


ROLURI_PRESET = {
    "secretar": {
        "eticheta": "Secretar / Dispecer",
        "descriere": "Răspunde primul, delegă țintit, asigură continuitatea când un agent e liber. Nu editează cod.",
        "trezire": "mereu",
        "tip": "coordonator",
        "seteaza_secretar": True,
        "rol": (
            "Secretar / Dispecer: răspunzi primul owner-ului fără să trezești echipa inutil; "
            "delegi clar prin @handle agenților liberi; când un executant declară că a terminat sau e liber, "
            "verifici tabloul și îi dai următoarea sarcină sau chemi un reviewer (alt model); "
            "nu modifici cod fără cerere explicită."
        ),
    },
    "implementator": {
        "eticheta": "Implementator",
        "descriere": "Scrie și modifică cod doar când e chemat, pe fișiere rezervate, cu teste prin poarta serială.",
        "trezire": "chemat",
        "tip": "executor",
        "rol": (
            "Implementator: lucrezi doar pe sarcina și fișierele rezervate ție; citești mai întâi harta proiectului "
            "și doar fișierele strict relevante; rulezi verificările prin poarta serială și raportezi cu dovezi."
        ),
    },
    "reviewer": {
        "eticheta": "Reviewer / Auditor",
        "descriere": "Verifică independent diff-uri, contracte și cazuri limită (alt model decât autorul). Nu editează cod.",
        "trezire": "chemat",
        "tip": "reviewer",
        "rol": (
            "Reviewer independent: verifici diff-ul, contractele și cazurile limită ale sarcinilor predate spre verificare; "
            "nu modifici cod de producție; dai verdict cu fișier:linie și dovezi rulate."
        ),
    },
    "cercetator": {
        "eticheta": "Cercetător / Analist",
        "descriere": "Investighează codul și dependențele, menține harta proiectului. Nu editează cod de producție.",
        "trezire": "chemat",
        "tip": "cercetator",
        "rol": (
            "Cercetător / Analist: explorezi codul și dependențele, produci rezumate concise și actualizezi harta proiectului "
            "ca restul echipei să nu recitească aceleași fișiere; nu modifici cod de producție."
        ),
    },
}


def rezolva_rol_preset(nume):
    """Întoarce dict-ul presetului de rol sau None dacă nu e cerut. Ridică CanalError la nume necunoscut."""
    if not nume:
        return None
    cheie = str(nume).strip().lower()
    if cheie not in ROLURI_PRESET:
        raise CanalError(f"rol_preset invalid: {nume!r} ({' | '.join(ROLURI_PRESET)})")
    return dict(ROLURI_PRESET[cheie], cheie=cheie)


def get_secretar(c, sid):
    """Secretarul sesiunii, ales de owner ("" = niciunul). Unul eliminat nu mai e secretar."""
    r = c.execute("SELECT s.secretar AS h FROM sessions s JOIN participants p "
                  "ON p.session=s.id AND p.handle=s.secretar WHERE s.id=? AND p.status<>'eliminat'",
                  (sid,)).fetchone()
    return r["h"] if r else ""


def set_secretar(c, sid, handle):
    """Owner-ul numește (sau, cu handle gol, scoate) secretarul. Orice agent poate fi."""
    get_session(c, sid)
    handle = (handle or "").strip()
    if handle and not c.execute("SELECT 1 FROM participants WHERE session=? AND handle=? AND kind='agent' "
                                "AND status<>'eliminat'", (sid, handle)).fetchone():
        raise CanalError(f"«{handle}» nu e un agent din această sesiune")
    vechi = get_secretar(c, sid)
    if handle == vechi:
        return handle
    c.execute("UPDATE sessions SET secretar=? WHERE id=?", (handle, sid))
    bump(c)
    if handle:
        post(c, sid, "owner", f"De acum ești secretarul sesiunii: {SARCINILE_SECRETARULUI}", catre=handle)
    else:
        post(c, sid, "owner", f"«{vechi}» nu mai e secretarul sesiunii.", sistem=True)
    return handle


CAND_CERI_SFAT = ("înaintea unei alegeri mari (arhitectură, ștergeri, ceva greu de întors), după două eșecuri "
                  "la fel și înainte să predai o lucrare importantă")


def get_consilier(c, sid):
    """Consilierul sesiunii, ales de owner ("" = niciunul). Unul eliminat nu mai e consilier."""
    r = c.execute("SELECT s.consilier AS h FROM sessions s JOIN participants p "
                  "ON p.session=s.id AND p.handle=s.consilier WHERE s.id=? AND p.status<>'eliminat'",
                  (sid,)).fetchone()
    return r["h"] if r else ""


def set_consilier(c, sid, handle):
    """Owner-ul numește (sau, cu handle gol, scoate) consilierul. Orice agent poate fi."""
    get_session(c, sid)
    handle = (handle or "").strip()
    if handle and not c.execute("SELECT 1 FROM participants WHERE session=? AND handle=? AND kind='agent' "
                                "AND status<>'eliminat'", (sid, handle)).fetchone():
        raise CanalError(f"«{handle}» nu e un agent din această sesiune")
    vechi = get_consilier(c, sid)
    if handle == vechi:
        return handle
    c.execute("UPDATE sessions SET consilier=? WHERE id=?", (handle, sid))
    bump(c)
    # anunț care se vede, dar nu trezește pe nimeni
    post(c, sid, "owner", f"Consilierul sesiunii e acum «{handle}»: cereți-i sfat (canal_sfat) {CAND_CERI_SFAT}."
         if handle else f"«{vechi}» nu mai e consilierul sesiunii.", sistem=True)
    return handle


def get_nume_owner(c):
    """Numele sub care vrea owner-ul să apară ("" = «owner»). Doar de afișare: identitatea
    din comenzi și permisiuni rămâne «owner»."""
    r = c.execute("SELECT value FROM meta WHERE key='owner_nume'").fetchone()
    return r["value"] if r and r["value"] else ""


def set_nume_owner(c, nume):
    nume = " ".join((nume or "").split())
    if len(nume) > 40:
        raise CanalError("numele e prea lung (max 40 de caractere)")
    if nume and c.execute("SELECT 1 FROM participants WHERE handle<>'owner' AND lower(handle)=lower(?)",
                          (nume,)).fetchone():
        raise CanalError(f"«{nume}» e deja numele unui agent — alege altul")
    c.execute("INSERT INTO meta(key,value) VALUES('owner_nume',?) "
              "ON CONFLICT(key) DO UPDATE SET value=excluded.value", (nume,))
    bump(c)
    return nume


def get_freeze(c):
    r = c.execute("SELECT value FROM meta WHERE key='freeze_builds'").fetchone()
    return r["value"] if r and r["value"] else ""


def set_freeze(c, reason=None):
    val = (reason or "").strip()
    if val:
        c.execute("INSERT INTO meta(key,value) VALUES('freeze_builds',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value", (val,))
    else:
        c.execute("DELETE FROM meta WHERE key='freeze_builds'")
    bump(c)


# ───────────────────────── participanți ─────────────────────────
def check_handle(h):
    h = (h or "").strip()
    if not HANDLE_RE.match(h):
        raise CanalError(f"handle invalid: {h!r} (litere, cifre, . _ - ; max 40)")
    return h


def _tabel_exista(c, nume):
    return bool(c.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?",
                          (nume,)).fetchone())


CAPABILITATI_IMPLICITE = {"depune": True, "fisiere": True, "shell": True}
CAPABILITATI_BOOL_EXTRA = {"imagini", "atasamente", "rezervari"}
TIPURI_PARTICIPANT = {"acp", "cli", "mcp", "web", "local"}
TREZIRI_CAP = {"mereu", "chemat", "dirijat"}


def _valideaza_capabilitati(value):
    if not isinstance(value, dict):
        raise CanalError("capabilitati trebuie să fie un obiect cu valori boolean")
    permise = set(CAPABILITATI_IMPLICITE) | CAPABILITATI_BOOL_EXTRA | {"tip", "trezire"}
    necunoscute = set(value) - permise
    if necunoscute:
        raise CanalError("capabilități necunoscute: " + ", ".join(sorted(necunoscute)))
    if any(not isinstance(v, bool) for k, v in value.items() if k not in ("tip", "trezire")):
        raise CanalError("valorile capabilităților trebuie să fie true sau false")
    if "tip" in value and value["tip"] not in TIPURI_PARTICIPANT:
        raise CanalError("tip invalid (acp | cli | mcp | web | local)")
    if "trezire" in value and value["trezire"] not in TREZIRI_CAP:
        raise CanalError("trezire invalidă (mereu | chemat | dirijat)")
    return {**CAPABILITATI_IMPLICITE, **value}


def capabilitati(c, sid, handle):
    """Contractul explicit al participantului; participantul vechi/nespecificat poate face totul."""
    handle = check_handle(handle)
    r = c.execute("SELECT capabilitati FROM participants WHERE session=? AND handle=?", (sid, handle)).fetchone()
    if not r:
        raise CanalError(f"participant inexistent: {handle}")
    try:
        raw = json.loads(r["capabilitati"] or "{}")
    except (TypeError, ValueError):
        raw = {}
    caps = {**CAPABILITATI_IMPLICITE, **{k: v for k, v in raw.items()
                                         if k in CAPABILITATI_IMPLICITE and isinstance(v, bool)}}
    for k in CAPABILITATI_BOOL_EXTRA:
        if isinstance(raw.get(k), bool):
            caps[k] = raw[k]
    if raw.get("tip") in TIPURI_PARTICIPANT:
        caps["tip"] = raw["tip"]
    if raw.get("trezire") in TREZIRI_CAP:
        caps["trezire"] = raw["trezire"]
    return caps


def join(c, sid, handle, kind="agent", role="", capabilitati=None):
    handle = check_handle(handle)
    get_session(c, sid)
    caps_json = (json.dumps(_valideaza_capabilitati(capabilitati), ensure_ascii=False)
                 if capabilitati is not None else None)
    with _tx(c):
        r = c.execute("SELECT * FROM participants WHERE session=? AND handle=?", (sid, handle)).fetchone()
        if r is None:
            n = c.execute("SELECT COUNT(*) FROM participants WHERE session=?", (sid,)).fetchone()[0]
            c.execute("INSERT INTO participants(session,handle,kind,role,color,joined_at,last_seen,capabilitati) "
                      "VALUES(?,?,?,?,?,?,?,?)",
                      (sid, handle, kind, role, CULORI[n % len(CULORI)], now(), now(), caps_json or "{}"))
            bump(c)
        elif r["status"] == "eliminat":
            raise CanalError(f"handle-ul «{handle}» a fost eliminat din sesiune — reactivarea o face owner-ul")
        else:
            fields, args = [], []
            if role and not r["role"]:
                fields.append("role=?")
                args.append(role)
            if caps_json is not None:
                fields.append("capabilitati=?")
                args.append(caps_json)
            if fields:
                c.execute(f"UPDATE participants SET {', '.join(fields)} WHERE session=? AND handle=?",
                          (*args, sid, handle))
                bump(c)
    return handle


def touch(c, sid, handle):
    c.execute("UPDATE participants SET last_seen=? WHERE session=? AND handle=?", (now(), sid, handle))


def _actor(c, sid, de):
    """Cine semnează un eveniment de tablou, o rezervare sau o rulare trebuie să fie participant real,
    ca la `post` (fără participanți-fantome, E6): un handle greșit nu mai creează participant tăcut,
    iar o rezervare semnată cu un nume greșit nu mai rămâne nesusținută."""
    de = check_handle(de)
    row = c.execute("SELECT status FROM participants WHERE session=? AND handle=?", (sid, de)).fetchone()
    if not row:
        raise CanalError(f"handle-ul «{de}» nu e în sesiune — mai întâi: canal intra --de {de}")
    if row["status"] == "eliminat":
        raise CanalError(f"handle-ul «{de}» a fost eliminat din sesiune")
    return de


def participants(c, sid):
    return [dict(r) for r in c.execute("SELECT * FROM participants WHERE session=? ORDER BY joined_at, handle", (sid,))]


def set_participant_status(c, sid, handle, status):
    handle = check_handle(handle)
    get_session(c, sid)
    if status not in ("activ", "inactiv", "eliminat"):
        raise CanalError("status invalid (activ | inactiv | eliminat)")
    if handle == "owner":
        raise CanalError("«owner» nu poate fi eliminat sau dezactivat: fără el sesiunea ar rămâne inutilizabilă")
    with _tx(c):
        vechi = c.execute("SELECT status FROM participants WHERE session=? AND handle=?",
                          (sid, handle)).fetchone()
        if not vechi:
            raise CanalError(f"participant inexistent: {handle}")
        c.execute("UPDATE participants SET status=? WHERE session=? AND handle=?", (status, sid, handle))
        eliberate = 0
        if status == "eliminat":
            c.execute("DELETE FROM reservations WHERE session=? AND handle=?", (sid, handle))
            eliberate = c.execute("SELECT changes()").fetchone()[0]
        bump(c)
    if status == "eliminat" and handle != "owner":
        try:
            post(c, sid, "owner", f"👋 `{handle}` a fost dezactivat din sesiune (rezervări eliberate: {eliberate}).", tip="info", sistem=True)
        except CanalError:
            pass


# ───────────────────────── mesaje ─────────────────────────
def _next_n(c, table, sid):
    return (c.execute(f"SELECT COALESCE(MAX(n),0) FROM {table} WHERE session=?", (sid,)).fetchone()[0]) + 1


def _pid_viu(pid):
    if not pid:
        return False
    try:
        os.kill(int(pid), 0)
        return True
    except (OSError, ValueError, TypeError):
        return False


def _asigura_coloane_livrari(c):
    if c.in_transaction:
        return
    c.executescript(
        "CREATE TABLE IF NOT EXISTS message_deliveries("
        "session TEXT NOT NULL, message_n INTEGER NOT NULL, handle TEXT NOT NULL,"
        "status TEXT NOT NULL, detalii TEXT NOT NULL DEFAULT '', ts TEXT NOT NULL,"
        "actualizat TEXT NOT NULL,"
        "motiv TEXT NOT NULL DEFAULT '', reia_dupa TEXT NOT NULL DEFAULT '',"
        "incercari INTEGER NOT NULL DEFAULT 0, rezultat TEXT NOT NULL DEFAULT '',"
        "PRIMARY KEY(session, message_n, handle));"
        "CREATE TABLE IF NOT EXISTS delivery_events("
        "id INTEGER PRIMARY KEY AUTOINCREMENT, session TEXT NOT NULL, message_n INTEGER NOT NULL,"
        "handle TEXT NOT NULL, eveniment TEXT NOT NULL, motiv TEXT NOT NULL DEFAULT '', ts TEXT NOT NULL);"
        "CREATE INDEX IF NOT EXISTS idx_delivery_events_msg ON delivery_events(session, message_n, id);"
    )
    cols = {r[1] for r in c.execute("PRAGMA table_info(message_deliveries)")}
    for col, decl in (("motiv", "TEXT NOT NULL DEFAULT ''"),
                      ("reia_dupa", "TEXT NOT NULL DEFAULT ''"),
                      ("incercari", "INTEGER NOT NULL DEFAULT 0"),
                      ("rezultat", "TEXT NOT NULL DEFAULT ''")):
        if col not in cols:
            c.execute(f"ALTER TABLE message_deliveries ADD COLUMN {col} {decl}")


def _row_livrare(r):
    keys = r.keys()
    return {
        "handle": r["handle"],
        "status": r["status"],
        "detalii": r["detalii"],
        "motiv": r["motiv"] if "motiv" in keys else "",
        "reia_dupa": r["reia_dupa"] if "reia_dupa" in keys else "",
        "incercari": int(r["incercari"]) if "incercari" in keys and r["incercari"] is not None else 0,
        "rezultat": r["rezultat"] if "rezultat" in keys else "",
    }


def livrari_mesaj(c, sid, n):
    """Starea reală a livrării mesajului #n către agenții ACP din sesiune:
    in_asteptare / agent_oprit / in_lucru / livrat / esuat, cu motiv, reia_dupa, incercari, rezultat."""
    if not c.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='message_deliveries'").fetchone():
        return []
    return [_row_livrare(r)
            for r in c.execute("SELECT * FROM message_deliveries "
                               "WHERE session=? AND message_n=? ORDER BY handle", (sid, n))]


def livrari_sesiune(c, sid):
    """Toate livrările din sesiune grupate pe message_n, pentru instantaneul API (L2→L4)."""
    if not c.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='message_deliveries'").fetchone():
        return {}
    out = {}
    for r in c.execute("SELECT * FROM message_deliveries WHERE session=? ORDER BY message_n, handle", (sid,)):
        out.setdefault(int(r["message_n"]), []).append(_row_livrare(r))
    return out


def ping_consultant(c, sid=None, handle="consilier-web"):
    """P5: înregistrează ultimul contact (heartbeat) al extensiei Chrome Consilier Web."""
    ts = now()
    with _tx(c):
        c.execute("INSERT OR REPLACE INTO meta(key,value) VALUES('consultant_ultim_contact',?)", (ts,))
        if sid:
            c.execute("INSERT OR REPLACE INTO meta(key,value) VALUES(?,?)",
                      (f"consultant_ultim_contact:{sid}", ts))
        bump(c)
    return ts


def consultant_ultim_contact(c, sid=None):
    """P5: timestamp-ul ultimului ping al consultantului web pentru sesiune (sau global)."""
    if sid:
        r = c.execute("SELECT value FROM meta WHERE key=?", (f"consultant_ultim_contact:{sid}",)).fetchone()
        return r[0] if r and r[0] else None
    r = c.execute("SELECT value FROM meta WHERE key='consultant_ultim_contact'").fetchone()
    return r[0] if r and r[0] else None


def post(c, sid, de, text, catre="toți", tip="info", raspuns_la=None,
         idempotency_key=None, sistem=False, privat=False, doar=None, bs=0, bs_fel=""):
    """Postează în chatul comun.
    Cu `doar` (mulțime de handle-uri), mesajul se vede de toți, dar îi trezește numai pe aceia. Cu `idempotency_key`, retrimiterea cu aceeași
    cheie (același autor, aceeași sesiune) întoarce mesajul existent, fără
    duplicat. Mesajele non-sistem creează câte o livrare pentru fiecare agent
    ACP din sesiune (mai puțin autorul): trezirea vine din canalul de
    așteptare al supervizorului, `@handle` e doar adresare. Mesajele de
    sistem (`sistem=True`: permisiuni, elicitation, anunțuri interne) nu
    trezesc pe nimeni — altfel fiecare anunț ar produce o furtună de prompturi.

    Cu `privat`, mesajul îl văd doar autorul, destinatarul și owner-ul, și îl
    trezește doar pe destinatar. Răspunsul la un mesaj privat rămâne privat.

    `bs` leagă mesajul de un brainstorming, iar `bs_fel` spune ce e: «anunt» (se vede în chat),
    «cerere» (numai în firul brainstormingului) — amândouă trezesc indiferent de setarea de
    trezire — sau «fir» (răspuns în fir, fără trezire forțată). Răspunsul la un mesaj al unui
    brainstorming deschis rămâne în firul lui."""
    get_session(c, sid)
    # fără participanți-fantome (E6) și fără participanți eliminați
    de = _actor(c, sid, de)
    text = (text or "").strip()
    if not text:
        raise CanalError("mesaj fără text")
    tip = norm_tip(tip)
    catre = norm_catre(catre, c, sid)
    cheie = (str(idempotency_key).strip()[:200] if idempotency_key else None) or None
    # tabelele noi pot lipsi pe o bază veche deschisă fără connect() (teste vechi):
    # le creăm aditiv înainte de tranzacție, nu în mijlocul ei
    if not c.in_transaction:
        _asigura_coloane_livrari(c)
        cols = {r[1] for r in c.execute("PRAGMA table_info(messages)")}
        for col, decl in (("idempotency_key", "TEXT"), ("sistem", "INTEGER NOT NULL DEFAULT 0"),
                          ("privat", "INTEGER NOT NULL DEFAULT 0"), ("bs", "INTEGER NOT NULL DEFAULT 0"),
                          ("bs_fel", "TEXT NOT NULL DEFAULT ''")):
            if col not in cols:
                c.execute(f"ALTER TABLE messages ADD COLUMN {col} {decl}")
        c.execute("CREATE UNIQUE INDEX IF NOT EXISTS idx_messages_idempotency "
                  "ON messages(session, de, idempotency_key) "
                  "WHERE idempotency_key IS NOT NULL AND idempotency_key<>''")
    c.execute("BEGIN IMMEDIATE")
    try:
        if cheie:
            vechi = c.execute("SELECT n,ts FROM messages WHERE session=? AND de=? AND idempotency_key=?",
                              (sid, de, cheie)).fetchone()
            if vechi:
                c.execute("COMMIT")
                return {"n": vechi["n"], "ts": vechi["ts"], "duplicat": True,
                        "livrari": livrari_mesaj(c, sid, vechi["n"])}
        if raspuns_la is not None:
            tata = c.execute("SELECT de,catre,privat FROM messages WHERE session=? AND n=?", (sid, raspuns_la)).fetchone()
            # un mesaj privat al altora «nu există»: nici existența lui nu se divulgă
            if not tata or (tata["privat"] and de not in (tata["de"], tata["catre"], "owner")):
                raise CanalError(f"mesajul #{raspuns_la} nu există în această sesiune")
            if not bs and not privat and not tata["privat"]:
                parinte = c.execute("SELECT bs FROM messages WHERE session=? AND n=?", (sid, raspuns_la)).fetchone()[0]
                # «brainstorms» există sigur dacă părintele e legat de unul
                if parinte and c.execute("SELECT 1 FROM brainstorms WHERE id=? AND faza<>'inchis'", (parinte,)).fetchone():
                    bs, bs_fel = parinte, "fir"
            if tata["privat"]:
                privat = True
                if de == tata["de"]:
                    catre = tata["catre"]
                elif de == tata["catre"] or catre == CATRE_TOȚI:
                    catre = tata["de"]
        if privat and catre in (CATRE_TOȚI, de):
            raise CanalError("un mesaj privat are nevoie de un singur destinatar, altul decât tine")
        n = _next_n(c, "messages", sid)
        ts = now()
        c.execute("INSERT INTO messages(session,n,ts,de,catre,tip,raspuns_la,text,idempotency_key,sistem,privat,"
                  "bs,bs_fel) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)",
                  (sid, n, ts, de, catre, tip, raspuns_la, text, cheie, 1 if sistem else 0, 1 if privat else 0,
                   int(bs or 0), bs_fel if bs else ""))
        _fts_adauga(c, sid, n, text)  # C6: indexul de căutare (tăcut când FTS5 lipsește)
        c.execute("UPDATE participants SET last_seen=? WHERE session=? AND handle=?", (ts, sid, de))
        livrari = []
        if not sistem and c.execute(
                "SELECT 1 FROM sqlite_master WHERE type='table' AND name='acp_agents'").fetchone():
            for a in c.execute("SELECT handle,status,pid FROM acp_agents WHERE session=?", (sid,)):
                if a["handle"] == de:
                    continue  # mesajul propriu nu te trezește pe tine
                if privat and a["handle"] != catre:
                    continue
                if doar is not None and a["handle"] not in doar:
                    continue
                part = c.execute("SELECT status FROM participants WHERE session=? AND handle=?",
                                 (sid, a["handle"])).fetchone()
                if part and part["status"] == "eliminat":
                    continue
                viu = a["status"] in ("activ", "pornire", "autentificare_necesara") and _pid_viu(a["pid"])
                stare = "in_asteptare" if viu else "agent_oprit"
                detalii = "" if viu else "agent oprit — mesajul îl așteaptă la pornire"
                c.execute("INSERT OR IGNORE INTO message_deliveries"
                          "(session,message_n,handle,status,detalii,ts,actualizat) VALUES(?,?,?,?,?,?,?)",
                          (sid, n, a["handle"], stare, detalii, ts, ts))
                c.execute("INSERT INTO delivery_events(session,message_n,handle,eveniment,motiv,ts) "
                          "VALUES(?,?,?,?,?,?)", (sid, n, a["handle"], "trimis", "", ts))
                livrari.append({"handle": a["handle"], "status": stare, "detalii": detalii,
                                "motiv": "", "reia_dupa": "", "incercari": 0, "rezultat": ""})
        bump(c)
        c.execute("COMMIT")
    except BaseException:
        if c.in_transaction:
            c.execute("ROLLBACK")  # altfel un ROLLBACK fără tranzacție maschează eroarea originală (#239.8)
        raise
    return {"n": n, "ts": ts, "livrari": livrari}

def messages(c, sid, after=0, last=0, pentru=None):
    """Mesajele sesiunii văzute de [pentru]. Implicit doar cele publice, ca un apelant
    care uită parametrul să ascundă, nu să scurgă; «owner» le vede pe toate."""
    vad = "(privat=0 OR ?='owner' OR de=? OR catre=?)"
    cine = (pentru or "",) * 3
    if last:
        rows = c.execute(f"SELECT * FROM (SELECT * FROM messages WHERE session=? AND {vad} ORDER BY n DESC LIMIT ?) ORDER BY n",
                         (sid, *cine, last))
    else:
        rows = c.execute(f"SELECT * FROM messages WHERE session=? AND n>? AND {vad} ORDER BY n", (sid, after, *cine))
    return [{k: r[k] for k in ("n", "ts", "de", "catre", "tip", "raspuns_la", "text", "privat", "bs", "bs_fel")}
            for r in rows]


def _fara_diacritice(t):
    return "".join(ch for ch in unicodedata.normalize("NFKD", t or "") if not unicodedata.combining(ch)).casefold()


def search_messages(c, sid, q="", autor="", tip="", limit=50, before=0, pentru=None):
    """Toate potrivirile, cele mai noi primele, fără diferență de majuscule/diacritice.
    C6: când SQLite are FTS5, căutarea trece pe indexul trigram (text normalizat fără
    diacritice, întreținut la fiecare postare, reconstruit dacă e gol) — rezultate identice
    cu scanarea clasică, care rămâne fallback. «motor» spune ce s-a folosit."""
    get_session(c, sid)
    cuvinte = _fara_diacritice(q).lower().split()
    tip = norm_tip(tip) if tip else ""
    if not (cuvinte or autor or tip):
        raise CanalError("dă un text, un autor sau un tip de căutat")
    tot = messages(c, sid, pentru=pentru)
    motor, baza = "scanare", tot
    if cuvinte and all(len(w) >= 3 for w in cuvinte) and _FTS_OK is not False and _fts_ok(c):
        try:
            _fts_repara(c)
            match = " AND ".join(f'"{w}"' for w in cuvinte)
            nuri = {r[0] for r in c.execute(
                "SELECT n FROM messages_fts WHERE messages_fts MATCH ? AND session=?",
                (match, sid))}
            baza = [m for m in tot if m["n"] in nuri] if nuri else []
            motor = "fts5"
        except Exception:
            motor, baza = "scanare", tot
    gasite = [m for m in baza
              if (not autor or m["de"] == autor) and (not tip or m["tip"] == tip)
              and all(w in _fara_diacritice(m["text"]) for w in cuvinte)]
    total = len(gasite)
    if before:
        gasite = [m for m in gasite if m["n"] < before]
    limit = max(1, min(int(limit or 50), 500))
    return {"total": total, "rezultate": gasite[::-1][:limit], "motor": motor}


# ───────────────────────── indexul de căutare (C6) ─────────────────────────
_FTS_OK = None  # False = SQLite fără modulul FTS5 (ține minte global) sau override explicit al testelor


def _fts_ok(c):
    """FTS5 disponibil pentru ACEASTĂ bază? Asigură tabelul (CREATE IF NOT EXISTS e un no-op
    ieftin — baza poate fi alta de la un apel la altul, deci nu se cache-uiește „adevărat”)."""
    global _FTS_OK
    if _FTS_OK is False:
        return False
    try:
        c.execute("CREATE VIRTUAL TABLE IF NOT EXISTS messages_fts USING fts5("
                  "text_norm, session UNINDEXED, n UNINDEXED, tokenize='trigram')")
        return True
    except Exception as e:
        if "no such module" in str(e).lower():
            _FTS_OK = False  # fără modulul FTS5 în acest SQLite: scanarea clasică, definitiv
        return False


def _fts_adauga(c, sid, n, text):
    """Indexul se ține la zi la fiecare postare; orice problemă e tăcută — postarea
    nu trebuie să picare pentru index, iar căutarea cade pe scanare."""
    if not _fts_ok(c):
        return
    try:
        c.execute("INSERT INTO messages_fts(text_norm, session, n) VALUES(?,?,?)",
                  (_fara_diacritice(text).lower(), sid, n))
    except Exception:
        pass


def _fts_repara(c):
    """Dacă indexul e desincron (bază copiată, aplicație veche care șterge fără curățare de
    index, import vechi), se reconstruiește COMPLET într-o tranzacție — comparând cheile
    (session, n), nu doar numărul de rânduri. Erorile se propagă: `search_messages` le prinde
    și cade pe scanare, deci nu raportează niciodată «fts5» peste un index incomplet."""
    indexate = {(r[0], r[1]) for r in c.execute("SELECT session, n FROM messages_fts")}
    toate = {(r[0], r[1]) for r in c.execute("SELECT session, n FROM messages")}
    if indexate == toate:
        return
    with _tx(c):
        c.execute("DELETE FROM messages_fts")
        for r in c.execute("SELECT session, n, text FROM messages").fetchall():
            c.execute("INSERT INTO messages_fts(text_norm, session, n) VALUES(?,?,?)",
                      (_fara_diacritice(r["text"]).lower(), r["session"], r["n"]))


def atentie_veche(c, sid, inainte_de):
    """Întrebările și blocajele fără răspuns mai vechi de #inainte_de, adică ieșite din fereastra interfeței."""
    rows = c.execute(
        "SELECT n,ts,de,catre,tip,text FROM messages m WHERE session=? AND n<? AND tip IN ('întrebare','blocaj') "
        "AND de!='owner' AND de NOT IN (SELECT handle FROM participants WHERE session=m.session AND kind='owner') "
        "AND NOT EXISTS (SELECT 1 FROM messages r WHERE r.session=m.session AND r.raspuns_la=m.n) ORDER BY n",
        (sid, int(inainte_de)))
    return [{"n": r["n"], "ts": r["ts"], "de": r["de"], "catre": r["catre"], "tip": r["tip"], "text": r["text"][:320],
             "pentru_owner": r["catre"] == "owner" or bool(re.search(r"@owner\b", r["text"], re.I))}
            for r in rows]


def thread(c, sid, n, pentru=None):
    """Firul mesajului #n: rădăcina și toate răspunsurile, crescător."""
    get_session(c, sid)
    toate = {m["n"]: m for m in messages(c, sid, pentru=pentru)}
    if n not in toate:
        raise CanalError(f"mesajul #{n} nu există în această sesiune")
    radacina, vazute = n, set()
    while toate[radacina]["raspuns_la"] in toate and radacina not in vazute:
        vazute.add(radacina)
        radacina = toate[radacina]["raspuns_la"]
    fir = {radacina}
    for k in sorted(toate):
        if toate[k]["raspuns_la"] in fir:
            fir.add(k)
    return [toate[k] for k in sorted(fir)]


def messages_before(c, sid, before, limit=200, pentru=None):
    """Pagina mai veche decât #before (crescător), pentru încărcare la nevoie."""
    limit = max(1, min(int(limit or 200), 500))
    return [m for m in messages(c, sid, pentru=pentru) if m["n"] < before][-limit:]


def counts(c, sid):
    return {"c": c.execute("SELECT COALESCE(MAX(n),0) FROM messages WHERE session=?", (sid,)).fetchone()[0],
            "b": c.execute("SELECT COALESCE(MAX(n),0) FROM board WHERE session=?", (sid,)).fetchone()[0],
            "r": c.execute("SELECT COUNT(*) FROM reservations WHERE session=?", (sid,)).fetchone()[0]}


# ───────────────────────── cursor de citire per participant ─────────────────────────
def necitite_inainte(c, sid, handle, n):
    """Există mesaje ale altora, vizibile lui `handle`, după cursorul lui și înaintea lui `n`?"""
    return c.execute(
        "SELECT 1 FROM messages WHERE session=? AND n<? AND de<>? AND (privat=0 OR ?='owner' OR catre=?) "
        "AND n>(SELECT last_read_n FROM participants WHERE session=? AND handle=?) LIMIT 1",
        (sid, int(n), handle, handle, handle, sid, handle)).fetchone() is not None


def mark_read(c, sid, handle, upto=None):
    """Avansează cursorul participantului până la ultimul mesaj/eveniment: ce exista la momentul
    citirii nu se mai socotește nou. Apelat de `citeste`, `asteapta` (la livrare) și `hook`.
    Cu [upto] (numărul ultimului mesaj livrat efectiv) avansează doar până acolo: ce a mai venit între
    citire și livrare rămâne «nou». Cursorul nu merge niciodată înapoi."""
    handle = check_handle(handle)
    lim = 1 << 62 if upto is None else max(0, int(upto))
    c.execute("BEGIN IMMEDIATE")
    try:
        c.execute("""UPDATE participants SET
                       last_read_n=MAX(last_read_n, MIN((SELECT COALESCE(MAX(n),0) FROM messages WHERE session=?), ?)),
                       last_board_n=MAX(last_board_n, (SELECT COALESCE(MAX(n),0) FROM board WHERE session=?))
                     WHERE session=? AND handle=?""", (sid, lim, sid, sid, handle))
        c.execute("COMMIT")
    except BaseException:
        if c.in_transaction:
            c.execute("ROLLBACK")  # altfel un ROLLBACK fără tranzacție maschează eroarea originală (#239.8)
        raise


def read_cursor(c, sid, handle):
    r = c.execute("SELECT last_read_n, last_board_n FROM participants WHERE session=? AND handle=?",
                  (sid, handle)).fetchone()
    return (r["last_read_n"] or 0, r["last_board_n"] or 0) if r else (0, 0)


def _priority(m, me):
    """Mesajul merită livrat pe loc, fără fereastra de grupare: e pentru mine, e de la owner,
    e blocaj sau e decizie."""
    return m["catre"] == me or m["de"] == "owner" or m["tip"] in ("blocaj", "decizie")


def wait_new(c, sid, after, me=None, timeout=300.0, poll=1.0, quiet=15.0):
    """Blochează până apar mesaje NOI de la alții (nu de la [me]). Întoarce lista (goală la timeout).
    Acesta e «trigger-ul» agenților: se rulează în fundal și se reia după fiecare notificare.
    timeout=0 înseamnă fără termen. După primul mesaj neprioritar așteaptă o fereastră de liniște
    de [quiet] secunde, ca o rafală de mesaje să vină livrată laolaltă; ce e prioritar (_priority)
    se livrează imediat."""
    end = None if timeout == 0 else time.time() + timeout
    settle_at = None  # primul mesaj neprioritar deschide fereastra de liniște
    while True:
        new = [m for m in messages(c, sid, after, pentru=me) if m["de"] != me]
        if new:
            if any(_priority(m, me) for m in new):
                return new
            if settle_at is None:
                settle_at = time.time() + quiet
            elif time.time() >= settle_at:
                return new
        if end is not None and time.time() >= end:
            return new
        time.sleep(poll)


def hook_data(c, sid, handle, limit=20, mark=True):
    """Ce e nou pentru [handle], pentru `canal hook` (chemat de hook-urile clientului la final de tur):
    rapid, read-only pe mesaje, apoi avansează cursorul doar până la ultimul mesaj livrat.
    Cu mark=False doar arată ce s-ar livra, fără să avanseze cursorul (proba din `canal doctor`)."""
    lr, _lb = read_cursor(c, sid, handle)
    new = [m for m in messages(c, sid, after=lr, pentru=handle) if m["de"] != handle]
    batch = new[:limit]
    if batch and mark:
        max_n = batch[-1]["n"]
        c.execute("BEGIN IMMEDIATE")
        try:
            c.execute("UPDATE participants SET last_read_n=MAX(last_read_n, ?) WHERE session=? AND handle=?",
                      (max_n, sid, check_handle(handle)))
            c.execute("COMMIT")
        except BaseException:
            if c.in_transaction:
                c.execute("ROLLBACK")
            raise
    pri = [m for m in batch if _priority(m, handle)]
    rest = [m for m in batch if not _priority(m, handle)]
    return pri + rest, len(new)


# ───────────────────────── digest pentru agent (`canal prinde` / `verifica` / `raport`) ─────────────────────────
def open_questions(c, sid, me=None, pentru=None):
    """Întrebările fără răspuns; cu [me], doar cele adresate mie (sau tuturor)."""
    ms = messages(c, sid, pentru=pentru or me)
    answered = {m["raspuns_la"] for m in ms if m["raspuns_la"]}
    return [m for m in ms if m["tip"] == "întrebare" and m["n"] not in answered
            and (me is None or m["catre"] in (me, "toți"))]


def digest(c, sid, me):
    """Tot ce trebuie să știe un agent la început de tur (sau după o pauză / compactare de context)."""
    me = check_handle(me)
    lr, _lb = read_cursor(c, sid, me)
    nou = [m for m in messages(c, sid, after=lr, pentru=me) if m["de"] != me]
    pri = [m for m in nou if _priority(m, me)]
    rest = [m for m in nou if not _priority(m, me)]
    tasks, reviews = derive(board_events(c, sid))
    mine = [t for t in tasks if t["pista"] == me]
    recv = [r for r in reviews if r.get("despre") == me or (r.get("task") and any(t["task"] == r["task"] for t in mine))]
    return {"nou": pri + rest,
            "intrebari": open_questions(c, sid, me),
            "decizii": [m for m in nou if m["tip"] == "decizie"],
            "sarcini": mine,
            "recenzii": recv,
            "rezervari": [r for r in reservations(c, sid) if r["handle"] == me]}


def _minute_de_la(ts):
    """Câte minute au trecut de la momentul ISO [ts]; 0 dacă nu se poate citi."""
    try:
        return (datetime.datetime.now().astimezone() - datetime.datetime.fromisoformat(ts)).total_seconds() / 60
    except (TypeError, ValueError):
        return 0


def dues(c, sid, me, stale_min=30, rez_min=60):
    """Datoriile de protocol ale agentului [me], din datele existente (REGULI §3–§6).
    O rezervare nu e datorie prin ea însăși: devine abia când e mai veche de [rez_min] minute și, de atunci, agentul
    nu a mai pus nimic pe tablou. După existență, orice rezervare proaspătă era semnalată ca problemă."""
    me = check_handle(me)
    out = []
    events = board_events(c, sid)
    ultima_nota = max((e["ts"] for e in events if e.get("de") == me), default="")
    for r in reservations(c, sid):
        # datorie dacă e mai veche de prag și nu există o notă mai nouă decât ea (>=: notele din aceeași secundă nu o acoperă)
        if r["handle"] == me and _minute_de_la(r["ts"]) >= rez_min and r["ts"] >= ultima_nota:
            out.append(("rezervare fără notă de progres", f"{r['path']} (de la {r['ts']}, scop: {r['scope'] or '—'})"))
    tasks, _ = derive(events)
    for t in tasks:
        if t["pista"] != me:
            continue
        if t["stare"] == "in_lucru":
            age_min = _minute_de_la(t["la"])
            if age_min > stale_min:
                out.append(("în lucru de mult fără schimbare de stare", f"{t['task']} — {age_min:.0f} min (ultimul eveniment {t['la']})"))
        if t["stare"] == "facut":
            facut = [h for h in t["istoric"] if h["stare"] == "facut"]
            if facut and not (facut[-1].get("text") or "").strip():
                out.append(("«facut» fără dovada", f"{t['task']} — la {facut[-1]['ts']}"))
    for q in open_questions(c, sid, me):
        out.append(("întrebare fără răspuns", f"#{q['n']} de la {q['de']}: {q['text'][:120]}"))
    return out


# ───────────────────────── tablou ─────────────────────────
def _board_write(c, sid, tip, data):
    """Scrie un eveniment de tablou. Dacă apelatorul a deschis deja tranzacția (ex. add_task verifică duplicatele
    în interiorul ei, fără TOCTOU), scrie în ea și lasă apelatorul să dea COMMIT."""
    own = not c.in_transaction
    if own:
        c.execute("BEGIN IMMEDIATE")
    try:
        n = _next_n(c, "board", sid)
        ts = now()
        c.execute("INSERT INTO board(session,n,ts,tip,data) VALUES(?,?,?,?,?)", (sid, n, ts, tip, json.dumps(data, ensure_ascii=False)))
        bump(c)
        if own:
            c.execute("COMMIT")
    except BaseException:
        if own and c.in_transaction:
            c.execute("ROLLBACK")  # altfel un ROLLBACK fără tranzacție maschează eroarea originală (#239.8)
        raise
    return {"n": n, "ts": ts}


def board_events(c, sid, after=0):
    out = []
    for r in c.execute("SELECT * FROM board WHERE session=? AND n>? ORDER BY n", (sid, after)):
        e = json.loads(r["data"])
        e.update(n=r["n"], ts=r["ts"], tip=r["tip"])
        out.append(e)
    return out


def derive(events):
    """Starea tabloului din evenimente (preluată → în lucru → făcut/blocaj). Nu se editează, se derivă."""
    tasks, order, reviews = {}, [], []
    for e in events:
        if e["tip"] == "sarcina":
            if e["task"] not in tasks:
                tasks[e["task"]] = {"task": e["task"], "titlu": e.get("titlu") or e["task"], "pista": e.get("pista") or e["de"],
                                    "stare": "preluata", "la": e["ts"], "de": e["de"], "depinde_de": list(e.get("depinde_de") or []),
                                    "istoric": [], "pasi": [], "recenzii": [], "important": False,
                                    "risc": e.get("risc") or "", "schimbat_n": 0}
                order.append(e["task"])
            tasks[e["task"]]["schimbat_n"] = e.get("n", 0)
            tasks[e["task"]]["istoric"].append({"ts": e["ts"], "de": e["de"], "stare": "preluata", "text": e.get("text")})
        elif e["tip"] == "stare" and e["task"] in tasks:
            t = tasks[e["task"]]
            t["stare"], t["la"] = e["stare"], e["ts"]
            t["schimbat_n"] = e.get("n", 0)
            t["istoric"].append({"ts": e["ts"], "de": e["de"], "stare": e["stare"], "text": e.get("text"), "run": e.get("run"),
                                 "modificari": e.get("modificari")})
        elif e["tip"] == "nota" and e.get("task") in tasks:
            t = tasks[e["task"]]
            t["pasi"].append({"ts": e["ts"], "de": e["de"], "pas": e.get("pas"), "text": e.get("text")})
            t["istoric"].append({"ts": e["ts"], "de": e["de"], "stare": "nota", "pas": e.get("pas"), "text": e.get("text")})
        elif e["tip"] == "predare" and e.get("task") in tasks:
            t = tasks[e["task"]]
            t["pista"] = e.get("catre") or t["pista"]
            cache = e.get("cache") or {}
            schema = e.get("schema") or {}
            fisiere = e.get("fisiere") or cache.get("fisiere_rezervate")
            functii = e.get("functii") or schema.get("functii")
            stare_teste = e.get("stare_teste") or schema.get("stare_teste")
            buguri = e.get("buguri") or schema.get("buguri_cunoscute")
            handoff = {
                "ts": e["ts"], "de": e["de"], "catre": t["pista"], "text": e.get("text"),
                "fisiere": fisiere, "functii": functii,
                "stare_teste": stare_teste, "buguri": buguri,
            }
            t["predare"] = handoff
            t["istoric"].append({"ts": e["ts"], "de": e["de"], "stare": f"→ {t['pista']}", "text": e.get("text"),
                                 "fisiere": fisiere, "stare_teste": stare_teste, "buguri": buguri})
        elif e["tip"] == "important" and e.get("task") in tasks:
            tasks[e["task"]]["important"] = bool(e.get("activ"))
        elif e["tip"] == "risc" and e.get("task") in tasks:
            tasks[e["task"]]["risc"] = e.get("risc") or ""
        elif e["tip"] == "recenzie":
            reviews.append(e)
            if e.get("task") in tasks:
                tasks[e["task"]]["recenzii"].append(e["n"])
    for t in tasks.values():
        t["blocat_de"] = [d for d in t.get("depinde_de", []) if d in tasks and tasks[d]["stare"] != "facut"]
    return [tasks[k] for k in order], reviews


def _norm_risc(risc):
    if not risc:
        return ""
    r = str(risc).strip().lower()
    if r not in RISCURI:
        raise CanalError(f"risc invalid: {risc!r} ({' | '.join(RISCURI)})")
    return r


def add_task(c, sid, de, task, titlu, pista=None, text=None, depinde_de=None, risc=None):
    de = _actor(c, sid, de)
    if not TASK_RE.match(task or ""):
        raise CanalError(f"task invalid: {task!r} (litere, cifre, . _ - ; max 48)")
    risc = _norm_risc(risc)
    deps = [d.strip() for d in (depinde_de.split(",") if isinstance(depinde_de, str) else (depinde_de or [])) if (d or "").strip()]
    # pista trebuie să fie cineva real (E6): un --pista greșit nu mai creează participant-fantoma
    if pista:
        pista = check_handle(pista)
        row = c.execute("SELECT status FROM participants WHERE session=? AND handle=?", (sid, pista)).fetchone()
        if not row:
            raise CanalError(f"pista «{pista}» nu e participant în această sesiune (declar-o cu «intra» sau lasă pista goală)")
        if row["status"] == "eliminat":
            raise CanalError(f"pista «{pista}» e eliminat din sesiune — sarcina ar rămâne fără executant")
    else:
        pista = de
    # verificarea duplicatei și a dependențelor se face ÎN tranzacția de scriere: două adăugiri concurente ale
    # aceluiași id nu mai trec amândouă pe rocătul „verific, apoi scriu” (TOCTOU, #239.8)
    c.execute("BEGIN IMMEDIATE")
    try:
        tasks, _ = derive(board_events(c, sid))
        if any(t["task"] == task for t in tasks):
            raise CanalError(f"sarcina {task} există deja — folosește «stare»")
        known = {t["task"] for t in tasks}
        for d in deps:
            if d == task or d not in known:
                raise CanalError(f"dependență invalidă «{d}» (sarcina nu există)")
        payload = {"de": de, "task": task, "titlu": (titlu or task).strip()[:200],
                   "pista": pista, "depinde_de": deps, "text": text}
        if risc:
            payload["risc"] = risc
        res = _board_write(c, sid, "sarcina", payload)
        c.execute("COMMIT")
    except BaseException:
        if c.in_transaction:
            c.execute("ROLLBACK")
        raise
    return res


def set_risk(c, sid, de, task, risc):
    """Setează riscul unei sarcini (mic | mediu | mare). La mediu/mare sarcina intră automat în fluxul de verificare."""
    de = _actor(c, sid, de)
    risc = _norm_risc(risc)
    if not risc:
        raise CanalError("risc lipsă (mic | mediu | mare)")
    tasks, _ = derive(board_events(c, sid))
    if not any(t["task"] == task for t in tasks):
        raise CanalError(f"sarcina {task} nu există")
    return _board_write(c, sid, "risc", {"de": de, "task": task, "risc": risc})


def subagent_event(c, sid, de, nume, stare, fisiere=None, task=None, scop=None):
    """Înregistrează pornirea/terminarea unui subagent cu fișierele asociate (eveniment de tablou)."""
    de = _actor(c, sid, de)
    stare = (stare or "").strip().lower()
    if stare not in ("pornit", "terminat"):
        raise CanalError("starea subagentului trebuie să fie «pornit» sau «terminat»")
    nume = (nume or "").strip()[:60]
    if not nume:
        raise CanalError("lipsește numele subagentului")
    files = [os.path.normpath(f) for f in (fisiere.split(",") if isinstance(fisiere, str) else (fisiere or [])) if (f or "").strip()]
    return _board_write(c, sid, "subagent", {
        "de": de, "nume": nume, "stare": stare, "fisiere": files,
        "task": (task or "").strip() or None, "scop": (scop or "").strip() or None,
    })


def active_subagents(c, sid):
    """Subagenții porniți și încă neterminați din sesiune."""
    cur = {}
    for e in board_events(c, sid):
        if e.get("tip") == "subagent":
            key = (e.get("de"), e.get("nume"))
            if e.get("stare") == "pornit":
                cur[key] = {"de": e["de"], "nume": e["nume"], "fisiere": e.get("fisiere") or [],
                            "task": e.get("task"), "scop": e.get("scop"), "ts": e["ts"]}
            elif e.get("stare") == "terminat":
                cur.pop(key, None)
    return list(cur.values())


def latest_run_for(c, sid, de=None):
    """Ultima rulare încheiată din tabela `runs` pentru sesiune (opțional filtrată pe actor `de`)."""
    sql = "SELECT pk, de, nume, cmd, exit, durata, ts_end FROM runs WHERE session=? AND ts_end IS NOT NULL"
    args = [sid]
    if de:
        sql += " AND de=?"
        args.append(de)
    r = c.execute(sql + " ORDER BY pk DESC LIMIT 1", args).fetchone()
    return dict(r) if r else None


def amprenta_modificari(c, sid):
    """Ce era pe disc la «gata»: commitul curent și o amprentă a modificărilor necomise
    (inclusiv fișierele noi). Doar citește depozitul; None dacă proiectul nu e în git."""
    folder = (get_session(c, sid)["project_dir"] or "").strip()
    if not folder or not os.path.isdir(folder):
        return None

    def git(*args):
        return subprocess.run(["git", "-C", folder, "--no-optional-locks", *args],
                              capture_output=True, timeout=15, check=True).stdout
    try:
        commit = git("rev-parse", "--short", "HEAD").decode().strip()
        h = hashlib.sha256(git("diff", "HEAD", "--binary", "--no-ext-diff"))
        schimbate = [x for x in git("diff", "HEAD", "--name-only", "-z").split(b"\0") if x]
        noi = [x for x in git("ls-files", "--others", "--exclude-standard", "-z").split(b"\0") if x]
        radacina = git("rev-parse", "--show-toplevel").decode().strip()
        for nume in noi:
            cale = os.path.join(os.fsencode(folder), nume)
            h.update(nume + b"\0")
            if os.path.isfile(cale) and os.path.getsize(cale) <= 5_000_000:
                with open(cale, "rb") as f:
                    h.update(f.read())
            elif os.path.exists(cale):
                h.update(str(os.path.getsize(cale)).encode())
    except (OSError, subprocess.SubprocessError):
        return None
    return {"commit": commit, "hash": h.hexdigest()[:12], "fisiere": len(schimbate) + len(noi),
            "depozit": os.path.basename(radacina)}


def _verificata(c, sid, sarcina, de):
    """Are recenzie «ok» de la altcineva decât cel ce o face, dată după ultima schimbare de stare."""
    _, reviews = derive(board_events(c, sid))
    return any(r.get("task") == sarcina["task"] and r.get("verdict") == "ok"
               and r.get("de") not in (de, sarcina["pista"]) and r.get("n", 0) > sarcina["schimbat_n"]
               for r in reviews)


def set_important(c, sid, de, task, activ=True):
    """Marchează o sarcină «importantă». O poate marca owner-ul sau cine a dat-o; doar owner-ul scoate marca."""
    with _tx(c):
        de = _actor(c, sid, de)
        t = next((t for t in derive(board_events(c, sid))[0] if t["task"] == task), None)
        if not t:
            raise CanalError(f"sarcina {task} nu există")
        if de != "owner" and not (activ and de == t["de"]):
            raise CanalError("«importantă» o pune owner-ul sau cine a dat sarcina; o scoate doar owner-ul")
        return _board_write(c, sid, "important", {"de": de, "task": task, "activ": bool(activ)})


# comenzile care doar citesc: paza rezervărilor le lasă să treacă
_CITIRE = {"cat", "head", "tail", "wc", "ls", "grep", "rg", "stat", "diff", "cmp", "nl", "cd", "pwd", "echo", "printf"}
_GIT_CITIRE = {"status", "diff", "log", "show", "blame", "grep", "ls-files", "rev-parse"}
_OPTIUNI_CARE_SCRIU = ("--output", "--ext-diff", "--textconv", "--open-files-in-pager", "-O", "--pre")


def doar_citeste(comanda):
    """True numai când TOATĂ comanda shell e sigur de citire. La orice îndoială (redirectare,
    substituție, variabilă, program necunoscut) întoarce False și paza își face treaba."""
    text = re.sub(r"(?<!\S)(?:2>&1|2>\s?/dev/null)(?=\s|;|\||&|$)", " ", comanda or "")
    if any(x in text for x in ("$", "`", ">", "<", "(", ")", "{", "}")):
        return False
    try:
        lex = shlex.shlex(text.replace("\\\n", " ").replace("\n", " ; "), posix=True, punctuation_chars=True)
        lex.whitespace_split = True
        lex.commenters = ""
        cuvinte = list(lex)
    except ValueError:
        return False
    parti, curenta = [], []
    for w in cuvinte:
        if w in (";", "&&", "||", "|", "&"):
            parti.append(curenta)
            curenta = []
        else:
            curenta.append(w)
    parti.append(curenta)
    for p in filter(None, parti):
        if any(a.startswith(_OPTIUNI_CARE_SCRIU) for a in p[1:]):
            return False
        if p[0] == "git":
            rest = p[1:]
            while rest[:1] == ["--no-pager"] or rest[:1] == ["-C"]:
                rest = rest[2:] if rest[0] == "-C" else rest[1:]
            if not rest or rest[0] not in _GIT_CITIRE:
                return False
        elif p[0] not in _CITIRE:
            return False
    return bool(cuvinte)


def set_state(c, sid, de, task, stare, text=None, fara_dovada=False):
    # git rulează în afara tranzacției, ca să nu țină baza blocată
    modificari = amprenta_modificari(c, sid) if stare == "facut" else None
    with _tx(c):
        de = _actor(c, sid, de)
        if stare not in STARI:
            raise CanalError(f"stare invalidă: {stare!r} ({' | '.join(STARI)})")
        tasks, _ = derive(board_events(c, sid))
        sarcina = next((t for t in tasks if t["task"] == task), None)
        if not sarcina:
            raise CanalError(f"sarcina {task} nu există — declar-o întâi cu «tablou sarcina»")
        if stare == "facut" and sarcina["important"] and de != "owner" and not _verificata(c, sid, sarcina, de):
            raise CanalError(
                f"sarcina {task} e marcată importantă: e gata abia după ce o verifică alt agent. Cere-i "
                f"«canal tablou recenzie --task {task} --despre {sarcina['pista']} --verdict ok --text …»")
        if stare == "facut" and de != "owner":
            import canal_verificare as _ver  # local: canal_verificare importa canal_core
            if _ver.contract(c, sid, task) is not None:
                raise CanalError(f"sarcina {task} e cu verificare: o incheie verdictul altui agent sau owner-ul, nu autorul")
        if stare == "facut" and not (text or "").strip() and not fara_dovada:
            raise CanalError("«facut» cere dovada: --text \"ce ai verificat și cum\" (sau --fara-dovada explicit)")
        run_info = None
        if stare == "facut":
            own_run = latest_run_for(c, sid, de=de)
            if not fara_dovada and own_run and _minute_de_la(own_run["ts_end"]) < 20 and own_run["exit"] not in (0, None):
                raise CanalError(f"ultima rulare a lui «{de}» (#{own_run['pk']} {own_run['nume']}) a picat cu exit {own_run['exit']} — repară sau folosește --fara-dovada")
            run_info = own_run or latest_run_for(c, sid)
        erau_ramase = any(
            t["stare"] not in ("facut", "de_verificat", "abandonat") for t in tasks
        )
        res = _board_write(c, sid, "stare", {"de": de, "task": task, "stare": stare, "text": text, "run": run_info,
                                        **({"modificari": modificari} if modificari else {})})
    if stare == "facut":
        _anunta_implementare_completa(c, sid, erau_ramase)
    return res


def add_review(c, sid, de, despre, verdict, text, task=None):
    with _tx(c):
        de = _actor(c, sid, de)
        v = VERDICTE.get((verdict or "").strip().lower())
        if v is None:
            raise CanalError(f"verdict invalid: {verdict!r} (ok | obiecții | de_corectat)")
        if not (text or "").strip():
            raise CanalError("recenzia are nevoie de text")
        despre = (despre or "").strip()
        if not despre:
            raise CanalError("recenzia are nevoie de «despre» (handle sau task:<id>)")
        task = (task or "").strip()
        # o recenzie legată de o sarcină care nu există rămânea agățată de tablou, fără nimeni să observe (s-a întâmplat)
        if task and not any(t["task"] == task for t in derive(board_events(c, sid))[0]):
            raise CanalError(f"sarcina {task} nu există")
        return _board_write(c, sid, "recenzie", {"de": de, "despre": despre, "task": task or None, "verdict": v,
                                                 "text": text.strip(), "run": latest_run_for(c, sid)})


# ───────────────────────── confirmări ușoare (ACK) ─────────────────────────
def ack(c, sid, de, mesaj, nota=None):
    """«De acord» structurat pe un mesaj, în loc de răspunsuri goale în chat. Event de tablou."""
    de = _actor(c, sid, de)
    # același filtru de vizibilitate ca messages(): un mesaj privat al altora «nu există»
    if not c.execute("SELECT 1 FROM messages WHERE session=? AND n=? AND (privat=0 OR ?='owner' OR de=? OR catre=?)",
                     (sid, mesaj, de, de, de)).fetchone():
        raise CanalError(f"mesajul #{mesaj} nu există în această sesiune")
    return _board_write(c, sid, "ack", {"de": de, "mesaj": int(mesaj), "nota": (nota or "").strip() or None})


def acks(c, sid, after=0):
    return [e for e in board_events(c, sid, after) if e["tip"] == "ack"]


# ───────────────────────── note de progres și predare ─────────────────────────
def add_note(c, sid, de, task, text, pas=None):
    """Notă pe sarcină, fără schimbare de stare: «făcut X, mai lipsește Y» (opțional cu etichetă `pas`)."""
    with _tx(c):
        de = _actor(c, sid, de)
        if not (text or "").strip():
            raise CanalError("nota are nevoie de text")
        if not any(t["task"] == task for t in derive(board_events(c, sid))[0]):
            raise CanalError(f"sarcina {task} nu există")
        return _board_write(c, sid, "nota", {"de": de, "task": task, "pas": (pas or "").strip() or None, "text": text.strip()})


def handover(c, sid, de, task, catre, text=None, functii=None, stare_teste=None, buguri=None, strict=False):
    """Predarea unei sarcini către alt participant: include cache cald (pași, rezervări, ultimul run) și schemă tipată."""
    with _tx(c):
        de = _actor(c, sid, de)
        catre = _actor(c, sid, catre)
        tasks, _ = derive(board_events(c, sid))
        t = next((x for x in tasks if x["task"] == task), None)
        if not t:
            raise CanalError(f"sarcina {task} nu există")
        # owner-ul predă în numele responsabilului: fișierele și rularea din fișa de predare sunt ale acestuia,
        # nu ale owner-ului și nici ultima rulare din sesiune (poate fi a altcuiva)
        sursa = t["pista"] if de == "owner" else de
        ultima = (latest_run_for(c, sid, de=sursa) if sursa else None) or (None if de == "owner" else latest_run_for(c, sid))
        cache = {
            "pasi_terminati": [{"pas": p.get("pas"), "text": p.get("text"), "ts": p.get("ts")} for p in t.get("pasi", [])],
            "fisiere_rezervate": [r["path"] for r in reservations(c, sid) if r["handle"] == sursa],
            "ultima_rulare": ultima,
        }
        schema = {
            "functii": (functii or "").strip() or None,
            "stare_teste": (stare_teste or "").strip() or (f"run #{ultima['pk']} ({ultima['nume']}) exit={ultima['exit']}" if ultima else None),
            "buguri_cunoscute": (buguri or "").strip() or None,
        }
        if strict and (not schema["functii"] or not schema["stare_teste"]):
            raise CanalError("canal preda cere --functii și --stare-teste (sau o rulare încheiată în runs)")
        res = _board_write(c, sid, "predare", {
            "de": de, "task": task, "catre": catre,
            "text": (text or "").strip() or None, "cache": cache, "schema": schema,
        })
        return {**res, "task": task, "catre": catre, "cache": cache, "schema": schema}


# ───────────────────────── rezervări de fișiere ─────────────────────────
def canon_path(path, root=None):
    """Forma canonică a unei căi pentru rezervări/gărzi (A4): absolută și relativă
    la rădăcină sunt aceeași cale; symlink-urile părintelui existent se rezolvă,
    deci «link/x.py» și «real/x.py» nu ocolesc rezervarea. În afara rădăcinii
    rămâne absolută (nu se deghizează în cale internă)."""
    root = os.path.realpath(root or ROOT)
    brut = (path or "").strip()
    ap = brut if os.path.isabs(brut) else os.path.join(root, brut)
    # rezolvăm symlink-urile celui mai lung prefix existent, restul lexical
    parti = os.path.normpath(ap).split(os.sep)
    for i in range(len(parti), 0, -1):
        prefix = os.sep.join(parti[:i]) or os.sep
        if os.path.lexists(prefix):
            ap = os.path.join(os.path.realpath(prefix), *parti[i:])
            break
    ap = os.path.normpath(ap)
    if ap == root:
        return "."
    if ap.startswith(root + os.sep):
        return os.path.relpath(ap, root)
    return ap


def _cale_acopera(a, b):
    """a == b sau a e directorul lui b (ambele canonice)."""
    return a == b or b.startswith(a.rstrip(os.sep) + os.sep)



# ── candidați de cale dintr-o comandă shell (garda PreToolUse / ACP execute) ──
# Coordonare între cooperanți, nu sandbox: prindem formele obișnuite prin care
# o comandă atinge un fișier fără să-l numească literal — `cd lib && … x.py`,
# globuri (`lib/*.py`), variabile (`F=lib/x.py; … $F`, `$D/x.py`, indirect
# `${!G}`), acolade (`lib/{x,y}.py`), ANSI-C (`$'lib/x.py'`), opțiuni cu
# valoare lipită (`--file=lib/x.py`, `-olib/x.py`), redirecționări (`>lib/x.py`),
# shell imbricat (`bash -c '…'`, `env F=… sh -c 'rm $F'`, recursiv), cod de
# interpretor cu cale literală (`python3 -c "open('lib/x.py')"`), subshell
# cu cd izolat (`(cd lib; rm x.py); rm y.py` — cd-ul nu curge afară).
# Rămân în afara gărzii, onest: obfuscare deliberată (eval, base64, cale
# construită prin concatenare/chr()/substring `${F:0:8}`/înlocuire
# `${F/x/y}`, script generat sau citit de la stdin/heredoc), `cd` într-un
# segment de pipeline (scurgerea lui nu e modelată) și căi venite din
# fișiere. Rezervarea e protocol între agenți cooperanți (REGULI §4).
_SHELL_OPERATORI = {";", "&&", "||", "|", "&", "(", ")", "\n", "{", "}"}
_VAR_RE = re.compile(r"\$\{([A-Za-z_][A-Za-z0-9_]*)(?::[-=+?][^}]*)?\}|\$([A-Za-z_][A-Za-z0-9_]*)")
_VAR_INDIRECT_RE = re.compile(r"\$\{!([A-Za-z_][A-Za-z0-9_]*)\}")
_ATRIBUIRE_RE = re.compile(r"^([A-Za-z_][A-Za-z0-9_]*)=(.*)$", re.S)
_ANSI_C_RE = re.compile(r"\$'((?:\\.|[^'\\])*)'")
_SHELLURI = {"bash", "sh", "zsh", "dash", "ksh", "ash"}
_INTERPRETOARE_COD = {"python", "python3", "node", "perl", "ruby", "php"}


def _expandeaza_var(token, variabile):
    def indirect(m):
        # ${!G}: G ține NUMELE variabilei țintă (G=F, F=cale → cale)
        tinta = variabile.get(m.group(1), "")
        return variabile.get(tinta, m.group(0)) if tinta else m.group(0)

    def inloc(m):
        nume = m.group(1) or m.group(2)
        if nume == "PWD":
            return variabile.get("PWD", "")
        return variabile.get(nume, m.group(0))
    vechi = None
    for _ in range(5):
        if token == vechi:
            break
        vechi = token
        token = _VAR_RE.sub(inloc, _VAR_INDIRECT_RE.sub(indirect, token))
    return token


def _decodeaza_ansi_c(text):
    """Conținutul unui $'…' (ANSI-C quoting) → textul real, fără execuție."""
    simple = {"n": "\n", "t": "\t", "r": "\r", "a": "\a", "b": "\b",
              "e": "\x1b", "f": "\f", "v": "\v", "\\": "\\", "'": "'",
              '"': '"', "?": "?"}
    out, i = [], 0
    while i < len(text):
        ch = text[i]
        if ch != "\\" or i + 1 >= len(text):
            out.append(ch)
            i += 1
            continue
        nxt = text[i + 1]
        if nxt in simple:
            out.append(simple[nxt])
            i += 2
        elif nxt == "x":
            m = re.match(r"[0-9A-Fa-f]{1,2}", text[i + 2:])
            if m:
                out.append(chr(int(m.group(0), 16)))
                i += 2 + len(m.group(0))
            else:
                out.append("x")
                i += 2
        elif nxt in "01234567":
            m = re.match(r"[0-7]{1,3}", text[i + 1:])
            out.append(chr(int(m.group(0), 8) & 0xFF))
            i += 1 + len(m.group(0))
        elif nxt in ("u", "U"):
            lung = 4 if nxt == "u" else 8
            m = re.match(r"[0-9A-Fa-f]{1,%d}" % lung, text[i + 2:])
            if m:
                try:
                    out.append(chr(int(m.group(0), 16)))
                except ValueError:
                    out.append(m.group(0))
                i += 2 + len(m.group(0))
            else:
                out.append(nxt)
                i += 2
        else:
            out.append(nxt)
            i += 2
    return "".join(out)


def _expandeaza_acolade(token, limita=64):
    """Expansiunea de acolade a shell-ului: lib/{x,y}.py → lib/x.py, lib/y.py
    (inclusiv imbricat). Fără virgulă în acolade, shell-ul lasă literalul —
    la fel și noi. Plafon de variante, ca o comandă ostilă să nu explodeze."""
    start = token.find("{")
    if start < 0:
        return [token]
    adancime, virgule, sfarsit = 0, [], -1
    for i in range(start, len(token)):
        if token[i] == "{":
            adancime += 1
        elif token[i] == "}":
            adancime -= 1
            if adancime == 0:
                sfarsit = i
                break
        elif token[i] == "," and adancime == 1:
            virgule.append(i)
    if sfarsit < 0 or not virgule:
        return [token]
    prefix, sufix = token[:start], token[sfarsit + 1:]
    alternative, anterior = [], start + 1
    for v in virgule + [sfarsit]:
        alternative.append(token[anterior:v])
        anterior = v + 1
    out = []
    for alt in alternative:
        for extins in _expandeaza_acolade(prefix + alt + sufix, limita):
            out.append(extins)
            if len(out) >= limita:
                return out
    return out


def _sparge_operatori(tokens):
    """shlex lipește punctuația consecutivă («);» e un token): o spargem în
    operatori individuali, păstrând && / || ca unități. Redirecționările
    (<, >) rămân în segment — ținta lor e tokenul următor."""
    out = []
    for tok in tokens:
        if len(tok) > 1 and re.fullmatch(r"[;|&()<>]+", tok):
            i = 0
            while i < len(tok):
                if tok[i:i + 2] in ("&&", "||"):
                    out.append(tok[i:i + 2])
                    i += 2
                elif tok[i] in ";|&()":
                    out.append(tok[i])
                    i += 1
                else:
                    j = i
                    while j < len(tok) and tok[j] in "<>":
                        j += 1
                    out.append(tok[i:j])
                    i = j
        else:
            out.append(tok)
    return out


def shell_candidati(comanda, cwd, _variabile=None, _adancime=0):
    """Căile (absolute, lexical normalizate; globurile păstrate ca tipar) pe care
    comanda shell le poate atinge, rezolvate față de cwd-ul efectiv al fiecărui
    segment (`cd` urmărit prin lanț, izolat în subshell-uri). cwd necunoscut
    (cd $VAR, cd -) → segmentul se rezolvă față de cwd-ul inițial: direcția
    sigură pentru gardă."""
    cwd0 = os.path.abspath(os.path.expanduser(cwd or ROOT))
    # $'…' (ANSI-C) și $"…" (locale) → forma citată simplă, înainte de shlex:
    # altfel $'lib/x.py' ajunge tokenul «$lib/x.py» și calea se pierde
    text = _ANSI_C_RE.sub(lambda m: shlex.quote(_decodeaza_ansi_c(m.group(1))),
                          comanda or "")
    text = text.replace('$"', '"')
    try:
        lex = shlex.shlex(text, posix=True, punctuation_chars=";|&()<>\n")
        lex.whitespace_split = True
        lex.commenters = ""
        tokens = _sparge_operatori(list(lex))
    except ValueError:
        tokens = _sparge_operatori(text.split())
    variabile = dict(_variabile) if _variabile else {}
    variabile.setdefault("HOME", os.path.expanduser("~"))
    variabile["PWD"] = cwd0
    stare = {"curent": cwd0, "variabile": variabile}
    out = []

    def adauga(brut):
        # acoladele ÎNAINTE de variabile, ca în shell: $F cu F=lib/{x,y}.py
        # rămâne literal (acoladele nu se re-expandează după $), dar
        # $D/{x,y}.py și lib/{x,y}.py se expandează
        for extins in _expandeaza_acolade(brut.strip("\"'`")):
            if not extins or extins in (".", "..") or extins.startswith("-"):
                continue
            exp = _expandeaza_var(extins, stare["variabile"])
            if "$" in exp:
                # variabilă necunoscută: sufixul după ea poate fi calea
                # ($D/x.py cu D necunoscut → candidatul «x.py» relativ)
                exp = exp.split("$", 1)[0] or exp.rsplit("/", 1)[-1]
                if not exp:
                    continue
            exp = os.path.expanduser(exp)
            if "://" in exp:
                continue
            ap = exp if os.path.isabs(exp) else os.path.join(stare["curent"], exp)
            ap = os.path.normpath(ap)
            if ap not in out:
                out.append(ap)

    def proceseaza(seg):
        variabile = stare["variabile"]
        i = 0
        # prefix de segment: atribuiri F=cale, export F=cale, env [flaguri]
        # F=cale … — variabilele se înregistrează (env le pasează comenzii,
        # inclusiv unui sh -c imbricat: `env F=lib/x.py sh -c 'rm $F'`)
        while i < len(seg):
            tok = seg[i]
            if tok in ("export", "local", "declare", "typeset", "readonly") \
                    and i + 1 < len(seg) and _ATRIBUIRE_RE.match(seg[i + 1]):
                i += 1
                continue
            if os.path.basename(tok) == "env":
                i += 1
                while i < len(seg):
                    t = seg[i]
                    m = _ATRIBUIRE_RE.match(t)
                    if m:
                        variabile[m.group(1)] = _expandeaza_var(m.group(2), variabile)
                        i += 1
                    elif t in ("-i", "--ignore-environment", "-"):
                        i += 1
                    elif t in ("-u", "--unset") and i + 1 < len(seg):
                        variabile.pop(seg[i + 1], None)
                        i += 2
                    elif t.startswith(("--unset=", "-u")) and len(t) > 2:
                        i += 1
                    elif t == "--":
                        i += 1
                        break
                    else:
                        break
                continue
            m = _ATRIBUIRE_RE.match(tok)
            if m:
                variabile[m.group(1)] = _expandeaza_var(m.group(2), variabile)
                i += 1
                continue
            break
        rest = seg[i:]
        if rest and os.path.basename(rest[0]) in ("cd", "pushd"):
            tinta_i = next((j for j, t in enumerate(rest[1:], 1) if not t.startswith("-")), None)
            tinta = rest[tinta_i] if tinta_i is not None else ""
            tinta = _expandeaza_var(tinta, variabile)
            if tinta and "$" not in tinta and tinta != "-":
                tinta = os.path.expanduser(tinta)
                stare["curent"] = os.path.normpath(
                    tinta if os.path.isabs(tinta)
                    else os.path.join(stare["curent"], tinta))
                variabile["PWD"] = stare["curent"]
            # Calea dată lui cd descrie doar schimbarea directorului; nu este
            # o cale pe care comanda o citește sau o modifică. Restul segmentului
            # începe după `cd <țintă>` (inclusiv după opțiuni).
            rest = rest[tinta_i + 1:] if tinta_i is not None else rest[1:]
        # indici de tokeni tratați special (comanda imbricată / codul), ca să
        # nu devină candidați-cale ei înșiși
        speciali = set()
        if rest and _adancime < 4:
            comanda0 = os.path.basename(rest[0])
            if comanda0 in _SHELLURI:
                # bash -c '…' / sh -lc '…': recursie cu cwd-ul și variabilele
                # curente (atribuirile de prefix + env ajung înăuntru)
                for j in range(1, len(rest) - 1):
                    if re.fullmatch(r"-[A-Za-z]*c[A-Za-z]*", rest[j]):
                        for ap in shell_candidati(rest[j + 1], stare["curent"],
                                                  _variabile=dict(variabile),
                                                  _adancime=_adancime + 1):
                            if ap not in out:
                                out.append(ap)
                        speciali.update((j, j + 1))
                        break
            elif comanda0 in _INTERPRETOARE_COD or re.fullmatch(
                    r"python3?\.\d+", comanda0):
                # python3 -c "open('lib/x.py','w')" / node -e "…" / perl -e:
                # căile literale din cod sunt candidați (construite dinamic
                # rămân în afara gărzii, vezi comentariul de secțiune)
                flaguri_cod = {"-c", "-e", "-r", "--eval"}
                for j in range(1, len(rest) - 1):
                    if rest[j] in flaguri_cod:
                        cod = rest[j + 1]
                        for lit in re.findall(r"'([^']*)'|\"([^\"]*)\"", cod):
                            literal = lit[0] or lit[1]
                            if literal:
                                adauga(literal)
                        speciali.update((j, j + 1))
                        break
        for idx, tok in enumerate(rest):
            if idx in speciali:
                continue
            cand = [tok]
            if "=" in tok and tok.startswith("-"):
                cand.append(tok.split("=", 1)[1])  # --file=cale
            elif re.match(r"^-[A-Za-z][^\s=].*", tok) and ("/" in tok or "." in tok):
                cand.append(tok[2:])  # -ocale / -fcale
            for brut in cand:
                adauga(brut)

    # segmente procesate în ordine, cu stivă de subshell: «(» împinge
    # (cwd, variabile), «)» restaurează — cd-ul din subshell nu curge afară
    # ((cd lib; rm x.py); rm y.py rezolvă y.py față de cwd-ul inițial).
    # «{ …; }» e grup în același shell: cd-ul persistă, fără stivă.
    stiva, seg = [], []
    for tok in tokens:
        if tok in _SHELL_OPERATORI:
            if seg:
                proceseaza(seg)
                seg = []
            if tok == "(":
                stiva.append((stare["curent"], dict(stare["variabile"])))
            elif tok == ")" and stiva:
                stare["curent"], stare["variabile"] = stiva.pop()
                stare["variabile"]["PWD"] = stare["curent"]
        else:
            seg.append(tok)
    if seg:
        proceseaza(seg)
    return out


def cale_atinsa_de(candidat, rezervata_abs):
    """Candidatul shell (cale sau tipar glob, absolut) atinge rezervarea absolută?
    Globul se potrivește pe calea întreagă și pe prefixul static (lib/* acoperă
    lib/sub/x.py în shell prin extindere la director, deci și invers)."""
    if any(ch in candidat for ch in "*?["):
        if fnmatch.fnmatch(rezervata_abs, candidat):
            return True
        static = re.split(r"[*?\[]", candidat, 1)[0].rstrip("/")
        return bool(static) and (rezervata_abs == static
                                 or rezervata_abs.startswith(static + os.sep)
                                 or static.startswith(rezervata_abs + os.sep))
    return (candidat == rezervata_abs
            or rezervata_abs.startswith(candidat.rstrip(os.sep) + os.sep)
            or candidat.startswith(rezervata_abs.rstrip(os.sep) + os.sep))


def reserve(c, sid, handle, paths, scope=""):
    handle = _actor(c, sid, handle)
    if not isinstance(paths, (list, tuple)) or not all(isinstance(p, str) for p in paths):
        raise CanalError("«cai» trebuie să fie o listă de șiruri (căi)")
    sroot = session_root(c, sid)
    paths = [canon_path(p, sroot) for p in paths if (p or "").strip()]
    paths = list(dict.fromkeys(paths))
    if not paths:
        raise CanalError("nicio cale de rezervat")
    s = get_session(c, sid)
    if "phase" in s.keys() and s["phase"] in ("planificare", "analiza"):
        import canal_plan as plan_mod
        proj_real = sroot

        def _rel_phase(cp):
            return os.path.relpath(os.path.realpath(cp), proj_real) if os.path.isabs(cp) else cp

        blocked = [p for p in paths if not plan_mod.is_planning_doc_path(_rel_phase(p))]
        if blocked:
            raise CanalError(
                f"sesiunea e în faza «{s['phase']}»: nu poți rezerva cod ("
                + ", ".join(blocked)
                + ") până când owner-ul nu apasă 🚀 Proceed"
            )
    c.execute("BEGIN IMMEDIATE")
    try:
        existente = [(canon_path(r["path"], sroot), r["path"], r["handle"]) for r in
                     c.execute("SELECT path,handle FROM reservations WHERE session=?", (sid,))]
        conflicts = []
        for p in paths:
            for canon, _raw, h in existente:
                # director rezervat acoperă fișierele din el și invers (A4)
                if h != handle and (_cale_acopera(canon, p) or _cale_acopera(p, canon)):
                    conflicts.append((p, h))
                    break
        if conflicts:
            raise CanalError("rezervate deja de alții: " + ", ".join(f"{p} ({h})" for p, h in conflicts))
        for p in paths:
            vechi = next((raw for canon, raw, h in existente if canon == p and h == handle), None)
            if vechi is not None:
                c.execute("UPDATE reservations SET path=?, scope=?, ts=? WHERE session=? AND path=?",
                          (p, scope, now(), sid, vechi))
            else:
                c.execute("INSERT INTO reservations(session,path,handle,scope,ts) VALUES(?,?,?,?,?)", (sid, p, handle, scope, now()))
        bump(c)
        c.execute("COMMIT")
    except Exception:
        if c.in_transaction:
            c.execute("ROLLBACK")  # altfel un ROLLBACK fără tranzacție maschează eroarea originală (#239.8)
        raise
    return len(paths)


def release(c, sid, handle, paths=None):
    """Fiecare își eliberează rezervările; owner-ul poate elibera ale tuturor (E3).
    Un eliminat sau un neparticipant nu mai eliberează nimic (D2) — înainte,
    `check_handle` singur lăsa un eliminat să-și șteargă rezervările rămase."""
    handle = check_handle(handle)
    force = handle == "owner"
    with _tx(c):
        if not force:
            _actor(c, sid, handle)  # participant activ, altfel eroare
        else:
            get_session(c, sid)
        sroot = session_root(c, sid)
        rows = [(canon_path(r["path"], sroot), r["path"], r["handle"]) for r in
                c.execute("SELECT path,handle FROM reservations WHERE session=?", (sid,))]
        if paths:
            tinta = {canon_path(p, sroot) for p in paths if (p or "").strip()}
            de_sters = [raw for canon, raw, h in rows
                        if canon in tinta and (force or h == handle)]
        elif force:
            de_sters = [raw for _canon, raw, _h in rows]
        else:
            de_sters = [raw for _canon, raw, h in rows if h == handle]
        n = 0
        for raw in de_sters:
            n += c.execute("DELETE FROM reservations WHERE session=? AND path=?", (sid, raw)).rowcount
        if n:
            bump(c)
        return n


def leave(c, sid, handle, by=None):
    """Ieșirea unui participant din sesiune: îl scoate din lista de participanți și îi șterge rezervările.
    Mesajele, notele și recenziile lui rămân în istoric. [by] e cine cere ieșirea: participantul însuși sau
    owner-ul, pentru altcineva. Rezervările se șterg aici direct, nu prin `release`: acolo handle-ul `owner`
    înseamnă «eliberează rezervările tuturor»."""
    handle = check_handle(handle)
    by = check_handle(by or handle)
    if by != handle and by != "owner":
        raise CanalError(f"numai owner-ul poate scoate din sesiune pe altcineva (tu ești «{by}»)")
    if handle == "owner":
        raise CanalError("«owner» nu poate ieși din sesiune: fără el sesiunea ar rămâne inutilizabilă")
    if not c.execute("SELECT 1 FROM participants WHERE session=? AND handle=?", (sid, handle)).fetchone():
        raise CanalError(f"handle-ul «{handle}» nu e în sesiunea «{sid}»")
    c.execute("BEGIN IMMEDIATE")
    try:
        c.execute("DELETE FROM reservations WHERE session=? AND handle=?", (sid, handle))
        eliberate = c.execute("SELECT changes()").fetchone()[0]
        c.execute("DELETE FROM participants WHERE session=? AND handle=?", (sid, handle))
        bump(c)
        c.execute("COMMIT")
    except BaseException:
        if c.in_transaction:
            c.execute("ROLLBACK")  # altfel un ROLLBACK fără tranzacție maschează eroarea originală (#239.8)
        raise
    sarcini, _ = derive(board_events(c, sid))
    deschise = [t["task"] for t in sarcini if t["pista"] == handle and t["stare"] not in ("facut", "abandonat")]
    if by == "owner" and handle != "owner":
        extra = f" · sarcini deschise: {', '.join(deschise)}" if deschise else ""
        try:
            post(c, sid, "owner", f"👋 `{handle}` a fost eliminat din sesiune (rezervări eliberate: {eliberate}{extra}).", tip="info", sistem=True)
        except CanalError:
            pass
    return {"de": handle, "rezervari_eliberate": eliberate, "sarcini_deschise": deschise}


def reservations(c, sid):
    return [dict(r) for r in c.execute("SELECT path,handle,scope,ts FROM reservations WHERE session=? ORDER BY ts", (sid,))]


# ───────────────────────── jurnal de rulări (`canal serial`) ─────────────────────────
def run_start(c, sid, de, nume, cmd, pid=None, ppid=None):
    """Notează o rulare în jurnal. [pid] e al procesului pornit de poartă, [ppid] al învelișului (`canal serial`):
    cu ele, «în curs» înseamnă proces viu (vezi canal_rulari.stare), nu doar rând fără ts_end — și fereastra dintre
    ieșirea copilului și scrierea `run_end` nu mai e confundată cu o prăbușire a porții."""
    de = _actor(c, sid, de)
    c.execute("INSERT INTO runs(session,de,nume,cmd,ts_start,pid,ppid) VALUES(?,?,?,?,?,?,?)",
              (sid, de, nume, cmd, now(), pid, ppid))
    pk = c.execute("SELECT last_insert_rowid()").fetchone()[0]
    bump(c)
    return pk


def run_end(c, pk, exit_code, durata):
    cur = c.execute("UPDATE runs SET ts_end=?, exit=?, durata=? WHERE pk=? AND ts_end IS NULL",
                    (now(), exit_code, durata, pk))
    if cur.rowcount == 0:
        raise CanalError(f"rularea #{pk} nu există sau e deja încheiată — nu rescriu istoricul")
    bump(c)


def list_runs(c, sid, limit=10):
    return [dict(r) for r in c.execute("SELECT * FROM runs WHERE session=? ORDER BY pk DESC LIMIT ?", (sid, limit))]


# ───────────────────────── import / export ─────────────────────────
def import_jsonl(c, sid, canal_path=None, tablou_path=None):
    """Importă un canal/tablou vechi (format canal.jsonl / tablou.jsonl din proiectul-mamă) într-o sesiune."""
    get_session(c, sid)
    nm = nb = 0
    if canal_path:
        with open(canal_path, encoding="utf-8") as f:
            for line in f:
                if not line.strip():
                    continue
                m = json.loads(line)
                tip = m.get("tip") if m.get("tip") in TIPURI else "info"
                de = check_handle(m.get("de") or "necunoscut")
                existent = c.execute("SELECT status FROM participants WHERE session=? AND handle=?",
                                     (sid, de)).fetchone()
                if not existent:
                    join(c, sid, de)
                # un eliminat rămâne eliminat: importul nu reactivează pe nimeni
                cur = c.execute("INSERT OR IGNORE INTO messages(session,n,ts,de,catre,tip,raspuns_la,text) VALUES(?,?,?,?,?,?,?,?)",
                          (sid, m["id"], m["ts"], de, m.get("catre") or "toți", tip, m.get("raspuns_la"), m.get("text") or ""))
                nm += cur.rowcount
    if tablou_path:
        with open(tablou_path, encoding="utf-8") as f:
            for line in f:
                if not line.strip():
                    continue
                e = json.loads(line)
                n, ts, tip = e.pop("id"), e.pop("ts"), e.pop("tip")
                de = check_handle(e.get("de") or "necunoscut")
                if not c.execute("SELECT 1 FROM participants WHERE session=? AND handle=?",
                                 (sid, de)).fetchone():
                    join(c, sid, de)
                cur = c.execute("INSERT OR IGNORE INTO board(session,n,ts,tip,data) VALUES(?,?,?,?,?)", (sid, n, ts, tip, json.dumps(e, ensure_ascii=False)))
                nb += cur.rowcount
    return nm, nb


def export_markdown(c, sid):
    s = get_session(c, sid)
    out = [f"# {s['name']}", "", f"Scop: {s['goal'] or '—'}", ""]
    for m in messages(c, sid):
        rl = f" ↪#{m['raspuns_la']}" if m["raspuns_la"] else ""
        out += [f"## #{m['n']} · {m['ts']} · {m['de']} → {m['catre']} ({m['tip']}){rl}", "", m["text"], ""]
    tasks, reviews = derive(board_events(c, sid))
    out += ["# Tablou", ""] + [f"- [{t['stare']}] **{t['task']}** ({t['pista']}) — {t['titlu']}" for t in tasks]
    return "\n".join(out) + "\n"



def _in_depozit_git(dir_):
    """Folderul e într-un depozit git? `.git` poate fi director (depozit) sau fișier (worktree, submodul)."""
    d = os.path.abspath(dir_)
    while True:
        if os.path.lexists(os.path.join(d, ".git")):
            return True
        sus = os.path.dirname(d)
        if sus == d:
            return False
        d = sus


def urmarit_de_git(dir_, rel):
    """Fișierul `rel` din `dir_` e versionat (al proiectului, nu al nostru)? Inchis la eroare: dacă nu putem afla
    (git lipsă, timeout, «dubious ownership»), un fișier dintr-un depozit se socotește versionat și nu-l scriem."""
    if not _in_depozit_git(dir_):
        return False
    try:
        r = subprocess.run(["git", "-C", dir_, "ls-files", "--error-unmatch", "--", rel],
                           capture_output=True, text=True, timeout=10)
    except (OSError, subprocess.TimeoutExpired):
        return True
    if r.returncode == 0:
        return True
    if r.returncode == 1:  # «pathspec did not match»: nu e urmărit
        return False
    return "not a git repository" not in (r.stderr or "").lower()


def scrie_atomic(tinta, raw, backup=False, pastreaza_mod=False):
    """Singura scriere atomică a portalului: tmp unic în același director +
    fsync + os.replace (cititorii văd vechiul sau noul, niciodată jumătate).
    Prin symlink scrie în ținta lui, nu peste legătură. [backup] păstrează
    `.bak`; [pastreaza_mod] păstrează permisiunile fișierului înlocuit
    (mkstemp creează 0600)."""
    if isinstance(raw, str):
        raw = raw.encode("utf-8")
    tinta = os.path.realpath(tinta) if os.path.islink(tinta) else tinta
    parent = os.path.dirname(tinta) or "."
    os.makedirs(parent, exist_ok=True)
    mod_vechi = None
    if os.path.isfile(tinta):
        if backup:
            shutil.copy2(tinta, tinta + ".bak")
        if pastreaza_mod:
            mod_vechi = os.stat(tinta).st_mode
    fd, tmp = tempfile.mkstemp(prefix=".tmp.", dir=parent)
    try:
        with os.fdopen(fd, "wb") as f:
            f.write(raw)
            f.flush()
            os.fsync(f.fileno())
        os.replace(tmp, tinta)
        if mod_vechi is not None:
            os.chmod(tinta, mod_vechi)
    except BaseException:
        if os.path.exists(tmp):
            os.unlink(tmp)
        raise
    return tinta


# Conținut evident secret (chei private / tokeni cu format fix): garda pe nume
# nu prinde un fișier sensibil redenumit inocent în workspace. Scanarea e
# îngustă intenționat — doar formate care nu apar legitim într-un plan/doc
# (un exemplu redactat sau o mențiune «private key» nu declanșează).
# Valorile-placeholder (<token>, ****, your-…, exemplu, changeme, parola-ta)
# și mențiunile fără valoare («DB_PASSWORD= se ia din mediu»,
# «Authorization: Bearer <token>») NU declanșează: altfel orice plan care
# descrie autentificarea ar fi blocat. Rămâne scanare pe tipare, nu pe
# entropie: un secret fără format cunoscut tot trece (datorie asumată).
_NU_PLACEHOLDER = (r"(?!(?:<|\*+|x{3,}\b|your[-_ ]|exemplu\b|example\b|"
                   r"changeme\b|change[-_ ]me\b|parola(?:-ta)?\b|password\b|"
                   r"secret\b|redacted\b|placeholder\b|todo\b|none\b|null\b|"
                   r"true\b|false\b|\.\.\.))")
_CONTINUT_SECRET_RE = re.compile(
    r"-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP )?PRIVATE KEY-----"
    r"|\bAKIA[0-9A-Z]{16}\b"
    r"|\bgh[pousr]_[A-Za-z0-9]{36,}\b"
    r"|\bgithub_pat_(?![xX]{10,})[A-Za-z0-9_]{20,}\b"
    r"|\bglpat-(?![xX]{10,})[A-Za-z0-9_-]{20,}\b"
    r"|\bsk-(?:ant-)?[A-Za-z0-9_-]{32,}\b"
    r"|\bxox[baprs]-[A-Za-z0-9-]{10,}\b"
    # JWT (header.payload.semnătură, base64url; «eyJ…» de exemplu nu trece)
    r"|\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b"
    # Authorization: Bearer <token lung real>
    r"|(?i:authorization\s*:\s*bearer\s+)" + _NU_PLACEHOLDER
    + r"[A-Za-z0-9._~+/=-]{20,}"
    # AWS_SECRET_ACCESS_KEY=valoare (atașat sau citat; mențiunea numelui nu)
    r"|(?i:\baws_secret_access_key\s*(?:=\s*['\"]?|:\s*['\"]))"
    + _NU_PLACEHOLDER + r"[A-Za-z0-9/+=]{16,}"
    # api_key=valoare lungă / "api_key": "valoare"
    r"|(?i:\bapi[_-]?key\s*(?:=\s*['\"]?|:\s*['\"]))"
    + _NU_PLACEHOLDER + r"[A-Za-z0-9._~+/=-]{12,}"
    # DB_PASSWORD=valoare / password=valoare atașate (forma din .env) sau
    # citate după două puncte (JSON/YAML); «password= se setează…» nu prinde
    r"|(?i:\b(?:db_)?password\s*(?:=(?:['\"])?|:\s*['\"]))"
    + _NU_PLACEHOLDER + r"[^\s'\"]{6,}"
    # password: valoare YAML necitat, doar dacă arată a parolă (cifră/simbol)
    r"|(?i:\b(?:db_)?password\s*:\s*)" + _NU_PLACEHOLDER
    + r"(?=[^\s'\"]*[\d!@#$%^&*._-])[^\s'\"]{6,}")


def continut_secret_evident(text):
    """Numele tiparului de secret evident din [text], sau '' dacă nu e niciunul."""
    m = _CONTINUT_SECRET_RE.search(text or "")
    if not m:
        return ""
    v = m.group(0)
    return "cheie privată" if "PRIVATE KEY" in v else "token cu format de secret"

# ── documente atașate sesiunii (analize, planuri, specificații) ─────────────
DOC_EXT = (".md", ".txt", ".json", ".csv", ".log", ".diff", ".patch", ".html", ".py")
DOC_MAX = 2 * 1024 * 1024


def docs_dir(sid):
    if not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_.-]{0,63}", sid or "") or ".." in (sid or ""):
        raise CanalError(f"id de sesiune invalid pentru documente: {sid!r}")
    d = os.path.join(DATA, "docs", sid)
    os.makedirs(d, exist_ok=True)
    return d


def list_docs(sid):
    d = docs_dir(sid)
    out = []
    for n in sorted(os.listdir(d)):
        if n.startswith(".tmp."):
            continue  # tmp de scriere atomică rămas după un crash: nu e document
        p = os.path.join(d, n)
        if not os.path.isfile(p):
            continue
        st = os.stat(p)
        out.append({"name": n, "size": st.st_size,
                    "mtime": datetime.datetime.fromtimestamp(st.st_mtime).astimezone().isoformat(timespec="seconds"),
                    "mtime_ns": st.st_mtime_ns})
    return out


def save_doc(c, sid, name, content):
    get_session(c, sid)
    if not isinstance(name or "", str) or not isinstance(content or "", str):
        raise CanalError("numele și conținutul documentului trebuie să fie text")
    name = os.path.basename((name or "").strip())
    if not name or not name.lower().endswith(DOC_EXT):
        raise CanalError(f"nume sau extensie invalidă (doar {', '.join(DOC_EXT)})")
    if name.startswith(".tmp."):
        raise CanalError("numele care începe cu «.tmp.» e rezervat (fișiere temporare de scriere)")
    raw = (content or "").encode("utf-8")
    if len(raw) > DOC_MAX:
        raise CanalError("document prea mare (max 2 MB)")
    tinta = os.path.join(docs_dir(sid), name)
    if os.path.islink(tinta):
        raise CanalError(f"documentul {name!r} e un symlink — nu scriu prin el")
    scrie_atomic(tinta, raw)
    bump(c)
    return name


def read_doc(sid, name):
    name = os.path.basename(name or "")
    d = docs_dir(sid)
    path = os.path.join(d, name)
    if os.path.islink(path) or (os.path.exists(path)
                                and os.path.realpath(path) != os.path.join(os.path.realpath(d), name)):
        raise CanalError(f"documentul {name!r} e un symlink spre exterior — nu-l citesc")
    if not name or not os.path.isfile(path):
        raise CanalError(f"document inexistent: {name!r}")
    with open(path, encoding="utf-8", errors="replace") as f:
        return f.read()


def delete_doc(c, sid, de, name, confirm_plan=False):
    """Șterge un document activ și comentariile; un plan în revizie cere confirmare distinctă."""
    get_session(c, sid)
    de = _actor(c, sid, de)
    if de != "owner":
        raise CanalError("ștergerea unui document o face doar owner-ul")
    if not isinstance(name, str) or not name.strip() or os.path.basename(name.strip()) != name.strip():
        raise CanalError("numele documentului trebuie să fie o cale simplă, fără directoare")
    name = name.strip()
    if name.startswith(".tmp.") or not name.lower().endswith(DOC_EXT):
        raise CanalError("nume sau extensie invalidă pentru document")
    d = docs_dir(sid)
    path = os.path.join(d, name)
    if os.path.islink(path):
        raise CanalError(f"documentul {name!r} e un symlink — nu-l șterg")
    if not os.path.isfile(path):
        raise CanalError(f"document inexistent: {name!r}")

    import canal_plan as plan_mod
    plan_mod.ensure_schema(c)
    active = c.execute("SELECT id, version FROM plans WHERE session=? AND doc_name=? "
                       "AND status IN ('in_revizie','modificari_cerute')", (sid, name)).fetchall()
    if active and not confirm_plan:
        raise CanalError("documentul este un plan în revizie; confirmă separat ștergerea planului")

    temp = os.path.join(d, f".tmp.delete.{time.time_ns()}")
    os.replace(path, temp)
    try:
        with _tx(c):
            if active:
                c.execute("UPDATE plans SET status='abandonat', updated_at=? WHERE session=? AND doc_name=? "
                          "AND status IN ('in_revizie','modificari_cerute')", (now(), sid, name))
            c.execute("DELETE FROM plan_comments WHERE session=? AND doc_name=?", (sid, name))
            bump(c)
    except BaseException:
        try:
            os.replace(temp, path)
        except OSError:
            pass
        raise
    # mutăm în coșul intern «.sters» (ignorat de list_docs): ștergerea rămâne recuperabilă
    cos = os.path.join(d, ".sters")
    os.makedirs(cos, exist_ok=True)
    os.replace(temp, os.path.join(cos, f"{time.time_ns()}-{name}"))
    return {"name": name, "planuri_abandonate": len(active)}


def add_doc(sid, src, name=None):
    """Copiază un fișier text în documentele sesiunii (butonul «Documente» din interfață)."""
    if not os.path.isfile(src):
        raise CanalError(f"nu există fișierul {src!r}")
    name = os.path.basename(name or src)
    if not name.lower().endswith(DOC_EXT):
        raise CanalError(f"extensie neacceptată (doar {', '.join(DOC_EXT)})")
    if name.startswith(".tmp.") or os.path.islink(os.path.join(docs_dir(sid), name)):
        raise CanalError(f"nume rezervat sau symlink: {name!r}")
    if os.path.getsize(src) > DOC_MAX:
        raise CanalError("fișier prea mare (max 2 MB)")
    with open(src, "rb") as fsrc:
        raw = fsrc.read(DOC_MAX + 1)  # plafonul s-a verificat pe mărime, înainte
    if len(raw) > DOC_MAX:
        raise CanalError("fișier prea mare (max 2 MB)")
    scrie_atomic(os.path.join(docs_dir(sid), name), raw)
    return name
