"""`canal doctor`: verificarea cap-coadă a conectării unui agent la portal, cu reparația lângă fiecare problemă.

Pe 17 decembrie 2026, în sesiunea canal-agenti, patru cauze independente țineau hook-urile ZCode tăcute (#58–#100),
iar diagnosticul lor s-a făcut din jurnalele clientului, la mână. Acel diagnostic, adunat într-o comandă:

  baza și sesiunea → identitatea → configurația hook-urilor → acordul utilizatorului (ZCode) → ce rulează de fapt
  → proba de hook → triggerul → MCP-ul → portalul → erori recente din jurnalul propriu al hook-ului (data/hook.log).

«Ce rulează de fapt» e verificarea care lipsea: clientul își încarcă hook-urile la deschiderea sesiunii, deci o sesiune
veche poate rula altă comandă decât scrie în configurație (#100). Jurnalul propriu al hook-ului (`data/hook.log`)
păstrează, pentru fiecare rulare, linia de comandă cu care l-a pornit clientul; doctorul o compară cu configurația.

Fiecare verificare întoarce un rând (stare, titlu, detaliu, reparație). Starea e «ok», «avertisment» (merge mai
departe, dar merită văzut) sau «eroare» (conectarea nu e completă). Doctorul nu modifică nimic, în afară de proba de
hook, care livrează ca un hook adevărat mesajele noi ale agentului.
"""
import ast
import json
import os
import re
import shutil
import subprocess
import sys
import urllib.request

import canal_core as core
import canal_identitate as ident

OK, AVERTISMENT, EROARE = "ok", "avertisment", "eroare"
SEMNE = {OK: "✓", AVERTISMENT: "!", EROARE: "✗"}
HOOK_LOG = "hook.log"
# Antigravity: comenzile noastre din .agents/hooks.json (scrise cu $(git rev-parse …), de aceea doar semnăturile)
AGY_SEMN = {"SessionStart": "hook --format agy", "Stop": "hook --format agy", "PreToolUse": "check_rezerva.sh"}


def hook_comenzi(root, sid="", fmt="zcode", global_=False):
    """Comenzile de hook pentru ZCode, Claude Code și Antigravity. `canal` e script Python, deci se rulează cu
    python3: prin `bash` ar fi citit ca shell și ar ieși cu 2 la fiecare final de tur. Handle-ul nu stă în comandă:
    `canal hook` îl ia din identitatea legată sesiunii clientului (vezi `canal intra`). Când `sid` e gol (instalare
    globală fără sesiune fixată), `--sesiune` se omite și `canal hook` îl rezolvă la rulare."""
    ses = f" --sesiune {sid}" if sid else ""
    # --global: instalat în $HOME pentru orice proiect; hook-ul tace în afara proiectelor cu canal și nu blochează
    # niciodată din cauza unei erori proprii (vezi `canal hook`)
    glob = " --global" if global_ else ""
    cale = os.path.join(root, "canal")
    # global: dacă aplicația a fost dezinstalată, scriptul lipsește, iar python3 ar ieși cu 2 (= «blochează» pentru
    # client). Fără script, hook-ul trebuie să tacă, nu să oprească orice editare din orice proiect.
    pre = f'[ ! -f "{cale}" ] || ' if global_ else ""
    baza = f'{pre}python3 "{cale}" hook --format {fmt}{ses}{glob}'
    return {"SessionStart": baza, "PreToolUse": baza, "Stop": baza + " --continua"}


def hook_comenzi_acceptate(root, sid="", fmt="zcode"):
    """Comenzile pe care doctorul le consideră ale noastre și la zi: cele de proiect și cele globale."""
    p, g = hook_comenzi(root, sid, fmt), hook_comenzi(root, "", fmt, global_=True)
    return {ev: (p[ev], g[ev]) for ev in p}


def plugin_opencode(root):
    """Textul pluginului pentru opencode (TUI și Desktop): refuză editarea fișierelor rezervate de alții,
    prin același check_rezerva.sh. ROOT e rădăcina absolută a canalului, coaptă la instalare: pluginul poate sta
    în proiect (<proiect>/.opencode/plugins/), global (~/.config/opencode/plugins/) sau într-un alt --proiect,
    deci derivarea din locul pluginului (../../) ar nimeri alt folder și garda ar muri tăcut. Dacă proiectul e
    mutat, scriptul lipsește și pluginul eșuează ÎNCHIS (blochează cu mesaj clar), nu trece tăcut: reinstalarea
    rescrie ROOT-ul. Payload-ul trimite `tool_input` (snake_case), la fel ca ZCode și Claude Code."""
    return '''// plugin pentru canal-agenti: refuză atingerea fișierelor rezervate de alt agent (REGULI §5).
// Descoperit automat de opencode TUI și Desktop din .opencode/plugins/ sau din config-ul global.
// Suportă API-ul V1 de hook-uri (1.18.29+). ROOT e copt la instalare; dacă proiectul s-a mutat,
// garda blochează cu mesaj (fail-closed), nu lasă editarea să treacă tăcut.
import { spawnSync } from "child_process"
import { existsSync } from "fs"

const ROOT = %(root)r
const UNELTE = ["edit", "write", "bash", "patch", "multiedit"]

export const CanalPlugin = async ({ directory } = {}) => ({
  "tool.execute.before": async (input, output) => {
    const tool = (output && output.tool) || input.tool
    const sursă = (output && output.input) || input.input
    if (!UNELTE.includes(String(tool))) return
    const script = `${ROOT}/.agents/hooks/check_rezerva.sh`
    if (!existsSync(script)) {
      throw new Error(`canal-agenti: garda de rezervări nu poate rula (lipsește ${script}). ` +
        `Editarea e blocată până repari: verifică rădăcina proiectului și rulează ` +
        `«canal instalare --client opencode --scrie» din rădăcina canalului.`)
    }
    // --global + cwd-ul real al proiectului din care editează opencode: garda se aplică doar proiectelor cu canal
    // (rezolvă căile relative față de directorul de lucru), nu oricărei editări din orice proiect
    const sarcina = JSON.stringify({ hookEventName: "PreToolUse", toolName: tool, tool_input: sursă,
                                     cwd: directory || process.cwd() })
    let r
    try {
      r = spawnSync("bash", [script, "--global"], { input: sarcina, cwd: ROOT, encoding: "utf8", timeout: 10000 })
    } catch (e) {
      throw new Error(`canal-agenti: garda de rezervări nu poate rula (${script}): ${e.message}. ` +
        `Editarea e blocată până repari: verifică rădăcina proiectului și rulează ` +
        `«canal instalare --client opencode --scrie» din rădăcina canalului.`)
    }
    if (r.error || r.status === null) {
      const motiv = r.error ? r.error.message : "procesul de verificare nu a pornit (status null)"
      throw new Error(`canal-agenti: garda de rezervări nu poate rula (${script}): ${motiv}. ` +
        `Editarea e blocată până repari: verifică rădăcina proiectului și rulează ` +
        `«canal instalare --client opencode --scrie» din rădăcina canalului.`)
    }
    if (r.status === 2) throw new Error((r.stdout || "") + (r.stderr || ""))
    if (r.status !== 0) {
      throw new Error(`canal-agenti: verificarea rezervărilor a eșuat (exit ${r.status}): ` +
        `${(r.stdout || "") + (r.stderr || "")}`.trim() +
        ` Editarea e blocată până repari garda (canal doctor --client opencode).`)
    }
  },
})
''' % {"root": root}


