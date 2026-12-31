"""Întrebări interactive de la agenți către owner — apar EXCLUSIV în ecranul «Acum → Cere atenția ta».

Spre deosebire de `canal_intrebari` (întrebări oarbe între agenți) și de mesajele din chat,
acest flux NU postează nimic în tabela `messages`: nici întrebarea, nici răspunsul owner-ului.
Când owner-ul răspunde din «Acum», răspunsul se salvează, apare în `canal_sync` (`raspunsuri_owner`)
și, dacă agentul este gestionat prin ACP, este trezit direct cu răspunsul printr-o comandă `prompt`
fără a polua chatul public."""
import json

import canal_core as core

TIPURI = ("da_nu", "alegere", "multipla", "scurt")
MAX_DESCHISE_PER_AGENT = 10
MAX_OPTIUNI = 12

SCHEMA = """
CREATE TABLE IF NOT EXISTS intrebari_owner(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  session TEXT NOT NULL,
  de TEXT NOT NULL,
  tip TEXT NOT NULL,
  intrebare TEXT NOT NULL,
  detalii TEXT NOT NULL DEFAULT '',
  optiuni_json TEXT NOT NULL DEFAULT '[]',
  permite_custom INTEGER NOT NULL DEFAULT 1,
  stare TEXT NOT NULL DEFAULT 'asteapta',
  raspuns_json TEXT,
  citit_de_agent INTEGER NOT NULL DEFAULT 0,
  ts TEXT NOT NULL,
  raspuns_la TEXT
);
"""


def ensure_schema(c):
    core.ensure_schema_sigur(c, SCHEMA, ("intrebari_owner",))


def _loads(raw, fallback):
    if not raw:
        return fallback
    try:
        v = json.loads(raw)
        return v if isinstance(v, type(fallback)) else fallback
    except (TypeError, ValueError):
        return fallback


def _view(r):
    return {
        "id": int(r["id"]),
        "session": r["session"],
        "de": r["de"],
        "tip": r["tip"],
        "intrebare": r["intrebare"],
        "detalii": r["detalii"] or "",
        "optiuni": _loads(r["optiuni_json"], []),
        "permite_custom": bool(r["permite_custom"]),
        "stare": r["stare"],
        "raspuns": _loads(r["raspuns_json"], {}) if r["raspuns_json"] else None,
        "ts": r["ts"],
        "raspuns_la": r["raspuns_la"],
    }


def _normalizeaza_optiuni(tip, optiuni):
    if tip == "da_nu" and not optiuni:
        return [{"id": "da", "label": "Da"}, {"id": "nu", "label": "Nu"}]
    if not optiuni:
        if tip in ("alegere", "multipla"):
            raise core.CanalError(f"tipul «{tip}» are nevoie de cel puțin 2 variante în «optiuni»")
        return []
    if not isinstance(optiuni, list):
        raise core.CanalError("«optiuni» trebuie să fie o listă")
    out = []
    vazute = set()
    for i, item in enumerate(optiuni[:MAX_OPTIUNI]):
        if isinstance(item, str):
            label = item.strip()
            oid = str(i + 1)
            desc = ""
        elif isinstance(item, dict):
            label = str(item.get("label") or item.get("text") or item.get("titlu") or "").strip()
            oid = str(item.get("id") or (i + 1)).strip()
            desc = str(item.get("descriere") or item.get("desc") or "").strip()
        else:
            continue
        if not label:
            continue
        if not oid or oid in vazute:
            oid = f"opt_{i + 1}"
        vazute.add(oid)
        entry = {"id": oid[:40], "label": label[:160]}
        if desc:
            entry["descriere"] = desc[:240]
        out.append(entry)
    if tip in ("alegere", "multipla") and len(out) < 2:
        raise core.CanalError(f"tipul «{tip}» are nevoie de cel puțin 2 variante valide")
    return out


