"""Rezumat la cerere al sesiunii, făcut de asistentul local (Ollama).

Nu rulează niciodată singur: îl pornește owner-ul (UI, API sau `canal acp rezuma`). Cererea merge
la agent ca mesaj privat, iar rezultatul se postează în chat, marcat, fără să trezească pe nimeni."""

import time

import canal_acp as acp
import canal_core as core

MIN_ULTIMELE, MAX_ULTIMELE, IMPLICIT = 20, 500, 200
BUGET_CARACTERE = 30_000   # cât din discuție intră în prompt (încape în contextul implicit)
LA_MESAJ = 600             # un mesaj lung nu mănâncă tot bugetul
ASTEAPTA_IMPLICIT = 240    # secunde


def _limita(ultimele):
    try:
        n = int(ultimele)
    except (TypeError, ValueError):
        n = IMPLICIT
    return max(MIN_ULTIMELE, min(MAX_ULTIMELE, n))


def _cerere(mesaje):
    """Promptul și intervalul de mesaje care au intrat în el (cele mai noi au prioritate la buget)."""
    linii, buget = [], BUGET_CARACTERE
    for m in reversed(mesaje):
        text = " ".join(acp.redacteaza(m["text"]).split())
        linie = f"#{m['n']} {m['de']}: {text[:LA_MESAJ]}{'…' if len(text) > LA_MESAJ else ''}"
        if buget - len(linie) < 0 and linii:
            break
        buget -= len(linie)
        linii.append(linie)
    linii.reverse()
    primul, ultimul = int(linii[0].split()[0][1:]), int(linii[-1].split()[0][1:])
    prompt = ("📝 Fă un rezumat al discuției de mai jos, în română.\n"
              "Format: «Decizii», «Ce s-a făcut», «Ce rămâne de făcut» (câte 1–5 puncte scurte fiecare, "
              "omite secțiunea goală). Citează numerele mesajelor (#n) pe care te sprijini. Nu inventa nimic "
              "care nu scrie mai jos.\n\nDiscuția (mesaje publice):\n" + "\n".join(linii))
    return prompt, primul, ultimul


def rezuma_sesiunea(c, sid, handle, de="owner", ultimele=IMPLICIT, asteapta=ASTEAPTA_IMPLICIT):
    """Cere agentului local `handle` un rezumat al ultimelor [ultimele] mesaje publice și îl postează în chat.
    Întoarce {n, de_la, pana_la, mesaje, text}."""
    if de != "owner":
        raise core.CanalError("rezumatul se cere doar de owner")
    ultimele = _limita(ultimele)
    a = acp.get_agent(c, sid, handle)
    if not a or a.get("preset") != "ollama":
        raise core.CanalError(f"«{handle}» nu e asistentul local (preset ollama): rezumatul se face doar cu el")
    if a["status"] not in ("activ", "pornire") or not a.get("supervizor_viu"):
        raise core.CanalError(f"«{handle}» nu e pornit: pornește asistentul local și cere din nou")
    mesaje = [m for m in core.messages(c, sid, last=ultimele) if m["text"].strip()]
    if not mesaje:
        raise core.CanalError("sesiunea nu are încă mesaje de rezumat")
    prompt, primul, ultimul = _cerere(mesaje)
    dupa = acp.cere_privat(c, sid, handle, prompt)
    limita = time.time() + asteapta
    while True:
        stare, text = acp.raspuns_privat(c, sid, handle, dupa)
        if stare == "gata":
            break
        if stare == "eroare":
            raise core.CanalError(f"«{handle}» n-a putut face rezumatul: {text}")
        if stare == "tacut":
            raise core.CanalError(f"«{handle}» n-a răspuns cu niciun rezumat")
        if time.time() > limita:
            raise core.CanalError(f"«{handle}» nu a răspuns în {asteapta} s (cererea #{dupa} rămâne trimisă)")
        time.sleep(0.4)
    text = acp.redacteaza(text).strip()
    n = core.post(c, sid, handle, f"📝 Rezumat automat (mesajele #{primul}–#{ultimul})\n\n{text}",
                  tip="info", sistem=True)["n"]
    return {"n": n, "de_la": primul, "pana_la": ultimul, "mesaje": len(mesaje), "text": text}
