"""Conectarea automată a clienților la aplicație.

Aplicația e globală: regulile și skilurile ei sunt aceleași în orice proiect, iar utilizatorul nu rulează nicio comandă.
La pornire (și la cerere, din Setări) ea scrie singură ce are nevoie fiecare client:

- comanda `canal` în ~/.local/bin (lansatorul vechi putea arăta spre un folder redenumit);
- skilurile aplicației, ca legături în ~/.claude/skills și ~/.agents/skills (nu se copiază, deci rămân la zi);
- Claude Code, ZCode, opencode: hook-uri și server MCP GLOBALE, în $HOME (hook-ul global tace în afara proiectelor cu canal);
- Codex: doar serverul MCP global, în ~/.codex/config.toml (fără hook-uri: formatul lor nu e verificat);
- Antigravity: locul global nu e verificat, deci hook-urile și MCP-ul se scriu în fiecare proiect cunoscut, de aplicație,
  iar fișierele se exclud din git prin .git/info/exclude (nu apar în `git status` și nu se comit din greșeală).

Tot ce se scrie trece prin `canal instalare` (aceeași cale testată ca la mâna utilizatorului), cu copie `.bak` și fără să
șteargă nimic străin. Totul e idempotent: o a doua rulare nu schimbă nimic.
Pornirea automată e doar a aplicației instalate (AITALK_CONECTARE_AUTO=1); un fișier `conectare-dezactivata` în folderul de
date o oprește. Din teste și din arborele de dezvoltare nu se scrie nimic în $HOME.
"""
import json
import os
import re
import shutil
import subprocess
import sys
import threading

import canal_core as core
import canal_doctor as doctor

CLIENTI = ("claude", "zcode", "opencode", "antigravity", "codex")
ETICHETE = {"claude": "Claude Code", "zcode": "ZCode", "opencode": "opencode", "antigravity": "Antigravity",
            "codex": "Codex"}
_LOCK = threading.Lock()


def _home():
    return os.path.expanduser("~")


def _json_text(cmd):
    """Comanda așa cum apare într-un fișier JSON (ghilimele scăpate)."""
    return json.dumps(cmd)[1:-1]


def _citeste(cale):
    try:
        with open(cale, encoding="utf-8", errors="replace") as f:
            return f.read()
    except OSError:
        return ""


# ───────────────────────── ce clienți există ─────────────────────────
def detectat(client):
    h = _home()
    if client == "claude":
        return bool(shutil.which("claude")) or os.path.isdir(os.path.join(h, ".claude"))
    if client == "zcode":
        return bool(shutil.which("zcode-agent") or shutil.which("zcode")) or os.path.isdir(os.path.join(h, ".zcode"))
    if client == "opencode":
        return bool(shutil.which("opencode")) or os.path.isdir(os.path.join(h, ".config", "opencode"))
    if client == "antigravity":
        return bool(shutil.which("agy")) or os.path.isdir(os.path.join(h, ".gemini", "antigravity"))
    if client == "codex":
        return bool(shutil.which("codex")) or os.path.isdir(os.path.join(h, ".codex"))
    return False


def _cai_globale(client):
    h = _home()
    if client == "claude":
        return [os.path.join(h, ".claude", "settings.json"), os.path.join(h, ".claude.json")]
    if client == "zcode":
        return [os.path.join(h, ".zcode", "config.json")]
    if client == "opencode":
        return [os.path.join(h, ".config", "opencode", "opencode.jsonc"),
                os.path.join(h, ".config", "opencode", "plugins", "canal.js")]
    if client == "codex":
        return [os.path.join(h, ".codex", "config.toml")]
    return []


def _cai_proiect(client, proiect):
    if client == "antigravity":
        return [os.path.join(proiect, ".agents", "hooks.json"),
                os.path.join(proiect, ".agents", "plugins", "canal", "mcp_config.json")]
    return []


