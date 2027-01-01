#!/usr/bin/env python3
"""Fluxul Planificare -> Review inline pe sectiuni -> Proceed Gate pentru canal-agenti.

Stocheaza versiunile planurilor si comentariile ancorate pe sectiuni in aceeasi baza SQLite
(`plans`, `plan_comments`), pastreaza documentul sincronizat in `data/docs/<sesiune>/`,
calculeaza diff intre versiuni, extrage sarcini `[ID]` si gestioneaza tranzitia
`planificare -> implementare` la `Proceed`.
"""
import argparse
import difflib
import json
import os
import re
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
if HERE not in sys.path:
    sys.path.insert(0, HERE)
import canal_core as core  # noqa: E402

PHASES = ("planificare", "analiza", "implementare", "verificare")
PLAN_STATUSES = ("in_revizie", "modificari_cerute", "aprobat", "respins", "inlocuit")
COMMENT_STATUSES = ("deschis", "rezolvat")

# Extensii / cai permise la editare cat timp sesiunea e in faza `planificare`
PLANNING_DOC_EXT = (".md", ".txt")
CODE_EXT_HINTS = (".py", ".js", ".ts", ".tsx", ".jsx", ".html", ".css", ".sh", ".json", ".sql", ".yaml", ".yml", ".toml")

_H1_RE = re.compile(r"^#\s+(.+?)\s*$")
_HEADING_RE = re.compile(r"^(#{1,3})\s+(.+?)\s*$")
# Exemplu recunoscut: "- [ ] **[F3-api]** Titlu sarcina (@gemini-ag)" sau "1. [P1] Titlu"
_TASK_LINE_RE = re.compile(
    r"^\s*(?:[-*+]|\d+[.)])\s*(?:\[[ xX]\]\s*)?(?:\*{1,2})?\[([A-Za-z0-9_.\-]{1,48})\](?:\*{1,2})?\s*[:\-–—]?\s*(.+?)\s*$"
)
_MENTION_AT_END_RE = re.compile(r"\(\s*@([A-Za-z0-9_.\-]{1,40})\s*\)\s*$")
_MENTION_ANY_RE = re.compile(r"@([A-Za-z0-9_.\-]{1,40})")
_DIACRITICS = str.maketrans("ăâîșşțţĂÂÎȘŞȚŢ", "aaissttAAISSTT")


PLAN_SCHEMA = """
CREATE TABLE IF NOT EXISTS plans(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  session TEXT NOT NULL,
  doc_name TEXT NOT NULL,
  version INTEGER NOT NULL,
  title TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'in_revizie',
  author TEXT NOT NULL,
  content TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  approved_at TEXT,
  approved_by TEXT,
  approved_note TEXT,
  UNIQUE(session, doc_name, version)
);
CREATE INDEX IF NOT EXISTS idx_plans_session_doc ON plans(session, doc_name, version);
CREATE TABLE IF NOT EXISTS plan_comments(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  session TEXT NOT NULL,
  doc_name TEXT NOT NULL,
  version INTEGER NOT NULL,
  section_anchor TEXT NOT NULL,
  section_title TEXT NOT NULL DEFAULT '',
  author TEXT NOT NULL,
  text TEXT NOT NULL,
  quote TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'deschis',
  reply_text TEXT,
  resolved_by TEXT,
  resolved_at TEXT,
  ts TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_plan_comments_lookup ON plan_comments(session, doc_name, version, status);
"""


def ensure_schema(c):
    """Creeaza tabelele `plans` si `plan_comments` daca lipsesc si migreaza coloanele noi."""
    core.ensure_schema_sigur(c, PLAN_SCHEMA, ("plans", "plan_comments"))
    cols = {r[1] for r in c.execute("PRAGMA table_info(plan_comments)")}
    if "quote" not in cols:
        if c.in_transaction:
            raise core.CanalError("migrarea coloanei quote cere o conexiune fără tranzacție deschisă")
        try:
            c.execute("ALTER TABLE plan_comments ADD COLUMN quote TEXT NOT NULL DEFAULT ''")
        except core.sqlite3.OperationalError as e:
            if "duplicate column name" not in str(e):  # l-a adăugat alt proces între timp
                raise


def slugify_heading(text):
    """Genereaza slug stabil pentru ancora de sectiune (ex. `sec-2-arhitectura`)."""
    s = (text or "").strip().translate(_DIACRITICS).lower()
    s = re.sub(r"[`*_\[\]()]", "", s)
    s = re.sub(r"[^a-z0-9]+", "-", s).strip("-")
    return "sec-" + (s[:56] or "sectiune")


