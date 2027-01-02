"""«Cere sfat» (consilierul sesiunii) și «Salvează echipa».

Consilierul e un singur agent ales de owner, ca secretarul. Cererea de sfat e un mesaj obișnuit din canal,
la care se atașează singure sarcina celui care cere, fișierele modificate și ultimele comenzi; răspunsul
vine tot ca mesaj, deci cine întreabă doar încheie turul și e trezit de supervizor.

Echipa salvată ține, pe folder de proiect, agenții cu unealta, modelul și rolul lor, ca să pornească iar
dintr-o singură apăsare."""

import json
import os
import subprocess

import canal_acp as acp
import canal_atasamente as atasamente
import canal_core as core
import canal_unelte_local as unelte

MAX_DIFF = 6000
MAX_COMENZI = 5
MAX_IESIRE = 600


def _sarcini(c, sid, handle):
    tasks, _ = core.derive(core.board_events(c, sid))
    ale_lui = [f"{t['task']} — {t.get('titlu') or ''} [{t['stare']}]" for t in tasks
               if t["pista"] == handle and t["stare"] not in ("facut", "abandonat")]
    a = acp.get_agent(c, sid, handle)
    if a and (a.get("sarcina") or "").strip():
        ale_lui.insert(0, a["sarcina"].strip()[:500])
    return ale_lui[:6]


def _modificari(c, sid, handle):
    """(lista de fișiere, diff-ul plafonat) din folderul agentului; goale fără git."""
    a = acp.get_agent(c, sid, handle)
    radacina = (a or {}).get("cwd") or core.session_root(c, sid)
    try:
        cod, stare = unelte._git(radacina, "status", "--porcelain", "--untracked-files=normal")
        if cod != 0:
            return "", ""
        fisiere = [l for l in stare.splitlines() if l.strip()][:30]
        _, nume = unelte._git(radacina, "diff", "--no-ext-diff", "--no-textconv", "--relative", "--name-only",
                              "-z", "HEAD")
        permise = [n for n in nume.split("\0") if n and not atasamente._SECRET.search(n)]
        diff = ""
        if permise:
            _, diff = unelte._git(radacina, "diff", "--no-ext-diff", "--no-textconv", "--no-color", "--relative",
                                  "HEAD", "--", *permise[:30])
    except (OSError, subprocess.SubprocessError):
        return "", ""
    if len(diff) > MAX_DIFF:
        diff = diff[:MAX_DIFF] + "\n(… diff tăiat; cere fișierul întreg dacă e nevoie)"
    return "\n".join(fisiere), acp.redacteaza(diff)


def _comenzi(c, sid, handle):
    rows = c.execute("SELECT titlu,status,raw_output FROM acp_tool_calls WHERE session=? AND handle=? "
                     "AND kind='execute' ORDER BY actualizat DESC, rowid DESC LIMIT ?",
                     (sid, handle, MAX_COMENZI)).fetchall()
    out = []
    for r in reversed(rows):
        linie = f"$ {r['titlu']}  [{r['status'] or 'în curs'}]"
        iesire = (r["raw_output"] or "").strip()
        if iesire and r["status"] == "failed":
            linie += "\n" + iesire[-MAX_IESIRE:]
        out.append(linie)
    return "\n".join(out)


def _context(c, sid, handle):
    parti = []
    sarcini = _sarcini(c, sid, handle)
    if sarcini:
        parti.append("**Sarcina:**\n" + "\n".join(f"- {s}" for s in sarcini))
    fisiere, diff = _modificari(c, sid, handle)
    if fisiere:
        parti.append(f"**Fișiere modificate:**\n```\n{fisiere}\n```")
    if diff.strip():
        parti.append(f"**Modificările:**\n```diff\n{diff.replace('```', chr(39) * 3)}\n```")
    comenzi = _comenzi(c, sid, handle)
    if comenzi:
        parti.append(f"**Ultimele comenzi:**\n```\n{comenzi.replace('```', chr(39) * 3)}\n```")
    return "\n\n".join(parti)