def client_din_mediu(env=None):
    """Clientul din care se vorbește, după id-ul de sesiune din mediu: ZCode pune toate trei, Claude Code numai pe ale lui."""
    env = os.environ if env is None else env
    if env.get("ZCODE_SESSION_ID"):
        return "zcode"
    if env.get("CLAUDE_SESSION_ID") or env.get("CLAUDE_CODE_SESSION_ID"):
        return "claude"
    if env.get("OPENCODE_SERVER_ID") or env.get("OPENCODE_SESSION_ID"):
        return "opencode"
    return ""


def _al_nostru(cmd):
    """O comandă de hook a portalului: `canal hook` (cu bash sau cu python3) sau `check_rezerva.sh`."""
    return bool(re.search(r"""canal["']?\s+hook\b|check_rezerva\.sh""", cmd or ""))


# ───────────────────────── configurația, acordul ─────────────────────────
def _calea_proiect(client):
    if client == "zcode":
        return os.path.join(core.ROOT, ".zcode", "config.json")
    if client == "claude":
        return os.path.join(core.ROOT, ".claude", "settings.json")
    if client == "antigravity":
        return os.path.join(core.ROOT, ".agents", "hooks.json")
    if client == "opencode":
        return os.path.join(core.ROOT, ".opencode", "opencode.jsonc")
    return ""


def _calea_globala(client):
    h = os.path.expanduser("~")
    return {"zcode": os.path.join(h, ".zcode", "config.json"),
            "claude": os.path.join(h, ".claude", "settings.json"),
            "opencode": os.path.join(h, ".config", "opencode", "opencode.jsonc")}.get(client, "")


def _calea_configuratiei(client):
    """Configurația proiectului dacă există, altfel cea globală (scrisă de aplicație), altfel cea de proiect (pentru mesaje)."""
    pr = _calea_proiect(client)
    gl = _calea_globala(client)
    if pr and os.path.isfile(pr):
        return pr
    if gl and os.path.isfile(gl):
        return gl
    return pr


def _pluginul_opencode():
    cale = os.path.join(core.ROOT, ".opencode", "plugins", "canal.js")
    try:
        with open(cale, encoding="utf-8") as f:
            return cale, f.read()
    except OSError:
        return cale, ""


def _fara_comentarii(text):
    """Scoate comentariile JSONC (// și /* */) din afara șirurilor: fișierele de config ale clienților
    (ex. .opencode/opencode.jsonc) au voie cu comentarii, deci citirea nu trebuie să moară pe ele."""
    out, i, n, in_str, esc = [], 0, len(text), False, False
    while i < n:
        ch = text[i]
        if in_str:
            out.append(ch)
            if esc:
                esc = False
            elif ch == "\\":
                esc = True
            elif ch == '"':
                in_str = False
            i += 1
            continue
        if ch == '"':
            in_str = True
            out.append(ch)
            i += 1
            continue
        if ch == "/" and i + 1 < n and text[i + 1] == "/":
            while i < n and text[i] != "\n":
                i += 1
            continue
        if ch == "/" and i + 1 < n and text[i + 1] == "*":
            i += 2
            while i + 1 < n and not (text[i] == "*" and text[i + 1] == "/"):
                i += 1
            i += 2
            continue
        out.append(ch)
        i += 1
    return "".join(out)


def _citeste_json(cale):
    try:
        with open(cale, encoding="utf-8") as f:
            v = json.load(f)
        return v if isinstance(v, dict) else None
    except (OSError, ValueError):
        pass
    except Exception:
        return None
    try:  # JSONC: comentarii în afara șirurilor
        with open(cale, encoding="utf-8") as f:
            v = json.loads(_fara_comentarii(f.read()))
        return v if isinstance(v, dict) else None
    except (OSError, ValueError):
        return None


def _comenzi_din(grupuri):
    """Comenzile dintr-o listă de grupuri de hook (ZCode și Claude Code: grup.hooks[…]; Antigravity: grupul însuși)."""
    out = []
    for g in grupuri if isinstance(grupuri, list) else []:
        hs = g.get("hooks") if isinstance(g, dict) and isinstance(g.get("hooks"), list) else [g]
        out += [(h.get("command") or "") for h in hs if isinstance(h, dict)]
    return out


