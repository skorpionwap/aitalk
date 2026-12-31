#!/usr/bin/env python3
"""Proiecte și arhiva sesiunilor șterse (Python 3 stdlib, fără dependențe).

Un proiect e un folder, cu un nume; sesiunile aparțin proiectului prin `project_dir`.
La ștergerea unei sesiuni rămân memoriile de proiect, documentele și un rezumat scris
fără AI (din datele din bază); restul se șterge. Arhiva stă în DATA/arhiva/<id>/,
separat de DATA/docs/<sesiune>, ca o sesiune nouă cu același id să nu moștenească nimic.
"""
import datetime
import json
import os
import re
import shutil

import canal_core as core

SCHEMA = """
CREATE TABLE IF NOT EXISTS projects(
  dir TEXT PRIMARY KEY, name TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS archive(
  id TEXT PRIMARY KEY, session TEXT NOT NULL, name TEXT NOT NULL, goal TEXT NOT NULL DEFAULT '',
  project_dir TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, deleted_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS project_maps(
  dir TEXT PRIMARY KEY, content TEXT NOT NULL, updated_at TEXT NOT NULL, updated_by TEXT NOT NULL DEFAULT 'owner');
"""

ID_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_.\-]{0,95}$")


def ensure_schema(c):
    core.ensure_schema_sigur(c, SCHEMA, ("projects", "archive", "project_maps"))


def _cale(p):
    return os.path.abspath(os.path.expanduser((p or "").strip()))


# ───────────────────────── proiecte ─────────────────────────
def register(c, folder, name=""):
    """Înregistrează un folder ca proiect (sau îi schimbă numele)."""
    ensure_schema(c)
    if not (folder or "").strip():
        raise core.CanalError("proiectul are nevoie de un folder")
    d = _cale(folder)
    if not os.path.isdir(d):
        raise core.CanalError(f"folderul de proiect nu există: {folder!r}")
    name = (name or "").strip()[:80]
    vechi = c.execute("SELECT name FROM projects WHERE dir=?", (d,)).fetchone()
    name = name or (vechi["name"] if vechi else os.path.basename(d) or d)
    c.execute("INSERT INTO projects(dir,name,created_at) VALUES(?,?,?) "
              "ON CONFLICT(dir) DO UPDATE SET name=excluded.name", (d, name, core.now()))
    core.bump(c)
    return {"dir": d, "nume": name}


def unregister(c, folder):
    """Scoate proiectul din listă. Folderul de pe disc nu e atins."""
    ensure_schema(c)
    d = _cale(folder)
    if not c.execute("SELECT 1 FROM projects WHERE dir=?", (d,)).fetchone():
        raise core.CanalError(f"proiect neînregistrat: {folder!r}")
    if c.execute("SELECT 1 FROM sessions WHERE project_dir=?", (d,)).fetchone():
        raise core.CanalError("proiectul are încă sesiuni — șterge-le întâi")
    c.execute("DELETE FROM projects WHERE dir=?", (d,))
    core.bump(c)


def list_projects(c):
    """Proiectele înregistrate plus folderele folosite de sesiuni sau de arhivă.
    Sesiunile fără folder stau împreună, la dir="" (mereu ultimele)."""
    ensure_schema(c)
    out = {}

    def proiect(d):
        if d not in out:
            out[d] = {"dir": d, "nume": (os.path.basename(d) or d) if d else "Fără proiect",
                      "inregistrat": False, "sesiuni": [], "arhive": 0, "memorii": 0}
        return out[d]

    for r in c.execute("SELECT dir,name FROM projects ORDER BY name"):
        p = proiect(r["dir"])
        p["nume"], p["inregistrat"] = r["name"], True
    for s in core.list_sessions(c):
        proiect(s.get("project_dir") or "")["sesiuni"].append(
            {"id": s["id"], "name": s["name"], "goal": s["goal"], "closed_at": s["closed_at"]})
    for r in c.execute("SELECT project_dir, COUNT(*) AS n FROM archive GROUP BY project_dir"):
        proiect(r["project_dir"])["arhive"] = r["n"]
    if c.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='project_memory'").fetchone():
        for r in c.execute("SELECT project_dir, COUNT(*) AS n FROM project_memory GROUP BY project_dir"):
            if r["project_dir"] not in ("", "*global*"):
                proiect(r["project_dir"])["memorii"] = r["n"]
    return sorted(out.values(), key=lambda p: not p["dir"])


