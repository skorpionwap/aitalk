"""Uneltele asistentului local. Modelul doar alege una; o execută programul, iar
confirmarea o scrie tot programul, după ce fapta chiar s-a făcut."""

import fnmatch
import json
import os
import subprocess

import canal_acp as acp
import canal_core as core
import canal_next as urmator
import canal_plan as planuri


def _f(_nume, _descriere, _optionale=(), **campuri):
    props = {k: (v if isinstance(v, dict) else {"type": "string", "description": v}) for k, v in campuri.items()}
    return {"type": "function", "function": {"name": _nume, "description": _descriere, "parameters": {
        "type": "object", "properties": props, "required": [k for k in props if k not in _optionale]}}}


# unelte fără efect: se pot înlănțui în același tur
CITIRE = frozenset({
    "cine_ce_face", "cauta", "citeste_fisier", "cauta_in_proiect", "diff_git", "git_log",
    "citeste_document", "listeaza_memorie", "listeaza_planuri", "citeste_plan",
})

MAX_LINII, MAX_OCTETI, MAX_REZULTATE, MAX_DIFF, MAX_FISIERE_CAUTARE = 200, 20_000, 30, 20_000, 20_000
# nume (sau părți de cale) pe care nu le citim niciodată; rezultatul ajunge în canal, deci e public
EXCLUSE_NUME = (".env", ".env.*", "*.pem", "*.key", "id_rsa*", "id_dsa*", "id_ecdsa*", "id_ed25519*",
                "*.p12", "*.pfx", ".netrc", ".npmrc", "credentials*", "secrets*",
                "local.properties", "keystore.properties", "*.jks", "*.keystore", "google-services.json")
EXCLUSE_DIRURI = (".git", "node_modules", "target", "build", ".gradle", "out", "dist",
                  "__pycache__", ".venv", "graphify-out")
NEPERMIS = "Nu pot citi «{}»: nu există în proiect sau e exclus din motive de siguranță."


def _exclus(rel):
    """Calea (relativă la rădăcină) trece prin ceva exclus: un director ocolit sau un nume de secret."""
    parti = [x for x in rel.replace("\\", "/").split("/") if x not in ("", ".")]
    for x in parti:
        if x in EXCLUSE_DIRURI:
            return True
        if any(fnmatch.fnmatchcase(x.lower(), m) for m in EXCLUSE_NUME):
            return True
    return False


def _radacina(c, sid):
    pdir = core.get_session(c, sid)["project_dir"] or ""
    if not pdir:
        raise core.CanalError("Sesiunea nu are proiect (niciun folder de proiect setat): "
                              "uneltele de citire a fișierelor nu au unde să caute.")
    return os.path.realpath(pdir)


def _in(radacina, cale):
    return cale == radacina or cale.startswith(radacina + os.sep)


def _rezolva(c, sid, cale):
    """(radacina, cale reală) doar pentru ce rămâne în proiect și nu e exclus; altfel eroare fără detalii."""
    radacina = _radacina(c, sid)
    cale = (cale or "").strip()
    if not cale or "\x00" in cale:
        raise core.CanalError("Spune-mi ce cale să citesc.")
    real = os.path.realpath(os.path.join(radacina, cale))
    if not _in(radacina, real):
        raise core.CanalError(NEPERMIS.format(cale))
    # și calea cerută, și cea la care duce un symlink: un nume nevinovat nu ascunde un secret
    lexical = os.path.normpath(os.path.join(radacina, cale))
    if (_in(radacina, lexical) and _exclus(os.path.relpath(lexical, radacina))) \
            or _exclus(os.path.relpath(real, radacina)):
        raise core.CanalError(NEPERMIS.format(cale))
    return radacina, real


def _binar(real):
    try:
        with open(real, "rb") as f:
            return b"\0" in f.read(8192)
    except OSError:
        return True


def _public(text):
    return acp.redacteaza(text)


def _int(v, implicit, maxim=None):
    try:
        n = int(str(v).strip())
    except (TypeError, ValueError):
        return implicit
    n = max(1, n)
    return min(n, maxim) if maxim else n