def intreaba(c, sid, de, intrebare, tip="alegere", optiuni=None, permite_custom=True, detalii=""):
    """Înregistrează o întrebare interactivă pentru owner în «Acum → Cere atenția ta».
    NU scrie în chat."""
    core.get_session(c, sid)
    ensure_schema(c)
    de = core._actor(c, sid, de)
    tip = str(tip or "alegere").strip().lower()
    if tip not in TIPURI:
        raise core.CanalError(f"tip invalid: {tip!r} (acceptate: {', '.join(TIPURI)})")
    intrebare = str(intrebare or "").strip()
    if not intrebare:
        raise core.CanalError("textul întrebării lipsește")
    detalii = str(detalii or "").strip()[:1200]
    opts = _normalizeaza_optiuni(tip, optiuni)
    perm_custom = True if tip == "scurt" else bool(permite_custom)
    deschise = c.execute(
        "SELECT COUNT(*) FROM intrebari_owner WHERE session=? AND de=? AND stare='asteapta'",
        (sid, de)).fetchone()[0]
    if deschise >= MAX_DESCHISE_PER_AGENT:
        raise core.CanalError(
            f"ai deja {deschise} întrebări interactive în așteptare pentru owner; așteaptă răspunsurile lor")
    with core._tx(c):
        cur = c.execute(
            "INSERT INTO intrebari_owner(session,de,tip,intrebare,detalii,optiuni_json,permite_custom,stare,ts) "
            "VALUES(?,?,?,?,?,?,?,'asteapta',?)",
            (sid, de, tip, intrebare[:600], detalii, json.dumps(opts, ensure_ascii=False),
             1 if perm_custom else 0, core.now()))
        iid = int(cur.lastrowid)
        core.bump(c)
    return ia(c, sid, iid)


def ia(c, sid, iid):
    core.get_session(c, sid)
    ensure_schema(c)
    try:
        iid_int = int(iid)
    except (TypeError, ValueError):
        raise core.CanalError(f"id de întrebare invalid: {iid!r}")
    r = c.execute("SELECT * FROM intrebari_owner WHERE id=? AND session=?", (iid_int, sid)).fetchone()
    if not r:
        raise core.CanalError(f"întrebarea interactivă #{iid_int} nu există în sesiune")
    return _view(r)


def lista(c, sid, doar_asteapta=True, de=None):
    core.get_session(c, sid)
    ensure_schema(c)
    conds = ["session=?"]
    params = [sid]
    if doar_asteapta:
        conds.append("stare='asteapta'")
    if de:
        conds.append("de=?")
        params.append(str(de))
    ordine = "ASC" if doar_asteapta else "DESC"
    q = f"SELECT * FROM intrebari_owner WHERE {' AND '.join(conds)} ORDER BY id {ordine} LIMIT 50"
    return [_view(r) for r in c.execute(q, params)]


def formateaza_raspuns(q):
    r = q.get("raspuns") or {}
    if q.get("stare") == "anulata":
        return "anulat de owner (fără răspuns)"
    etichete = {o["id"]: o["label"] for o in (q.get("optiuni") or [])}
    parti = []
    sel = [etichete.get(str(x), str(x)) for x in (r.get("selectate") or [])]
    if sel:
        parti.append(", ".join(sel))
    custom = str(r.get("custom") or "").strip()
    if custom:
        parti.append(f"răspuns personalizat: {custom}")
    return " | ".join(parti) if parti else "(fără conținut)"


def _trezeste_agent(c, sid, q):
    """Trimite răspunsul owner-ului direct agentului ACP (fără mesaj în chat)."""
    try:
        import canal_acp as acp
        agent = acp.get_agent(c, sid, q["de"])
        if not agent:
            return False
        text = (
            f"Răspuns de la owner la întrebarea ta interactivă #{q['id']}:\n"
            f"Întrebare: {q['intrebare']}\n"
            f"Răspuns: {formateaza_raspuns(q)}\n"
            "Continuă lucrul ținând cont de acest răspuns."
        )
        acp._command(c, sid, "owner", q["de"], "prompt", {"text": text, "intrebare_owner": q["id"]})
        return True
    except Exception:
        return False


