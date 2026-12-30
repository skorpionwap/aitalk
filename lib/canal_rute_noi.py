"""Rute v1 ale loturilor C4, T3 și V5, sub /api/v1/sesiuni/{sid}/…

`ruta()` întoarce (cod, obiect) sau None dacă subcalea nu e a ei; canal_api doar o apelează.
"""
import datetime

import canal_bilant as bilant_mod
import canal_core as core
import canal_intrebari as intrebari
import canal_next as next_mod
import canal_verificare as ver


def _owner(d, ce):
    if (d.get("de") or "") != "owner":
        raise core.CanalError(f"{ce}: doar owner-ul")


def _moment(text):
    """ISO cu fus («Z» sau «+02:00»); fără fus se ia cel local."""
    if not isinstance(text, str):
        raise core.CanalError("«de_la» trebuie să fie un moment ISO 8601")
    curat = text.strip().replace("Z", "+00:00")
    # în query string «+» poate veni decodat ca spațiu înainte de offsetul fusului (ex. «…00:00 02:00»)
    import re
    curat = re.sub(r"(T\d\d:\d\d(?::\d\d(?:\.\d+)?)?) (\d\d:\d\d)$", r"\1+\2", curat)
    try:
        m = datetime.datetime.fromisoformat(curat)
    except ValueError:
        raise core.CanalError("«de_la» trebuie să fie un moment ISO 8601")
    return m if m.tzinfo else m.astimezone()


def absenta(c, sid, de_la):
    """Ce s-a întâmplat după [de_la]: decizii, sarcini terminate, blocaje, permisiuni, livrări eșuate."""
    prag = _moment(de_la)

    def nou(ts):
        return bool(ts) and _moment(ts) > prag

    mesaje = [m for m in core.messages(c, sid, pentru="owner") if nou(m["ts"])]
    evenimente = core.board_events(c, sid)
    sarcini = {t["task"]: t for t in core.derive(evenimente)[0]}
    stari = [e for e in evenimente if e["tip"] == "stare" and e.get("task") in sarcini and nou(e["ts"])]

    def exista(tabel):
        return c.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?", (tabel,)).fetchone()

    permisiuni, esuate = [], []
    if exista("acp_permissions"):
        permisiuni = [{"id": r["id"], "handle": r["handle"], "titlu": r["titlu"], "stare": r["status"]}
                      for r in c.execute("SELECT * FROM acp_permissions WHERE session=? ORDER BY id", (sid,))
                      if nou(r["ts"])]
    if exista("message_deliveries"):
        esuate = [{"n": r["message_n"], "handle": r["handle"], "motiv": r["detalii"]}
                  for r in c.execute("SELECT * FROM message_deliveries WHERE session=? "
                                     "AND status IN ('esuat','eroare') ORDER BY message_n", (sid,))
                  if nou(r["actualizat"])]
    return {
        "de_la": de_la,
        "decizii": [{k: m[k] for k in ("n", "de", "text", "ts")} for m in mesaje if m["tip"] == "decizie"],
        # doar sarcinile care sunt încă făcute: una redeschisă nu e «terminată»
        "sarcini_terminate": [{"task": e["task"], "titlu": sarcini[e["task"]]["titlu"],
                               "pista": sarcini[e["task"]]["pista"], "dovada": e.get("text")}
                              for e in stari if e["stare"] == "facut" and sarcini[e["task"]]["stare"] == "facut"],
        "blocaje": [{"n": m["n"], "de": m["de"], "text": m["text"]} for m in mesaje if m["tip"] == "blocaj"]
                   + [{"task": e["task"], "de": e["de"], "text": e.get("text") or ""}
                      for e in stari if e["stare"] == "blocaj" and sarcini[e["task"]]["stare"] == "blocaj"],
        "permisiuni": permisiuni,
        "livrari_esuate": esuate,
    }


def _model(c, sid, handle):
    if not handle or not c.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='acp_agents'").fetchone():
        return None
    import canal_acp as acp
    a = acp.get_agent(c, sid, handle)
    return (a or {}).get("model") or None


def verificare(c, sid, task):
    k = ver.contract(c, sid, task)
    if not k:
        raise core.CanalError(f"sarcina {task} nu e marcată «cu verificare»")
    d = ver.dovada(c, sid, task) or {}
    ales = ver.verificator_ales(c, sid, task)
    return {**k, "autor_model": _model(c, sid, k["autor"]), "verificator": ales,
            "verificator_model": _model(c, sid, ales), "stampila": ver.stampila(c, sid, task),
            "run_pk": d.get("run_pk"), "commit": d.get("commit")}


def cu_livrari(c, sid, mesaje):
    """Atașează fiecărui mesaj starea livrării per agent (L4)."""
    toate = core.livrari_sesiune(c, sid)
    for m in mesaje:
        rand = toate.get(m["n"])
        if rand:
            m["livrari"] = [{**x, "motiv": x.get("motiv") or x.get("detalii") or None} for x in rand]
    return mesaje


def cu_verificare(c, sid, sarcini):
    """Sarcinile «cu verificare» își poartă contractul (V5); celelalte rămân neschimbate."""
    for t in sarcini:
        if ver.contract(c, sid, t["task"]):
            t["verificare"] = verificare(c, sid, t["task"])
    return sarcini


def ruta(c, sid, rest, method, q, d):
    if rest == ["livrare", "previzualizare"] and method == "POST":
        import canal_acp as acp
        return 200, acp.previzualizare_livrare(c, sid, d.get("catre"), d.get("text"), tip=d.get("tip"),
                                               de=d.get("de") or "owner", raspuns_la=d.get("raspuns_la"),
                                               doar=d.get("doar"))
    if rest == ["deliveries", "retry"] and method == "POST":
        import canal_acp as acp
        _owner(d, "reluarea livrărilor")
        return 200, {"reluate": acp.reia_livrare(c, sid, "owner", d.get("handle"), d.get("n"))}
    if rest == ["intrebari"] and method == "POST":
        _owner(d, "întrebarea oarbă din interfață")
        return 201, intrebari.intrebare_oarba(c, sid, "owner", d.get("text"), d.get("termen_min"))
    if len(rest) == 2 and rest[0] == "intrebari" and method == "GET":
        return 200, intrebari.stare(c, sid, rest[1], pentru=q.get("pentru") or None)
    if rest == ["bilant"] and method == "GET":
        return 200, bilant_mod.bilant(c, sid)
    if rest == ["memorie", "arhiveaza"] and method == "POST":
        return 200, next_mod.arhiveaza(c, sid, d.get("de") or "", d.get("ids"))
    if rest == ["memorie", "dezarhiveaza"] and method == "POST":
        return 200, next_mod.dezarhiveaza(c, sid, d.get("de") or "", d.get("ids"))
    if rest == ["memorie", "verifica"] and method == "POST":
        _owner(d, "verificarea ancorelor")
        return 200, next_mod.verifica_ancore(c, sid, rulaza_comenzi=d.get("rulaza_comenzi") is True,
                                             comanda_ids=d.get("comanda_ids"))
    if rest == ["absenta"] and method == "GET":
        return 200, absenta(c, sid, q.get("de_la"))
    if len(rest) >= 3 and rest[0] == "tasks" and rest[2] == "verificare":
        task = rest[1]
        if len(rest) == 3 and method == "GET":
            return 200, verificare(c, sid, task)
        if rest[3:] == ["trimite"] and method == "POST":
            _owner(d, "trimiterea la verificare")
            return 200, ver.trimite(c, sid, "owner", task, d.get("verificator"))
    return None
