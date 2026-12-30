"""Întrebarea oarbă «întreabă-i pe toți» (T4): un singur pas între chat și brainstorming.
Owner-ul (sau un agent) pune întrebarea; fiecare model răspunde SIGILAT, fără să-i vadă pe
ceilalți; răspunsurile se dezvăluie odată — automat când au răspuns toți cei care pot răspunde
sau la termen, ori mai devreme la cererea celui care a întrebat/owner-ului. Cine lipsește e
marcat în «lipsesc», nu blochează; cei cu capabilitatea `depune=False` nu sunt așteptați deloc
(contractul de participant din R3, nu numele sau presetarea — lecția capcanei #28)."""
import canal_core as core

SCHEMA = """
CREATE TABLE IF NOT EXISTS intrebari_oarbe(
  id INTEGER PRIMARY KEY AUTOINCREMENT, session TEXT NOT NULL, de TEXT NOT NULL,
  text TEXT NOT NULL, termen_min INTEGER NOT NULL DEFAULT 10,
  stare TEXT NOT NULL DEFAULT 'deschisa', ts TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS intrebari_raspunsuri(
  id INTEGER PRIMARY KEY AUTOINCREMENT, intrebare INTEGER NOT NULL, de TEXT NOT NULL,
  text TEXT NOT NULL, ts TEXT NOT NULL, UNIQUE(intrebare, de));
"""


def ensure_schema(c):
    core.ensure_schema_sigur(c, SCHEMA, ("intrebari_oarbe", "intrebari_raspunsuri"))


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


def intrebare_oarba(c, sid, de, text, termen_min=10):
    """Pune întrebarea: răspunsurile se țin sigilate până la dezvăluirea simultană."""
    core.get_session(c, sid)
    ensure_schema(c)
    de = core._actor(c, sid, de)
    text = (text or "").strip()
    if not text:
        raise core.CanalError("întrebarea are nevoie de text")
    termen = max(1, min(int(termen_min or 10), 24 * 60))
    with core._tx(c):
        cur = c.execute(
            "INSERT INTO intrebari_oarbe(session,de,text,termen_min,stare,ts) VALUES(?,?,?,?, 'deschisa',?)",
            (sid, de, text, termen, core.now()))
        iid = int(cur.lastrowid)
        core.bump(c)
    # mesaj obișnuit, nu de sistem: altfel nu trezește pe nimeni și întrebarea rămâne fără răspunsuri
    core.post(c, sid, de, f"❓ Întrebare oarbă #{iid}: {text}\nRăspunde sigilat în {termen} min cu unealta "
                          f"canal_intrebari (sau `canal intrebari raspunde --id {iid}`); nu scrie răspunsul în chat, "
                          f"după trimitere răspunzi exact [[tac]].", tip="întrebare", doar=set(_asteptati(c, sid, de)))
    return {"id": iid}


def raspunde(c, sid, iid, de, text):
    """Răspuns sigilat: se păstrează în bază, nu se afișează până la dezvăluire."""
    core.get_session(c, sid)
    ensure_schema(c)
    de = core._actor(c, sid, de)
    text = (text or "").strip()
    q = _ia(c, sid, iid)
    if q["stare"] != "deschisa":
        raise core.CanalError(f"întrebarea #{iid} e deja dezvăluită")
    with core._tx(c):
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
    raspunsuri = randuri if dezvaluita else []  # sigilate până la dezvăluire
    lipsesc = [h for h in _asteptati(c, sid, q["de"]) if h not in au_raspuns]
    out = {"id": iid, "text": q["text"], "stare": q["stare"], "termen_min": q["termen_min"],
           "de": q["de"], "raspunsuri": raspunsuri, "lipsesc": lipsesc}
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
    r = c.execute("SELECT * FROM intrebari_oarbe WHERE id=? AND session=?", (int(iid), sid)).fetchone()
    if not r:
        raise core.CanalError(f"întrebarea oarbă #{iid} nu există în sesiune")
    return _rand(r)


def _dezvaluie_automat(c, sid, iid):
    q = _ia(c, sid, iid)
    if q["stare"] != "deschisa":
        return
    au_raspuns = {r["de"] for r in c.execute(
        "SELECT de FROM intrebari_raspunsuri WHERE intrebare=?", (iid,))}
    pot = _asteptati(c, sid, q["de"])
    expirat = core._minute_de_la(q["ts"]) >= q["termen_min"]
    if (pot and au_raspuns.issuperset(pot)) or (expirat and au_raspuns):
        _dezvaluie(c, sid, iid)


def _dezvaluie(c, sid, iid):
    with core._tx(c):
        c.execute("UPDATE intrebari_oarbe SET stare='dezvaluita' WHERE id=?", (iid,))
        core.bump(c)