def extract_sections(md_text):
    """Returneaza lista sectiunilor H1..H3 cu ancore deterministice, ignorand blocurile de cod."""
    lines = (md_text or "").replace("\r\n", "\n").replace("\r", "\n").split("\n")
    in_code = False
    used = {}
    out = []
    for line in lines:
        if line.strip().startswith("```"):
            in_code = not in_code
            continue
        if in_code:
            continue
        m = _HEADING_RE.match(line)
        if not m:
            continue
        lvl = len(m.group(1))
        title = m.group(2).strip()
        base = slugify_heading(title)
        cnt = used.get(base, 0) + 1
        used[base] = cnt
        anchor = base if cnt == 1 else f"{base}-{cnt}"
        out.append({"level": lvl, "title": title, "anchor": anchor})
    return out


def extract_title(md_text, fallback="Plan"):
    """Extrage primul titlu `# ...` din Markdown (sau fallback)."""
    for line in (md_text or "").splitlines():
        m = _H1_RE.match(line.strip())
        if m:
            return m.group(1).strip()[:160]
    return (fallback or "Plan").strip()[:160]


def parse_plan_tasks(md_text):
    """Extrage sarcini executabile `[ID] Titlu (@pista)` din Markdown-ul planului."""
    tasks = []
    seen = set()
    in_code = False
    for raw in (md_text or "").replace("\r\n", "\n").split("\n"):
        if raw.strip().startswith("```"):
            in_code = not in_code
            continue
        if in_code:
            continue
        m = _TASK_LINE_RE.match(raw)
        if not m:
            continue
        tid = m.group(1).strip()
        if tid in seen:
            continue
        seen.add(tid)
        title = m.group(2).strip()
        pista = None
        mp = _MENTION_AT_END_RE.search(title)
        if mp:
            pista = mp.group(1)
            title = title[:mp.start()].strip()
        else:
            ma = _MENTION_ANY_RE.search(title)
            if ma:
                pista = ma.group(1)
        title = re.sub(r"\*\*([^*]+)\*\*", r"\1", title).strip(" -–—:")
        if not title:
            title = f"Sarcina {tid}"
        tasks.append({"task": tid, "titlu": title[:160], "pista": pista})
    return tasks


def is_planning_doc_path(path):
    """Spune daca o cale are voie sa fie editata cat timp sesiunea e in faza `planificare`."""
    norm = os.path.normpath((path or "").strip()).replace("\\", "/")
    if not norm or norm == "." or norm.startswith("..") or os.path.isabs(norm):
        return False
    low = norm.lower()
    if low.endswith(CODE_EXT_HINTS):
        return False
    if (low.startswith("docs/") or low.startswith("data/docs/")) and low.endswith(PLANNING_DOC_EXT):
        return True
    if low.startswith(".agents/skills/") and low.endswith(".md"):
        return True
    if low.endswith(PLANNING_DOC_EXT):
        return True
    return False


def get_phase(c, sid):
    """Returneaza faza curenta a sesiunii."""
    s = core.get_session(c, sid)
    return s["phase"] if "phase" in s.keys() and s["phase"] else "implementare"


def set_phase(c, sid, phase):
    """Seteaza faza sesiunii (`planificare | analiza | implementare | verificare`)."""
    core.get_session(c, sid)
    ph = (phase or "").strip().lower()
    if ph not in PHASES:
        raise core.CanalError(f"fază invalidă ({' | '.join(PHASES)})")
    c.execute("UPDATE sessions SET phase=? WHERE id=?", (ph, sid))
    core.bump(c)
    return ph


def _clean_doc_name(doc_name, title=None):
    if doc_name:
        name = os.path.basename(doc_name.strip())
    else:
        name = f"plan-{core.slug(title or 'nou')}.md"
    if "." not in name:
        name += ".md"
    if not name.lower().endswith((".md", ".txt")):
        raise core.CanalError("planul trebuie să fie un fișier .md sau .txt")
    return name


def _comment_row(r):
    return {k: r[k] for k in r.keys()}


def _plan_row(r):
    return {k: r[k] for k in r.keys()}


def compute_diff(old_text, new_text, from_ver=1, to_ver=2):
    """Calculeaza diff unificat si sumar (+linii / -linii) intre doua versiuni ale planului."""
    old_lines = (old_text or "").replace("\r\n", "\n").splitlines()
    new_lines = (new_text or "").replace("\r\n", "\n").splitlines()
    ud = list(difflib.unified_diff(
        old_lines, new_lines,
        fromfile=f"v{from_ver}", tofile=f"v{to_ver}",
        n=3, lineterm=""
    ))
    added = sum(1 for ln in ud if ln.startswith("+") and not ln.startswith("+++"))
    removed = sum(1 for ln in ud if ln.startswith("-") and not ln.startswith("---"))
    return {
        "from_version": int(from_ver),
        "to_version": int(to_ver),
        "has_changes": bool(ud),
        "added": added,
        "removed": removed,
        "diff_text": "\n".join(ud),
    }