def _citeste_fisier(c, sid, cale, de_la, linii):
    _, real = _rezolva(c, sid, cale)
    if not os.path.isfile(real) or _binar(real):
        raise core.CanalError(NEPERMIS.format(cale))
    start, n = _int(de_la, 1), _int(linii, MAX_LINII, MAX_LINII)
    iesire, octeti, ultima, mai = [], 0, start - 1, False
    with open(real, encoding="utf-8", errors="replace") as f:
        for nr, linie in enumerate(f, 1):
            if nr < start:
                continue
            if len(iesire) >= n or octeti + len(linie.encode()) > MAX_OCTETI:
                if not iesire:  # un singur rând uriaș (JSON minificat): îi arăt începutul
                    iesire.append(linie.encode()[:MAX_OCTETI].decode("utf-8", "ignore") + "… [rând tăiat]")
                    ultima = nr
                mai = True
                break
            iesire.append(linie.rstrip("\n"))
            octeti += len(linie.encode()) + 1
            ultima = nr
    if not iesire:
        return f"«{cale}» nu are linii de la linia {start}."
    text = _public("\n".join(iesire))
    capat = (f"\n… trunchiat: am afișat liniile {start}–{ultima}; mai sunt linii (continuă cu "
             f"de_la_linia={ultima + 1}). Plafon: {MAX_LINII} linii și {MAX_OCTETI // 1000} KB." if mai else "")
    return f"{cale} (liniile {start}–{ultima}):\n{text}{capat}"


def _cauta_in_proiect(c, sid, text, glob):
    radacina = _radacina(c, sid)
    text = (text or "").strip()
    if not text:
        raise core.CanalError("Spune-mi ce text să caut.")
    glob = (glob or "").strip()
    cautat, gasite, mai, vazute, taiat_fisiere = text.lower(), [], False, 0, False
    for director, dirs, fisiere in os.walk(radacina, followlinks=False):
        dirs[:] = sorted(d for d in dirs if not _exclus(d))
        for nume in sorted(fisiere):
            if _exclus(nume):
                continue
            rel = os.path.relpath(os.path.join(director, nume), radacina)
            if glob and not (fnmatch.fnmatch(rel, glob) or fnmatch.fnmatch(nume, glob)):
                continue
            real = os.path.realpath(os.path.join(director, nume))
            if not _in(radacina, real) or _exclus(os.path.relpath(real, radacina)) \
                    or not os.path.isfile(real):
                continue
            vazute += 1
            if vazute > MAX_FISIERE_CAUTARE:
                taiat_fisiere = True
                break
            try:
                if os.path.getsize(real) > 2_000_000 or _binar(real):
                    continue
                with open(real, encoding="utf-8", errors="replace") as f:
                    for nr, linie in enumerate(f, 1):
                        if cautat in linie.lower():
                            if len(gasite) >= MAX_REZULTATE:
                                mai = True
                                break
                            gasite.append(f"{rel}:{nr}: {' '.join(linie.split())[:200]}")
            except OSError:
                continue
            if mai:
                break
        if mai or taiat_fisiere:
            break
    avert = (f"\n… căutare oprită după {MAX_FISIERE_CAUTARE} fișiere parcurse; "
             "restrânge cu glob (de ex. *.kt sau *.py)." if taiat_fisiere else "")
    if not gasite:
        if taiat_fisiere:
            return f"Căutare incompletă pentru «{text}»: m-am oprit după {MAX_FISIERE_CAUTARE} fișiere." + avert
        return f"N-am găsit «{text}» în proiect."
    capat = f"\n… alte rezultate există; afișez doar primele {MAX_REZULTATE}. Restrânge căutarea." if mai else ""
    return _public(f"Am găsit «{text}» în:\n" + "\n".join(gasite)) + capat + avert


