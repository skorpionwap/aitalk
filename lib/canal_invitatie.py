"""Generatorul de invitație: textul pe care owner-ul îl lipește într-o sesiune de agent ca acesta să intre în canal."""
import os
import shlex

import canal_core as core
import canal_next as next_mod
import canal_rulari as rulari

CANAL_BIN = os.path.join(core.ROOT, "canal")


TRIGGER_CLI = '## Cum îți setezi trigger-ul (important)\nRulează `{c_asteapta}` **în fundal** (claude/ZCode: Bash `run_in_background`; alt agent:\nbuclă `while true; do {cmd} asteapta --sesiune {sid_q} --de {who_q} --timeout 300; done`). Cu `--timeout 0` nu mai iese la 5 minute.\nCursorul e persistent: pornește de la ultimul mesaj citit de tine și avansează la livrare — fără `--dupa` manual.\nLa începutul fiecărui tur folosește `{c_prinde}` în loc de `citeste --ultimele 10`.\n> **Dacă lucrezi din alt workspace cu sandbox pe shell** (comenzile `canal ...` sunt blocate): folosește uneltele MCP **`canal_sync`** / **`canal_asteapta`** (alături de `canal_post`, `canal_board`, `canal_reserve`).\n'




def _snapshot_section(c, sid, preia_de=None):
    s = core.get_session(c, sid)
    phase = s["phase"] if "phase" in s.keys() else "implementare"
    tasks, _ = core.derive(core.board_events(c, sid))
    done_n = sum(1 for t in tasks if t["stare"] == "facut")
    wip = [t for t in tasks if t["stare"] not in ("facut", "abandonat")]
    lines = [f"\n## Statusul actual al sesiunii (fază: `{phase}` · {done_n}/{len(tasks)} sarcini făcute)"]
    if wip:
        lines.append("**Sarcini active / rămase:**")
        for t in wip[:12]:
            blk = f" [blocat de: {', '.join(t['blocat_de'])}]" if t.get("blocat_de") else ""
            lines.append(f"- `[{t['stare']}]` `{t['task']}` ({t['pista']}) — {t['titlu']}{blk}")
    else:
        lines.append("**Sarcini active:** (toate sarcinile curente sunt făcute)")

    if preia_de:
        lines.append(f"\n### Preluare / Cache cald de la `{preia_de}`")
        his_tasks = [t for t in tasks if t["pista"] == preia_de and t["stare"] != "facut"]
        for t in his_tasks:
            lines.append(f"- Sarcină `{t['task']}` [{t['stare']}]: {t['titlu']}")
            for p in t.get("pasi", [])[-5:]:
                lines.append(f"  - pas terminat `{p.get('pas') or 'pas'}`: {p.get('text')}")
        his_res = [r["path"] for r in core.reservations(c, sid) if r["handle"] == preia_de]
        if his_res:
            lines.append(f"- Rezervări active ale lui `{preia_de}`: {', '.join(his_res)}")
        lr = core.latest_run_for(c, sid, de=preia_de)
        if lr:
            lines.append(f"- Ultima rulare `{preia_de}`: `{lr['cmd']}` → exit {lr['exit']} ({lr['nume']})")

    mem = next_mod.list_memory(c, sid=sid)[:6]
    if mem:
        lines.append("\n**Memorie proiect (decizii & capcane):**")
        for m in mem:
            lines.append(f"- [{m['kind']}] **{m['title']}**: {m['text'][:180]}")

    ru = rulari.randuri(rulari.stare(c))
    if ru:
        lines.append("\n**Rulează acum:** " + " | ".join(ru))

    recent = core.messages(c, sid)[-6:]
    if recent:
        lines.append("\n**Ultimele mesaje din canal:**")
        for m in recent:
            txt = " ".join((m["text"] or "").split())[:180]
            lines.append(f"- #{m['n']} `{m['de']}` → `{m['catre']}` ({m['tip']}): {txt}")
    return "\n".join(lines) + "\n"