def cere_sfat(c, sid, de, intrebare="", despre=None, consilier=None):
    """Trimite consilierului o cerere de sfat cu contextul lui `despre` (implicit al celui care cere).
    Agentul o trimite privat; owner-ul o poate cere despre un agent, și atunci răspunsul merge la acela.
    `consilier` (doar de la owner) alege consilierul și îl ține minte."""
    acp.ensure_schema(c)
    if consilier and de == "owner":
        core.set_consilier(c, sid, consilier)
    sfatuitor = core.get_consilier(c, sid)
    if not sfatuitor:
        raise core.CanalError("owner-ul n-a ales încă un consilier — întreabă-l pe cine vrea" if de != "owner"
                              else "alege întâi consilierul")
    despre = (despre or "").strip() or ("" if de == "owner" else de)
    if despre == sfatuitor:
        raise core.CanalError(f"«{sfatuitor}» e chiar consilierul: nu își poate cere sfat lui însuși")
    intrebare = (intrebare or "").strip()
    if not intrebare and not despre:
        raise core.CanalError("scrie întrebarea")
    if despre and not c.execute("SELECT 1 FROM participants WHERE session=? AND handle=?", (sid, despre)).fetchone():
        raise core.CanalError(f"«{despre}» nu e în sesiune")
    context = _context(c, sid, despre) if despre else ""
    antet = "🧭 **Cerere de sfat**" + (f" despre munca lui {despre}" if despre and despre != de else "")
    text = antet + "\n\n" + (intrebare or "Verifică abordarea de mai jos și spune ce ai face altfel.")
    if context:
        text += "\n\n" + context
    if de == "owner":
        if despre:
            text += f"\n\nRăspunde-i direct lui @{despre}, scurt: ce e greșit sau riscant și ce să facă."
        return {"consilier": sfatuitor,
                **acp.post_in_canal(c, sid, de, text, catre=sfatuitor, tip="întrebare", doar={sfatuitor})}
    text += "\n\nRăspunde la acest mesaj, scurt: ce e greșit sau riscant și ce să fac."
    return {"consilier": sfatuitor,
            **acp.post_in_canal(c, sid, de, text, catre=sfatuitor, tip="întrebare", privat=True)}


# — echipa salvată —

def _cheie(c, sid):
    return "echipa:" + (core.session_root(c, sid) or "")


def _citeste(c, sid):
    # a proiectului; dacă proiectul n-are una, ultima salvată oriunde
    for cheie in (_cheie(c, sid), "echipa:ultima"):
        r = c.execute("SELECT value FROM meta WHERE key=?", (cheie,)).fetchone()
        if r:
            try:
                return json.loads(r[0])
            except ValueError:
                pass
    return None


def echipa_salvata(c, sid):
    """Rezumatul echipei care ar porni (fără comenzi); {"agenti": []} dacă nu e nimic salvat."""
    e = _citeste(c, sid) or {}
    # din ce proiect vine, când nu e a celui curent (salvările vechi nu l-au ținut minte)
    alt = ""
    if e and not c.execute("SELECT 1 FROM meta WHERE key=?", (_cheie(c, sid),)).fetchone():
        alt = os.path.basename((e.get("proiect") or "").rstrip("/")) or "alt proiect"
    return {"alt_proiect": alt, "de_reluat": _de_reluat(c, sid), "ts": e.get("ts", ""), "secretar": e.get("secretar", ""), "consilier": e.get("consilier", ""),
            "agenti": [{"handle": a["handle"], "preset": a["preset"], "rol": a.get("rol", ""),
                        "model": a.get("model") or "", "trezire": a.get("trezire", ""),
                        "mod_permisiune": a.get("mod_permisiune", "")} for a in e.get("agenti", [])]}


def salveaza_echipa(c, sid):
    acp.ensure_schema(c)
    rows = c.execute("SELECT a.* FROM acp_agents a JOIN participants p ON p.session=a.session AND "
                     "p.handle=a.handle WHERE a.session=? AND p.status<>'eliminat' ORDER BY a.ts, a.rowid",
                     (sid,)).fetchall()
    if not rows:
        raise core.CanalError("nu e niciun agent de salvat în sesiune")
    agenti = []
    for r in rows:
        dorita = json.loads(r["config_dorita_json"] or "{}")
        agenti.append({"handle": r["handle"], "preset": r["preset"], "rol": r["rol"], "trezire": r["trezire"],
                       "comanda": json.loads(r["comanda"] or "[]") if r["preset"] == "custom" else None,
                       "model": dorita.get("model"), "config": dorita.get("config") or {},
                       "mod_acp": dorita.get("mod_acp") or "", "mod_permisiune": r["mod_permisiune"],
                       "timeout_permisiune": r["timeout_permisiune"]})
    date = {"ts": core.now(), "proiect": core.session_root(c, sid) or "", "secretar": core.get_secretar(c, sid), "consilier": core.get_consilier(c, sid),
            "agenti": agenti}
    val = json.dumps(date, ensure_ascii=False)
    with core._tx(c):
        for cheie in (_cheie(c, sid), "echipa:ultima"):
            c.execute("INSERT INTO meta(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
                      (cheie, val))
        core.bump(c)
    return echipa_salvata(c, sid)