def _git(radacina, *argumente):
    env = {k: v for k, v in os.environ.items() if not k.startswith("GIT_")}
    env.update(GIT_TERMINAL_PROMPT="0", GIT_OPTIONAL_LOCKS="0", LC_ALL="C.UTF-8")
    r = subprocess.run(["git", "-C", radacina, "-c", "core.quotepath=off", *argumente],
                       capture_output=True, timeout=20, env=env)
    return r.returncode, r.stdout.decode("utf-8", "replace")


def _diff_git(c, sid, cale):
    radacina = _radacina(c, sid)
    if cale and cale.strip():
        tinte = [os.path.relpath(_rezolva(c, sid, cale)[1], radacina)]
    else:
        tinte = None
    baza = ["diff", "--no-ext-diff", "--no-textconv", "--no-color", "--relative"]
    try:
        cod, nume = _git(radacina, *baza, "--name-only", "-z", "HEAD", "--", *(tinte or []))
        if cod != 0:  # fără niciun commit încă
            cod, nume = _git(radacina, *baza, "--name-only", "-z", "--", *(tinte or []))
            sus = []
        else:
            sus = ["HEAD"]
        if cod != 0:
            return "Folderul proiectului nu e un depozit git (sau git nu răspunde)."
        fisiere = [f for f in nume.split("\0") if f and not _exclus(f)
                   and (not os.path.exists(os.path.join(radacina, f)) or not _binar(os.path.join(radacina, f)))]
        if not fisiere:
            return "Nicio modificare față de ultimul commit."
        cod, diff = _git(radacina, *baza, *sus, "--", *fisiere)
    except (OSError, subprocess.SubprocessError):
        return "Nu pot rula git acum."
    if not diff.strip():
        return "Nicio modificare față de ultimul commit."
    taiat = len(diff.encode()) > MAX_DIFF
    diff = diff.encode()[:MAX_DIFF].decode("utf-8", "ignore")
    return _public(diff) + (f"\n… trunchiat la {MAX_DIFF // 1000} KB; cere diff pe o cale anume." if taiat else "")


def _git_log(c, sid, linii):
    radacina = _radacina(c, sid)
    n = _int(linii, 10, 30)
    try:
        cod, iesire = _git(radacina, "log", f"-n{n}", "--oneline", "--no-color")
    except (OSError, subprocess.SubprocessError):
        return "Nu pot rula git acum."
    if cod != 0:
        return "Folderul proiectului nu are încă commit-uri sau nu e un depozit git."
    return _public(iesire.strip()) if iesire.strip() else "Niciun commit."


def _citeste_document(sid, nume, de_la, linii):
    d = core.docs_dir(sid)
    curat = os.path.basename((nume or "").strip())
    if not curat or curat.startswith(".tmp.") or "\x00" in curat:
        raise core.CanalError("Spune-mi numele documentului de citit.")
    real = os.path.realpath(os.path.join(d, curat))
    if not _in(os.path.realpath(d), real) or not os.path.isfile(real) or _binar(real):
        raise core.CanalError(f"Documentul «{curat}» nu există în sesiune.")
    start, n = _int(de_la, 1), _int(linii, MAX_LINII, MAX_LINII)
    iesire, octeti, ultima, mai = [], 0, start - 1, False
    with open(real, encoding="utf-8", errors="replace") as f:
        for nr, linie in enumerate(f, 1):
            if nr < start:
                continue
            if len(iesire) >= n or octeti + len(linie.encode()) > MAX_OCTETI:
                if not iesire:  # un singur rând uriaș (JSON minificat): îi arăt începutul
                    iesire.append(linie.encode()[:MAX_OCTETI].decode("utf-8", "ignore") + "… [rând tăiat]")
                    ultima = nr
                mai = True
                break
            iesire.append(linie.rstrip("\n"))
            octeti += len(linie.encode()) + 1
            ultima = nr
    if not iesire:
        return f"Documentul «{curat}» nu are linii de la linia {start}."
    capat = (f"\n… trunchiat: am afișat liniile {start}–{ultima}; continuă cu de_la_linia={ultima + 1}."
             if mai else "")
    return f"Document {curat} (liniile {start}–{ultima}):\n" + _public("\n".join(iesire)) + capat