def _conectat_global(client):
    """(hook-uri, mcp) scrise global pentru client."""
    root = core.ROOT
    texte = [_citeste(c) for c in _cai_globale(client)]
    mcp = _json_text(os.path.join(root, "lib", "canal_mcp.py"))
    if client == "opencode":
        # MCP în opencode.jsonc; garda rezervărilor în plugin (opencode nu are hook-uri native)
        return ("check_rezerva.sh" in texte[1] and root in texte[1]), mcp in texte[0]
    if client == "codex":
        # Codex: doar MCP în config.toml (global). Formatul lui de hook-uri nu e verificat
        # în repo, deci nu scriem hook-uri ghicite în config-ul utilizatorului.
        return None, ("[mcp_servers.canal]" in texte[0] and mcp in texte[0])
    comenzi = doctor.hook_comenzi(root, "", global_=True)
    hooks_ok = all(_json_text(c) in texte[0] for c in comenzi.values())
    mcp_ok = mcp in (texte[1] if client == "claude" else texte[0])  # Claude Code: serverele MCP stau în ~/.claude.json
    return hooks_ok, mcp_ok


def _conectat_proiect(client, proiect):
    cai = _cai_proiect(client, proiect)
    if not cai:
        return False, False
    h, m = _citeste(cai[0]), _citeste(cai[1])
    h_ok = "check_rezerva.sh" in h and "hook --format agy" in h
    m_ok = os.path.join(core.ROOT, "lib", "canal_mcp.py") in m
    # un fișier versionat de proiect nu e al nostru: nu-l socotim «lipsă» și nu-l rescriem
    return h_ok or core.urmarit_de_git(proiect, _REL_HOOKS), m_ok or core.urmarit_de_git(proiect, _REL_MCP)


# ───────────────────────── proiecte cunoscute ─────────────────────────
def proiecte(c):
    """Folderele proiectelor cunoscute: cele înregistrate și cele ale sesiunilor deschise. Fără rădăcina aplicației."""
    out = []
    try:
        rows = c.execute("SELECT dir FROM projects").fetchall()
    except Exception:  # noqa: BLE001 - tabela poate lipsi într-o bază nouă
        rows = []
    for r in rows:
        out.append(r["dir"])
    for s in core.list_sessions(c):
        if s["closed_at"] or not s["project_dir"]:
            continue
        out.append(s["project_dir"])
    uniq = []
    for d in out:
        d = os.path.realpath(d)
        if d not in uniq and os.path.isdir(d) and d != os.path.realpath(core.ROOT):
            uniq.append(d)
    return uniq


# ───────────────────────── comanda `canal` ─────────────────────────
def _lansator_cale():
    return os.path.join(_home(), ".local", "bin", "canal")


def _lansator_text():
    return f'#!/bin/sh\nexec python3 "{os.path.join(core.ROOT, "canal")}" "$@"\n'


def stare_lansator():
    cale = _lansator_cale()
    text = _citeste(cale)
    if not text:
        return {"ok": False, "detaliu": "lipsește", "cale": cale}
    if text == _lansator_text():
        return {"ok": True, "detaliu": "arată spre aplicația instalată", "cale": cale}
    if text.startswith("#!/bin/sh") and 'exec python3 "' in text and text.rstrip().endswith('"$@"'):
        return {"ok": False, "detaliu": "arată spre alt loc (vechi sau mutat)", "cale": cale, "al_nostru": True}
    return {"ok": False, "detaliu": "există, dar nu e al aplicației: nu-l ating", "cale": cale, "strain": True}


def repara_lansator():
    st = stare_lansator()
    if st["ok"] or st.get("strain"):
        return st
    cale = st["cale"]
    os.makedirs(os.path.dirname(cale), exist_ok=True)
    core.scrie_atomic(cale, _lansator_text(), backup=True, pastreaza_mod=True)
    os.chmod(cale, 0o755)
    return stare_lansator()


# ───────────────────────── skiluri ─────────────────────────
def _foldere_skiluri(clienti):
    h = _home()
    out = []
    if "claude" in clienti:
        out.append(os.path.join(h, ".claude", "skills"))
    if any(x in clienti for x in ("zcode", "opencode", "antigravity", "codex")):
        out.append(os.path.join(h, ".agents", "skills"))  # alias comun (Codex, Gemini, Copilot)
    return out


def _skiluri_aplicatiei():
    sdir = os.path.join(core.ROOT, ".agents", "skills")
    try:
        return sorted(d for d in os.listdir(sdir) if os.path.isfile(os.path.join(sdir, d, "SKILL.md")))
    except OSError:
        return []