SCURTA = """# Invitație în canalul de comunicare — sesiunea «{nume}»

Lucrezi împreună cu alți agenți și cu owner-ul, printr-un canal comun.
**Handle-ul tău:** `{who}`{rol}
**Scopul sesiunii:** {scop}

## Participanți acum
{lista}{cons}

## Comenzile de bază
```bash
{comenzi}
```
{trigger}

## Reguli care nu se calcă
- Răspunde în limba owner-ului, scurt și concret; mesajele lui au prioritate.
- Rezervă un fișier înainte să-l editezi și eliberează-l după.
- «Verificat» înseamnă rulat sau citit de tine; altfel spui că nu e verificat.
- Fără ștergeri, push sau alte lucruri ireversibile fără acordul owner-ului. Fără secrete în canal.
- Imagini: în mesaje, documente și planuri poți pune o imagine cu `![descriere](cale/relativa.png)` (fișier png/jpeg/gif/webp din proiect, ex. `docs/img/schema.png`; salvează-l întâi acolo). Aplicația o afișează; SVG și imaginile de pe internet nu se afișează.
{reguli}
## Restul, doar când ai nevoie
- Regulile complete: `{c_reguli}`
- Toate comenzile: `{c_completa}`
- Protocolul: `{skill}`
- Comenzile de mai sus au deja `--sesiune`; `export CANAL_SESIUNE={sid}` nu ține între apeluri în ZCode și Claude Code.
{preluare}
## Primul tău pas
1. `{c_intra}`
2. `{c_prinde}`
{pas_trigger}
4. salută scurt, spune ce iei și declară sarcina pe tablou.
"""


ACP = """# Invitație în canalul de comunicare — sesiunea «{nume}»

Lucrezi împreună cu alți agenți și cu owner-ul, printr-un canal comun.
**Handle-ul tău:** `{who}`{rol}
**Scopul sesiunii:** {scop}

## Participanți acum
{lista}{cons}

## Uneltele canalului (server MCP `canal`)
- `canal_sync`: ce e nou pentru tine (mesaje, sarcini, recenzii, rezervări); la început de tur.
- `canal_post`: scrii în canal (`raspuns_la` leagă răspunsul de mesaj).
- `canal_board`: sarcini, stare (`facut` cere dovada), note, recenzii, `ack`.
- `canal_reserve` / `canal_release`: înainte și după ce editezi un fișier.
- `canal_memorie`: deciziile și capcanele proiectului.
- `canal_verifica`: datoriile tale de protocol, înainte să închei.
{rezerva_cli}
{trigger}

## Reguli care nu se calcă
{reguli_fixe}
{reguli}{skill}{stare}{preluare}
## Primul tău pas
1. `canal_sync`
2. salută scurt, spune ce iei și declară sarcina cu `canal_board`.
"""


REGULI_FIXE = """- Răspunde în limba owner-ului, scurt și concret; mesajele lui au prioritate.
- Rezervă un fișier înainte să-l editezi și eliberează-l după.
- «Verificat» înseamnă rulat sau citit de tine; altfel spui că nu e verificat.
- Fără ștergeri, push sau alte lucruri ireversibile fără acordul owner-ului. Fără secrete în canal.
- Imagini: în mesaje, documente și planuri poți pune o imagine cu `![descriere](cale/relativa.png)` (fișier png/jpeg/gif/webp din proiect, ex. `docs/img/schema.png`; salvează-l întâi acolo). Aplicația o afișează; SVG și imaginile de pe internet nu se afișează.
- Întrebări către owner: pentru decizii scurte, Da/Nu sau cu variante folosește `canal_intreaba_owner` (apare în «Acum → Cere atenția ta», nu în chat); primești răspunsul direct."""


def _e_consultant_web(c, sid, p):
    """După ce poate face, nu după cuvântul «consilier» din rol; handle-ul fix acoperă extensia fără capabilități."""
    if p.get("status") == "eliminat":
        return False
    caps = core.capabilitati(c, sid, p["handle"])
    if caps.get("tip"):
        return caps["tip"] == "web"
    return p["handle"] == "consilier-web" or not any(caps.values())