def _listeaza_memorie(c, sid, cuvinte=""):
    intrari = [m for m in urmator.list_memory(c, sid=sid) if (m.get("stare") or "activa") == "activa"]
    termeni = core._fara_diacritice(cuvinte).split()
    if termeni:
        intrari = [m for m in intrari if all(
            t in core._fara_diacritice(f"{m.get('title', '')} {m.get('text', '')} {m.get('kind', '')}")
            for t in termeni)]
    if not intrari:
        return f"Nicio intrare activă în memoria proiectului{f' pentru «{cuvinte}»' if cuvinte else ''}."
    linii = [f"- [{m['kind']}] {m['title']}: {' '.join((m['text'] or '').split())[:220]}"
             for m in intrari[:20]]
    capat = f"\n… afișez primele 20 din {len(intrari)}." if len(intrari) > 20 else ""
    return _public("Memoria proiectului:\n" + "\n".join(linii)) + capat


def _listeaza_planuri(c, sid):
    lista = planuri.list_plans(c, sid)
    if not lista:
        return "Nu există planuri în această sesiune."
    linii = [f"- {p['doc_name']} (v{p['version']}, {p['status']}, comentarii deschise: "
             f"{p.get('open_comments', 0)}): {p['title']}" for p in lista[:20]]
    return _public("Planurile sesiunii:\n" + "\n".join(linii))


def _citeste_plan(c, sid, doc, versiune=None):
    ver = _int(versiune, 0) if versiune not in (None, "") else None
    det = planuri.get_plan(c, sid, doc, version=ver or None)
    pl = det["plan"]
    continut = pl.get("content") or ""
    taiat = len(continut.encode()) > MAX_OCTETI
    continut = continut.encode()[:MAX_OCTETI].decode("utf-8", "ignore")
    antet = (f"Plan {pl['doc_name']} v{pl['version']} ({pl['status']}) — {pl['title']} · "
             f"comentarii deschise: {pl.get('open_comments', 0)}\n\n")
    capat = f"\n… trunchiat la {MAX_OCTETI // 1000} KB." if taiat else ""
    return _public(antet + continut) + capat


def _ceilalti(c, sid, eu):
    return [r["handle"] for r in c.execute(
        "SELECT handle FROM participants WHERE session=? AND kind!='owner' AND status!='eliminat' AND handle!=?",
        (sid, eu))]