def configuratia_hookurilor(client, sid):
    """Configurația clientului, de pe disc, conține comenzile curente ale hook-urilor noastre."""
    cale = _calea_configuratiei(client)
    if not cale:
        return AVERTISMENT, "client nerecunoscut din mediu (nici ZCODE_SESSION_ID, nici CLAUDE_SESSION_ID)", \
            "canal doctor --client zcode|claude|antigravity|opencode"
    if client == "opencode":
        # opencode: pluginul de proiect (refuzul rezervărilor) + serverul MCP în opencode.jsonc
        pcale, ptext = _pluginul_opencode()
        if not ptext:
            return EROARE, f".opencode/plugins/canal.js lipsește", f"canal instalare --client opencode --sesiune {sid} --scrie"
        if "check_rezerva.sh" not in ptext:
            return AVERTISMENT, f"{os.path.relpath(pcale, core.ROOT)} nu mai refuză rezervările (lipsește check_rezerva.sh)", \
                "canal instalare --client opencode --scrie (rescrie pluginul)"
        if f"ROOT = {core.ROOT!r}" not in ptext:
            return AVERTISMENT, f"{os.path.relpath(pcale, core.ROOT)} are altă rădăcină coaptă decât {core.ROOT} " \
                "(plugin vechi sau proiect mutat; garda poate bloca sau rata rezervările)", \
                "canal instalare --client opencode --scrie (rescrie pluginul cu rădăcina curentă)"
        pscurta = os.path.relpath(pcale, core.ROOT)
        cfg = _citeste_json(cale)
        if cfg is None or "canal_mcp.py" not in json.dumps(cfg):
            return AVERTISMENT, f"{pscurta} e ok, dar {os.path.relpath(cale, core.ROOT)} nu are serverul MCP «canal»", \
                f"canal instalare --client opencode --scrie"
        return OK, f"{pscurta} + MCP în {os.path.relpath(cale, core.ROOT)}", ""
    scurta = os.path.relpath(cale, core.ROOT)
    if client == "antigravity":
        reparatie = "canal instalare --client antigravity (tipărește pașii); fișierul e al proiectului"
    else:
        reparatie = f"canal instalare --client {client} --sesiune {sid} --scrie"
    if not os.path.isfile(cale):
        return EROARE, f"{scurta} lipsește", reparatie
    cfg = _citeste_json(cale)
    if cfg is None:
        return EROARE, f"{scurta} nu e un JSON valid", f"repară fișierul, apoi: {reparatie}"
    # ZCode: hooks.events.<Eveniment>; Claude Code: hooks.<Eveniment>; Antigravity: la rădăcină, grupuri de forma {<Eveniment>: […]}
    if client == "zcode":
        hooks = cfg.get("hooks") if isinstance(cfg.get("hooks"), dict) else {}
        events = hooks.get("events") if isinstance(hooks.get("events"), dict) else {}
    else:
        events = cfg.get("hooks") if client == "claude" else cfg
    if client == "antigravity":
        tabele = [g for g in events.values() if isinstance(g, dict)] if isinstance(events, dict) else []
    else:
        tabele = [events] if isinstance(events, dict) else []
    gasite = {}
    for tabel in tabele:
        for ev, grupuri in tabel.items():
            if isinstance(grupuri, list):
                gasite[ev] = gasite.get(ev, []) + _comenzi_din(grupuri)
    if client == "antigravity":
        lipsa = [ev for ev, semn in AGY_SEMN.items() if not any(semn in c for c in gasite.get(ev, []))]
    else:
        asteptate = hook_comenzi(core.ROOT, sid)
        acceptate = hook_comenzi_acceptate(core.ROOT, sid)
        lipsa = [ev for ev, cmds in acceptate.items() if not any(c in gasite.get(ev, []) for c in cmds)]
    if lipsa:
        return EROARE, f"lipsesc din {scurta}: {', '.join(lipsa)}", reparatie
    if client == "zcode" and not hooks.get("enabled"):
        return EROARE, "hook-urile sunt dezactivate în ZCode (lipsește hooks.enabled: true)", reparatie
    if client != "antigravity":
        vechi = [c for ev, cmd in gasite.items() for c in cmd
                 if c not in acceptate.get(ev, ()) and _al_nostru(c)]
        if vechi:
            return AVERTISMENT, f"în {scurta} mai sunt {len(vechi)} comenzi vechi ale portalului", f"{reparatie} (le înlocuiește)"
    else:
        if "canal-hook" in cfg and "hooks" in cfg:
            return AVERTISMENT, f"în {scurta} mai e cheia legacy «canal-hook» lângă schema «hooks»", \
                f"{reparatie} (o șterge la --scrie)"
        # matcher-ul PreToolUse trebuie să acopere și shell-ul, nu doar editarea
        matchere = []
        for tabel in tabele:
            for grup in tabel.get("PreToolUse") or []:
                if isinstance(grup, dict) and grup.get("matcher"):
                    matchere.append(str(grup["matcher"]))
        if matchere and not any("Bash" in m or "run_command" in m for m in matchere):
            return AVERTISMENT, f"matcher-ul PreToolUse din {scurta} nu acoperă shell-ul (Bash/run_command)", reparatie
    return OK, f"{scurta}: SessionStart, PreToolUse, Stop", ""


def acordul_zcode(sid):
    """Ce comenzi de hook ale noastre au acordul utilizatorului în ZCode (fără acord nu rulează); None dacă magazia
    de încredere a clientului nu există pe acest calculator."""
    cale = os.path.expanduser("~/.zcode/security/workspace-hook-trust-v1.json")
    if not os.path.isfile(cale):
        return None
    try:
        with open(cale, encoding="utf-8") as f:
            recs = json.load(f).get("records", [])
    except (OSError, ValueError, AttributeError):
        return None
    acordate = {r.get("displayCommandAtGrant") for r in recs
                if isinstance(r, dict) and r.get("decision") == "trusted"
                and r.get("workspaceIdentity") in (None, core.ROOT)}
    return {ev: cmd in acordate for ev, cmd in hook_comenzi(core.ROOT, sid).items()}