def _loc_skill(cale, n):
    """Ce e la [cale] pentru skill-ul aplicației [n]: «ok» (legătura bună), «lipsa», «veche» (legătura aplicației către
    un loc vechi/mutat: ruptă sau spre un .agents/skills/<n> de altundeva — se poate reface) sau «ocupat» (orice
    altceva: skill al utilizatorului, director real, legătură spre un loc străin — nu se atinge)."""
    tinta = os.path.join(core.ROOT, ".agents", "skills", n)
    if not os.path.lexists(cale):
        return "lipsa"
    if os.path.islink(cale):
        if os.path.realpath(cale) == os.path.realpath(tinta):
            return "ok"
        dest = os.path.normpath(os.path.join(os.path.dirname(cale), os.readlink(cale)))
        if not os.path.exists(cale) or dest.endswith(os.sep + os.path.join(".agents", "skills", n)):
            return "veche"
    return "ocupat"


def stare_skiluri(clienti=None):
    """Pe folder: `lipsa` (de scris sau de refăcut), `ocupate` (numele e al utilizatorului: nu le atingem, nu sunt o
    eroare de reparat, deci nu țin `ok` pe fals) și `straine` (același lucru, nume păstrat pentru interfață)."""
    clienti = [c for c in CLIENTI if detectat(c)] if clienti is None else clienti
    nume = _skiluri_aplicatiei()
    rez = []
    for folder in _foldere_skiluri(clienti):
        lipsa, ocupate = [], []
        for n in nume:
            loc = _loc_skill(os.path.join(folder, n), n)
            if loc in ("lipsa", "veche"):
                lipsa.append(n)
            elif loc == "ocupat":
                ocupate.append(n)
        rez.append({"folder": folder, "total": len(nume), "lipsa": lipsa, "straine": ocupate, "ocupate": ocupate,
                    "detaliu": (f"ocupat de utilizator (neatins): {', '.join(ocupate)}" if ocupate else ""),
                    "ok": not lipsa})
    return rez


def repara_skiluri(clienti=None):
    clienti = [c for c in CLIENTI if detectat(c)] if clienti is None else clienti
    nume = set(_skiluri_aplicatiei())
    sdir = os.path.realpath(os.path.join(core.ROOT, ".agents", "skills"))
    scrise, sterse = 0, 0
    for folder in _foldere_skiluri(clienti):
        os.makedirs(folder, exist_ok=True)
        for n in sorted(nume):
            cale = os.path.join(folder, n)
            tinta = os.path.join(core.ROOT, ".agents", "skills", n)
            loc = _loc_skill(cale, n)
            if loc in ("ok", "ocupat"):
                continue  # ocupat = skill/legătură a utilizatorului cu același nume: nu o atingem
            if loc == "veche":
                os.unlink(cale)  # legătura veche a aplicației (folder mutat/redenumit)
            os.symlink(tinta, cale)
            scrise += 1
        # legături ale aplicației pentru skiluri care nu mai există
        for n in os.listdir(folder):
            cale = os.path.join(folder, n)
            if os.path.islink(cale) and n not in nume and n.startswith("canal-"):
                real = os.path.realpath(cale)
                if real.startswith(sdir + os.sep) or not os.path.exists(cale):
                    os.unlink(cale)
                    sterse += 1
    return {"scrise": scrise, "sterse": sterse}


# ───────────────────────── .git/info/exclude ─────────────────────────
_EXCLUDE = (".agents/hooks.json", ".agents/hooks.json.bak", ".agents/plugins/canal/")
_REL_HOOKS = ".agents/hooks.json"
_REL_MCP = ".agents/plugins/canal/mcp_config.json"


def _fisier_exclude(proiect):
    """Calea lui info/exclude pentru depozitul proiectului (și pentru un worktree, unde «.git» e fișier)."""
    if not core._in_depozit_git(proiect):
        return None
    try:
        r = subprocess.run(["git", "-C", proiect, "rev-parse", "--git-path", "info/exclude"],
                           capture_output=True, text=True, timeout=10)
    except (OSError, subprocess.TimeoutExpired):
        return None
    cale = r.stdout.strip()
    if r.returncode != 0 or not cale:
        clasic = os.path.join(proiect, ".git")  # git nu răspunde, dar depozitul clasic își are exclude-ul la locul știut
        return os.path.join(clasic, "info", "exclude") if os.path.isdir(clasic) else None
    return cale if os.path.isabs(cale) else os.path.join(proiect, cale)