def schemele(c, sid, eu, nivel, memorie=True, delegabili=None):
    """nivel: «citire» (cererea nu vine de la owner), «memorie» (mesaj al owner-ului
    către toți: restul echipei îl primește și ea) sau «tot».
    [delegabili] e lista agenților pe care difuzarea NU îi trezește — doar pentru
    secretarul de serviciu (piesa 3): la «memorie» îi poate delega doar pe aceia
    (condiția #301/#303/#304: cei pe `mereu`/`dirijat` sunt deja treziți de difuzare)."""
    unelte = [
        _f("cine_ce_face", "Arată agenții (stare, model real, cotă, capabilități), sarcinile deschise/recente și fișierele rezervate"),
        _f("cauta", "Caută în mesajele și documentele sesiunii", cuvinte="unul-două cuvinte"),
        _f("citeste_fisier", "Citește un fișier text din proiect (max 200 linii)", ("de_la_linia", "linii"),
           cale="calea relativă la proiect", de_la_linia="prima linie, implicit 1", linii="câte linii, max 200"),
        _f("cauta_in_proiect", "Caută un text în fișierele proiectului", ("glob",),
           text="textul căutat", glob="filtru de nume, de ex. *.py sau *.kt"),
        _f("diff_git", "Arată modificările necomise din proiect (doar citire)", ("cale",),
           cale="un singur fișier, opțional"),
        _f("git_log", "Arată ultimele commit-uri din proiect (doar citire)", ("linii",),
           linii="câte commit-uri, implicit 10, max 30"),
        _f("citeste_document", "Citește un document al sesiunii (max 200 linii)", ("de_la_linia", "linii"),
           nume="numele documentului", de_la_linia="prima linie, implicit 1", linii="câte linii, max 200"),
        _f("listeaza_memorie", "Afișează sau caută în memoria proiectului", ("cuvinte",),
           cuvinte="filtru opțional"),
        _f("listeaza_planuri", "Listează planurile sesiunii (versiune, stare, comentarii deschise)"),
        _f("citeste_plan", "Citește conținutul unui plan din sesiune", ("versiune",),
           doc="numele documentului de plan", versiune="opțional, implicit ultima versiune"),
    ]
    if nivel == "citire":
        return unelte
    if memorie:  # oferită doar când owner-ul a cerut explicit să se rețină ceva (decide programul)
        unelte.append(_f("noteaza_in_memorie", "Salvează în memoria proiectului O regulă sau decizie durabilă, doar "
                         "când owner-ul cere explicit să se rețină. NU pentru rezultate de teste, progres, stare "
                         "curentă sau fapte de moment", titlu="titlu scurt", text="regula sau decizia, o propoziție"))
    if nivel == "memorie":
        # secretar de serviciu la difuzare: poate delega DOAR agenților pe care difuzarea
        # nu îi trezește (condiția #301/#303/#304); fără delegabili sau listă goală → nimic
        if delegabili:
            delegabili_validi = [h for h in delegabili if h in _ceilalti(c, sid, eu)]
            if delegabili_validi:
                unelte.append(_f("trimite_agentului", "Trimite o treabă, o recenzie încrucișată sau a doua părere "
                                 "unui singur agent care nu a fost trezit de difuzare (verifică întâi cu cine_ce_face "
                                 "cine e pornit, are cotă și nu e autorul la recenzie)", ("agent", "motiv"),
                                 agent={"type": "string", "enum": delegabili_validi},
                                 mesaj="ce are de făcut (scop, fișier, criteriu de gata)",
                                 motiv={"type": "string", "enum": ["cerut de owner", "delegare secretar", "a doua părere"]}))
        return unelte
    agenti = _ceilalti(c, sid, eu)
    if delegabili is not None:
        agenti = [h for h in agenti if h in delegabili]
    unelte.append(_f("creeaza_sarcina", "Adaugă o sarcină pe tablou", ("agent",),
                     titlu="titlul sarcinii", agent=f"cine o face, dacă owner-ul a spus: {', '.join(agenti) or '—'}"))
    unelte.append(_f("schimba_sarcina", "Schimbă starea unei sarcini existente", id="id-ul sarcinii",
                     stare={"type": "string", "enum": list(core.STARI)}))
    if agenti:
        unelte.append(_f("trimite_agentului", "Trimite o treabă, o recenzie încrucișată sau a doua părere "
                         "unui singur agent (verifică întâi cu cine_ce_face cine e pornit, are cotă și nu e "
                         "autorul la recenzie)", ("motiv",),
                         agent={"type": "string", "enum": agenti},
                         mesaj="ce are de făcut (scop, fișier, criteriu de gata)",
                         motiv={"type": "string", "enum": ["cerut de owner", "delegare secretar", "a doua părere"]}))
    return unelte


def _model_agent(a):
    try:
        dorita = json.loads(a.get("config_dorita_json") or "{}")
    except (TypeError, ValueError):
        dorita = {}
    return dorita.get("model") or a.get("model") or a.get("preset") or "?"


