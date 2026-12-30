"""Textele de sinteză pentru un agent: `canal prinde`, `canal verifica`, `canal raport`.
Aceeași logică pentru CLI (`canal`) și pentru uneltele MCP (`lib/canal_mcp.py`), ca un agent să vadă la fel indiferent
pe ce cale intră. Toate funcțiile doar citesc din bază, în afară de `prinde`, care avansează cursorul de citire
DOAR până la ultimul mesaj livrat: la un canal lung vine pe pagini, iar repetarea nu pierde niciun mesaj.
"""
import canal_core as core
import canal_next as next_mod
import canal_rulari as rulari


def _text(t, n=160):
    t = (t or "").replace("\n", " ")
    return t[:n] + ("…" if len(t) > n else "")


def fereastra_caractere(ms, maxc, n=160):
    """Tăiere din cele mai vechi, ca ferestrele reunite să redea totul fără dubluri:
    întoarce (păstrate, mai_sunt_caractere, continua_cu_pana_la). Păstratele rămân în
    ordinea originală; bugetul numără caracterele LIVRATE (textul tăiat la [n]),
    «mai sunt» numără caracterele întregi rămase afară."""
    if not maxc or maxc <= 0 or not ms:
        return ms, 0, None
    buget, pastrate, i = 0, [], len(ms)
    for m in reversed(ms):
        lung = min(len(m["text"] or ""), n)
        if pastrate and buget + lung > maxc:
            break
        pastrate.append(m)
        buget += lung
        i -= 1
    pastrate.reverse()
    mai_sunt = sum(len(m["text"] or "") for m in ms[:i])
    return pastrate, mai_sunt, (pastrate[0]["n"] - 1 if mai_sunt else None)


def prinde(c, sid, de, limit=30):
    """Un singur text la început de tur: ce e nou, ce așteaptă de la mine, sarcinile, recenziile și rezervările mele."""
    s = core.get_session(c, sid)
    d = core.digest(c, sid, de)
    batch, total = core.hook_data(c, sid, de, limit=limit)  # cursorul: doar până la ultimul livrat
    out = [f"── {s['name']} ──", f"   scop: {_text(s['goal'] or '(nespecificat)', 300)}",
           f"   {core.antet_stare(c, sid, de)}"]
    mem = next_mod.list_memory(c, sid=sid)
    active = [m for m in mem if (m.get("stare") or "activa") != "arhivata"]
    active.sort(key=lambda m: (0 if m["kind"] == "capcana" else 1, -m["id"]))  # capcanele primele: ele sunt cele care uită
    if active:
        out.append(f"── memorie proiect ({len(active)} — text complet: canal memorie lista) ──")
        for m in active[:12]:
            tag = "⚠" if m["kind"] == "capcana" else "📌"
            if (m.get("stare") or "") == "de_reverificat":
                tag = "⟳"
            out.append(f"  #{m['id']} [{tag}] {m['title']}")
        if len(active) > 12:
            out.append(f"  (+{len(active) - 12} mai vechi — canal memorie lista)")
    if batch:
        ns = [m["n"] for m in batch]
        out.append(f"── noutăți #{min(ns)}–#{max(ns)} (prioritatea în cap) ──")
        for m in batch:
            out.append(f"  #{m['n']} [{m['tip']}] {m['de']} → {m['catre']}: {_text(m['text'])}")
    if total > len(batch):
        out.append(f"  (+{total - len(batch)} mai noi, nelivrate: mai rulează o dată «canal prinde» pentru pagina următoare)")
    if d["intrebari"]:
        out.append("── întrebări fără răspuns, pentru tine ──")
        for q in d["intrebari"]:
            out.append(f"  #{q['n']} de la {q['de']}: {_text(q['text'])}")
    seen = {m["n"] for m in batch}
    decizii = [m for m in d["decizii"] if m["n"] not in seen]
    if decizii:
        out.append("── decizii noi (pe pagina următoare) ──")
        for m in decizii:
            out.append(f"  #{m['n']} {m['de']}: {_text(m['text'])}")
    if d["sarcini"]:
        out.append("── sarcinile tale ──")
        for t in d["sarcini"]:
            blk = f" [blocat de: {', '.join(t['blocat_de'])}]" if t.get("blocat_de") else ""
            out.append(f"  [{t['stare']}] {t['task']} — {t['titlu']}{blk}")
    subs = core.active_subagents(c, sid)
    if subs:
        out.append("── subagenți activi ──")
        for s in subs:
            out.append(f"  {s['de']} → {s['nume']} ({', '.join(s['fisiere']) or 'fără fișiere'})")
    if d["recenzii"]:
        out.append("── recenzii pe munca ta ──")
        for r in d["recenzii"]:
            out.append(f"  [{r['verdict']}] de la {r['de']}{' pe ' + r['task'] if r.get('task') else ''}: {_text(r['text'])}")
    if d["rezervari"]:
        out.append("── rezervările tale ──")
        for r in d["rezervari"]:
            out.append(f"  {r['path']} ({r['scope'] or '—'})")
    ru = rulari.randuri(rulari.stare(c))
    if ru:
        out.append("── rulează acum (nu porni build/teste peste) ──")
        out.extend("  " + r for r in ru)
    if not (batch or d["intrebari"] or decizii or d["sarcini"] or d["recenzii"] or d["rezervari"] or ru):
        out.append("(nimic nou pentru tine — canalul e la zi)")
    text = "\n".join(out)
    return text + f"\n── context: {len(text)} caractere livrate în acest tur ──"