def _exclude_din_git(proiect):
    """Fișierele scrise de aplicație în proiect nu apar în `git status` (excludere locală, nu .gitignore comis)."""
    fp = _fisier_exclude(proiect)
    if not fp:
        return False
    text = _citeste(fp)
    lipsa = [x for x in _EXCLUDE if x not in text.splitlines()]
    if not lipsa:
        return False
    os.makedirs(os.path.dirname(fp), exist_ok=True)
    nou = text + ("" if not text or text.endswith("\n") else "\n") + "# scrise de AITalk (conectarea agenților)\n" + "\n".join(lipsa) + "\n"
    core.scrie_atomic(fp, nou)
    return True


# ───────────────────────── instalare, prin `canal instalare` ─────────────────────────
# antetul secțiunii noastre, cu sau fără ghilimele, spații ori comentariu pe rând
_ANTET_CANAL = re.compile(r"""^\[\s*mcp_servers\s*\.\s*(["']?)canal\1\s*(\.[^\]]*)?\]\s*(#.*)?$""")


def _instaleaza_codex():
    """Scrie serverul MCP «canal» în ~/.codex/config.toml: înlocuiește doar secțiunea noastră
    (inclusiv subtabelele ei), restul fișierului rămâne neatins, cu `.bak`. Idempotent.
    Codex nu trece prin `canal instalare` (nu are scriitor TOML); hook-uri nu scriem:
    formatul lor nu e verificat, iar un config striccat pe calculatorul utilizatorului e mai rău decât lipsa lor."""
    cale = _cai_globale("codex")[0]
    sectiune = ('[mcp_servers.canal]\n'
                'command = "python3"\n'
                f'args = [{json.dumps(os.path.join(core.ROOT, "lib", "canal_mcp.py"))}]\n')
    pastrate, in_noastra = [], False
    for linie in _citeste(cale).splitlines():
        s = linie.strip()
        if _ANTET_CANAL.match(s):
            in_noastra = True
            continue
        if in_noastra and s.startswith("["):
            in_noastra = False
        if not in_noastra:
            pastrate.append(linie)
    nou = "\n".join(pastrate).rstrip("\n") + "\n\n" + sectiune
    try:
        import tomllib
        tomllib.loads(nou)
    except ImportError:
        pass
    except ValueError as e:  # mai bine neconectat decât un config pe care Codex nu-l mai poate citi
        return {"ok": False, "eroare": f"nu am modificat ~/.codex/config.toml, rezultatul nu ar fi TOML valid: {e}"}
    try:
        core.scrie_atomic(cale, nou, backup=True)
    except OSError as e:
        return {"ok": False, "eroare": f"{e.__class__.__name__}: {e}"}
    return {"ok": True, "detaliu": "server MCP «canal» în ~/.codex/config.toml"}


def _instaleaza(client, proiect=None):
    cmd = [sys.executable, os.path.join(core.ROOT, "canal"), "instalare", "--client", client, "--scrie"]
    if proiect:
        cmd += ["--proiect", proiect, "--fara-sesiune"]
    else:
        cmd += ["--global"]
    try:
        r = subprocess.run(cmd, capture_output=True, text=True, timeout=60, cwd=core.ROOT,
                           env={**os.environ, "PYTHONDONTWRITEBYTECODE": "1"})
    except (OSError, subprocess.TimeoutExpired) as e:
        return {"ok": False, "eroare": f"{e.__class__.__name__}: {e}"}
    if r.returncode != 0:
        return {"ok": False, "eroare": (r.stderr or r.stdout).strip()[-400:]}
    note = [ln for ln in r.stdout.splitlines() if "versionat" in ln]
    return {"ok": True, **({"detaliu": " · ".join(note)[:400]} if note else {})}


# ───────────────────────── starea și repararea ─────────────────────────
def stare(c=None):
    """Ce e conectat și ce nu, pe client, pentru interfață. Nu scrie nimic."""
    proj = proiecte(c) if c is not None else []
    clienti = []
    for cl in CLIENTI:
        det = detectat(cl)
        rand = {"client": cl, "nume": ETICHETE[cl], "detectat": det}
        if cl == "antigravity":
            parti = [_conectat_proiect(cl, p) for p in proj]
            rand["hooks"] = bool(parti) and all(h for h, _ in parti) if proj else None
            rand["mcp"] = bool(parti) and all(m for _, m in parti) if proj else None
            rand["loc"] = "în fiecare proiect (scris de aplicație)"
            rand["proiecte"] = len(proj)
        else:
            h, m = _conectat_global(cl)
            rand["hooks"], rand["mcp"], rand["loc"] = h, m, "global, în $HOME"
        rand["ok"] = (not det) or all(v in (True, None) for v in (rand["hooks"], rand["mcp"]))
        clienti.append(rand)
    sk = stare_skiluri()
    lans = stare_lansator()
    return {
        "clienti": clienti, "skiluri": sk, "lansator": lans,
        "auto": auto_activ(),
        "ok": all(r["ok"] for r in clienti) and all(s["ok"] for s in sk) and (lans["ok"] or lans.get("strain", False)),
    }