def _plan_summary_dict(c, r):
    d = _plan_row(r)
    doc = d["doc_name"]
    sid = d["session"]
    ver = d["version"]
    op = c.execute(
        "SELECT COUNT(*) FROM plan_comments WHERE session=? AND doc_name=? AND version=? AND status='deschis'",
        (sid, doc, ver)
    ).fetchone()[0]
    res = c.execute(
        "SELECT COUNT(*) FROM plan_comments WHERE session=? AND doc_name=? AND version=? AND status='rezolvat'",
        (sid, doc, ver)
    ).fetchone()[0]
    op_all = c.execute(
        "SELECT COUNT(*) FROM plan_comments WHERE session=? AND doc_name=? AND status='deschis'",
        (sid, doc)
    ).fetchone()[0]
    d.pop("content", None)
    d["open_comments"] = int(op)
    d["resolved_comments"] = int(res)
    d["open_comments_all_versions"] = int(op_all)
    d["versions"] = int(c.execute(
        "SELECT COUNT(*) FROM plans WHERE session=? AND doc_name=?", (sid, doc)
    ).fetchone()[0])
    return d


def list_plans(c, sid):
    """Listeaza planurile din sesiune (cate o intrare cu ultima versiune a fiecarui document)."""
    core.get_session(c, sid)
    ensure_schema(c)
    rows = c.execute("""
        SELECT p.* FROM plans p
        JOIN (
            SELECT doc_name, MAX(version) AS mv
            FROM plans WHERE session=?
            GROUP BY doc_name
        ) latest ON p.doc_name = latest.doc_name AND p.version = latest.mv
        WHERE p.session=?
        ORDER BY p.updated_at DESC, p.id DESC
    """, (sid, sid)).fetchall()
    return [_plan_summary_dict(c, r) for r in rows]


def _get_version_row(c, sid, doc_name, version=None):
    if not c.in_transaction:
        ensure_schema(c)
    doc = os.path.basename((doc_name or "").strip())
    if not doc:
        raise core.CanalError("numele documentului de plan lipsește (`doc`)")
    if version is not None and str(version).strip() != "":
        ver = int(version)
        r = c.execute(
            "SELECT * FROM plans WHERE session=? AND doc_name=? AND version=?",
            (sid, doc, ver)
        ).fetchone()
        if not r:
            raise core.CanalError(f"planul «{doc}» v{ver} nu există în această sesiune")
        return r
    r = c.execute(
        "SELECT * FROM plans WHERE session=? AND doc_name=? ORDER BY version DESC LIMIT 1",
        (sid, doc)
    ).fetchone()
    if not r:
        raise core.CanalError(f"nu există niciun plan pentru documentul «{doc}»")
    return r


def get_plan(c, sid, doc_name, version=None):
    """Returneaza detaliile complete ale unui plan: versiune ceruta, lista versiunilor,
    comentarii pe sectiuni, diff fata de versiunea anterioara si sarcinile `[ID]` detectate."""
    core.get_session(c, sid)
    ensure_schema(c)
    row = _get_version_row(c, sid, doc_name, version)
    doc = row["doc_name"]
    ver = int(row["version"])
    versions_rows = c.execute(
        "SELECT id, session, doc_name, version, title, status, author, created_at, updated_at, approved_at, approved_by, approved_note "
        "FROM plans WHERE session=? AND doc_name=? ORDER BY version ASC",
        (sid, doc)
    ).fetchall()
    comments_rows = c.execute(
        "SELECT * FROM plan_comments WHERE session=? AND doc_name=? AND version=? ORDER BY id ASC",
        (sid, doc, ver)
    ).fetchall()
    all_open_rows = c.execute(
        "SELECT * FROM plan_comments WHERE session=? AND doc_name=? AND status='deschis' ORDER BY version ASC, id ASC",
        (sid, doc)
    ).fetchall()
    prev_row = None
    if ver > 1:
        prev_row = c.execute(
            "SELECT * FROM plans WHERE session=? AND doc_name=? AND version<? ORDER BY version DESC LIMIT 1",
            (sid, doc, ver)
        ).fetchone()
    diff = compute_diff(prev_row["content"], row["content"], prev_row["version"], ver) if prev_row else None
    plan_dict = _plan_row(row)
    plan_dict["open_comments"] = sum(1 for cm in comments_rows if cm["status"] == "deschis")
    plan_dict["resolved_comments"] = sum(1 for cm in comments_rows if cm["status"] == "rezolvat")
    return {
        "plan": plan_dict,
        "versions": [_plan_row(v) for v in versions_rows],
        "comments": [_comment_row(cm) for cm in comments_rows],
        "all_open_comments": [_comment_row(cm) for cm in all_open_rows],
        "sections": extract_sections(row["content"]),
        "diff": diff,
        "parsed_tasks": parse_plan_tasks(row["content"]),
        "phase": get_phase(c, sid),
    }