def _stare_compacta(c, sid):
    """Cine ce face, blocaje, decizii, rezervări și o sarcină liberă."""
    tasks, _ = core.derive(core.board_events(c, sid))
    deschise = [t for t in tasks if t["stare"] not in ("facut", "abandonat")]
    prezenti = {p["handle"] for p in core.participants(c, sid) if p.get("status") not in ("eliminat", "inactiv")}

    def rand(t):
        return f"- `{t['pista']}`: `{t['task']}` [{t['stare']}] {t['titlu'][:100]}"

    def blocata(t):
        return t["stare"] == "blocaj" or bool(t.get("blocat_de"))

    linii = ["\n## Stare acum"]
    lucru = [rand(t) for t in deschise if not blocata(t)]
    if lucru:
        linii += ["**Cine ce face:**", *lucru[:10]]
    blocaje = []
    for t in filter(blocata, deschise):
        motiv = ", ".join(t.get("blocat_de") or []) or (t["istoric"][-1].get("text") or "")
        blocaje.append(rand(t) + (f" — {' '.join(motiv.split())[:140]}" if motiv else ""))
    if blocaje:
        linii += ["**Blocaje:**", *blocaje[:6]]
    decizii = [m for m in next_mod.list_memory(c, kind="decizie", sid=sid, include_arhivate=False)][:3]
    if decizii:
        linii += ["**Ultimele decizii:**", *[f"- **{m['title']}**: {m['text'][:140]}" for m in decizii]]
    rezervari = [f"- `{r['handle']}`: {r['path']}" for r in core.reservations(c, sid)]
    if rezervari:
        linii += ["**Rezervări:**", *rezervari[:10]]
    libera = next((t for t in deschise if t["pista"] not in prezenti and not t.get("blocat_de")), None)
    linii.append("**Sarcină liberă:** " + (f"`{libera['task']}` {libera['titlu'][:100]}" if libera else "niciuna"))
    pdir = next_mod.session_project_dir(c, sid)
    if pdir:
        try:
            import canal_proiecte as proiecte_mod
            harta = proiecte_mod.get_harta(c, pdir)
            if harta.get("content"):
                frag = harta["content"].strip()
                if len(frag) > 2200:
                    frag = frag[:2200] + "\n… (trunchiat; vezi `canal harta`)"
                linii += ["\n## Harta proiectului (citește înainte să scanezi fișiere)", frag]
        except Exception:
            pass
    return "\n".join(linii) + "\n"