def rezumat_intrare(c, sid, de, tail_msgs=8):
    """Context incremental compact pentru un agent nou (fără a parcurge sute de mesaje vechi);
    avansează cursorul lui [de] la ultimul mesaj curent din sesiune."""
    s = core.get_session(c, sid)
    de = core._actor(c, sid, de)
    phase = s["phase"] if "phase" in s.keys() else "implementare"
    tasks, _ = core.derive(core.board_events(c, sid))
    done_n = sum(1 for t in tasks if t["stare"] == "facut")
    wip = [t for t in tasks if t["stare"] not in ("facut", "abandonat")]
    out = [f"── Rezumat incremental: {s['name']} (fază: {phase} · {done_n}/{len(tasks)} făcute) ──",
           f"   scop: {_text(s['goal'] or '(nespecificat)', 300)}"]
    mem = next_mod.list_memory(c, sid=sid)
    if mem:
        out.append(f"── memorie proiect ({len(mem)}) ──")
        for m in mem[:10]:
            tag = "⚠" if m["kind"] == "capcana" else "📌"
            out.append(f"  #{m['id']} [{tag}] {m['title']}")
    if wip:
        out.append("── sarcini active / blocate ──")
        for t in wip[:15]:
            blk = f" [blocat de: {', '.join(t['blocat_de'])}]" if t.get("blocat_de") else ""
            pr = f" [predat → {t['predare']['catre']}]" if t.get("predare") else ""
            out.append(f"  [{t['stare']}] {t['task']} ({t['pista']}) — {t['titlu']}{blk}{pr}")
    res = core.reservations(c, sid)
    if res:
        out.append("── rezervări active ──")
        for r in res[:15]:
            out.append(f"  {r['path']} ({r['handle']}: {r['scope'] or '—'})")
    all_msgs = core.messages(c, sid, pentru=de)
    if all_msgs:
        last_n = all_msgs[-1]["n"]
        c.execute("UPDATE participants SET last_read_n=?, last_seen=? WHERE session=? AND handle=?",
                  (max(last_n, 0), core.now(), sid, de))
        tail = all_msgs[-tail_msgs:]
        out.append(f"── ultimele {len(tail)} mesaje (cursor avansat la #{last_n}) ──")
        for m in tail:
            out.append(f"  #{m['n']} [{m['tip']}] {m['de']} → {m['catre']}: {_text(m['text'])}")
    return "\n".join(out)


def verifica(c, sid, de, rez_min=60):
    """Datoriile de protocol ale lui [de] (REGULI §3–§6): lista de rânduri; goală = nimic de reparat.
    O rezervare devine datorie abia după [rez_min] minute fără vreo notă de-a lui pe tablou."""
    return [f"  [{tip}] {desc}" for tip, desc in core.dues(c, sid, de, rez_min=rez_min)]


def raport(c, sid, de):
    """Schita raportului de lot, din date: sarcinile, dovezile, rulările, plus ce rămâne de completat de agent."""
    d = core.digest(c, sid, de)
    out = [f"## Raport — {de}"]
    facut = [t for t in d["sarcini"] if t["stare"] == "facut"]
    wip = [t for t in d["sarcini"] if t["stare"] not in ("facut", "abandonat")]
    out.append("\n### Făcut (cu dovada)")
    for t in facut:
        dov = [h for h in t["istoric"] if h["stare"] == "facut" and (h.get("text") or "").strip()]
        out.append(f"- {t['task']} — {t['titlu']}" + (f"\n  dovada: {dov[-1]['text']}" if dov else "\n  ⚠ fără dovada"))
    if not facut:
        out.append("- (nimic)")
    out.append("\n### În lucru / rămas")
    for t in wip:
        nota = [h for h in t["istoric"] if h["stare"] == "nota" and (h.get("text") or "").strip()]
        out.append(f"- [{t['stare']}] {t['task']} — {t['titlu']}" + (f"\n  ultima notă: {nota[-1]['text']}" if nota else ""))
    if not wip:
        out.append("- (nimic)")
    out.append("\n### Rulările mele recente")
    mine = [r for r in core.list_runs(c, sid) if r["de"] == de][:5]
    for r in mine:
        if r["ts_end"]:
            durata = r["durata"]
            out.append(f"- {r['cmd']} → exit {r['exit']} ({'în ' + f'{durata:.1f}s' if durata is not None else 'fără durată'}) ({r['ts_start']})")
        else:
            out.append(f"- {r['cmd']} — rulează acum")
    if not mine:
        out.append("- (nimic)")
    if d["rezervari"]:
        out.append("\n### Rezervări neeliberate")
        out.extend(f"- {r['path']} ({r['scope'] or '—'})" for r in d["rezervari"])
    out += ["\n### De completat de mine", "- ce NU e verificat: …", "- ce a rămas și cine îl are: …"]
    return "\n".join(out)