# ───────────────────────── rezumatul (fără AI) ─────────────────────────
def _scurt(text, n=300):
    t = " ".join((text or "").split())
    return t[:n] + "…" if len(t) > n else t


def rezumat(c, sid):
    """Rezumatul unei sesiuni, numai din fapte aflate în bază. Mesajele private nu intră."""
    s = core.get_session(c, sid)
    linii = [f"# {s['name']}", "",
             f"- Scop: {s['goal'] or '(nespecificat)'}",
             f"- Proiect: {s['project_dir'] or '(fără)'}",
             f"- Perioada: {s['created_at']} → {core.now()}", ""]

    autori = c.execute("SELECT de, COUNT(*) AS n FROM messages WHERE session=? AND privat=0 AND sistem=0 "
                       "GROUP BY de ORDER BY n DESC", (sid,)).fetchall()
    if autori:
        linii += ["## Cine a scris", ""] + [f"- {r['de']}: {r['n']} mesaje" for r in autori] + [""]

    tasks, _ = core.derive(core.board_events(c, sid))
    if tasks:
        linii += ["## Sarcini", ""]
        for t in tasks:
            dovada = next((h.get("modificari") for h in reversed(t["istoric"]) if h.get("modificari")), None)
            extra = f" — dovada: {json.dumps(dovada, ensure_ascii=False)}" if dovada else ""
            linii.append(f"- {t['task']} [{t['stare']}] {_scurt(t['titlu'], 160)} ({t['pista']}){extra}")
        linii.append("")

    for titlu, tip in (("Decizii", "decizie"), ("Blocaje ridicate", "blocaj")):
        rows = c.execute("SELECT n, de, text FROM messages WHERE session=? AND tip=? AND privat=0 AND sistem=0 "
                         "ORDER BY n", (sid, tip)).fetchall()
        if rows:
            linii += [f"## {titlu}", ""] + [f"- #{r['n']} {r['de']}: {_scurt(r['text'])}" for r in rows] + [""]
    return "\n".join(linii).rstrip() + "\n"


# ───────────────────────── arhiva ─────────────────────────
def _radacina():
    return os.path.join(core.DATA, "arhiva")


def _id_liber(c, sid):
    baza = f"{sid}-{datetime.datetime.now():%Y%m%d-%H%M%S}"
    aid, i = baza, 2
    while (os.path.exists(os.path.join(_radacina(), aid))
           or c.execute("SELECT 1 FROM archive WHERE id=?", (aid,)).fetchone()):
        aid, i = f"{baza}-{i}", i + 1
    return aid


def pregateste(c, sid):
    """Scrie rezumatul și mută documentele în arhivă. Se cheamă ÎNAINTE de ștergerea
    din bază: dacă ceva nu merge aici, sesiunea rămâne întreagă."""
    ensure_schema(c)
    s = core.get_session(c, sid)
    import canal_acp as acp  # aici, ca să nu se importe în cerc
    text = acp.redacteaza(rezumat(c, sid))
    aid = _id_liber(c, sid)
    folder = os.path.join(_radacina(), aid)
    os.makedirs(folder)
    docs = os.path.join(core.DATA, "docs", sid)
    a = {"id": aid, "session": sid, "name": s["name"], "goal": s["goal"],
         "project_dir": s["project_dir"], "created_at": s["created_at"], "deleted_at": core.now(),
         "_folder": folder, "_docs": docs, "_mutat": False}
    try:
        core.scrie_atomic(os.path.join(folder, "rezumat.md"), text.encode("utf-8"))
        if os.path.isdir(docs):
            os.rename(docs, os.path.join(folder, "documente"))
            a["_mutat"] = True
    except OSError as e:
        anuleaza(a)
        raise core.CanalError(f"nu pot arhiva sesiunea, deci nu o șterg: {e}")
    return a


def inscrie(c, a):
    c.execute("INSERT INTO archive(id,session,name,goal,project_dir,created_at,deleted_at) VALUES(?,?,?,?,?,?,?)",
              tuple(a[k] for k in ("id", "session", "name", "goal", "project_dir", "created_at", "deleted_at")))