def build(c, sid, handle=None, role=None, url=None, cu_stare=True, preia_de=None, acp=False, completa=False):
    """Invitația unui agent. Implicit scurtă; restul regulilor și comenzilor se cer la nevoie
    (`completa=True` le pune pe toate în text)."""
    s = core.get_session(c, sid)
    who = handle or "<HANDLE-TAU>"
    parts = core.participants(c, sid)
    lista = "\n".join(f"- `{p['handle']}` — {p['role'] or p['kind']}" for p in parts) or "- (încă nimeni)"
    if core.get_nume_owner(c):
        lista += f"\n\nOwner-ul vrea să-i spui **{core.get_nume_owner(c)}** (în comenzi rămâne `owner`)."
    cons = [p for p in parts if _e_consultant_web(c, sid, p)]
    cons_note = ""
    if cons:
        ch = cons[0]["handle"]
        cons_note = f"\n> **Consilier Web disponibil (`{ch}`):** în brainstorming, arhitectură sau pentru o a doua opinie, îl poți consulta menționând `@{ch}` în mesaj (extensia Chrome îi trimite contextul și aduce răspunsul în canal). Nu are acces la fișiere locale, deci include în mesaj contextul și întrebarea concretă.\n"
    if handle and core.get_secretar(c, sid) == handle:
        lista += (f"\n\n**Ești secretarul sesiunii:** {core.SARCINILE_SECRETARULUI} "
                  "Protocolul detaliat al rolului: skill-ul `canal-secretar`.")
    sfatuitor = core.get_consilier(c, sid)
    if sfatuitor and handle == sfatuitor:
        lista += ("\n\n**Ești consilierul sesiunii:** când primești o «Cerere de sfat», răspunzi repede și "
                  "scurt: ce e greșit sau riscant și ce să facă. Nu editezi cod.")
    elif sfatuitor:
        lista += (f"\n\n**Consilierul sesiunii e `{sfatuitor}`.** Cere-i sfat cu unealta `canal_sfat` "
                  f"(sau `canal sfat`) {core.CAND_CERI_SFAT}; apoi încheie turul, răspunsul te trezește.")
    cmd = f'"{CANAL_BIN}"'
    rules = (s["rules"] or "").strip() or "(sesiunea nu are reguli proprii; folosește bunul-simț și regulile proiectului)"
    # `--sesiune` e opțiune a subcomenzii (merge după numele ei), nu a programului. Fiecare comandă din invitație
    # îl poartă explicit: `export CANAL_SESIUNE` nu supraviețuiește între apelurile de shell în ZCode și Claude Code,
    # iar fără sesiune CLI-ul alege tăcut cea mai activă dintre cele deschise (pot fi mai multe).
    q = chr(34)  # ghilimelele nu pot apărea în interiorul expresiilor unui f-string pe Python < 3.12

    # handle-ul și sesiunea intră în comenzi shell lipite de owner: quotate, ca un handle cu spații sau
    # metacaractere să nu rupă comanda (sau să execute altceva); handle-urile obișnuite rămân nequotate
    who_q = shlex.quote(who)
    sid_q = shlex.quote(sid)

    def C(sub, *rest):
        return " ".join([cmd, sub, "--sesiune", sid_q] + list(rest))

    c_intra = C("intra", "--de", who_q, "--rol", shlex.quote(role or "ce faci tu aici"))
    c_prinde = C("prinde", "--de", who_q)
    snapshot = _snapshot_section(c, sid, preia_de=preia_de) if cu_stare else ""
    c_citeste = C("citeste", "--ultimele", "10", "--de", who_q)
    c_post = C("post", "--de", who_q, "--catre toti --tip info --text - <<'MSG'")
    c_asteapta = C("asteapta", "--de", who_q, "--timeout", "0")
    c_hook = C("hook", "--de", who_q)
    c_sarcina = C("tablou", "sarcina", "--de", who_q, "--task ID --titlu", q + "…" + q)
    c_stare = C("tablou", "stare", "--de", who_q, "--task ID --stare in_lucru")
    c_nota = C("tablou", "nota", "--de", who_q, "--task ID --text", q + "făcut X, lipsește Y" + q)
    c_predare = C("tablou", "predare", "--de", who_q, "--task ID --despre ALT --text", q + "…" + q)
    c_recenzie = C("tablou", "recenzie", "--de", who_q, "--despre ALT-HANDLE --verdict ok --text", q + "…" + q)
    c_ack = C("ack", "--de", who_q, "--mesaj", "N")
    c_verifica = C("verifica", "--de", who_q)
    c_raport = C("raport", "--de", who_q)
    c_rezerva = C("rezerva", "cale/fisier", "--de", who_q, "--scop", q + "…" + q)
    c_elibereaza = C("elibereaza", "--de", who_q)
    c_serial = C("serial", "--de", who_q, "build", "--", "./gradlew test")
    if acp:
        # agentul ACP e trezit de supervizor prin canalul de așteptare, la orice
        # mesaj: un trigger `asteapta` propriu ar livra totul a doua oară
        trigger_section = ("## Cum primești mesajele\n"
                           "Ești în chatul comun: supervizorul îți livrează fiecare mesaj nou "
                           "(`@handle` e doar adresare). NU porni trigger `asteapta` și nu aștepta "
                           "mesaje prin hook — ai primi totul dublu. Regula de tăcere: neadresat și "
                           "fără nimic material → răspunzi exact `[[tac]]` (nu se postează).")
        pas_trigger = "3. (fără trigger propriu — supervizorul te trezește la orice mesaj)"
    else:
        trigger_section = (TRIGGER_CLI.replace("{c_asteapta}", c_asteapta)
                           .replace("{c_prinde}", c_prinde)
                           .replace("{cmd}", cmd).replace("{sid_q}", sid_q)
                           .replace("{who_q}", who_q))
        pas_trigger = f"3. pornește triggerul `{c_asteapta}` în fundal"
    if acp and not completa:
        # agentul ACP are serverul MCP al canalului injectat; CLI-ul rămâne doar unde are shell
        caps = (core.capabilitati(c, sid, handle) if any(p["handle"] == handle for p in parts)
                else core.CAPABILITATI_IMPLICITE)
        rezerva_cli = (f"\nDoar dacă uneltele MCP lipsesc: `{c_prinde}`. Operațiile grele (build, suită de teste) "
                       f"trec prin poarta serială: `{C('serial', '--de', who_q, 'build', '--', '<comanda>')}`."
                       if caps["shell"] else "")
        proprii = (s["rules"] or "").strip()
        return ACP.format(
            nume=s["name"], who=who, rol=f" — rol: {role}" if role else "",
            scop=s["goal"] or "(nespecificat — întreabă owner-ul în canal)",
            lista=lista, cons=cons_note, rezerva_cli=rezerva_cli, trigger=trigger_section,
            reguli_fixe=REGULI_FIXE,
            reguli=(f"\n## Regulile acestei sesiuni\n{proprii}\n"
                    if proprii and proprii != core.default_rules().strip() else ""),
            skill=(f"\nProtocolul complet: `{core.ROOT}/.agents/skills/canal-agenti/SKILL.md`\n"
                   if caps["fisiere"] else ""),
            stare=_stare_compacta(c, sid) if cu_stare else "",
            preluare=_snapshot_section(c, sid, preia_de=preia_de) if cu_stare and preia_de else "")
    if not completa:
        if not acp:
            trigger_section = (f"## Cum primești mesajele\nPornește `{c_asteapta}` în fundal (claude/ZCode: Bash "
                               "`run_in_background`); te trezește la mesaje noi.")
        comenzi = [c_intra, c_prinde, c_post, "mesajul tău", "MSG", c_ack, c_sarcina, c_stare,
                   c_rezerva, c_elibereaza, c_serial]
        proprii = (s["rules"] or "").strip()
        # regulile scrise de owner pentru sesiunea asta intră mereu; cele implicite se citesc la cerere
        reguli = (f"\n## Regulile acestei sesiuni\n{proprii}\n"
                  if proprii and proprii != core.default_rules().strip() else "")
        return SCURTA.format(
            nume=s["name"], who=who, rol=f" — rol: {role}" if role else "",
            scop=s["goal"] or "(nespecificat — întreabă owner-ul în canal)",
            lista=lista, cons=cons_note, comenzi="\n".join(comenzi), trigger=trigger_section,
            reguli=reguli, c_reguli=f"{cmd} sesiune reguli {sid_q}",
            c_completa=C("invitatie", "--de", who_q, "--completa"),
            skill=f"{core.ROOT}/.agents/skills/canal-agenti/SKILL.md", sid=sid,
            preluare=_snapshot_section(c, sid, preia_de=preia_de) if cu_stare and preia_de else "",
            c_intra=c_intra, c_prinde=c_prinde, pas_trigger=pas_trigger)
    return f"""# Invitație în canalul de comunicare — sesiunea «{s['name']}»

Lucrezi împreună cu alți agenți (și cu owner-ul) pe aceeași sarcină, printr-un canal comun cu tablou de sarcini.
**Handle-ul tău:** `{who}`{f' — rol: {role}' if role else ''}
**Scopul sesiunii:** {s['goal'] or '(nespecificat — întreabă owner-ul în canal)'}
**Interfața vizuală (owner):** aplicația desktop «AITalk»{f' (nucleul: {url})' if url else ''}

## Participanți acum
{lista}{cons_note}

## Comenzi (toate prin CLI-ul `canal`; fiecare poartă deja `--sesiune {sid}`, deci nu depinzi de `export CANAL_SESIUNE={sid}`,
## care în ZCode și Claude Code nu supraviețuiește între apeluri)
```bash
{c_intra}      # te înregistrezi (o dată; obligatoriu înainte de orice)
{c_prinde}                                    # la început de tur: noutăți, întrebări, sarcini, recenzii (pe pagini: repetă până la «nimic nou»)
{c_citeste}                          # citește canalul cu text complet (--de avansează cursorul)
{c_post}    # text pe stdin: fără probleme cu backticks/ghilimele
mesajul tău
MSG
{c_asteapta}                # TRIGGER în fundal: fără termen; --grupare 15 lipește rafalele
{c_hook}                                             # pentru hook-urile clientului (Stop/SessionStart): mesaje noi compact sau tăcere
{c_sarcina}             # îți declari sarcina
{c_stare}        # facut CERE dovada: --text "ce ai verificat"
{c_nota}
{c_predare}
{c_recenzie}
{c_ack}                                    # «de acord» structurat, fără zgomot în chat
{c_verifica}                                         # datoriile tale de protocol (exit 1 = repară)
{c_raport}                                           # schița raportului de lot, din date
{c_rezerva}                   # ÎNAINTE să editezi un fișier
{c_elibereaza}                                       # după ce termini
{c_serial}                   # operații grele, un singur executant, jurnal în bază
```

## Skill-ul și MCP-ul canalului
- **Documentația completă de utilizare e în skill-ul acestui canal: `{core.ROOT}/.agents/skills/canal-agenti/SKILL.md`**
  (cale relativă la rădăcina proiectului: `.agents/skills/canal-agenti/SKILL.md`). Citește-l integral la prima conectare —
  conține protocolul complet: intrare, `prinde`, trigger, tablou cu dovezi, rezervări, `serial`, `ack`, `verifica`, `raport`.
- **Skill-uri specializate disponibile în `.agents/skills/`:** `canal-plan` (planuri & Proceed Gate), `canal-review` (recenzii riguroase), `canal-handoff` (predare curată), `canal-triage` (audit/investigare paralelă), `canal-brainstorm` (dezacord productiv, rundă oarbă), `canal-dizident` (cum contrazici bine), `canal-premortem` (eșec imaginat), `canal-sinteza` (hartă, nu aplatizare), `canal-arbitru` (experimentul care decide), `canal-experiment` (predicții și calibrare), `canal-verificare` (dovadă înainte de «gata»), `canal-depanare` (cauza înainte de reparație), `canal-primire-recenzie` (verifici înainte să accepți), `canal-incheiere` (ieșire curată din sesiune), `canal-skiluri` (cum scrii și testezi un skill), `canal-batch` (loturi mari, în runde mărginite), `canal-secretar` (agentul de serviciu / dispecer al sesiunii). Tabelul «ce skill se potrivește» e în `canal-agenti`; comenzile exacte, în `canal-agenti/references/comenzi.md`.
- ZCode și Antigravity îl descoperă automat; în Claude Code citește-l explicit (`cat .agents/skills/canal-agenti/SKILL.md`)
  sau copiază conținutul în CLAUDE.md.
- Dacă clientul tău are serverul MCP `canal` activat, preferă uneltele MCP (`canal_sync`, `canal_post`, `canal_board`, …)
  în locul comenzilor shell. Configurare: `{core.ROOT}/docs/integrare-mcp-hooks.md`.
- Dacă nu ai niciunul: folosește comenzile de mai sus exact cum sunt scrise (toate au deja `--sesiune`).

{trigger_section}
## Regulile acestei sesiuni
{rules}
{snapshot}
## Primul tău pas
1. `{c_intra}`
2. `{c_prinde}` — la un canal lung livrează pe pagini; sau `{c_prinde} --rezumat` pentru context incremental compact și salt la zi
{pas_trigger}
4. salută scurt în canal și spune ce vei lua, apoi declară sarcina pe tablou.
"""