def _cine_ce_face(c, sid, eu):
    agenti = {a["handle"]: a for a in acp.agenti_cu_activitate(c, sid)}
    participanti = {p["handle"]: p for p in core.participants(c, sid)}
    tasks, _ = core.derive(core.board_events(c, sid))
    deschise = [t for t in tasks if t["stare"] not in ("facut", "abandonat")]
    facute = [t for t in tasks if t["stare"] == "facut"][-5:]
    linii = ["Echipa:"]
    for h in _ceilalti(c, sid, eu):
        a = agenti.get(h)
        p = participanti.get(h)
        fara_cota = acp._agent_fara_cota(c, sid, h)
        stare = "" if not a else (" · lucrează acum" if a.get("tur_de") and a["supervizor_viu"]
                                  else " · pornit" if a["supervizor_viu"] else " · oprit")
        if fara_cota:
            stare += " · fără cotă"
        ale = ", ".join(t["task"] for t in deschise if t["pista"] == h)
        detaliu = ""
        if a:
            detaliu = f" · model: {_model_agent(a)}"
            if a.get("trezire"):
                detaliu += f" · trezire: {a['trezire']}"
        if p and p.get("role"):
            detaliu += f" · rol: {p['role']}"
        try:
            caps = core.capabilitati(c, sid, h)
            if isinstance(caps, dict) and caps.get("fisiere") is False:
                detaliu += " · fără fișiere"
        except core.CanalError:
            pass
        linii.append(f"- {h}{stare}{detaliu} · sarcini: {ale or 'niciuna'}")
    linii.append("Sarcini deschise:" if deschise else "Nu e nicio sarcină deschisă.")
    linii += [f"- {t['task']} ({t['stare']}, {t['pista']}): {t['titlu']}" for t in deschise[:15]]
    if facute:
        linii.append("Ultimele sarcini finalizate (autor/pistă):")
        linii += [f"- {t['task']} (facut, {t['pista']}): {t['titlu']}" for t in facute]
    rezervari = core.reservations(c, sid)
    if rezervari:
        linii.append("Fișiere rezervate:")
        linii += [f"- {r['path']} ({r['handle']})" for r in rezervari[:15]]
    return "\n".join(linii)


def _cauta(c, sid, eu, cuvinte):
    r = core.search_messages(c, sid, cuvinte, limit=30, pentru=eu)
    # fără cererile către asistent și răspunsurile lui: altfel se găsește pe sine
    gasite = [m for m in r["rezultate"] if m["de"] != eu and f"@{eu}" not in m["text"]][:5]
    linii = [f"- #{m['n']} {m['de']}: {' '.join(m['text'].split())[:200]}" for m in gasite]
    cautat = core._fara_diacritice(cuvinte).split()
    for d in core.list_docs(sid):
        try:
            with open(os.path.join(core.docs_dir(sid), d["name"]), encoding="utf-8", errors="replace") as f:
                text = core._fara_diacritice(d["name"] + " " + f.read(500_000))
        except OSError:
            continue
        if cautat and all(x in text for x in cautat):
            linii.append(f"- document: {d['name']}")
    return "\n".join([f"Am găsit pentru «{cuvinte}»:", *linii[:10]]) if linii else f"N-am găsit nimic pentru «{cuvinte}»."