def anuleaza(a):
    """Pune documentele la loc și șterge arhiva începută (ștergerea sesiunii a eșuat)."""
    if a["_mutat"]:
        os.rename(os.path.join(a["_folder"], "documente"), a["_docs"])
        a["_mutat"] = False
    shutil.rmtree(a["_folder"], ignore_errors=True)


def _folder(aid):
    if not ID_RE.match(aid or "") or ".." in aid:
        raise core.CanalError(f"id de arhivă invalid: {aid!r}")
    return os.path.join(_radacina(), aid)


def _documente(aid):
    d = os.path.join(_folder(aid), "documente")
    if not os.path.isdir(d):
        return []
    return sorted(n for n in os.listdir(d)
                  if not n.startswith(".tmp.") and os.path.isfile(os.path.join(d, n))
                  and not os.path.islink(os.path.join(d, n)))


def list_archive(c, project_dir=None):
    ensure_schema(c)
    q, p = "SELECT * FROM archive", ()
    if project_dir is not None:
        q, p = q + " WHERE project_dir=?", (_cale(project_dir) if project_dir else "",)
    return [dict(r, documente=_documente(r["id"]))
            for r in c.execute(q + " ORDER BY deleted_at DESC, id DESC", p)]


def get_archive(c, aid):
    ensure_schema(c)
    r = c.execute("SELECT * FROM archive WHERE id=?", (aid,)).fetchone()
    if not r:
        raise core.CanalError(f"arhiva «{aid}» nu există")
    try:
        with open(os.path.join(_folder(aid), "rezumat.md"), encoding="utf-8", errors="replace") as f:
            text = f.read()
    except OSError:
        text = ""
    return dict(r, documente=_documente(aid), rezumat=text)


def read_archive_doc(c, aid, name):
    get_archive(c, aid)
    if name not in _documente(aid):
        raise core.CanalError(f"document inexistent: {name!r}")
    with open(os.path.join(_folder(aid), "documente", name), encoding="utf-8", errors="replace") as f:
        return f.read()


def delete_archive(c, aid):
    """Șterge definitiv ce a rămas dintr-o sesiune ștearsă (memoriile de proiect rămân)."""
    get_archive(c, aid)
    shutil.rmtree(_folder(aid), ignore_errors=True)
    c.execute("DELETE FROM archive WHERE id=?", (aid,))
    core.bump(c)


# ───────────────────────── harta proiectului (PROJECT_MAP.md) ─────────────────────────
_IGNOR_HARTA = {".git", "node_modules", "target", ".venv", "venv", "__pycache__", "dist", "build", ".next", ".nuxt", ".cache"}
_CHEIE_HARTA = ("README.md", "CLAUDE.md", "REGULI.md", "package.json", "Cargo.toml", "pyproject.toml",
                "go.mod", "Makefile", "docker-compose.yml", "PROJECT_MAP.md")
MAX_HARTA_CHARS = 32_000


def genereaza_schelet_harta(folder):
    """Generator determinist (fără LLM) pentru un PROJECT_MAP.md compact pe max 2 nivele."""
    d = _cale(folder)
    if not os.path.isdir(d):
        raise core.CanalError(f"folderul de proiect nu există: {folder!r}")
    nume = os.path.basename(d) or d
    linii = [f"# PROJECT MAP — {nume}", "", "## Structură (2 nivele)"]
    try:
        intrari = sorted(os.listdir(d))
    except OSError as e:
        raise core.CanalError(f"nu pot citi folderul {d}: {e}")
    chei_gasite = []
    for item in intrari:
        if item in _IGNOR_HARTA or (item.startswith(".") and item not in (".agents", ".github")):
            continue
        cale = os.path.join(d, item)
        if os.path.isdir(cale):
            sub = []
            try:
                for s in sorted(os.listdir(cale)):
                    if s in _IGNOR_HARTA or s.startswith("."):
                        continue
                    sub.append(s + ("/" if os.path.isdir(os.path.join(cale, s)) else ""))
            except OSError:
                pass
            rez = ", ".join(sub[:12]) + (f" (+{len(sub) - 12})" if len(sub) > 12 else "")
            linii.append(f"- `{item}/` — {rez or '(gol)'}")
        else:
            if item in _CHEIE_HARTA:
                chei_gasite.append(item)
    if chei_gasite:
        linii += ["", "## Fișiere cheie la rădăcină", ", ".join(f"`{k}`" for k in chei_gasite)]
    linii += [
        "",
        "## Comenzi build / test (completează)",
        "- Test: ``",
        "- Build: ``",
        "",
        "## Zone critice & capcane cunoscute (completează)",
        "- (ex. nu rula build peste dev server activ pe același folder)",
    ]
    return "\n".join(linii) + "\n"