def conecteaza(c=None):
    """Aduce totul la zi, fără să atingă ce e deja bun. Întoarce ce s-a făcut, pe pași."""
    with _LOCK:
        pasi = []
        lans = repara_lansator()
        pasi.append({"pas": "comanda canal", "ok": lans["ok"] or lans.get("strain", False), "detaliu": lans["detaliu"]})
        sk = repara_skiluri()
        pasi.append({"pas": "skiluri", "ok": True, "detaliu": f"{sk['scrise']} legături scrise, {sk['sterse']} vechi șterse"})
        proj = proiecte(c) if c is not None else []
        for cl in CLIENTI:
            if not detectat(cl):
                continue
            if cl == "antigravity":
                for p in proj:
                    if all(_conectat_proiect(cl, p)):
                        continue
                    r = _instaleaza(cl, p)
                    if r["ok"]:
                        _exclude_din_git(p)
                    pasi.append({"pas": f"{ETICHETE[cl]} în {p}", **r})
                continue
            if cl == "codex":
                if _conectat_global(cl)[1]:
                    continue
                r = _instaleaza_codex()
                pasi.append({"pas": f"{ETICHETE[cl]} (global)", **r})
                continue
            h, m = _conectat_global(cl)
            if h and m:
                continue
            r = _instaleaza(cl)
            pasi.append({"pas": f"{ETICHETE[cl]} (global)", **r})
        return {"pasi": pasi, "ok": all(p.get("ok") for p in pasi)}


def integrari(c=None):
    """Rândurile din Setări → Integrări: același format ca înainte (label, configured, path, desc), dar din ce a
    scris de fapt aplicația (global sau în proiect), nu din fișiere căutate doar în dosarul proiectului."""
    st = stare(c)
    out = []
    for r in st["clienti"]:
        if not r["detectat"]:
            continue
        parti = [("hook-uri", r["hooks"]), ("server MCP", r["mcp"])]
        lipsa = [n for n, v in parti if v is False]
        desc = ("hook-uri + server MCP, scrise de aplicație" if r["hooks"] is not None
                else "server MCP, scris de aplicație (fără hook-uri)") if r["ok"] \
            else f"lipsește: {', '.join(lipsa)} — apasă «Conectează acum»"
        out.append({"label": r["nume"], "configured": r["ok"], "path": r["loc"], "desc": desc})
    sk = st["skiluri"]
    out.append({"label": "Skiluri ale aplicației", "configured": all(x["ok"] for x in sk) if sk else True,
                "path": ", ".join(x["folder"] for x in sk) or "—",
                "desc": f"{sk[0]['total'] if sk else 0} skiluri, ca legături (rămân la zi cu aplicația)"
                        + "".join(f" · ocupat de utilizator (neatins) în {x['folder']}: {', '.join(x['ocupate'])}"
                                  for x in sk if x.get("ocupate"))})
    lans = st["lansator"]
    out.append({"label": "Comanda canal", "configured": lans["ok"], "path": lans["cale"], "desc": lans["detaliu"]})
    return out


# ───────────────────────── pornirea automată ─────────────────────────
def auto_activ():
    if os.environ.get("AITALK_CONECTARE_AUTO") != "1":
        return False
    return not os.path.exists(os.path.join(core.DATA, "conectare-dezactivata"))


def porneste_in_fundal(motiv=""):
    """Conectează într-un fir separat, ca pornirea portalului să nu aștepte. Doar în aplicația instalată."""
    if not auto_activ():
        return None

    def lucru():
        c = None
        try:
            c = core.connect()
            conecteaza(c)
        except Exception as e:  # noqa: BLE001 - conectarea nu are voie să strice portalul
            print(f"[conectare] {motiv or 'pornire'}: {e.__class__.__name__}: {e}", file=sys.stderr, flush=True)
        finally:
            if c is not None:
                c.close()

    t = threading.Thread(target=lucru, name="conectare", daemon=True)
    t.start()
    return t