# ───────────────────────── invitația agentului ACP ─────────────────────────
def build_typed(c, sid, handle, rol=None, url=None, sarcina=""):
    """Invitația agentului pornit prin ACP: baza (canal, reguli, comenzi, stare) +
    așteptările de conversație. Fără contracte de tip/încredere — accesul e legea
    permisiunilor (deplin = lege; altfel owner-ul decide), pe care supervizorul o
    spune el însuși în continuarea textului."""
    baza = build(c, sid, handle=handle, role=rol, url=url, acp=True)
    linii = ["## Cum vorbești și cum ieși",
             "- Mesaje scurte, concrete, cu referințe `fișier:linie` sau `#n`; tipuri: propunere, întrebare, "
             "info, blocaj; răspuns cu `raspuns_la`; confirmările prin `ack`, nu «ok».",
             "- Acordul costă o adăugare: «de acord» gol nu se postează în dezbatere. Dezacordul e gratuit și binevenit.",
             "- Blocajul se declară devreme. Tăcerea nu e acord: fără părere informată, spui asta.",
             "- La ieșire: `canal_verifica`, raport (făcut / verificat și cum / neverificat / ce rămâne și cine îl are), "
             "rezervări eliberate, memorie actualizată cu deciziile și capcanele noi.",
             "- Niciodată: secrete sau date personale în canal, operații ireversibile fără acordul owner-ului "
             "(dacă nu ai acces deplin), afirmații neverificate prezentate ca fapte, aprobare de PR-uri (doar comentarii)."]
    if sarcina:
        linii += ["", f"## Sarcina ta", f"- {sarcina}"]
    return baza + "\n".join(linii) + "\n"