def get_harta(c, project_dir):
    """Citește harta proiectului: din DB dacă a fost salvată, altfel din PROJECT_MAP.md din folder."""
    ensure_schema(c)
    d = _cale(project_dir) if (project_dir or "").strip() else ""
    if not d:
        return {"project_dir": "", "content": "", "updated_at": "", "updated_by": "", "sursa": "lipsa"}
    r = c.execute("SELECT content, updated_at, updated_by FROM project_maps WHERE dir=?", (d,)).fetchone()
    if r and (r["content"] or "").strip():
        return {"project_dir": d, "content": r["content"], "updated_at": r["updated_at"],
                "updated_by": r["updated_by"], "sursa": "baza"}
    fisier = os.path.join(d, "PROJECT_MAP.md")
    if os.path.isfile(fisier):
        try:
            with open(fisier, encoding="utf-8", errors="replace") as f:
                txt = f.read(MAX_HARTA_CHARS)
            ts = datetime.datetime.fromtimestamp(os.path.getmtime(fisier), tz=datetime.timezone.utc).isoformat(timespec="seconds")
            return {"project_dir": d, "content": txt, "updated_at": ts, "updated_by": "fisier", "sursa": "fisier"}
        except OSError:
            pass
    return {"project_dir": d, "content": "", "updated_at": "", "updated_by": "", "sursa": "lipsa"}


def set_harta(c, project_dir, content, by="owner", scrie_fisier=False, suprascrie=False):
    """Salvează harta proiectului în DB (și opțional în PROJECT_MAP.md din folder)."""
    ensure_schema(c)
    if not (project_dir or "").strip():
        raise core.CanalError("sesiunea nu are folder de proiect (project_dir)")
    d = _cale(project_dir)
    txt = str(content or "")
    fisier = os.path.join(d, "PROJECT_MAP.md")
    if scrie_fisier:  # aceleași gărzi din interfață și din linia de comandă
        if os.path.islink(fisier):
            raise core.CanalError("PROJECT_MAP.md e un link spre alt loc: nu scriu prin el")
        if os.path.isfile(fisier) and not suprascrie:
            raise core.CanalError("PROJECT_MAP.md există deja în folder: confirmă suprascrierea")
    if len(txt) > MAX_HARTA_CHARS:
        raise core.CanalError(f"harta proiectului depășește {MAX_HARTA_CHARS} caractere — păstreaz-o compactă")
    ts = core.now()
    c.execute("INSERT INTO project_maps(dir,content,updated_at,updated_by) VALUES(?,?,?,?) "
              "ON CONFLICT(dir) DO UPDATE SET content=excluded.content, updated_at=excluded.updated_at, "
              "updated_by=excluded.updated_by", (d, txt, ts, (by or "owner").strip() or "owner"))
    if scrie_fisier and os.path.isdir(d):
        nou = not os.path.exists(fisier)
        core.scrie_atomic(fisier, txt, backup=True, pastreaza_mod=True)
        if nou:
            os.chmod(fisier, 0o644)
    core.bump(c)
    return {"project_dir": d, "content": txt, "updated_at": ts, "updated_by": (by or "owner").strip() or "owner",
            "sursa": "baza"}


def genereaza_harta(c, project_dir, by="owner", scrie_fisier=False, suprascrie=False):
    """Generează și salvează scheletul determinist de hartă pentru folderul proiectului."""
    txt = genereaza_schelet_harta(project_dir)
    return set_harta(c, project_dir, txt, by=by, scrie_fisier=scrie_fisier, suprascrie=suprascrie)