def submit_plan(c, sid, author, doc_name=None, title=None, content=None, doc_file=None,
                announce=True, enter_planning=True):
    """Depune o noua versiune de plan (v1, v2...) si o sincronizeaza in Documente + canal."""
    core.get_session(c, sid)
    ensure_schema(c)
    author = core._actor(c, sid, author)

    if doc_file:
        if not isinstance(doc_file, str) or not os.path.isfile(doc_file):
            raise core.CanalError(f"fișierul planului nu există: {doc_file!r}")
        # plafonul se verifică pe mărime ÎNAINTE de citire (nu încărcăm un
        # fișier uriaș în memorie ca să-l refuzăm după)
        if os.path.getsize(doc_file) > core.DOC_MAX:
            raise core.CanalError("planul e prea mare (max 2 MB)")
        with open(doc_file, encoding="utf-8", errors="replace") as f:
            content = f.read(core.DOC_MAX + 1)
        if len(content.encode("utf-8", "replace")) > core.DOC_MAX:
            raise core.CanalError("planul e prea mare (max 2 MB)")
        if not doc_name:
            doc_name = os.path.basename(doc_file)
    elif content is None and doc_name:
        content = core.read_doc(sid, os.path.basename(doc_name.strip()))

    if content is not None and not isinstance(content, str):
        raise core.CanalError("conținutul planului trebuie să fie text")
    content = (content or "").strip()
    secret = core.continut_secret_evident(content)
    if secret:
        raise core.CanalError(
            f"planul conține un secret evident ({secret}) — scoate-l/redactează-l "
            "înainte de depunere; planurile se citesc de toată echipa")
    if not content:
        raise core.CanalError("planul nu are conținut")

    title = (title or "").strip() or extract_title(content, fallback=(doc_name or "Plan"))
    doc = _clean_doc_name(doc_name, title=title)
    core.save_doc(c, sid, doc, content + ("\n" if not content.endswith("\n") else ""))

    ts = core.now()
    c.execute("BEGIN IMMEDIATE")
    try:
        cur_max = c.execute(
            "SELECT COALESCE(MAX(version), 0) FROM plans WHERE session=? AND doc_name=?",
            (sid, doc)
        ).fetchone()[0]
        ver = int(cur_max) + 1
        c.execute(
            "UPDATE plans SET status='inlocuit', updated_at=? "
            "WHERE session=? AND doc_name=? AND status IN ('in_revizie', 'modificari_cerute')",
            (ts, sid, doc)
        )
        c.execute(
            "INSERT INTO plans(session,doc_name,version,title,status,author,content,created_at,updated_at) "
            "VALUES(?,?,?,?,?,?,?,?,?)",
            (sid, doc, ver, title, "in_revizie", author, content, ts, ts)
        )
        if enter_planning:
            c.execute("UPDATE sessions SET phase='planificare' WHERE id=?", (sid,))
        core.bump(c)
        c.execute("COMMIT")
    except BaseException:
        if c.in_transaction:
            c.execute("ROLLBACK")
        raise

    msg = None
    if announce:
        label = f"v{ver}" + (" (revizie actualizată)" if ver > 1 else "")
        try:
            msg = core.post(
            c, sid, author,
            f"📋 Plan depus spre review: `{doc}` ({label}) — **{title}**.\n"
            f"Deschide în **📄 Documente** pentru comentarii pe secțiuni sau apasă **`🚀 Proceed`**.",
            catre="owner", tip="propunere"
            )
        except core.CanalError:
            msg = None  # planul e depus; anunțul eșuat nu-l raportează ca eșec (A2)
    return {
        "doc_name": doc,
        "version": ver,
        "title": title,
        "status": "in_revizie",
        "phase": get_phase(c, sid),
        "message": msg,
        "parsed_tasks": parse_plan_tasks(content),
    }


def add_comment(c, sid, doc_name, section_anchor="sec-general", section_title="General",
                author="owner", text="", version=None, quote=""):
    """Adauga un comentariu inline ancorat pe o sectiune (si optional un fragment selectat) a planului."""
    core.get_session(c, sid)
    ensure_schema(c)
    author = core._actor(c, sid, author)
    text = (text or "").strip()
    if not text:
        raise core.CanalError("comentariul are nevoie de text")
    row = _get_version_row(c, sid, doc_name, version)
    anchor = (section_anchor or "sec-general").strip()[:80] or "sec-general"
    sec_title = (section_title or anchor).strip()[:160] or "General"
    quote_clean = (quote or "").strip()[:600]
    ts = core.now()
    c.execute("BEGIN IMMEDIATE")
    try:
        cur = c.execute(
            "INSERT INTO plan_comments(session,doc_name,version,section_anchor,section_title,author,text,quote,status,ts) "
            "VALUES(?,?,?,?,?,?,?,?,?,?)",
            (sid, row["doc_name"], row["version"], anchor, sec_title, author, text, quote_clean, "deschis", ts)
        )
        cid = int(cur.lastrowid)
        c.execute("UPDATE plans SET updated_at=? WHERE id=?", (ts, row["id"]))
        core.bump(c)
        c.execute("COMMIT")
    except BaseException:
        if c.in_transaction:
            c.execute("ROLLBACK")
        raise
    saved = c.execute("SELECT * FROM plan_comments WHERE id=?", (cid,)).fetchone()
    return _comment_row(saved)


