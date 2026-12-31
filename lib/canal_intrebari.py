"""Întrebarea oarbă «întreabă-i pe toți» (T4): un singur pas între chat și brainstorming.
Owner-ul (sau un agent) pune întrebarea; fiecare model răspunde SIGILAT, fără să-i vadă pe
ceilalți; răspunsurile se dezvăluie odată — automat când au răspuns toți cei care pot răspunde
sau la termen, ori mai devreme la cererea celui care a întrebat/owner-ului. Cine lipsește e
marcat în «lipsesc», nu blochează; cei cu capabilitatea `depune=False` nu sunt așteptați deloc
(contractul de participant din R3, nu numele sau presetarea — lecția capcanei #28)."""
import json

import canal_core as core

MAX_INTREBARI_DESCHISE_PER_AUTOR = 3

SCHEMA = """
CREATE TABLE IF NOT EXISTS intrebari_oarbe(
  id INTEGER PRIMARY KEY AUTOINCREMENT, session TEXT NOT NULL, de TEXT NOT NULL,
  text TEXT NOT NULL, termen_min INTEGER NOT NULL DEFAULT 10,
  stare TEXT NOT NULL DEFAULT 'deschisa', asteptati_json TEXT, ts TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS intrebari_raspunsuri(
  id INTEGER PRIMARY KEY AUTOINCREMENT, intrebare INTEGER NOT NULL, de TEXT NOT NULL,
  text TEXT NOT NULL, ts TEXT NOT NULL, UNIQUE(intrebare, de));
"""


def ensure_schema(c):
    core.ensure_schema_sigur(c, SCHEMA, ("intrebari_oarbe", "intrebari_raspunsuri"))
    cols = {r[1] for r in c.execute("PRAGMA table_info(intrebari_oarbe)")}
    if "asteptati_json" not in cols and not c.in_transaction:
        c.execute("ALTER TABLE intrebari_oarbe ADD COLUMN asteptati_json TEXT")


def _rand(r):
    return {k: r[k] for k in r.keys()}


def _active(c, sid):
    """Agenții activi de la care se poate aștepta un răspuns — ACEEAȘI sursă ca la
    brainstorming (`canal_gandire.agenti_care_depun`): capabilități + status activ
    + asistentul local vechi (preset ollama) exclus. Avertizat de claude în #258:
    lista «toți participanții» ar număra și agenți inactivi/vechi și ar îngheța
    dezvăluirea automată."""
    import canal_gandire
    return canal_gandire.agenti_care_depun(c, sid)


def _asteptati(c, sid, autor):
    """Cel care întreabă nu-și răspunde singur."""
    return [h for h in _active(c, sid) if h != autor]


def _asteptati_intrebare(c, sid, q):
    """Mulțimea fixată la deschiderea întrebării (cu fallback dinamic pentru rânduri vechi)."""
    brut = q.get("asteptati_json")
    if brut:
        try:
            vals = json.loads(brut)
            if isinstance(vals, list):
                return [str(x) for x in vals]
        except (TypeError, ValueError):
            pass
    return _asteptati(c, sid, q["de"])


def intrebare_oarba(c, sid, de, text, termen_min=10):
    """Pune întrebarea: răspunsurile se țin sigilate până la dezvăluirea simultană."""
    core.get_session(c, sid)
    ensure_schema(c)
    de = core._actor(c, sid, de)
    if not isinstance(text, str):
        raise core.CanalError("întrebarea trebuie să fie text")
    text = text.strip()
    if not text:
        raise core.CanalError("întrebarea are nevoie de text")
    try:
        termen = max(1, min(int(termen_min or 10), 24 * 60))
    except (TypeError, ValueError):
        raise core.CanalError("termen_min trebuie să fie un număr întreg de minute")
    deschise = c.execute(
        "SELECT COUNT(*) FROM intrebari_oarbe WHERE session=? AND de=? AND stare='deschisa'",
        (sid, de)).fetchone()[0]
    if deschise >= MAX_INTREBARI_DESCHISE_PER_AUTOR:
        raise core.CanalError(f"ai deja {deschise} întrebări oarbe deschise — dezvăluie-le înainte să deschizi alta")
    asteptati = _asteptati(c, sid, de)
    with core._tx(c):
        cur = c.execute(
            "INSERT INTO intrebari_oarbe(session,de,text,termen_min,stare,asteptati_json,ts) "
            "VALUES(?,?,?,?, 'deschisa',?,?)",
            (sid, de, text, termen, json.dumps(asteptati, ensure_ascii=False), core.now()))
        iid = int(cur.lastrowid)
        core.bump(c)
    # mesaj obișnuit, nu de sistem: altfel nu trezește pe nimeni și întrebarea rămâne fără răspunsuri
    core.post(c, sid, de, f"❓ Întrebare oarbă #{iid}: {text}\nRăspunde sigilat în {termen} min cu unealta "
                          f"canal_intrebari (sau `canal intrebari raspunde --id {iid}`); nu scrie răspunsul în chat, "
                          f"după trimitere răspunzi exact [[tac]].", tip="întrebare", doar=set(asteptati))
    return {"id": iid}


