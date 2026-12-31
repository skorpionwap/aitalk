"""Sarcini «cu verificare»: contract, predare spre alt model și verdict.

Totul se ține în evenimentele tabloului (tip `verificare` și `stare`), ca restul sarcinilor:
nimic nu se editează, starea se derivă.
"""
import datetime
import hashlib
import os
import signal
import subprocess
import sys
import uuid

import canal_core as core

DE_VERIFICAT = "de_verificat"
COOLDOWN_DOVADA_SEC = 30


# ───────────────────────── dovada rulată și ștampila (V2) ─────────────────────────
def _amprenta(radacina, fisiere):
    """Hash pe conținutul fișierelor declarate; lipsa unui fișier e și ea o stare."""
    out = {}
    for f in fisiere:
        try:
            with open(os.path.join(radacina, f), "rb") as h:
                out[f] = hashlib.sha256(h.read()).hexdigest()
        except OSError:
            out[f] = None
    return out


def _poate_rula(c, sid, autor, de):
    """Legea permisiunilor a autorului: un agent ACP fără «deplin» rulează doar la cererea owner-ului."""
    if de == "owner":
        return True
    if not c.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='acp_agents'").fetchone():
        return True
    r = c.execute("SELECT mod_permisiune FROM acp_agents WHERE session=? AND handle=?", (sid, autor)).fetchone()
    return r is None or r["mod_permisiune"] == "deplin"


def _commit(radacina):
    r = subprocess.run(["git", "-C", radacina, "rev-parse", "HEAD"], capture_output=True, text=True)
    return r.stdout.strip() if r.returncode == 0 else ""


def verificator_ales(c, sid, task):
    """Ultimul verificator desemnat prin «trimis» după ultima marcare/predare, sau None."""
    ales = None
    for e in core.board_events(c, sid):
        if e["tip"] == "verificare" and e.get("task") == task:
            if e["actiune"] == "trimis":
                ales = e["verificator"]
            elif e["actiune"] in ("marcheaza", "predare"):
                ales = None
    return ales


def ruleaza_dovada(c, sid, task, de=None):
    """Rulează comanda predată prin poarta serială și notează rezultatul."""
    k = _cerut(c, sid, task)
    t = sarcina(c, sid, task)
    autor, comanda = k["autor"], k["comanda"]
    if not comanda:
        raise core.CanalError(f"sarcina {task} nu a fost predată spre verificare")
    if t["stare"] != DE_VERIFICAT:
        raise core.CanalError(f"sarcina {task} e «{t['stare']}», nu «{DE_VERIFICAT}»")
    de = core._actor(c, sid, de or autor)
    ales = verificator_ales(c, sid, task)
    if de != "owner" and de != autor and ales and de != ales:
        raise core.CanalError(f"sarcina {task} e repartizată lui «{ales}»: doar owner-ul, autorul sau verificatorul rulează dovada")
    radacina = core.session_root(c, sid)
    amprenta = _amprenta(radacina, k["fisiere"])
    commit_curent = _commit(radacina)
    prev = dovada(c, sid, task)
    prev_st = stampila(c, sid, task)
    if prev and de != "owner":
        if prev_st == "confirmat" and prev.get("commit") == commit_curent and prev.get("amprenta") == amprenta:
            return {"stare": "confirmat", "run_pk": prev.get("run_pk"), "commit": commit_curent, "reutilizat": True}
        ts = prev.get("ts") or ""
        if ts:
            try:
                t0 = datetime.datetime.fromisoformat(ts.replace("Z", "+00:00"))
                if t0.tzinfo is None:
                    t0 = t0.replace(tzinfo=datetime.timezone.utc)
                elapsed = (datetime.datetime.now(datetime.timezone.utc) - t0.astimezone(datetime.timezone.utc)).total_seconds()
                if 0 <= elapsed < COOLDOWN_DOVADA_SEC:
                    raise core.CanalError(f"dovada a rulat acum {int(elapsed)} s — așteaptă {COOLDOWN_DOVADA_SEC - int(elapsed)} s înainte de rerulare")
            except ValueError:
                pass
    rezultat = {"stare": "neverificabil", "run_pk": None, "commit": commit_curent}
    if _poate_rula(c, sid, autor, de):
        if core.get_freeze(c):
            raise core.CanalError("build-urile sunt înghețate: dezgheață-le înainte să rulezi dovada")
        baza = c.execute("PRAGMA database_list").fetchone()[2]
        tag = f"CANAL_DOVADA_ID={uuid.uuid4().hex}"
        env = dict(os.environ, CANAL_DB=baza, CANAL_DATA=os.path.dirname(baza))
        # comanda nu moștenește baza canalului: un test al proiectului n-are ce scrie în ea
        _ruleaza_cu_termen([sys.executable, os.path.join(core.ROOT, "canal"), "serial", "--sesiune", sid,
                        "--de", autor, "--asteapta", "verificare", "--",
                        "env", "-u", "CANAL_DB", "-u", "CANAL_DATA", tag, "sh", "-c", comanda],
                           cwd=radacina, env=env)
        r = c.execute(
            "SELECT pk, exit FROM runs WHERE session=? AND de=? AND nume='verificare' "
            "AND cmd LIKE ? AND ts_end IS NOT NULL ORDER BY pk DESC LIMIT 1",
            (sid, autor, f"%{tag}%")).fetchone()
        if r:
            rezultat.update(stare="confirmat" if r["exit"] == 0 else "infirmat", run_pk=r["pk"])
    if rezultat["stare"] == "neverificabil" and prev_st == "confirmat":
        raise core.CanalError("nu suprascriu ștampila «confirmat» cu «neverificabil» (rularea nu a produs un rezultat nou)")
    _scrie(c, sid, de, task, "dovada", amprenta=amprenta, **rezultat)
    return rezultat