# ───────────── comentarii pe documente obișnuite: se adună, apoi un singur review ─────────────
# Stau în plan_comments cu version=0 (planurile încep de la v1): «deschis» = netrimis.
def _doc_comment(r):
    return {k: r[k] for k in ("id", "doc_name", "section_anchor", "section_title", "quote",
                              "author", "text", "status", "ts")}


def list_doc_comments(c, sid, doc_name):
    ensure_schema(c)
    return [_doc_comment(r) for r in c.execute(
        "SELECT * FROM plan_comments WHERE session=? AND doc_name=? AND version=0 ORDER BY id",
        (sid, os.path.basename(doc_name or "")))]


def add_doc_comment(c, sid, doc_name, author, text, section_anchor="", section_title="", quote=""):
    core.get_session(c, sid)
    ensure_schema(c)
    author = core._actor(c, sid, author)
    text = (text or "").strip()
    if not text:
        raise core.CanalError("comentariul are nevoie de text")
    doc_name = os.path.basename((doc_name or "").strip())
    if doc_name not in {d["name"] for d in core.list_docs(sid)}:
        raise core.CanalError(f"documentul «{doc_name}» nu există în sesiune")
    cur = c.execute(
        "INSERT INTO plan_comments(session,doc_name,version,section_anchor,section_title,author,text,quote,status,ts) "
        "VALUES(?,?,0,?,?,?,?,?,'deschis',?)",
        (sid, doc_name, (section_anchor or "sec-general").strip()[:80],
         (section_title or "General").strip()[:160], author, text, (quote or "").strip()[:600], core.now()))
    core.bump(c)
    return _doc_comment(c.execute("SELECT * FROM plan_comments WHERE id=?", (cur.lastrowid,)).fetchone())


def delete_doc_comment(c, sid, doc_name, comment_id, de):
    """Doar un comentariu netrimis, de către autorul lui sau owner."""
    ensure_schema(c)
    de = core._actor(c, sid, de)
    n = c.execute("DELETE FROM plan_comments WHERE id=? AND session=? AND doc_name=? AND version=0 "
                  "AND status='deschis' AND (author=? OR ?='owner')",
                  (comment_id, sid, os.path.basename(doc_name or ""), de, de)).rowcount
    if not n:
        raise core.CanalError("comentariul nu există, e deja trimis sau nu e al tău")
    core.bump(c)
    return {"ok": True}


def send_doc_review(c, sid, doc_name, de, nota=None):
    """UN singur mesaj cu toate comentariile netrimise ale lui [de] pe document."""
    ensure_schema(c)
    de = core._actor(c, sid, de)
    doc_name = os.path.basename((doc_name or "").strip())
    mele = [x for x in list_doc_comments(c, sid, doc_name)
            if x["status"] == "deschis" and x["author"] == de]
    if not mele:
        raise core.CanalError("nu ai comentarii netrimise pe acest document")
    linii = [f"📝 Review pe `{doc_name}` — {len(mele)} comentarii:"]
    if (nota or "").strip():
        linii.append(nota.strip())
    for i, x in enumerate(mele, 1):
        citat = f"\n> „{x['quote']}”" if x["quote"] else ""
        linii.append(f"\n**{i}. {x['section_title']}**{citat}\n{x['text']}")
    ids = [x["id"] for x in mele]
    semne = ",".join("?" * len(ids))
    # revendicăm înainte de postare: două apăsări simultane nu trimit de două ori
    if c.execute(f"UPDATE plan_comments SET status='trimis' WHERE status='deschis' AND id IN ({semne})",
                 ids).rowcount != len(ids):
        raise core.CanalError("comentariile tocmai au fost trimise")
    try:
        r = core.post(c, sid, de, "\n".join(linii), tip="întrebare")
    except Exception:
        c.execute(f"UPDATE plan_comments SET status='deschis' WHERE id IN ({semne})", ids)
        raise
    return {"n": r["n"], "trimise": len(ids)}