def raspunde(c, sid, iid, de, selectate=None, custom="", actiune="raspunde", trezeste=True):
    """Salvează răspunsul owner-ului și trezește direct agentul (NU scrie în chat)."""
    core.get_session(c, sid)
    ensure_schema(c)
    if de != "owner":
        raise core.CanalError("la întrebările interactive răspunde doar owner-ul")
    actiune = str(actiune or "raspunde").strip().lower()
    if actiune not in ("raspunde", "anuleaza"):
        raise core.CanalError("acțiune invalidă (raspunde | anuleaza)")
    q = ia(c, sid, iid)
    if q["stare"] != "asteapta":
        raise core.CanalError(f"întrebarea #{q['id']} a primit deja răspuns ({q['stare']})")
    if actiune == "anuleaza":
        stare = "anulata"
        payload = {}
    else:
        stare = "raspunsta"
        custom_txt = str(custom or "").strip()[:1000]
        sel_raw = selectate if isinstance(selectate, list) else ([selectate] if selectate not in (None, "") else [])
        opt_ids = {o["id"] for o in q["optiuni"]}
        sel = [str(x).strip() for x in sel_raw if str(x).strip()]
        if opt_ids and any(x not in opt_ids for x in sel):
            raise core.CanalError("o variantă selectată nu există în opțiunile întrebării")
        if q["tip"] in ("da_nu", "alegere") and len(sel) > 1:
            raise core.CanalError("pentru această întrebare se alege o singură variantă")
        if custom_txt and not q["permite_custom"] and q["tip"] != "scurt":
            raise core.CanalError("întrebarea nu permite răspuns personalizat")
        if not sel and not custom_txt:
            raise core.CanalError("alege o variantă sau scrie un răspuns")
        payload = {"selectate": sel, "custom": custom_txt}
    acum = core.now()
    with core._tx(c):
        cur = c.execute(
            "UPDATE intrebari_owner SET stare=?, raspuns_json=?, raspuns_la=?, citit_de_agent=0 "
            "WHERE id=? AND session=? AND stare='asteapta'",
            (stare, json.dumps(payload, ensure_ascii=False), acum, q["id"], sid))
        if cur.rowcount != 1:
            raise core.CanalError(f"întrebarea #{q['id']} a fost deja tratată")
        core.bump(c)
    nou = ia(c, sid, q["id"])
    trezit = _trezeste_agent(c, sid, nou) if trezeste else False
    return {**nou, "agent_trezit": trezit}


def revendica(c, sid, iid, inapoi=False):
    """Marchează răspunsul ca ajuns la agent. Întoarce False dacă ajunsese deja (pe celălalt drum)."""
    ensure_schema(c)
    nou, vechi = (0, 1) if inapoi else (1, 0)
    return c.execute("UPDATE intrebari_owner SET citit_de_agent=? WHERE id=? AND session=? AND citit_de_agent=?",
                     (nou, int(iid), sid, vechi)).rowcount == 1


def raspunsuri_noi(c, sid, handle, marcheaza=True):
    """Răspunsurile noi primite de la owner pentru `handle` (pentru `canal_sync`)."""
    core.get_session(c, sid)
    ensure_schema(c)
    randuri = list(c.execute(
        "SELECT * FROM intrebari_owner WHERE session=? AND de=? AND stare IN ('raspunsta','anulata') "
        "AND citit_de_agent=0 ORDER BY id ASC",
        (sid, str(handle))))
    if marcheaza and randuri:
        with core._tx(c):
            randuri = [r for r in randuri if revendica(c, sid, r["id"])]
    return [_view(r) for r in randuri]