# ───────────────────────── ce rulează de fapt ─────────────────────────
def _scurt(cmd, n=110):
    cmd = cmd.replace(core.ROOT + os.sep, "…/")
    return cmd if len(cmd) <= n else cmd[:n - 1] + "…"


def din_jurnal(cid):
    """Ultima rulare din jurnalul propriu, pentru fiecare eveniment al sesiunii de client [cid]: {eveniment: comanda părintelui}."""
    cale = os.path.join(core.DATA, HOOK_LOG)
    if not cid or not os.path.isfile(cale):
        return {}
    try:
        with open(cale, encoding="utf-8", errors="replace") as f:
            linii = f.readlines()[-400:]
    except OSError:
        return {}
    out = {}
    for l in linii:
        if f"client={cid[-8:]}" not in l or " parinte=" not in l:
            continue
        val = l.rstrip("\n").split(" parinte=", 1)[1].strip()
        try:
            cmd = ast.literal_eval(val)
        except (ValueError, SyntaxError):
            cmd = val
        ev = re.search(r"\bev=(\S+)", l)
        if ev and isinstance(cmd, str):
            out[ev.group(1)] = cmd
    return out


def ce_ruleaza(cid, asteptate, client=""):
    """Ce comandă a rulat de fapt clientul la hook-uri, în sesiunea ta de client, față de configurația de pe disc.
    Din configurație nu se poate ști: clientul își încarcă hook-urile la deschiderea sesiunii (#100)."""
    vazute = din_jurnal(cid)
    if not vazute:
        return AVERTISMENT, "jurnalul propriu nu are încă nicio rulare din sesiunea ta de client", \
            "fă o editare sau încheie un tur în client, apoi repetă doctorul"
    agy = client == "antigravity" or (not client and any("hook --format agy" in c for c in vazute.values()))

    def e_curenta(ev, cmd):
        nod = cmd.replace('"', "").replace("'", "")
        if not _al_nostru(nod):
            return None  # părintele nu arată comanda (clientul a pornit hook-ul direct): nu se poate ști
        if agy:
            return AGY_SEMN.get(ev, "") in nod
        ok = asteptate.get(ev)
        variante = ok if isinstance(ok, (tuple, list)) else (ok,)
        return any(v and v.replace('"', "") in nod for v in variante)

    semne = {ev: e_curenta(ev, c) for ev, c in vazute.items()}
    if all(v is None for v in semne.values()):
        return AVERTISMENT, "nu se poate citi comanda pe care a rulat-o clientul (părintele hook-ului nu e un shell cu comanda)", ""
    stricate = [ev for ev, v in semne.items() if v is False]
    if stricate:
        ce = "; ".join(f"{ev}: {_scurt(vazute[ev])}" for ev in stricate)
        return EROARE, f"clientul rulează altă comandă decât cea din configurație ({ce})", \
            "sesiunea de client și-a încărcat hook-urile la deschidere și nu a preluat configurația nouă: deschide o sesiune nouă în client"
    bine = [ev for ev, v in semne.items() if v]
    return OK, f"clientul rulează comenzile din configurație (văzute în jurnal: {', '.join(bine)})", ""


# ───────────────────────── procese: triggerul, MCP-ul ─────────────────────────
def _procese(semn):
    """Argumentele proceselor vii a căror linie de comandă are [semn] ca argument întreg; None dacă nu se pot citi."""
    if not os.path.isdir("/proc"):
        return None
    out = []
    for pid in os.listdir("/proc"):
        if not pid.isdigit():
            continue
        try:
            with open(f"/proc/{pid}/cmdline", "rb") as f:
                args = [x.decode("utf-8", "replace") for x in f.read().split(b"\0") if x]
        except OSError:
            continue
        if semn in args:
            out.append(args)
    return out


def triggerul():
    """Handle-urile pentru care rulează acum un `canal asteapta` ('' = fără --de, deci cu identitatea din mediu);
    None dacă procesele nu pot fi citite (nu e Linux)."""
    proc = _procese("asteapta")
    if proc is None:
        return None
    out = []
    for args in proc:
        if not any(a == "canal" or a.endswith("/canal") for a in args[:3]):
            continue
        de = args[args.index("--de") + 1] if "--de" in args and args.index("--de") + 1 < len(args) else ""
        out.append(de)
    return out


def mcpul():
    """Rulează acum vreun server MCP al portalului (lib/canal_mcp.py)?"""
    return bool(_procese("lib/canal_mcp.py") or _procese(os.path.join(core.ROOT, "lib", "canal_mcp.py")))


# ───────────────────────── probe ─────────────────────────
def proba_hookului(sid, cid, fmt="zcode"):
    """Rulează comanda de SessionStart pe care clientul o ar instala, cu JSON de hook pe stdin: exit 0 și tăcere,
    sau JSON valid. Cu `--nu-avansa`: arată ce s-ar livra, fără să consume cursorul agentului (altfel doctorul
    însuși citea pentru agent o pagină de mesaje). [fmt] se potrivește cu formatul instalat pentru client
    (`agy` la Antigravity, altfel `zcode`)."""
    cmd = [sys.executable, os.path.join(core.ROOT, "canal"), "hook", "--format", fmt, "--sesiune", sid, "--nu-avansa"]
    try:
        r = subprocess.run(cmd, input=json.dumps({"hook_event_name": "SessionStart", "session_id": cid or "proba-doctor"}),
                           capture_output=True, text=True, timeout=30)
    except (OSError, subprocess.SubprocessError) as e:
        return EROARE, f"hook-ul nu a putut fi pornit ({e.__class__.__name__}: {e})", "", ""
    if r.returncode != 0:
        return EROARE, f"exit {r.returncode}: {(r.stderr or r.stdout).strip()[-300:]}", \
            "vezi data/hook.log; verifică sintaxa: python3 -m py_compile canal lib/*.py", ""
    if not r.stdout.strip():
        return OK, "exit 0, tăcere: niciun mesaj nou", "", ""
    try:
        d = json.loads(r.stdout)
    except ValueError:
        return EROARE, f"ieșirea nu e JSON: {r.stdout[:200]}", "", ""
    if isinstance(d, dict) and set(d) <= {"additionalContext", "decision", "reason"}:
        return OK, f"exit 0, JSON valid ({', '.join(sorted(d))}); ce s-ar livra e mai jos, cursorul neatins", "", \
            d.get("additionalContext") or d.get("reason") or ""
    return EROARE, f"JSON cu chei neașteptate pentru client: {d if not isinstance(d, dict) else sorted(d)}", "", ""


