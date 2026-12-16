"""Nucleul portalului de comunicare între agenți (Python 3 stdlib, fără dependențe).

Totul trăiește într-o bază SQLite locală (WAL): sesiuni persistente, participanți, mesaje, tablou
(sarcini + recenzii) și rezervări de fișiere. CLI-ul (`canal`) și serverul HTTP folosesc EXACT aceste funcții.
Mesajele și evenimentele sunt append-only (nu se editează; se răspunde cu un mesaj nou).
"""
import datetime
import json
import os
import re
import sqlite3
import time

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
DATA = os.environ.get("CANAL_DATA") or os.path.join(ROOT, "data")

TIPURI = ("propunere", "întrebare", "decizie", "info", "blocaj")
STARI = ("preluata", "in_lucru", "facut", "blocaj", "reluat", "abandonat")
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
"""


class CanalError(ValueError):
    """Eroare de validare/utilizare — mesajul e pentru om."""


def now():
    return datetime.datetime.now().astimezone().isoformat(timespec="seconds")


def connect(path=None):
    os.makedirs(DATA, exist_ok=True)
    c = sqlite3.connect(path or os.path.join(DATA, "canal.db"), timeout=30, isolation_level=None)
    c.row_factory = sqlite3.Row
    c.execute("PRAGMA journal_mode=WAL")
    c.execute("PRAGMA foreign_keys=ON")
    c.executescript(SCHEMA)
    return c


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


def new_session(c, name, goal="", rules=None, sid=None):
    name = (name or "").strip()
    if not name:
        raise CanalError("sesiunea are nevoie de un nume")
    sid = sid or slug(name)
    base, i = sid, 2
    while c.execute("SELECT 1 FROM sessions WHERE id=?", (sid,)).fetchone():
        sid, i = f"{base}-{i}", i + 1
    c.execute("INSERT INTO sessions(id,name,goal,rules,created_at) VALUES(?,?,?,?,?)",
              (sid, name, goal.strip(), default_rules() if rules is None else rules, now()))
    join(c, sid, "owner", kind="owner", role="proprietarul proiectului — mesajele lui au prioritate")
    return sid


def get_session(c, sid):
    r = c.execute("SELECT * FROM sessions WHERE id=?", (sid,)).fetchone()
    if r is None:
        raise CanalError(f"sesiunea «{sid}» nu există (vezi: canal sesiune lista)")
    return r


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
    c.execute("UPDATE sessions SET closed_at=? WHERE id=?", (None if reopen else now(), sid))


def set_rules(c, sid, text):
    get_session(c, sid)
    c.execute("UPDATE sessions SET rules=? WHERE id=?", (text, sid))


# ───────────────────────── participanți ─────────────────────────
def check_handle(h):
    h = (h or "").strip()
    if not HANDLE_RE.match(h):
        raise CanalError(f"handle invalid: {h!r} (litere, cifre, . _ - ; max 40)")
    return h


def join(c, sid, handle, kind="agent", role=""):
    handle = check_handle(handle)
    get_session(c, sid)
    r = c.execute("SELECT * FROM participants WHERE session=? AND handle=?", (sid, handle)).fetchone()
    if r is None:
        n = c.execute("SELECT COUNT(*) FROM participants WHERE session=?", (sid,)).fetchone()[0]
        c.execute("INSERT INTO participants(session,handle,kind,role,color,joined_at,last_seen) VALUES(?,?,?,?,?,?,?)",
                  (sid, handle, kind, role, CULORI[n % len(CULORI)], now(), now()))
    elif role and not r["role"]:
        c.execute("UPDATE participants SET role=? WHERE session=? AND handle=?", (role, sid, handle))
    return handle


def touch(c, sid, handle):
    c.execute("UPDATE participants SET last_seen=? WHERE session=? AND handle=?", (now(), sid, handle))


def participants(c, sid):
    return [dict(r) for r in c.execute("SELECT * FROM participants WHERE session=? ORDER BY joined_at, handle", (sid,))]


# ───────────────────────── mesaje ─────────────────────────
def _next_n(c, table, sid):
    return (c.execute(f"SELECT COALESCE(MAX(n),0) FROM {table} WHERE session=?", (sid,)).fetchone()[0]) + 1


def post(c, sid, de, text, catre="toți", tip="info", raspuns_la=None):
    get_session(c, sid)
    de = join(c, sid, de)
    text = (text or "").strip()
    if not text:
        raise CanalError("mesaj fără text")
    if tip not in TIPURI:
        raise CanalError(f"tip invalid: {tip!r} ({' | '.join(TIPURI)})")
    catre = (catre or "toți").strip()[:120] or "toți"
    c.execute("BEGIN IMMEDIATE")
    try:
        if raspuns_la is not None and not c.execute("SELECT 1 FROM messages WHERE session=? AND n=?", (sid, raspuns_la)).fetchone():
            raise CanalError(f"mesajul #{raspuns_la} nu există în această sesiune")
        n = _next_n(c, "messages", sid)
        ts = now()
        c.execute("INSERT INTO messages(session,n,ts,de,catre,tip,raspuns_la,text) VALUES(?,?,?,?,?,?,?,?)",
                  (sid, n, ts, de, catre, tip, raspuns_la, text))
        c.execute("UPDATE participants SET last_seen=? WHERE session=? AND handle=?", (ts, sid, de))
        c.execute("COMMIT")
    except BaseException:
        c.execute("ROLLBACK")
        raise
    return {"n": n, "ts": ts}


def messages(c, sid, after=0, last=0):
    if last:
        rows = c.execute("SELECT * FROM (SELECT * FROM messages WHERE session=? ORDER BY n DESC LIMIT ?) ORDER BY n", (sid, last))
    else:
        rows = c.execute("SELECT * FROM messages WHERE session=? AND n>? ORDER BY n", (sid, after))
    return [{k: r[k] for k in ("n", "ts", "de", "catre", "tip", "raspuns_la", "text")} for r in rows]


def counts(c, sid):
    return {"c": c.execute("SELECT COALESCE(MAX(n),0) FROM messages WHERE session=?", (sid,)).fetchone()[0],
            "b": c.execute("SELECT COALESCE(MAX(n),0) FROM board WHERE session=?", (sid,)).fetchone()[0],
            "r": c.execute("SELECT COUNT(*) FROM reservations WHERE session=?", (sid,)).fetchone()[0]}


def wait_new(c, sid, after, me=None, timeout=300.0, poll=1.0):
    """Blochează până apar mesaje NOI de la alții (nu de la [me]). Întoarce lista (goală la timeout).
    Acesta e «trigger-ul» agenților: se rulează în fundal și se reia după fiecare notificare."""
    end = time.time() + timeout
    while True:
        new = [m for m in messages(c, sid, after) if m["de"] != me]
        if new:
            return new
        if time.time() >= end:
            return []
        time.sleep(poll)


# ───────────────────────── tablou ─────────────────────────
def _board_write(c, sid, tip, data):
    c.execute("BEGIN IMMEDIATE")
    try:
        n = _next_n(c, "board", sid)
        ts = now()
        c.execute("INSERT INTO board(session,n,ts,tip,data) VALUES(?,?,?,?,?)", (sid, n, ts, tip, json.dumps(data, ensure_ascii=False)))
        c.execute("COMMIT")
    except BaseException:
        c.execute("ROLLBACK")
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
                                    "stare": "preluata", "la": e["ts"], "de": e["de"], "istoric": [], "recenzii": []}
                order.append(e["task"])
            tasks[e["task"]]["istoric"].append({"ts": e["ts"], "de": e["de"], "stare": "preluata", "text": e.get("text")})
        elif e["tip"] == "stare" and e["task"] in tasks:
            t = tasks[e["task"]]
            t["stare"], t["la"] = e["stare"], e["ts"]
            t["istoric"].append({"ts": e["ts"], "de": e["de"], "stare": e["stare"], "text": e.get("text")})
        elif e["tip"] == "recenzie":
            reviews.append(e)
            if e.get("task") in tasks:
                tasks[e["task"]]["recenzii"].append(e["n"])
    return [tasks[k] for k in order], reviews


def add_task(c, sid, de, task, titlu, pista=None, text=None):
    de = join(c, sid, de)
    if not TASK_RE.match(task or ""):
        raise CanalError(f"task invalid: {task!r} (litere, cifre, . _ - ; max 48)")
    tasks, _ = derive(board_events(c, sid))
    if any(t["task"] == task for t in tasks):
        raise CanalError(f"sarcina {task} există deja — folosește «stare»")
    return _board_write(c, sid, "sarcina", {"de": de, "task": task, "titlu": (titlu or task).strip()[:200],
                                            "pista": join(c, sid, pista) if pista else de, "text": text})


def set_state(c, sid, de, task, stare, text=None):
    de = join(c, sid, de)
    if stare not in STARI:
        raise CanalError(f"stare invalidă: {stare!r} ({' | '.join(STARI)})")
    tasks, _ = derive(board_events(c, sid))
    if not any(t["task"] == task for t in tasks):
        raise CanalError(f"sarcina {task} nu există — declar-o întâi cu «tablou sarcina»")
    return _board_write(c, sid, "stare", {"de": de, "task": task, "stare": stare, "text": text})


def add_review(c, sid, de, despre, verdict, text, task=None):
    de = join(c, sid, de)
    v = VERDICTE.get((verdict or "").strip().lower())
    if v is None:
        raise CanalError(f"verdict invalid: {verdict!r} (ok | obiecții | de_corectat)")
    if not (text or "").strip():
        raise CanalError("recenzia are nevoie de text")
    despre = (despre or "").strip()
    if not despre:
        raise CanalError("recenzia are nevoie de «despre» (handle sau task:<id>)")
    return _board_write(c, sid, "recenzie", {"de": de, "despre": despre, "task": task, "verdict": v, "text": text.strip()})


# ───────────────────────── rezervări de fișiere ─────────────────────────
def reserve(c, sid, handle, paths, scope=""):
    handle = join(c, sid, handle)
    conflicts = []
    for p in paths:
        r = c.execute("SELECT handle FROM reservations WHERE session=? AND path=?", (sid, p)).fetchone()
        if r and r["handle"] != handle:
            conflicts.append((p, r["handle"]))
    if conflicts:
        raise CanalError("rezervate deja de alții: " + ", ".join(f"{p} ({h})" for p, h in conflicts))
    for p in paths:
        c.execute("INSERT OR REPLACE INTO reservations(session,path,handle,scope,ts) VALUES(?,?,?,?,?)", (sid, p, handle, scope, now()))
    return len(paths)


def release(c, sid, handle, paths=None):
    handle = check_handle(handle)
    if paths:
        n = 0
        for p in paths:
            n += c.execute("DELETE FROM reservations WHERE session=? AND path=? AND handle=?", (sid, p, handle)).rowcount
        return n
    return c.execute("DELETE FROM reservations WHERE session=? AND handle=?", (sid, handle)).rowcount


def reservations(c, sid):
    return [dict(r) for r in c.execute("SELECT path,handle,scope,ts FROM reservations WHERE session=? ORDER BY ts", (sid,))]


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
                de = join(c, sid, m.get("de") or "necunoscut")
                c.execute("INSERT OR IGNORE INTO messages(session,n,ts,de,catre,tip,raspuns_la,text) VALUES(?,?,?,?,?,?,?,?)",
                          (sid, m["id"], m["ts"], de, m.get("catre") or "toți", tip, m.get("raspuns_la"), m.get("text") or ""))
                nm += 1
    if tablou_path:
        with open(tablou_path, encoding="utf-8") as f:
            for line in f:
                if not line.strip():
                    continue
                e = json.loads(line)
                n, ts, tip = e.pop("id"), e.pop("ts"), e.pop("tip")
                join(c, sid, e.get("de") or "necunoscut")
                c.execute("INSERT OR IGNORE INTO board(session,n,ts,tip,data) VALUES(?,?,?,?,?)", (sid, n, ts, tip, json.dumps(e, ensure_ascii=False)))
                nb += 1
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


# ── documente atașate sesiunii (analize, planuri, specificații) ─────────────
DOC_EXT = (".md", ".txt", ".json", ".csv", ".log")
DOC_MAX = 2 * 1024 * 1024


def docs_dir(sid):
    d = os.path.join(DATA, "docs", sid)
    os.makedirs(d, exist_ok=True)
    return d


def list_docs(sid):
    d = docs_dir(sid)
    out = []
    for n in sorted(os.listdir(d)):
        st = os.stat(os.path.join(d, n))
        out.append({"name": n, "size": st.st_size, "mtime": datetime.datetime.fromtimestamp(st.st_mtime).astimezone().isoformat(timespec="seconds")})
    return out


def read_doc(sid, name):
    name = os.path.basename(name or "")
    path = os.path.join(docs_dir(sid), name)
    if not name or not os.path.isfile(path):
        raise CanalError(f"document inexistent: {name!r}")
    with open(path, encoding="utf-8", errors="replace") as f:
        return f.read()


def add_doc(sid, src, name=None):
    """Copiază un fișier text în documentele sesiunii (butonul «Documente» din interfață)."""
    if not os.path.isfile(src):
        raise CanalError(f"nu există fișierul {src!r}")
    name = os.path.basename(name or src)
    if not name.lower().endswith(DOC_EXT):
        raise CanalError(f"extensie neacceptată (doar {', '.join(DOC_EXT)})")
    if os.path.getsize(src) > DOC_MAX:
        raise CanalError("fișier prea mare (max 2 MB)")
    import shutil
    shutil.copyfile(src, os.path.join(docs_dir(sid), name))
    return name