def resolve_comment(c, sid, comment_id, author, note=None, reopen=False):
    """Marcheaza un comentariu de review ca `rezolvat` (sau il redeschide)."""
    core.get_session(c, sid)
    ensure_schema(c)
    author = core._actor(c, sid, author)
    cm = c.execute("SELECT * FROM plan_comments WHERE session=? AND id=?", (sid, int(comment_id))).fetchone()
    if not cm:
        raise core.CanalError(f"comentariul #{comment_id} nu există în această sesiune")
    ts = core.now()
    reply = (note or "").strip() or None
    c.execute("BEGIN IMMEDIATE")
    try:
        if reopen:
            c.execute(
                "UPDATE plan_comments SET status='deschis', resolved_by=NULL, resolved_at=NULL WHERE id=?",
                (cm["id"],)
            )
        else:
            c.execute(
                "UPDATE plan_comments SET status='rezolvat', reply_text=COALESCE(?, reply_text), resolved_by=?, resolved_at=? WHERE id=?",
                (reply, author, ts, cm["id"])
            )
        core.bump(c)
        c.execute("COMMIT")
    except BaseException:
        if c.in_transaction:
            c.execute("ROLLBACK")
        raise
    return _comment_row(c.execute("SELECT * FROM plan_comments WHERE id=?", (cm["id"],)).fetchone())


def request_changes(c, sid, doc_name, author="owner", version=None, summary=None):
    """Trimite in lot comentariile deschise spre ajustare si trezeste autorul planului in canal."""
    core.get_session(c, sid)
    ensure_schema(c)
    author = core._actor(c, sid, author)
    ts = core.now()
    summary = (summary or "").strip()
    c.execute("BEGIN IMMEDIATE")
    try:
        row = _get_version_row(c, sid, doc_name, version)
        if row["status"] == "aprobat":
            raise core.CanalError("planul este deja aprobat (Proceed)")
        if row["status"] not in ("in_revizie", "modificari_cerute"):
            raise core.CanalError(f"versiunea v{row['version']} e «{row['status']}»: modificări se cer doar pe cea curentă")
        open_cm = c.execute(
            "SELECT * FROM plan_comments WHERE session=? AND doc_name=? AND version=? AND status='deschis' ORDER BY id ASC",
            (sid, row["doc_name"], row["version"])
        ).fetchall()
        if not open_cm and not summary:
            raise core.CanalError("adaugă cel puțin un comentariu pe secțiuni sau o notă înainte să ceri modificări")
        # destinatarul mesajului de după commit, validat ÎNAINTE de aplicare: dacă autorul planului a fost
        # eliminat între timp, core.post ar eșua după COMMIT — stare aplicată + eroare înșelătoare
        dest = c.execute("SELECT status FROM participants WHERE session=? AND handle=?",
                         (sid, row["author"])).fetchone()
        if not dest or dest["status"] == "eliminat":
            raise core.CanalError(
                f"autorul planului «{row['author']}» nu mai e participant activ — "
                "modificările nu au fost aplicate; reactivează-l sau cere altcuiva ajustarea")
        c.execute(
            "UPDATE plans SET status='modificari_cerute', updated_at=? WHERE id=? AND status<>'aprobat'",
            (ts, row["id"])
        )
        core.bump(c)
        c.execute("COMMIT")
    except BaseException:
        if c.in_transaction:
            c.execute("ROLLBACK")
        raise

    lines = [
        f"🔄 Modificări cerute pe planul `{row['doc_name']}` (**v{row['version']}**) — {row['title']}:"
    ]
    if summary:
        lines.append(f"\n> {summary}")
    for cm in open_cm:
        sec = cm["section_title"] or cm["section_anchor"]
        q = (cm["quote"] or "").strip() if "quote" in cm.keys() else ""
        q_part = f" «{q[:140]}{'…' if len(q) > 140 else ''}» →" if q else ""
        lines.append(f"- **#{cm['id']} [{sec}]**:{q_part} {cm['text']}")
    lines.append(
        f"\nAjustează planul, marchează rezolvările și depune **v{int(row['version']) + 1}** (`canal plan depune --doc {row['doc_name']}`)."
    )
    try:
        msg = core.post(c, sid, author, "\n".join(lines), catre=row["author"], tip="întrebare")
    except core.CanalError:
        msg = None  # starea e aplicată (A2)
    return {
        "doc_name": row["doc_name"],
        "version": int(row["version"]),
        "status": "modificari_cerute",
        "comments_sent": len(open_cm),
        "message": msg,
    }