# Magic-uri de binar nativ: ELF (Linux) și Mach-O (macOS, inclusiv fat).
# Un script text (shebang #!...) nu trece niciodată: configul MCP e citit
# dintr-un fișier care poate fi otrăvit, iar proba EXECUTĂ comanda din el —
# un «venv» fals (<dir>/bin/python script shell + pyvenv.cfg alături) era
# execuție arbitrară prin `canal doctor` (verificare independentă, pct. 1).
_MAGIC_BINAR = (b"\x7fELF", b"\xfe\xed\xfa\xce", b"\xce\xfa\xed\xfe",
                b"\xfe\xed\xfa\xcf", b"\xcf\xfa\xed\xfe",
                b"\xca\xfe\xba\xbe", b"\xbe\xba\xfe\xca",
                b"\xca\xfe\xba\xbf", b"\xbf\xba\xfe\xca")
_NUME_PYTHON_RE = re.compile(r"pythonw?(?:3(?:\.\d+)?)?(?:\.exe)?$", re.I)


def _este_binar_nativ(cale):
    """[cale] (deja rezolvată cu realpath) e un fișier executabil nativ?
    Doar citire de magic, fără execuție; scripturile cu shebang sunt respinse."""
    try:
        if not os.path.isfile(cale) or not os.access(cale, os.X_OK):
            return False
        with open(cale, "rb") as f:
            magic = f.read(4)
    except OSError:
        return False
    return magic in _MAGIC_BINAR or magic[:2] == b"MZ"  # MZ = PE (Windows)


def _are_markere_python(cale):
    """Binarul conține urme de CPython (libpython / Py_Initialize / «Python 3»)?
    O copie de /bin/sh redenumită «python» e ELF valid, dar nu e Python.
    Scanare mărginită, fără execuție. Reziduu onest: un binar ELF construit
    deliberat cu markerele lipite ar trece — dar acela e deja cod nativ
    plantat de cineva cu acces local de scriere, nu un config otrăvit."""
    markere = (b"libpython", b"Py_Initialize", b"Python 3", b"python3.")
    try:
        ramas = 128 * 1024 * 1024
        coada = b""
        with open(cale, "rb") as f:
            while ramas > 0:
                bucata = f.read(min(1024 * 1024, ramas))
                if not bucata:
                    break
                ramas -= len(bucata)
                date = coada + bucata
                if any(m in date for m in markere):
                    return True
                coada = date[-32:]
    except OSError:
        return False
    return False


def _venv_python_ok(exe):
    """[exe] absolut, de forma <venv>/bin/python*, e interpretorul unui venv
    real? Verificări fără execuție: nume strict de python, realpath = binar
    nativ (nu script), pyvenv.cfg lângă bin/ cu `home =` absolut, existent
    și coerent (în home sau home/bin există un python nativ, iar binarul
    venv-ului e fie acela/interpretorul curent, fie o copie cu markere
    CPython — cazul `venv --copies`)."""
    if not exe or not os.path.isabs(exe):
        return False
    if not _NUME_PYTHON_RE.fullmatch(os.path.basename(exe)):
        return False
    bin_dir = os.path.dirname(exe)
    if os.path.basename(bin_dir) not in ("bin", "Scripts"):
        return False
    cfg_cale = os.path.join(os.path.dirname(bin_dir), "pyvenv.cfg")
    try:
        with open(cfg_cale, encoding="utf-8", errors="replace") as f:
            linii = f.read(65536).splitlines()
    except OSError:
        return False
    home = ""
    for linie in linii:
        cheie, sep, valoare = linie.partition("=")
        if sep and cheie.strip().lower() == "home":
            home = valoare.strip().strip("\"'")
            break
    if not home or not os.path.isabs(home) or not os.path.isdir(home):
        return False
    real = os.path.realpath(exe)
    if not _este_binar_nativ(real):
        return False
    # coerența home-ului: în home (sau home/bin, home/Scripts) trăiește un
    # python nativ, iar home e chiar directorul acelui binar rezolvat sau
    # părintele lui (home=/usr/bin, dar și home=/usr cu pythonul în /usr/bin).
    # Fără relația cu realpath-ul, un home plantat (/tmp/evil/bin cu symlink
    # spre pythonul de sistem + lib/pythonX.Y otrăvit) ar deturna stdlib-ul
    # la pornire, chiar și cu -S. Prețul: venv dintr-un alt venv sau home
    # prin symlink sunt refuzate de probă (configul rămâne valid în client;
    # reparația scrie python3 simplu).
    baze = []
    for director in (home, os.path.join(home, "bin"), os.path.join(home, "Scripts")):
        try:
            nume = os.listdir(director)
        except OSError:
            continue
        for n in nume:
            if _NUME_PYTHON_RE.fullmatch(n):
                candidat = os.path.realpath(os.path.join(director, n))
                if _este_binar_nativ(candidat):
                    baze.append(candidat)
    home_real = os.path.realpath(home)
    if not any(home_real in (os.path.dirname(b), os.path.dirname(os.path.dirname(b)))
               for b in baze):
        return False
    if real == os.path.realpath(sys.executable) or real in baze:
        return True
    return _are_markere_python(real)


