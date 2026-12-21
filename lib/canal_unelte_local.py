"""Uneltele asistentului local. Modelul doar alege una; o execută programul, iar
confirmarea o scrie tot programul, după ce fapta chiar s-a făcut."""

import os

import canal_acp as acp
import canal_core as core
import canal_next as urmator


def _f(nume, descriere, optionale=(), **campuri):
    props = {k: (v if isinstance(v, dict) else {"type": "string", "description": v}) for k, v in campuri.items()}
    return {"type": "function", "function": {"name": nume, "description": descriere, "parameters": {
        "type": "object", "properties": props, "required": [k for k in props if k not in optionale]}}}


def _ceilalti(c, sid, eu):
    return [r["handle"] for r in c.execute(
        "SELECT handle FROM participants WHERE session=? AND kind!='owner' AND status!='eliminat' AND handle!=?",
        (sid, eu))]


def schemele(c, sid, eu, nivel):
    """nivel: «citire» (cererea nu vine de la owner), «memorie» (mesaj al owner-ului
    către toți: restul echipei îl primește și ea) sau «tot»."""
    unelte = [
        _f("cine_ce_face", "Arată agenții, sarcinile deschise și fișierele rezervate"),
        _f("cauta", "Caută în mesajele și documentele sesiunii", cuvinte="unul-două cuvinte"),
    ]
    if nivel == "citire":
        return unelte
    unelte.append(_f("noteaza_in_memorie", "Salvează o decizie a owner-ului în memoria proiectului",
                     titlu="titlu scurt", text="decizia, o propoziție"))
    if nivel == "memorie":
        return unelte
    agenti = _ceilalti(c, sid, eu)
    unelte.append(_f("creeaza_sarcina", "Adaugă o sarcină pe tablou", ("agent",),
                     titlu="titlul sarcinii", agent=f"cine o face, dacă owner-ul a spus: {', '.join(agenti) or '—'}"))
    unelte.append(_f("schimba_sarcina", "Schimbă starea unei sarcini existente", id="id-ul sarcinii",
                     stare={"type": "string", "enum": list(core.STARI)}))
    if agenti:
        unelte.append(_f("trimite_agentului", "Trimite o treabă unui singur agent",
                         agent={"type": "string", "enum": agenti}, mesaj="ce are de făcut"))
    return unelte


def _cine_ce_face(c, sid, eu):
    agenti = {a["handle"]: a for a in acp.list_agents(c, sid)}
    tasks, _ = core.derive(core.board_events(c, sid))
    deschise = [t for t in tasks if t["stare"] not in ("facut", "abandonat")]
    linii = ["Echipa:"]
    for h in _ceilalti(c, sid, eu):
        a = agenti.get(h)
        stare = "" if not a else (" · lucrează acum" if a.get("tur_de") and a["supervizor_viu"]
                                  else " · pornit" if a["supervizor_viu"] else " · oprit")
        ale = ", ".join(t["task"] for t in deschise if t["pista"] == h)
        linii.append(f"- {h}{stare} · sarcini: {ale or 'niciuna'}")
    linii.append("Sarcini deschise:" if deschise else "Nu e nicio sarcină deschisă.")
    linii += [f"- {t['task']} ({t['stare']}, {t['pista']}): {t['titlu']}" for t in deschise[:15]]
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


def executa(c, sid, eu, nume, a, aproba, cerere=None):
    """Întoarce textul de pus în chat. [aproba](titlu, date) cere acordul owner-ului."""
    a = {k: str(v).strip() for k, v in (a or {}).items() if v not in (None, "")}
    if nume == "cine_ce_face":
        return _cine_ce_face(c, sid, eu)
    if nume == "cauta":
        return _cauta(c, sid, eu, a.get("cuvinte", ""))
    if nume == "noteaza_in_memorie":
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
        core.set_state(c, sid, eu, a.get("id"), a.get("stare"), text="la cererea owner-ului")
        return f"📋 Sarcina {a.get('id')} e acum «{a.get('stare')}»."
    if nume == "trimite_agentului":
        agent = a.get("agent")
        if agent not in _ceilalti(c, sid, eu) or not a.get("mesaj"):
            return "Nu am trimis nimic: spune-mi cărui agent și ce are de făcut."
        r = acp.post_in_canal(c, sid, eu, f"@{agent} (cerut de owner) {a['mesaj']}", catre=agent, doar={agent})
        oprit = any(x["status"] == "agent_oprit" for x in r.get("livrari", []))
        return f"➡ I-am trimis lui {agent} (#{r['n']})." + (" E oprit: primește mesajul la pornire." if oprit else "")
    return f"Nu am unealta «{nume}»."