def proceed_plan(c, sid, doc_name, author="owner", version=None, note=None,
                 create_tasks=False, next_phase="implementare"):
    """Poarta Proceed: aproba planul (exclusiv owner), trece faza in `implementare`,
    creeaza optional sarcinile `[ID]` pe Tablou si posteaza decizia in canal."""
    core.get_session(c, sid)
    ensure_schema(c)
    author = core._actor(c, sid, author)
    if author != "owner":
        raise core.CanalError("doar owner-ul poate aproba Proceed")
    if next_phase not in PHASES:
        raise core.CanalError(f"fază invalidă ({' | '.join(PHASES)})")

    # A3: sarcinile se pre-validează ÎNAINTE de aprobarea comisă — un autor eliminat
    # (pistă implicită) sau un titlu lipsă nu lasă plan aprobat + sarcini pe jumătate.
    sarcini_planificate = []
    if create_tasks:
        row_pre = _get_version_row(c, sid, doc_name, version)
        existing_pre, _ = core.derive(core.board_events(c, sid))
        existing_ids_pre = {t["task"] for t in existing_pre}
        activi = {p["handle"] for p in core.participants(c, sid) if p["status"] != "eliminat"}
        for pt in parse_plan_tasks(row_pre["content"]):
            if pt["task"] in existing_ids_pre:
                continue
            if not (pt["titlu"] or "").strip():
                raise core.CanalError(f"sarcina {pt['task']} din plan nu are titlu — Proceed oprit înainte de aprobare")
            pista = pt["pista"] if (pt["pista"] and pt["pista"] in activi) else row_pre["author"]
            if pista not in activi:
                raise core.CanalError(
                    f"autorul planului «{row_pre['author']}» nu mai e activ și sarcina {pt['task']} "
                    "nu are pistă activă — Proceed oprit înainte de aprobare")
            sarcini_planificate.append((pt, pista))

    ts = core.now()
    note_clean = (note or "").strip() or None
    c.execute("BEGIN IMMEDIATE")
    try:
        row = _get_version_row(c, sid, doc_name, version)
        if row["status"] == "aprobat":
            raise core.CanalError(f"planul «{row['doc_name']}» v{row['version']} este deja aprobat (Proceed)")
        if row["status"] not in ("in_revizie", "modificari_cerute"):
            raise core.CanalError(f"planul «{row['doc_name']}» v{row['version']} are starea «{row['status']}» și nu poate fi aprobat")
        c.execute(
            "UPDATE plans SET status='aprobat', approved_at=?, approved_by=?, approved_note=?, updated_at=? WHERE id=? AND status IN ('in_revizie','modificari_cerute')",
            (ts, author, note_clean, ts, row["id"])
        )
        # Celelalte versiuni anterioare ale aceluiasi plan raman inlocuite
        c.execute(
            "UPDATE plans SET status='inlocuit', updated_at=? WHERE session=? AND doc_name=? AND id<>? AND status IN ('in_revizie','modificari_cerute')",
            (ts, sid, row["doc_name"], row["id"])
        )
        c.execute("UPDATE sessions SET phase=? WHERE id=?", (next_phase, sid))
        core.bump(c)
        c.execute("COMMIT")
    except BaseException:
        if c.in_transaction:
            c.execute("ROLLBACK")
        raise

    created_tasks, task_errors = [], []
    for pt, pista in sarcini_planificate:
        try:
            core.add_task(
                c, sid, "owner", pt["task"], pt["titlu"], pista=pista,
                text=f"Creat automat la Proceed din {row['doc_name']} v{row['version']}"
            )
            created_tasks.append(pt["task"])
        except core.CanalError as e:
            task_errors.append(f"{pt['task']}: {e}")

    extra = []
    if note_clean:
        extra.append(f"Notă owner: {note_clean}")
    if created_tasks:
        extra.append(f"Sarcini create pe Tablou ({len(created_tasks)}): {', '.join(created_tasks)}")
    if task_errors:
        extra.append("⚠ Sarcini necreate: " + "; ".join(task_errors))
    try:
        msg = core.post(
        c, sid, "owner",
        f"🚀 **PROCEED aprobat** pentru `{row['doc_name']}` (**v{row['version']}** — {row['title']}).\n"
        f"Faza sesiunii a trecut automat la **`{next_phase}`** — codul este deblocat pentru implementare."
        + ("\n" + "\n".join(extra) if extra else ""),
        catre="toți", tip="decizie"
        )
    except core.CanalError:
        msg = None  # aprobarea e comisă (A2)
    return {
        "doc_name": row["doc_name"],
        "version": int(row["version"]),
        "status": "aprobat",
        "approved_at": ts,
        "approved_by": "owner",
        "approved_note": note_clean,
        "phase": next_phase,
        "created_tasks": created_tasks,
        "task_errors": task_errors,
        "message": msg,
    }