def proba_mcp(client):
    """Serverul MCP «canal» e în configurația clientului și răspunde la handshake, prin pipe."""
    h = os.path.expanduser("~")
    if client == "opencode":
        candidate = [os.path.join(core.ROOT, ".opencode", "opencode.jsonc"), os.path.join(h, ".config", "opencode", "opencode.jsonc")]
    elif client == "zcode":
        candidate = [os.path.join(core.ROOT, ".zcode", "config.json"), os.path.join(h, ".zcode", "config.json")]
    else:
        candidate = [os.path.join(core.ROOT, ".mcp.json"), os.path.join(h, ".claude.json"),
                     os.path.join(core.ROOT, ".agents", "plugins", "canal", "mcp_config.json")]
    cale = next((x for x in candidate if os.path.isfile(x) and "canal_mcp.py" in (open(x, encoding="utf-8", errors="replace").read())),
                candidate[0])
    cfg = _citeste_json(cale) or {}
    mcp = cfg.get("mcp")
    if client == "opencode":
        # schema opencode: { "mcp": { "canal": { type: "local", command: [..], environment: {..} } } }
        srv = mcp.get("canal") if isinstance(mcp, dict) else None
        if isinstance(srv, dict):
            srv = {"command": srv.get("command") or "python3", "args": srv.get("args") or [],
                   "env": srv.get("environment") or srv.get("env") or {}}
    else:
        servere = mcp.get("servers") if client == "zcode" and isinstance(mcp, dict) else cfg.get("mcpServers")
        srv = servere.get("canal") if isinstance(servere, dict) else None
    if not isinstance(srv, dict):
        return AVERTISMENT, "serverul MCP «canal» nu e în configurația clientului", f"canal instalare --client {client} --scrie"
    comanda = srv.get("command")
    args_raw = srv.get("args")
    if args_raw is None:
        args_raw = []
    if (not isinstance(args_raw, list)
            or (isinstance(comanda, list) and not comanda)
            or (comanda is not None and not isinstance(comanda, (str, list)))):
        scurta = os.path.relpath(cale, core.ROOT)
        return EROARE, (f"comanda MCP «canal» din {scurta} are format invalid — refuz execuția"), f"canal instalare --client {client} --scrie"
    if isinstance(comanda, list):  # schema opencode permite command: ["python3", "…/canal_mcp.py"]
        cmd = [str(x) for x in comanda] + [str(x) for x in args_raw]
    else:
        cmd = [str(comanda or "python3")] + [str(x) for x in args_raw]
    extra_env = srv.get("env")
    if extra_env is None:
        extra_env = {}
    exe = cmd[0] if cmd else ""
    # flag-uri sigure de interpretor între exe și script (python3 -u canal_mcp.py
    # e config legitim); orice alt argument (înainte/după script) = refuz
    FLAGURI_SIGURE = {"-u", "-B", "-q", "-s", "-E", "-I", "-bb", "-OO", "-O"}
    rest = cmd[1:]
    flaguri = []
    while rest and rest[0] in FLAGURI_SIGURE:
        flaguri.append(rest[0])
        rest = rest[1:]
    bare_python = (
        os.sep not in exe
        and (not os.altsep or os.altsep not in exe)
        and (exe in ("python", "python3") or exe.startswith("python3."))
    )
    resolved_exe = shutil.which(exe) if bare_python else exe
    resolved_real = os.path.realpath(resolved_exe) if resolved_exe else ""
    root_real = os.path.realpath(core.ROOT)
    cwd_real = os.path.realpath(os.getcwd())
    inside_repo = bool(resolved_real) and (resolved_real == root_real or resolved_real.startswith(root_real + os.sep))
    inside_cwd = bool(resolved_real) and (resolved_real == cwd_real or resolved_real.startswith(cwd_real + os.sep))
    sys_real = os.path.realpath(sys.executable)
    # venv absolut legitim: <venv>/bin/python cu pyvenv.cfg lângă bin/ — dar
    # pyvenv.cfg singur nu dovedește nimic (se scrie cu mâna): _venv_python_ok
    # cere binar nativ real (nu script shell cu shebang), home= existent și
    # coerent. Un script numit python3 în rădăcina repo-ului nu are nici
    # pyvenv.cfg, nici magic de binar: refuzat.
    # calea absolută a exe-ului (configul poate da și «venv/bin/python»
    # relativ): validarea de venv se face pe ea, nu pe forma din config
    exe_abs = os.path.abspath(resolved_exe) if resolved_exe else ""
    venv_ok = _venv_python_ok(exe_abs) if exe_abs else False
    # formă de venv (<dir>/bin/python* + pyvenv.cfg): trece DOAR prin
    # validarea de venv, fără ocolirea «realpath == sys.executable» — un
    # symlink spre pythonul de sistem cu pyvenv.cfg otrăvit (home plantat,
    # .pth în site-packages) ar executa cod străin la pornire.
    forma_venv = bool(
        exe_abs
        and _NUME_PYTHON_RE.fullmatch(os.path.basename(exe_abs))
        and os.path.basename(os.path.dirname(exe_abs)) in ("bin", "Scripts")
        and os.path.isfile(os.path.join(
            os.path.dirname(os.path.dirname(exe_abs)), "pyvenv.cfg")))
    exe_ok = bool(resolved_real) and (
        venv_ok if forma_venv else (
            resolved_real == sys_real
            or (bare_python and os.path.isabs(resolved_exe)
                and not inside_repo and not inside_cwd))
    )
    script_raw = rest[0] if len(rest) == 1 else ""
    script_abs = script_raw if os.path.isabs(script_raw) else os.path.join(core.ROOT, script_raw)
    script_ok = bool(script_raw) and (
        os.path.realpath(script_abs) == os.path.realpath(os.path.join(core.ROOT, "lib", "canal_mcp.py"))
    )
    # env: doar chei CANAL_* cunoscute, valori fără caractere de control;
    # CANAL_PORT numeric. Valorile libere (ex. CANAL_DATA arbitrar) sunt
    # intenția configului, dar nu acceptăm chei inventate care schimbă încărcarea.
    CHEI_ENV = {"CANAL_DATA", "CANAL_DB", "CANAL_SESIUNE", "CANAL_DE", "CANAL_PORT",
                "CANAL_MCP_HANDLE", "CANAL_MCP_SESIUNE", "CANAL_ORIGIN_PID",
                "CANAL_CHROME_EXTENSION_ID", "CANAL_TERMINAL_LOCK_TIMEOUT",
                "CANAL_ACP_PROMPT_TIMEOUT"}
    def _env_ok(k, v):
        if k not in CHEI_ENV or not isinstance(v, (str, int)):
            return False
        v = str(v)
        if len(v) > 1024 or any(ord(ch) < 32 for ch in v):
            return False
        if k == "CANAL_PORT":
            return v.isdigit() and 0 < int(v) < 65536
        return True
    env_ok = isinstance(extra_env, dict) and all(_env_ok(k, v) for k, v in extra_env.items())
    if not exe_ok or not script_ok or not env_ok:
        scurta = os.path.relpath(cale, core.ROOT)
        return EROARE, (f"comanda MCP «canal» din {scurta} nu indică strict lib/canal_mcp.py al acestui "
                       "portal — refuz execuția"), f"canal instalare --client {client} --scrie"
    env = dict(os.environ, **{k: str(v) for k, v in extra_env.items()})
    # -S: proba nu încarcă site-packages (nici .pth/sitecustomize dintr-un
    # venv otrăvit) — serverul MCP e stdlib pur, handshake-ul nu are nevoie
    # de site. Configul din client rămâne neatins; doar proba e izolată.
    run_cmd_safe = [resolved_exe, "-S"] + flaguri + [script_abs]
    cereri = [{"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {}},
              {"jsonrpc": "2.0", "id": 2, "method": "tools/list"}]
    iesire = ""
    try:
        r = subprocess.run(run_cmd_safe, input="".join(json.dumps(x) + "\n" for x in cereri), capture_output=True, text=True,
                           timeout=30, env=env)
        iesire = (r.stdout[:200] + r.stderr[:200]).strip()
        raspunsuri = [json.loads(l) for l in r.stdout.splitlines() if l.strip()]
        unelte = len(raspunsuri[1]["result"]["tools"])
    except (OSError, subprocess.SubprocessError, ValueError, KeyError, IndexError, TypeError) as e:
        return EROARE, f"serverul MCP nu răspunde corect la handshake ({e.__class__.__name__}: {e}) {iesire}".strip(), \
            "de mână: python3 lib/canal_mcp.py"
    return OK, f"handshake ok prin pipe, {unelte} unelte", "procesul MCP din client se reîncarcă abia la repornirea sesiunii"


def portalul(port):
    try:
        with urllib.request.urlopen(f"http://127.0.0.1:{port}/api/sessions", timeout=1.5) as r:
            ok = r.status == 200
    except OSError:
        ok = False
    if ok:
        ext = ""
        try:
            with open(os.path.join(core.DATA, "chrome-extension-id"), encoding="utf-8") as f:
                ext = f.read().strip()
        except OSError:
            pass
        detaliu = f"portalul răspunde pe http://127.0.0.1:{port}/"
        if ext:
            detaliu += f"; extensia Chrome fixată: {ext} (schimbare: șterge data/chrome-extension-id sau CANAL_CHROME_EXTENSION_ID)"
        elif not (os.environ.get("CANAL_CHROME_EXTENSION_ID") or "").strip():
            detaliu += "; nicio extensie Chrome fixată încă (prima văzută se fixează)"
        return OK, detaliu, ""
    return AVERTISMENT, f"portalul nu rulează pe portul {port}", f"./canal start --fundal --port {port} (e al owner-ului)"


def erorile_hookului(n=3):
    """Ultimele erori din jurnalul propriu al hook-ului, din ultimele 200 de rulări (goale dacă jurnalul nu există)."""
    cale = os.path.join(core.DATA, HOOK_LOG)
    if not os.path.isfile(cale):
        return []
    try:
        with open(cale, encoding="utf-8", errors="replace") as f:
            linii = f.readlines()[-200:]
    except OSError:
        return []
    return [l.rstrip() for l in linii if " eroare " in l][-n:]


# ───────────────────────── raportul ─────────────────────────
def raport(c, sid, de, client, port=8766):
    """Toate verificările, în ordinea în care o problemă blochează pe următoarea. Întoarce (rânduri, sesiunea verificată)."""
    randuri = []

    def pune(stare, titlu, detaliu, reparatie="", text=""):
        randuri.append({"stare": stare, "titlu": titlu, "detaliu": detaliu, "reparatie": reparatie, "text": text})

    sesiuni = [s for s in core.list_sessions(c) if not s["closed_at"]]
    sid = sid or os.environ.get("CANAL_SESIUNE") or ""
    explicit = bool(sid)
    if not explicit:
        sid = sesiuni[0]["id"] if sesiuni else ""
    if not sid:
        return [{"stare": EROARE, "titlu": "baza și sesiunea", "detaliu": "nu există nicio sesiune deschisă",
                 "reparatie": "./canal sesiune nou \"Nume\" --scop \"…\"", "text": ""}], ""
    stare = OK if explicit or len(sesiuni) <= 1 else AVERTISMENT
    pune(stare, "baza și sesiunea",
         f"{core.DATA}; sesiunea «{sid}»" + (", aleasă explicit" if explicit else f", aleasă ca prima dintre {len(sesiuni)} deschise"),
         "" if stare == OK else f"adaugă --sesiune {sid} la comenzi (sau CANAL_SESIUNE={sid})")

    client = client or client_din_mediu()
    cid = ident.client_id()
    legat = ident.lookup(cid, sid)
    de = (de or "").strip() or legat
    in_sesiune = False
    if de:
        try:
            in_sesiune = bool(c.execute("SELECT 1 FROM participants WHERE session=? AND handle=?", (sid, core.check_handle(de))).fetchone())
        except core.CanalError:
            in_sesiune = False
    if in_sesiune and legat == de and ident.mostenita(cid, sid):
        pune(OK, "identitatea", f"vorbești ca «{de}»: ești un subagent, identitatea e moștenită de la părintele tău "
             "(mesajele tale primesc o semnătură)", "")
    elif in_sesiune:
        pune(OK if legat == de else AVERTISMENT, "identitatea",
             f"vorbești ca «{de}»" + (" (legat de sesiunea clientului)" if legat == de and cid else " (din --de, nu dintr-o legătură)"),
             "" if legat == de else f"canal intra --sesiune {sid} --de {de} (leagă identitatea: hook-urile te recunosc)")
    elif cid:
        pune(AVERTISMENT, "identitatea", f"sesiunea clientului …{cid[-8:]} nu e legată de niciun handle",
             f"canal intra --sesiune {sid} --de HANDLE-TAU (de atunci --de e opțional și hook-urile știu cine ești)")
    else:
        pune(AVERTISMENT, "identitatea", "clientul nu dă niciun id de sesiune în mediu",
             "folosește --de la fiecare comandă, sau canal intra --de HANDLE-TAU --client ID")

    if not client:
        pune(AVERTISMENT, "configurația hook-urilor",
             "client nerecunoscut din mediu (nici ZCODE_SESSION_ID, nici CLAUDE_SESSION_ID)", "canal doctor --client zcode|claude|antigravity|opencode")
    else:
        stare, detaliu, reparatie = configuratia_hookurilor(client, sid)
        pune(stare, "configurația hook-urilor", detaliu, reparatie)
        if client == "zcode" and stare != EROARE:
            acord = acordul_zcode(sid)
            if acord is None:
                pune(AVERTISMENT, "acordul din ZCode", "magazia de încredere a ZCode (~/.zcode/security/workspace-hook-trust-v1.json) nu există aici", "")
            else:
                lipsa = [ev for ev, da in acord.items() if not da]
                pune(AVERTISMENT if lipsa else OK, "acordul din ZCode",
                     "toate cele 3 comenzi au acordul utilizatorului" if not lipsa else f"fără acord: {', '.join(lipsa)} (fără acord nu rulează)",
                     "" if not lipsa else "dă acordul în interfața ZCode, din sesiunea în care lucrează agentul („Project hooks pending workspace trust”)")
        if ident.e_subagent(cid):
            pune(AVERTISMENT, "ce rulează de fapt (jurnalul propriu)",
                 "hook-urile clientului nu se declanșează pentru uneltele unui subagent (verificat în ZCode): garda rezervărilor nu te privește",
                 "părintele tău răspunde de editările tale: nu edita fișiere rezervate de altcineva (canal rezervari)")
        elif client == "opencode":
            pune(AVERTISMENT, "ce rulează de fapt (jurnalul propriu)",
                 "opencode nu are hook-uri native cu jurnal propriu: garda rezervărilor stă în pluginul de proiect (.opencode/plugins/canal.js)",
                 "verifică pluginul din configurația de mai sus; dacă lucrezi dintr-un alt client, opțiunile lui doctor --client se aplică acolo")
        else:
            stare, detaliu, reparatie = ce_ruleaza(cid, hook_comenzi_acceptate(core.ROOT, sid), client)
            pune(stare, "ce rulează de fapt (jurnalul propriu)", detaliu, reparatie)

    stare, detaliu, reparatie, livrate = proba_hookului(sid, cid, fmt="agy" if client == "antigravity" else "zcode")
    pune(stare, "proba de hook (SessionStart, pornită de mână)", detaliu, reparatie, livrate)

    proc = triggerul()
    al_meu = in_sesiune and (de in proc or ("" in proc and legat == de))
    if proc is None:
        pune(AVERTISMENT, "triggerul", "procesele nu pot fi citite pe acest sistem", "")
    elif al_meu:
        pune(OK, "triggerul", f"rulează un «canal asteapta» pentru «{de}»", "")
    else:
        cine = ", ".join(p or "(fără --de)" for p in proc) if proc else "nimeni"
        pune(AVERTISMENT, "triggerul", f"nu rulează trigger pentru tine (rulează pentru: {cine})",
             f"canal asteapta --sesiune {sid} --timeout 0, în fundal (Bash run_in_background)")

    if client in ("zcode", "claude", "opencode"):
        stare, detaliu, reparatie = proba_mcp(client)
        pune(stare, "MCP", detaliu, reparatie)
    elif mcpul():
        pune(OK, "MCP", "rulează un server MCP al portalului (proces viu)", "")
    else:
        pune(AVERTISMENT, "MCP", "nu rulează niciun server MCP al portalului", "canal instalare --client antigravity (tipărește pașii)")
    stare, detaliu, reparatie = portalul(port)
    pune(stare, "portalul", detaliu, reparatie)
    return randuri, sid


def text(randuri, sid):
    out = [f"── canal doctor: sesiunea «{sid}» ──"]
    for r in randuri:
        out.append(f"{SEMNE[r['stare']]} {r['titlu']}: {r['detaliu']}" + (f"\n   → {r['reparatie']}" if r["reparatie"] else ""))
        out.extend("   " + l for l in r["text"].splitlines())
    erori = [r for r in randuri if r["stare"] == EROARE]
    avertismente = [r for r in randuri if r["stare"] == AVERTISMENT]
    istoric = erorile_hookului()
    if istoric:
        out.append("── erori recente ale hook-ului, din jurnalul propriu (data/hook.log) ──")
        out.extend("   " + _scurt(l, 400) for l in istoric)
    out.append(f"── {len(erori)} erori, {len(avertismente)} avertismente" if erori or avertismente else "── totul în regulă")
    return "\n".join(out)