def _ruleaza_cu_termen(argv, cwd, env):
    """Cu termen: o dovadă agățată (sau coada serială ocupată) nu ține apelul la nesfârșit."""
    try:
        termen = max(1.0, float(os.environ.get("AITALK_DOVADA_TIMEOUT") or 1800))
    except ValueError:
        termen = 1800.0
    p = subprocess.Popen(argv, cwd=cwd, env=env, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                         stderr=subprocess.DEVNULL, start_new_session=True)
    try:
        p.wait(timeout=termen)
    except subprocess.TimeoutExpired:
        try:
            os.killpg(p.pid, signal.SIGKILL)
        except OSError:
            pass
        p.wait()
        raise core.CanalError(f"dovada nu s-a încheiat în {int(termen)} s și a fost oprită")


def dovada(c, sid, task):
    """Ultima dovadă de după ultima predare, sau None."""
    d = None
    for e in core.board_events(c, sid):
        if e["tip"] == "verificare" and e.get("task") == task:
            if e["actiune"] == "dovada":
                d = e
            elif e["actiune"] in ("predare", "marcheaza"):
                d = None
    return d


def stampila(c, sid, task):
    """confirmat | infirmat | neverificabil | expirat (fișierele s-au schimbat) | None."""
    d = dovada(c, sid, task)
    if not d:
        return None
    if _amprenta(core.session_root(c, sid), list(d["amprenta"])) != d["amprenta"]:
        return "expirat"
    return d["stare"]


def sarcina(c, sid, task):
    tasks, _ = core.derive(core.board_events(c, sid))
    t = next((t for t in tasks if t["task"] == task), None)
    if not t:
        raise core.CanalError(f"sarcina {task} nu există — declar-o întâi cu «tablou sarcina»")
    return t


def contract(c, sid, task):
    """Contractul curent al sarcinii sau None dacă nu e marcată «cu verificare»."""
    k, mod, titlu_sarcina = None, "liber", task
    for e in core.board_events(c, sid):
        if e["tip"] == "mod_sesiune":
            mod = e["mod"]
        elif e["tip"] == "sarcina" and e.get("task") == task:
            titlu_sarcina = e.get("titlu") or task
            risc = e.get("risc") or ""
            if (mod == "doi_ochi" or risc in ("mediu", "mare")) and not k:
                dov = ("comandă verificată + analiză independentă / contraargument"
                       if risc == "mare" else "o comandă care arată că merge")
                k = {"livrabil": titlu_sarcina, "dovada_ceruta": dov,
                     "preluat_de": None, "autor": None, "fisiere": [], "comanda": ""}
        elif e["tip"] == "risc" and e.get("task") == task and e.get("risc") in ("mediu", "mare") and not k:
            dov = ("comandă verificată + analiză independentă / contraargument"
                   if e.get("risc") == "mare" else "o comandă care arată că merge")
            k = {"livrabil": titlu_sarcina, "dovada_ceruta": dov,
                 "preluat_de": None, "autor": None, "fisiere": [], "comanda": ""}
        if e["tip"] != "verificare" or e.get("task") != task:
            continue
        if e["actiune"] == "marcheaza":
            k = {"livrabil": e["livrabil"], "dovada_ceruta": e["dovada_ceruta"],
                 "preluat_de": None, "autor": None, "fisiere": [], "comanda": ""}
        elif k and e["actiune"] == "preluare":
            k["preluat_de"] = e["de"]
        elif k and e["actiune"] == "predare":
            k.update(autor=e["de"], fisiere=e["fisiere"], comanda=e["comanda"])
    return k