def cli_main(argv=None):
    """Subcomenzi CLI: depune | comentarii | rezolva | stare | proceed."""
    p = argparse.ArgumentParser(prog="canal plan", description="Gestionare planuri, review pe secțiuni și Proceed Gate")
    p.add_argument("--sesiune", "-s")
    sub = p.add_subparsers(dest="cmd", required=True)

    s_dep = sub.add_parser("depune", help="Depune un plan nou sau o versiune revizuită (v1, v2...)")
    s_dep.add_argument("--de", required=True, help="handle-ul autorului")
    s_dep.add_argument("--fisier", "-f", help="fișier .md/.txt local")
    s_dep.add_argument("--doc", help="numele documentului în canal (păstrează-l identic între v1 și v2)")
    s_dep.add_argument("--titlu", help="titlul planului (implicit din primul # H1)")
    s_dep.add_argument("--fara-anunt", action="store_true", help="nu posta în canal")
    s_dep.add_argument("--pastrare-faza", action="store_true", help="nu schimba faza sesiunii în planificare")

    s_cm = sub.add_parser("comentarii", help="Listează comentariile de review ale unui plan")
    s_cm.add_argument("--doc", required=True)
    s_cm.add_argument("--ver", type=int)
    s_cm.add_argument("--doar-deschise", action="store_true")
    s_cm.add_argument("--json", action="store_true")

    s_rz = sub.add_parser("rezolva", help="Marchează un comentariu ca rezolvat (sau --redeschide)")
    s_rz.add_argument("--de", required=True)
    s_rz.add_argument("--id", type=int, required=True)
    s_rz.add_argument("--nota", default="")
    s_rz.add_argument("--redeschide", action="store_true")

    s_st = sub.add_parser("stare", help="Arată starea planului/planurilor (în revizie / modificări cerute / Proceed)")
    s_st.add_argument("--doc")
    s_st.add_argument("--json", action="store_true")

    s_pr = sub.add_parser("proceed", help="Aprobă planul (doar owner) și deblochează faza implementare")
    s_pr.add_argument("--de", default="owner")
    s_pr.add_argument("--doc", required=True)
    s_pr.add_argument("--ver", type=int)
    s_pr.add_argument("--nota", default="")
    s_pr.add_argument("--creeaza-sarcini", action="store_true")

    a = p.parse_args(argv)
    c = core.connect()
    try:
        sid = core.resolve_session(c, a.sesiune)
        if a.cmd == "depune":
            res = submit_plan(
                c, sid, a.de, doc_name=a.doc, title=a.titlu,
                content=None if a.fisier else (None if a.doc else sys.stdin.read()),
                doc_file=a.fisier, announce=not a.fara_anunt, enter_planning=not a.pastrare_faza
            )
            print(f"ok: {res['doc_name']} v{res['version']} [{res['status']}] (fază: {res['phase']})")
        elif a.cmd == "comentarii":
            info = get_plan(c, sid, a.doc, a.ver)
            cms = info["comments"]
            if a.doar_deschise:
                cms = [cm for cm in cms if cm["status"] == "deschis"]
            if a.json:
                print(json.dumps(cms, ensure_ascii=False, indent=2))
            elif not cms:
                print(f"(niciun comentariu pe {info['plan']['doc_name']} v{info['plan']['version']})")
            else:
                for cm in cms:
                    rep = f" | răspuns ({cm['resolved_by']}): {cm['reply_text']}" if cm.get("reply_text") else ""
                    print(f"#{cm['id']} [{cm['status']}] [{cm['section_title']}] ({cm['author']}): {cm['text']}{rep}")
        elif a.cmd == "rezolva":
            cm = resolve_comment(c, sid, a.id, a.de, note=a.nota, reopen=a.redeschide)
            print(f"ok: #{cm['id']} -> {cm['status']}")
        elif a.cmd == "stare":
            if a.doc:
                info = get_plan(c, sid, a.doc)
                if a.json:
                    print(json.dumps(info, ensure_ascii=False, indent=2))
                else:
                    pl = info["plan"]
                    ap = f" · aprobat de {pl['approved_by']} la {pl['approved_at']}" if pl.get("approved_at") else ""
                    print(f"{pl['doc_name']} v{pl['version']} [{pl['status']}]{ap} | {pl['open_comments']} deschise, {pl['resolved_comments']} rezolvate | fază: {info['phase']}")
            else:
                pls = list_plans(c, sid)
                if a.json:
                    print(json.dumps({"phase": get_phase(c, sid), "plans": pls}, ensure_ascii=False, indent=2))
                elif not pls:
                    print(f"(niciun plan depus în {sid}; fază: {get_phase(c, sid)})")
                else:
                    for pl in pls:
                        print(f"{pl['doc_name']} v{pl['version']} [{pl['status']}] — {pl['title']} ({pl['open_comments']} deschise)")
        elif a.cmd == "proceed":
            res = proceed_plan(c, sid, a.doc, author=a.de, version=a.ver, note=a.nota, create_tasks=a.creeaza_sarcini)
            print(f"ok: Proceed {res['doc_name']} v{res['version']} -> fază {res['phase']}")
    except core.CanalError as e:
        print(f"eroare: {e}", file=sys.stderr)
        sys.exit(1)
    finally:
        c.close()


if __name__ == "__main__":
    cli_main()
