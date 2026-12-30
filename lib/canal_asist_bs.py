"""Asistentul din dezbatere: harta ideilor după sens și un proiect de decizie.

Agentul ales (de obicei cel local) primește ideile printr-un mesaj privat și răspunde în text;
nu intră ca idei în dezbatere și nu schimbă numărătoarea de consens. Vede doar ce ar vedea
orice agent: ideile sigilate rămân ascunse, iar la dezbaterea anonimă nu le vede autorii."""

import re

import canal_acp as acp
import canal_core as core
import canal_gandire as gandire

BUGET = 6500  # caractere de idei trimise modelului
TEXT_MAX = 500
FAZE_CITITE = ("cartografiere", "atac", "polenizare", "sinteza", "decizie", "inchis")


def _idei(c, bid, agent):
    bs = gandire.brainstorm_state(c, bid, pentru=agent)
    linii, ramas, omise = [], BUGET, 0
    for i in bs["itemi"]:
        if i["sigilat"]:
            continue
        text = " ".join((i["text"] or "").split())[:TEXT_MAX]
        tinta = f" → #{i['tinta']}" if i.get("tinta") else ""
        linie = f"#{i['id']} {i['tip']} · {i['autor']}{tinta}: {text}"
        if ramas - len(linie) < 0:
            omise += 1
            continue
        ramas -= len(linie)
        linii.append(linie)
    return bs, linii, omise


def _cerere(bs, linii, omise, ce):
    cap = [f"Dezbatere: {bs['titlu']}"]
    if bs["problema"]:
        cap.append(f"Problema: {bs['problema'][:600]}")
    if bs["criterii"]:
        cap.append(f"Criterii: {bs['criterii'][:300]}")
    idei = ["Idei și mesaje din dezbatere:", *linii] + ([f"(… încă {omise} omise din lipsă de loc)"] if omise else [])
    if ce == "harta":
        sarcina = (
            "Ești cartograful dezbaterii. Grupează PROPUNERILE de mai sus după sens, nu după cuvinte comune. "
            "Răspunde în română, exact în forma:\n"
            "FAMILIA: <nume scurt> — ideile #3, #5 — <de ce merg în aceeași direcție, o propoziție>\n"
            "(câte o linie pe familie)\n"
            "DUPLICATE: #a = #b dacă spun același lucru, sau «niciunul»\n"
            "GOLURI: 1–3 direcții la care nu s-a gândit nimeni, dacă se văd din temă, sau «niciunul»\n"
            "Citează doar numere de idei care apar mai sus. Nu inventa idei noi.")
    else:
        sarcina = (
            "Scrie un PROIECT de decizie pentru owner, în limbaj natural și clar, doar din ce s-a spus mai sus. "
            "Owner-ul îl corectează și decide el. Răspunde în română, exact în forma:\n"
            "DECIZIE: <1–3 propoziții clare>\n"
            "MOTIV: <de ce, cu numerele ideilor sau obiecțiilor pe care se sprijină>\n"
            "ALEGERI: <1–4 opțiuni sau trade-off-uri pe care le are owner-ul, câte o linie per alegere, sau «niciuna»>\n"
            "INTREBARI: <1–5 întrebări concrete la care să răspundă owner-ul, câte o linie, sau «niciuna»>\n"
            "MINORITATE: <dezacordul rămas și dovada care l-ar răsturna, sau «niciun dezacord»>\n"
            "Citează doar numere care apar mai sus. Nu inventa argumente.")
    return "\n".join(["🧠 " + ("Harta ideilor, după sens." if ce == "harta" else "Proiect de decizie."), *cap, "",
                      *idei, "", sarcina])


def cere(c, sid, bid, agent, ce):
    if ce not in ("harta", "decizie"):
        raise core.CanalError("«ce» e «harta» sau «decizie»")
    bs, linii, omise = _idei(c, bid, agent)
    if bs["faza"] not in FAZE_CITITE:
        raise core.CanalError("ideile sunt încă sigilate: harta și decizia se cer după dezvăluire")
    if not any(" propunere " in x for x in linii):
        raise core.CanalError("nu e nicio propunere dezvăluită")
    return {"n": acp.cere_privat(c, sid, agent, _cerere(bs, linii, omise, ce)), "agent": agent, "ce": ce}


def _sectiuni(text):
    gasite = {}
    nume_sect = ("DECIZIE", "MOTIV", "ALEGERI", "INTREBARI", "ÎNTREBĂRI", "MINORITATE")
    stop = "|".join(nume_sect)
    for nume in nume_sect:
        m = re.search(rf"^\W*{nume}\s*:\s*(.*?)(?=^\W*(?:{stop})\s*:|\Z)", text, re.S | re.M | re.I)
        if m:
            cheie = "intrebari" if nume in ("INTREBARI", "ÎNTREBĂRI") else nume.lower()
            gasite[cheie] = m.group(1).strip()
    return gasite


def raspuns(c, sid, bid, agent, dupa, ce):
    stare, text = acp.raspuns_privat(c, sid, agent, dupa)
    if stare != "gata":
        return {"stare": stare, **({"detalii": text} if stare == "eroare" else {})}
    existente = {i["id"] for i in gandire.list_items(c, bid, pentru=agent)}
    necunoscute = sorted({int(x) for x in re.findall(r"#(\d+)", text)} - existente)
    out = {"stare": "gata", "necunoscute": necunoscute}
    if ce == "harta":
        out["text"] = text.strip()
    else:
        parti = _sectiuni(text)
        out.update({"decizie": parti.get("decizie") or text.strip(), "motiv": parti.get("motiv", ""),
                    "alegeri": parti.get("alegeri", ""), "intrebari": parti.get("intrebari", ""),
                    "minoritate": parti.get("minoritate", "")})
    return out