def _cerut(c, sid, task):
    k = contract(c, sid, task)
    if not k:
        raise core.CanalError(f"sarcina {task} nu e marcată «cu verificare»")
    return k


def _scrie(c, sid, de, task, actiune, **date):
    core._board_write(c, sid, "verificare", {"de": de, "task": task, "actiune": actiune, **date})


def marcheaza(c, sid, de, task, livrabil, dovada_ceruta):
    livrabil, dovada_ceruta = (livrabil or "").strip(), (dovada_ceruta or "").strip()
    if not livrabil or not dovada_ceruta:
        raise core.CanalError("contractul cere și livrabilul, și dovada cerută")
    with core._tx(c):
        de = core._actor(c, sid, de)
        stare = sarcina(c, sid, task)["stare"]
        if stare in ("facut", DE_VERIFICAT):
            raise core.CanalError(f"sarcina {task} e {stare}: contractul nu se mai schimbă")
        _scrie(c, sid, de, task, "marcheaza", livrabil=livrabil, dovada_ceruta=dovada_ceruta)


def preluare(c, sid, de, task):
    """Autorul confirmă că a văzut contractul."""
    with core._tx(c):
        de = core._actor(c, sid, de)
        _cerut(c, sid, task)
        pista = sarcina(c, sid, task)["pista"]
        if de != pista:
            raise core.CanalError(f"sarcina {task} e la «{pista}»: doar el preia contractul")
        _scrie(c, sid, de, task, "preluare")


def preda_spre_verificare(c, sid, de, task, fisiere, comanda):
    fisiere = [f.strip() for f in fisiere or [] if f and f.strip()]
    comanda = (comanda or "").strip()
    if not fisiere or not comanda:
        raise core.CanalError("predarea cere fișierele livrate și comanda care dovedește")
    with core._tx(c):
        de = core._actor(c, sid, de)
        k = _cerut(c, sid, task)
        t = sarcina(c, sid, task)
        if de != t["pista"]:
            raise core.CanalError(f"sarcina {task} e la «{t['pista']}»: doar el o predă")
        if t["stare"] in ("facut", "abandonat"):
            raise core.CanalError(f"sarcina {task} e {t['stare']}")
        if t["stare"] == DE_VERIFICAT and k.get("fisiere") == fisiere and k.get("comanda") == comanda:
            return {"duplicat": True}
        tasks_all, _ = core.derive(core.board_events(c, sid))
        erau_ramase = any(x["stare"] not in ("facut", DE_VERIFICAT, "abandonat") for x in tasks_all)
        _scrie(c, sid, de, task, "predare", fisiere=fisiere, comanda=comanda)
        core._board_write(c, sid, "stare", {"de": de, "task": task, "stare": DE_VERIFICAT, "text": None, "run": None})
    core._anunta_implementare_completa(c, sid, erau_ramase)
    return {"duplicat": False}


def pachet(c, sid, task):
    """Ce primește verificatorul: contractul, fișierele și comanda — nu chatul."""
    k = _cerut(c, sid, task)
    t = sarcina(c, sid, task)
    linii = [f"Verifică sarcina {task}: {t['titlu']} (autor: {k['autor']})",
             f"Livrabil: {k['livrabil']}", f"Dovada cerută: {k['dovada_ceruta']}",
             "Fișiere: " + ", ".join(k["fisiere"]), f"Comanda autorului: {k['comanda']}"]
    d = dovada(c, sid, task)
    if d:
        linii.append(f"Dovada rulată de canal: {stampila(c, sid, task)}" + (f" (rularea #{d['run_pk']})" if d["run_pk"] else ""))
    linii += [f"Notă: {p.get('text')}" for p in t.get("pasi", [])[-3:]]
    linii.append("Răspunde cu verdictul (ok | de_corectat) și ce ai verificat.")
    return "\n".join(linii)[:2000]