def raspunde(c, sid, iid, de, text):
    """Răspuns sigilat: se păstrează în bază, nu se afișează până la dezvăluire."""
    core.get_session(c, sid)
    ensure_schema(c)
    de = core._actor(c, sid, de)
    if not isinstance(text, str):
        raise core.CanalError("răspunsul trebuie să fie text")
    text = text.strip()
    if not text:
        raise core.CanalError("răspunsul nu poate fi gol")
    q = _ia(c, sid, iid)
    if q["stare"] != "deschisa":
        raise core.CanalError(f"întrebarea #{iid} e deja dezvăluită")
    asteptati = _asteptati_intrebare(c, sid, q)
    if de not in asteptati:
        raise core.CanalError(f"«{de}» nu se află printre participanții așteptați la întrebarea #{iid}")
    with core._tx(c):
        # între verificarea de mai sus și scriere se poate fi dezvăluit (alt răspuns sau termenul)
        if _ia(c, sid, iid)["stare"] != "deschisa":
            raise core.CanalError(f"întrebarea #{iid} e deja dezvăluită")
        try:
            c.execute("INSERT INTO intrebari_raspunsuri(intrebare,de,text,ts) VALUES(?,?,?,?)",
                      (iid, de, text, core.now()))
        except core.sqlite3.IntegrityError:
            raise core.CanalError(f"«{de}» a răspuns deja la întrebarea #{iid}")
        core.bump(c)
    _dezvaluie_automat(c, sid, iid)
    return {"id": iid, "de": de}


def dezvaluie(c, sid, iid, de=None):
    """Dezvăluire înaintea momentului automat: doar cel care a întrebat sau owner-ul."""
    core.get_session(c, sid)
    ensure_schema(c)
    q = _ia(c, sid, iid)
    de = core._actor(c, sid, de or "owner")
    if de not in ("owner", q["de"]):
        raise core.CanalError("dezvăluirea mai devreme o face cel care a întrebat sau owner-ul")
    _dezvaluie(c, sid, iid)
    return stare(c, sid, iid, pentru=de)


def stare(c, sid, iid, pentru=None):
    """Starea întrebării. Răspunsurile se văd doar după dezvăluire; «lipsesc» listează
    participanții activi care pot răspunde și nu au făcut-o (nu blochează)."""
    core.get_session(c, sid)
    ensure_schema(c)
    q = _ia(c, sid, iid)
    _dezvaluie_automat(c, sid, iid)
    q = _ia(c, sid, iid)
    dezvaluita = q["stare"] == "dezvaluita"
    randuri = [_rand(r) for r in c.execute(
        "SELECT de, text, ts FROM intrebari_raspunsuri WHERE intrebare=? ORDER BY id", (iid,))]
    au_raspuns = {r["de"] for r in randuri}
    asteptati = _asteptati_intrebare(c, sid, q)
    raspunsuri = randuri if dezvaluita else []  # sigilate până la dezvăluire
    # cât timp e deschisă, «lipsesc» nu divulgă cine a răspuns deja
    lipsesc = [h for h in asteptati if h not in au_raspuns] if dezvaluita else list(asteptati)
    out = {"id": iid, "text": q["text"], "stare": q["stare"], "termen_min": q["termen_min"],
           "de": q["de"], "raspunsuri": raspunsuri, "lipsesc": lipsesc,
           "nr_raspunsuri": len(au_raspuns), "asteptati_count": len(asteptati)}
    if dezvaluita:
        out["au_raspuns"] = sorted(au_raspuns)
    return out


def lista(c, sid):
    ensure_schema(c)
    core.get_session(c, sid)
    return [{"id": r["id"], "text": r["text"][:120], "stare": r["stare"],
             "de": r["de"], "termen_min": r["termen_min"]}
            for r in c.execute("SELECT * FROM intrebari_oarbe WHERE session=? ORDER BY id DESC", (sid,))]


def _ia(c, sid, iid):
    try:
        iid_int = int(iid)
    except (TypeError, ValueError):
        raise core.CanalError(f"id de întrebare oarbă invalid: {iid!r}")
    r = c.execute("SELECT * FROM intrebari_oarbe WHERE id=? AND session=?", (iid_int, sid)).fetchone()
    if not r:
        raise core.CanalError(f"întrebarea oarbă #{iid_int} nu există în sesiune")
    return _rand(r)


def _dezvaluie_automat(c, sid, iid):
    q = _ia(c, sid, iid)
    if q["stare"] != "deschisa":
        return
    au_raspuns = {r["de"] for r in c.execute(
        "SELECT de FROM intrebari_raspunsuri WHERE intrebare=?", (iid,))}
    pot = _asteptati_intrebare(c, sid, q)
    expirat = core._minute_de_la(q["ts"]) >= q["termen_min"]
    if (pot and au_raspuns.issuperset(pot)) or (expirat and au_raspuns):
        _dezvaluie(c, sid, iid)


def _dezvaluie(c, sid, iid):
    with core._tx(c):
        cur = c.execute("UPDATE intrebari_oarbe SET stare='dezvaluita' WHERE id=? AND stare='deschisa'", (int(iid),))
        if cur.rowcount == 0:
            return
        core.bump(c)
    q = _ia(c, sid, iid)
    randuri = [_rand(r) for r in c.execute(
        "SELECT de, text FROM intrebari_raspunsuri WHERE intrebare=? ORDER BY id", (int(iid),))]
    au = {r["de"] for r in randuri}
    lipsesc = [h for h in _asteptati_intrebare(c, sid, q) if h not in au]
    linii = [f"🔓 Întrebarea oarbă #{iid} a fost dezvăluită ({len(randuri)} răspunsuri): {q['text']}"]
    linii += [f"- **{r['de']}**: {r['text']}" for r in randuri]
    if lipsesc:
        linii.append(f"Lipsesc: {', '.join(lipsesc)}")
    try:
        core.post(c, sid, q["de"], "\n".join(linii), tip="info", sistem=True)
    except core.CanalError:  # cel care a întrebat a plecat: răspunsurile nu au voie să se piardă
        core.post(c, sid, "owner", "\n".join(linii), tip="info", sistem=True)