def _eliminat(c, sid, handle):
    r = c.execute("SELECT status FROM participants WHERE session=? AND handle=?", (sid, handle)).fetchone()
    return bool(r and r["status"] == "eliminat")


def _de_reluat(c, sid):
    """Toți agenții sesiunii care nu rulează, oricum s-au oprit (pană de curent, cădere sau owner), fără cei
    eliminați. Secretarul e primul."""
    secretar = core.get_secretar(c, sid)
    handles = [a["handle"] for a in acp.list_agents(c, sid)
               if not acp._agent_ruleaza(a) and not _eliminat(c, sid, a["handle"])]
    return sorted(handles, key=lambda h: h != secretar)


def _porneste_in_ordine(c, sid, porniri, secretar):
    """`porniri` = {handle: funcție(reluare)}. Secretarul pornește primul; dacă a pornit, ceilalți își țin primul
    tur până îl termină pe al lui. Un agent care nu pornește nu-i oprește pe ceilalți."""
    pornite, esuate = [], []
    reluare = None
    for h in sorted(porniri, key=lambda h: h != secretar):
        arg = reluare
        if h == secretar and len(porniri) > 1:
            arg = {"anunta": [x for x in porniri if x != h]}
        try:
            porniri[h](arg)
        except core.CanalError as ex:
            esuate.append({"handle": h, "motiv": str(ex)})
            continue
        pornite.append(h)
        if h == secretar:
            core.set_secretar(c, sid, h)
            reluare = {"asteapta": h}
    return pornite, esuate


def _repornire(c, sid, handle, spawn):
    return lambda reluare: acp.restart_agent(c, sid, "owner", handle, spawn=spawn, reluare=reluare)


def _pornire_noua(c, sid, a, spawn):
    return lambda reluare: acp.start_agent(
        c, sid, "owner", a["handle"], preset=a["preset"] if a["preset"] != "custom" else "claude",
        comanda=a.get("comanda") or None, rol=a.get("rol"), model=a.get("model"),
        config=a.get("config") or None, mod_acp=a.get("mod_acp") or None,
        mod_permisiune=a.get("mod_permisiune"), trezire=a.get("trezire"),
        timeout_permisiune=a.get("timeout_permisiune") or 120, spawn=spawn,
        secretar=False, reluare=reluare)


def reia_echipa(c, sid, spawn=True):
    """Repornește toți agenții opriți ai sesiunii, fiecare cu conversația lui. Nu cere o echipă salvată."""
    acp.ensure_schema(c)
    handles = _de_reluat(c, sid)
    if not handles:
        raise core.CanalError("nu e niciun agent de reluat: toți rulează deja")
    pornite, esuate = _porneste_in_ordine(c, sid, {h: _repornire(c, sid, h, spawn) for h in handles},
                                          core.get_secretar(c, sid))
    return {"pornite": pornite, "sarite": [], "esuate": esuate}


def porneste_echipa(c, sid, spawn=True):
    """Pornește agenții salvați. Cei care rulează deja sunt lăsați în pace; cei care există deja în sesiune își
    reiau conversația, cu alegerile lor de acum; restul pornesc cu alegerile salvate."""
    acp.ensure_schema(c)
    e = _citeste(c, sid)
    if not e or not e.get("agenti"):
        raise core.CanalError("nu există o echipă salvată")
    porniri, sarite = {}, []
    for a in e["agenti"]:
        h = a["handle"]
        curent = acp.get_agent(c, sid, h)
        if acp._agent_ruleaza(curent):
            sarite.append(h)
        elif curent and not _eliminat(c, sid, h):
            porniri[h] = _repornire(c, sid, h, spawn)
        else:
            porniri[h] = _pornire_noua(c, sid, a, spawn)
    secretar = core.get_secretar(c, sid) or e.get("secretar", "")
    pornite, esuate = _porneste_in_ordine(c, sid, porniri, secretar)
    for cheie, seteaza in (("secretar", core.set_secretar), ("consilier", core.set_consilier)):
        actual = core.get_secretar(c, sid) if cheie == "secretar" else core.get_consilier(c, sid)
        if not actual and e.get(cheie) and e[cheie] in pornite + sarite:
            seteaza(c, sid, e[cheie])
    return {"pornite": pornite, "sarite": sarite, "esuate": esuate}