def trimite(c, sid, de, task, verificator):
    """Trimite pachetul de dovadă unui alt participant și îl notează ca verificator."""
    if not verificator:
        raise core.CanalError("alege cine verifică")
    k = _cerut(c, sid, task)
    if sarcina(c, sid, task)["stare"] != DE_VERIFICAT:
        raise core.CanalError(f"sarcina {task} nu a fost predată spre verificare")
    verificator = core._actor(c, sid, verificator)
    if verificator == k["autor"]:
        raise core.CanalError("autorul nu își poate verifica singur sarcina")
    core.post(c, sid, de, pachet(c, sid, task), catre=verificator, tip="întrebare")
    _scrie(c, sid, de, task, "trimis", verificator=verificator)
    return {"verificator": verificator}


def alege_recenzor(c, sid, autor):
    """Un agent pornit (și cu cotă) cu altă aplicație sau alt model decât autorul; None dacă nu există."""
    if not c.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='acp_agents'").fetchone():
        return None
    import canal_acp as acp
    lista = acp.list_agents(c, sid)
    agenti = {a["handle"]: (a.get("preset"), a.get("model") or "") for a in lista}
    # același test de «viu» ca în secretar_indisponibil/previzualizare_livrare
    vii = {r["handle"] for r in c.execute(
        "SELECT handle, status, pid FROM acp_agents WHERE session=?", (sid,))
        if r["status"] in ("activ", "pornire", "autentificare_necesara")
        and core._pid_viu(r["pid"]) and not acp._agent_fara_cota(c, sid, r["handle"])}
    al_autorului = agenti.get(autor)
    if not al_autorului:
        return None  # nu știm ce model e autorul: nu garantăm că altul diferă
    prezenti = {p["handle"] for p in core.participants(c, sid) if p.get("status") == "activ"}
    return next((h for h, m in agenti.items()
                 if h != autor and h in prezenti and h in vii and m != al_autorului and m[0] != "ollama"), None)


def trimite_automat(c, sid, task):
    """Trimite la alt model; fără unul, sarcina rămâne «de_verificat» și owner-ul e anunțat (fără a trezi echipa)."""
    autor = _cerut(c, sid, task)["autor"]
    ales = alege_recenzor(c, sid, autor)
    if ales:
        trimite(c, sid, autor, task, ales)
    else:
        core.post(c, sid, autor, f"Sarcina {task} așteaptă verificare și nu am găsit alt model activ în sesiune.",
                  catre="owner", tip="blocaj", doar=set())
    return ales


def verdict(c, sid, de, task, rezultat, text):
    """`ok` încheie sarcina; `de_corectat` o întoarce autorului și îl anunță."""
    stari = {"ok": "facut", "de_corectat": "in_lucru"}
    text = (text or "").strip()
    if rezultat not in stari:
        raise core.CanalError("verdict: ok | de_corectat")
    if not text:
        raise core.CanalError("verdictul cere ce ai verificat și cum")
    autor = None
    with core._tx(c):
        de = core._actor(c, sid, de)
        k = _cerut(c, sid, task)
        t = sarcina(c, sid, task)
        if t["stare"] != DE_VERIFICAT:
            raise core.CanalError(f"sarcina {task} nu e în așteptarea verificării")
        if de in (k["autor"], t["pista"]):
            raise core.CanalError("autorul nu își poate verifica singur sarcina")
        ales = verificator_ales(c, sid, task)
        if ales and de not in (ales, "owner"):
            raise core.CanalError(f"sarcina {task} e repartizată lui «{ales}»: doar el sau owner-ul dă verdictul")
        if rezultat == "ok" and de != "owner":
            st = stampila(c, sid, task)
            if st in ("infirmat", "expirat", "neverificabil"):
                raise core.CanalError(
                    f"nu poți da verdict «ok»: dovada e «{st}» (rulează din nou dovada sau cere decizia owner-ului)")
        _scrie(c, sid, de, task, "verdict", rezultat=rezultat, text=text)
        core._board_write(c, sid, "stare", {"de": de, "task": task, "stare": stari[rezultat],
                                            "text": text, "run": None})
        autor = k["autor"] or t["pista"]
    if autor and autor != de:
        eticheta = "acceptată (ok)" if rezultat == "ok" else "trimisă înapoi (de_corectat)"
        core.post(c, sid, de, f"Verdict verificare pentru sarcina {task}: {eticheta} — {text}",
                  catre=autor, tip="info", doar={autor})