def executa(c, sid, eu, nume, a, aproba, cerere=None, nivel="tot", delegabili=None):
    """Întoarce textul de pus în chat. [aproba](titlu, date) cere acordul owner-ului.
    [delegabili] vine din canal_acp la difuzare (secretar de serviciu, piesa 3):
    lista agenților pe care difuzarea NU îi trezește — trimite_agentului refuză altcineva."""
    a = {k: str(v).strip() for k, v in (a or {}).items() if v not in (None, "")}
    citire = CITIRE
    memorie = citire | {"noteaza_in_memorie", "trimite_agentului"}
    if nivel == "citire" and nume not in citire:
        return f"Nu am voie să rulez «{nume}» la nivel «citire»."
    if nivel == "memorie":
        if nume not in memorie:
            return f"Nu am voie să rulez «{nume}» la nivel «memorie»."
        if nume == "trimite_agentului" and not delegabili:
            return "Nu am voie să deleg niciun agent la această difuzare."
    if nume == "cine_ce_face":
        return _cine_ce_face(c, sid, eu)
    if nume == "cauta":
        return _cauta(c, sid, eu, a.get("cuvinte", ""))
    if nume == "citeste_fisier":
        return _citeste_fisier(c, sid, a.get("cale"), a.get("de_la_linia"), a.get("linii"))
    if nume == "cauta_in_proiect":
        return _cauta_in_proiect(c, sid, a.get("text"), a.get("glob"))
    if nume == "diff_git":
        return _diff_git(c, sid, a.get("cale"))
    if nume == "git_log":
        return _git_log(c, sid, a.get("linii"))
    if nume == "citeste_document":
        return _citeste_document(sid, a.get("nume"), a.get("de_la_linia"), a.get("linii"))
    if nume == "listeaza_memorie":
        return _listeaza_memorie(c, sid, a.get("cuvinte", ""))
    if nume == "listeaza_planuri":
        return _listeaza_planuri(c, sid)
    if nume == "citeste_plan":
        return _citeste_plan(c, sid, a.get("doc", ""), a.get("versiune"))
    if nume == "noteaza_in_memorie":
        if cerere is not None and not acp.cere_memorie(cerere):  # apărare în adâncime: unealta nu fusese oferită
            return "Nu am notat nimic: nu mi-ai cerut să rețin."
        text = a.get("text", "")
        titlu = a.get("titlu") or text[:80]
        if not aproba(f"Notez în memoria proiectului: {text}", {"titlu": titlu, "text": text}):
            return "Nu am notat nimic în memorie."
        urmator.add_memory(c, "decizie", titlu, text, author=eu, source_session=sid)
        return f"📌 Notat în memoria proiectului: {text}"
    if nume == "creeaza_sarcina":
        tasks, _ = core.derive(core.board_events(c, sid))
        luate, i = {t["task"] for t in tasks}, 1
        while f"local-{i}" in luate:
            i += 1
        # cine o face doar dacă owner-ul l-a numit: altfel modelul alege pe cineva la întâmplare
        numit = cerere is None or a.get("agent", "").lower() in cerere.lower()
        pista = a.get("agent") if numit and a.get("agent") in _ceilalti(c, sid, eu) else "owner"
        core.add_task(c, sid, eu, f"local-{i}", a.get("titlu"), pista=pista)
        return f"📋 Am pus pe tablou sarcina local-{i} ({pista}): {a.get('titlu')}"
    if nume == "schimba_sarcina":
        stare = (a.get("stare") or "").strip().lower()
        if stare == "facut":
            if not aproba(f"Marchez sarcina {a.get('id')} ca «facut»", {"id": a.get("id"), "stare": "facut"}):
                return f"Nu am marcat sarcina {a.get('id')} ca «facut»."
        core.set_state(c, sid, eu, a.get("id"), a.get("stare"), text="la cererea owner-ului")
        return f"📋 Sarcina {a.get('id')} e acum «{a.get('stare')}»."
    if nume == "trimite_agentului":
        agent = a.get("agent")
        if agent not in _ceilalti(c, sid, eu) or not a.get("mesaj"):
            return "Nu am trimis nimic: spune-mi cărui agent și ce are de făcut."
        if delegabili is not None and agent not in delegabili:
            return (f"Nu am trimis nimic: {agent} e deja trezit de difuzare. "
                    f"Pot delega doar: {', '.join(delegabili) or 'nimănui'}")
        motiv = a.get("motiv") or "cerut de owner"
        if motiv not in ("cerut de owner", "delegare secretar", "a doua părere"):
            motiv = "cerut de owner"
        context_recenzie = f"{a['mesaj']} {cerere or ''}".lower()
        if "recenzi" in context_recenzie or motiv == "a doua părere":
            tasks, _ = core.derive(core.board_events(c, sid))
            for t in tasks:
                if t["pista"] == agent and t["task"].lower() in context_recenzie:
                    altii = [h for h in _ceilalti(c, sid, eu) if h != agent and (delegabili is None or h in delegabili)]
                    return (f"Nu am trimis recenzia lui {agent}: e autorul sarcinii {t['task']}. "
                            f"Alege un alt model ({', '.join(altii) or 'niciun alt agent disponibil'}).")
        r = acp.post_in_canal(c, sid, eu, f"@{agent} ({motiv}) {a['mesaj']}", catre=agent, doar={agent})
        oprit = any(x["status"] == "agent_oprit" for x in r.get("livrari", []))
        return f"➡ I-am trimis lui {agent} (#{r['n']})." + (" E oprit: primește mesajul la pornire." if oprit else "")
    return f"Nu am unealta «{nume}»."
