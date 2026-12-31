"""«Ce rulează acum»: un singur loc care știe ce build-uri, compilări și teste sunt în desfășurare (#141, #146).

Trei surse, adunate de `stare(c)`:
- **jurnalul porții seriale** (`runs`): o rulare «în curs» înseamnă proces viu. Jurnalul ține pid-ul procesului pornit;
  o rulare rămasă deschisă după o prăbușire a porții nu mai blochează pe nimeni: e închisă aici (exit -1, fără durată).
- **compilatoare și teste pornite în afara porții** (direct dintr-un agent, din terminal sau din IDE), recunoscute
  după linia de comandă și păstrate doar dacă lucrează într-un proiect al portalului (rădăcina lui sau `project_dir`-ul
  unei sesiuni). Un lanț (gcc sub make) se raportează o singură dată, la procesul care l-a pornit. Procesele din care
  face parte cel care întreabă nu se numără: nu te blochezi pe tine. La fel lanțul de origine (`CANAL_ORIGIN_PID`,
  propagat la spawn-ul proceselor detașate — supervizor ACP, server `--fundal`): după reparentare, suita/agentul
  care le-a pornit nu mai e strămoș în /proc, dar tot «al meu» e, nu un proces greu extern care blochează poarta.
- **«Îngheață build-urile»**, din interfață.

Poarta serială întreabă aici înainte să pornească (`blocatori`): dacă rulează altceva greu, refuză și spune ce rulează
și cele două căi mai departe: la rând (`--asteapta`) sau acordul explicit al owner-ului (`canal acord cere`).
"""
import datetime
import os

import canal_core as core
import canal_next as next_mod

ACORD_VALABIL_MIN = 30  # un acord al owner-ului pentru o rulare suprapusă nu e cartea lui forte pe viață
FARA_PID_VIU_MIN = 10  # rulare fără pid, dar tânără: porțile din versiunea veche, încă în lucru (nu o închidem sub ele)

UNELTE = {  # numele executabilului → unealta (vedeți după argv[0])
    "make": "make", "gmake": "make", "nmake": "make", "cmake": "cmake", "ninja": "ninja", "meson": "meson",
    "scons": "scons", "waf": "waf", "bazel": "bazel", "bazelisk": "bazel", "rustc": "rustc", "javac": "javac",
    "tsc": "tsc", "webpack": "webpack", "rollup": "rollup", "esbuild": "esbuild", "parcel": "parcel",
    "gcc": "gcc", "g++": "gcc", "clang": "clang", "clang++": "clang", "cc": "cc", "c++": "c++",
    "pytest": "pytest", "py.test": "pytest", "tox": "tox", "nox": "nox", "jest": "jest", "mocha": "mocha",
    "vitest": "vitest", "phpunit": "phpunit", "msbuild": "msbuild", "xcodebuild": "xcodebuild",
    "mvn": "maven", "gradle": "gradle", "ant": "ant", "sbt": "sbt"}
SUB_UNELTE = {  # unealtă → subcomenzile ei grele
    "cargo": ("build", "test", "check", "clippy", "bench"), "go": ("build", "test"), "dotnet": ("build", "test", "publish"),
    "swift": ("build", "test"), "docker": ("build",), "podman": ("build",)}
NODE_UNELTE = {"jest", "webpack", "vite", "rollup", "mocha", "vitest", "esbuild", "parcel", "tsc", "tsup", "next",
               "nuxt", "gulp", "ng", "karma", "ava", "playwright", "cypress", "astro"}
DOAR_CU_BUILD = {"vite", "next", "nuxt", "rollup", "astro"}  # `vite build` construiește; `vite` fără el e server de dezvoltare
PY_UNELTE = {"unittest", "pytest", "tox", "nox", "nose2", "build", "compileall", "mypy", "cibuildwheel"}


def unealta(args):
    """Ce unealtă grea pornește linia de comandă [args]; "" dacă nu e una (un script oarecare, un editor, un server)."""
    if not args:
        return ""
    argv0, rest = os.path.basename(args[0]), args[1:]
    if argv0 in UNELTE:
        return UNELTE[argv0]
    if argv0 in SUB_UNELTE:
        return f"{argv0} {rest[0]}" if rest and rest[0] in SUB_UNELTE[argv0] else ""
    if argv0 in ("npm", "pnpm", "yarn", "bun"):
        # `npm run build`, `npm test`, `npm run test:unit`; instalările nu se numără
        i = rest[:2].index("run") + 1 if "run" in rest[:2] else 0
        if rest[i:i + 1] and rest[i].split(":")[0] in ("build", "test"):
            return f"{argv0} {rest[i].split(':')[0]}"
        return ""
    if argv0 == "node":
        for i, a in enumerate(rest):
            n = os.path.splitext(os.path.basename(a))[0]
            if n in NODE_UNELTE and (n not in DOAR_CU_BUILD or rest[i + 1:i + 2] == ["build"]):
                return f"node {n}"
        return ""
    if argv0.startswith("python") or argv0 == "py":
        # doar dacă -m e chiar după interpretor: `python3 canal serial … -- python3 -m unittest` nu e o rulare
        i = next((k for k, a in enumerate(rest[:3]) if a == "-m"), None)
        mod = rest[i + 1].split(".")[0] if i is not None and i + 1 < len(rest) else ""
        if mod in PY_UNELTE:
            return f"python -m {mod}"
        return "pytest" if rest and os.path.basename(rest[0]) == "pytest" else ""
    if argv0 == "java":
        s = " ".join(args)
        return "gradle" if "GradleWrapperMain" in s else "maven" if "plexus.classworlds" in s else "kotlinc" if "K2JVMCompiler" in s else ""
    return ""


# ───────────────────────── /proc ─────────────────────────
_BTIME = None


def _btime():
    """Momentul pornirii sistemului (epoch): cu el, momentul pornirii unui proces e în timpul nostru, nu în tick-uri."""
    global _BTIME
    if _BTIME is None:
        _BTIME = 0
        try:
            with open("/proc/stat") as f:
                for line in f:
                    if line.startswith("btime "):
                        _BTIME = int(line.split()[1])
        except (OSError, ValueError):
            pass
    return _BTIME


def _procesul(pid):
    """(args, ppid, început) pentru un proces viu din /proc; None dacă nu e lizibil (dispărut, zombie, kernel)."""
    try:
        with open(f"/proc/{pid}/cmdline", "rb") as f:
            raw = f.read()
        if not raw:
            return None
        with open(f"/proc/{pid}/stat") as f:
            st = f.read()
        campuri = st[st.rfind(")") + 2:].split()  # după «(nume)»: starea, părintele, …, momentul pornirii
        args = [x.decode("utf-8", "replace") for x in raw.split(b"\0") if x]
        return args, int(campuri[1]), _btime() + int(campuri[19]) / (os.sysconf("SC_CLK_TCK") or 100)
    except (OSError, ValueError, IndexError):
        return None


def _ppid(pid):
    p = _procesul(pid)
    return p[1] if p else 0


def _lant(pid, ppid_de, gard=200):
    """[pid] și părinții lui, până sus (sau până când ppid_de dă 0); gardul oprește ciclurile imposibile."""
    out, p = [], int(pid)
    while p > 1 and len(out) < gard and p not in out:
        out.append(p)
        p = ppid_de(p)
    return out


def pid_viu(pid, nu_dupa=None):
    """Procesul [pid] mai există, nu e zombie și — dacă se dă un moment ISO [nu_dupa] — a fost pornit înainte de el.
    Pid-urile se refolosesc: un process id întâlnit mai târziu poate fi alt proces."""
    try:
        pid = int(pid)
    except (TypeError, ValueError):
        return False
    p = _procesul(pid)
    if not p:
        return False
    if nu_dupa is not None:
        try:
            limita = datetime.datetime.fromisoformat(nu_dupa).timestamp() + 2
        except (TypeError, ValueError):
            limita = None
        if limita is not None and p[2] > limita:
            return False
    return True



# ───────────────────────── lanțul de origine (procese detașate) ─────────────────────────
def _origin_valid(brut):
    """Originea existentă [brut] («pid@start» sau «pid») e încă același proces
    viu? Mort, refolosit (start diferit) sau malformat = invalid."""
    pid_s, _, start_s = (brut or "").strip().partition("@")
    try:
        pid = int(pid_s)
    except ValueError:
        return False
    if pid <= 1:
        return False
    p = _procesul(pid)
    if not p:
        return False
    if start_s:
        try:
            if abs(p[2] - int(start_s)) > 2:
                return False
        except ValueError:
            return False
    return True


def marcheaza_origin(env, pid=None):
    """Pune în [env] CANAL_ORIGIN_PID pentru un copil detașat: originea
    existentă VALIDĂ (proces viu, același start) se propagă neschimbată
    (lanțul rămâne al primului pornitor); una moartă/falsă (999999@1,
    pid refolosit, gunoi) NU se propagă — altfel copilul detașat ar moșteni
    o origine fantomă și lanțul propriu nu l-ar mai recunoaște. În locul ei
    punem [pid] (implicit procesul curent), cu momentul lui de pornire, ca
    un pid refolosit ulterior de alt proces să nu fie exclus din greșeală.
    Întoarce env-ul."""
    if not _origin_valid(env.get("CANAL_ORIGIN_PID")):
        pid = int(pid or os.getpid())
        p = _procesul(pid)
        env["CANAL_ORIGIN_PID"] = f"{pid}@{int(p[2])}" if p else str(pid)
    return env


def _origin_pid():
    """Pid-ul de origine din mediu, dacă procesul e încă același (start-time
    verificat când e dat); 0 altfel."""
    brut = (os.environ.get("CANAL_ORIGIN_PID") or "").strip()
    if not brut:
        return 0
    pid_s, _, start_s = brut.partition("@")
    try:
        pid = int(pid_s)
    except ValueError:
        return 0
    p = _procesul(pid)
    if not p:
        return 0
    if start_s:
        try:
            if abs(p[2] - int(start_s)) > 2:
                return 0  # pid refolosit: nu e originea noastră
        except ValueError:
            return 0
    return pid


def lant_propriu():
    """Lanțul meu de părinți + lanțul originii detașate: ce nu mă blochează."""
    out = _lant(os.getpid(), _ppid)
    origin = _origin_pid()
    if origin and origin not in out:
        out += [q for q in _lant(origin, _ppid) if q not in out]
    return out


def radacini(c):
    """Proiectele portalului: rădăcina lui și folderul de proiect al fiecărei sesiuni deschise (acolo lucrează agenții)."""
    out = [os.path.realpath(core.ROOT)]
    for s in core.list_sessions(c):
        if s.get("project_dir") and not s.get("closed_at"):
            out.append(os.path.realpath(s["project_dir"]))
    return out


def _din_proiect(cwd, proiecte):
    return any(cwd == r or cwd.startswith(r.rstrip("/") + "/") for r in proiecte)


def procese(proiecte, jurnale=(), ai_mei=()):
    """Compilatoarele și testele vii din [proiecte], câte unul pe lanț: fără cele din rulările jurnaleze ([jurnale] =
    pid-urile lor) și fără cele din care face parte cel care întreabă ([ai_mei] = lanțul lui de părinți)."""
    if not os.path.isdir("/proc"):
        return []
    tabla = {}
    for nume in os.listdir("/proc"):
        if not nume.isdigit():
            continue
        p = _procesul(nume)
        if not p:
            continue
        u = unealta(p[0])
        if not u:
            continue
        try:
            cwd = os.path.realpath(f"/proc/{nume}/cwd")
        except OSError:
            continue
        if _din_proiect(cwd, proiecte):
            tabla[int(nume)] = (u, p[0], p[1], p[2], cwd)
    jurnale, ai_mei = set(jurnale), set(ai_mei)
    granita = ai_mei & set(tabla)  # învelișurile mele unelte (ex. suita de teste) nu-și „moștenesc” copiii
    tabela = set(tabla)
    lanturi = {pid: _lant(pid, lambda q: tabla[q][2] if q in tabla else 0) for pid in tabla}
    desc = {pid: set() for pid in tabla}
    for pid, lanț in lanturi.items():
        if any(q in jurnale for q in lanț) or pid in ai_mei:
            continue
        stramosi = [q for q in lanț[1:] if q in tabela and q not in granita]
        if stramosi:
            desc[stramosi[-1]].add(tabla[pid][0])
    out = []
    for pid, (unealta_, args, _, start, cwd) in tabla.items():
        lanț = lanturi[pid]
        if any(q in jurnale for q in lanț) or pid in ai_mei:
            continue
        if (set(lanț[1:]) & tabela) - granita:
            continue  # are un strămoș și el unealtă, în afara învelișului meu: lanțul se raportează o dată, la el
        copii = sorted(desc[pid] - {unealta_})
        out.append({"pid": pid, "tool": " + ".join([unealta_] + copii), "cmd": " ".join(args)[:200],
                    "inceput": datetime.datetime.fromtimestamp(start).astimezone().isoformat(timespec="seconds"),
                    "cwd": cwd})
    return sorted(out, key=lambda p: p["inceput"])


# ───────────────────────── starea ─────────────────────────
def stare(c):
    """Ce rulează acum: {"inghetat": motiv sau "", "rulari": [...], "procese": [...]}; doar procesele vii.
    Rulările jurnaleze ale căror procese au dispărut se închid aici (exit -1: întreruptă, fără cod de ieșire),
    dar doar când e mort și învelișul (`ppid`, adică `canal serial`): fereastra dintre ieșirea copilului și
    scrierea `run_end` nu trebuie confundată cu o prăbușire a porții (#239.8)."""
    rulari, inchise = [], []
    for r in c.execute("SELECT * FROM runs WHERE ts_end IS NULL ORDER BY pk").fetchall():
        r = dict(r)
        fara_pid_tanar = not r.get("pid") and core._minute_de_la(r["ts_start"]) < FARA_PID_VIU_MIN
        invelis_viu = bool(r.get("ppid")) and pid_viu(r["ppid"], r["ts_start"])
        if fara_pid_tanar or pid_viu(r.get("pid"), r["ts_start"]) or invelis_viu:
            rulari.append(r)
        else:
            inchise.append(r["pk"])
    for pk in inchise:
        try:
            core.run_end(c, pk, core.EXIT_INTRERUPT, None)
        except core.CanalError:
            pass  # a închis-o alt proces care citea în același timp
    return {"inghetat": core.get_freeze(c), "rulari": rulari,
            "procese": procese(radacini(c), {r["pid"] for r in rulari if r.get("pid")}, lant_propriu())}


def blocatori(c, de=None):
    """De ce n-ar trebui să pornească acum o rulare greă: câte un rând pentru fiecare motiv (goală = liber).
    Rulările lui [de] nu-l blochează pe el (o poartă poate să înglobeze alta), doar ale altora."""
    s = stare(c)
    out = [f"build-urile sunt înghețate: {s['inghetat']}"] if s["inghetat"] else []
    for r in s["rulari"]:
        if r["de"] != de:
            out.append(f"«{r['de']}» rulează pe poarta «{r['nume']}» (sesiunea {r['session']}): {r['cmd'][:100]} — de la {r['ts_start'][11:16]}")
    for p in s["procese"]:
        out.append(f"în afara porții rulează {p['tool']} (pid {p['pid']}, în {p['cwd']}): {p['cmd'][:100]} — de la {p['inceput'][11:16]}")
    return out


def acordat(c, sid, de):
    """Owner-ul a aprobat, în urmă cu mai puțin de o jumătate de oră, un acord cerut de [de]: rularea trece."""
    if not de:
        return False
    try:
        rows = next_mod.list_approvals(c, sid)
    except core.CanalError:
        return False
    for r in rows:
        if r.get("requester") == de and r.get("action_kind") == "extern" and r.get("status") == "aprobat" and r.get("decided_at"):
            if core._minute_de_la(r["decided_at"]) <= ACORD_VALABIL_MIN:
                return True
    return False


def compact(s):
    """Starea, pentru MCP și interfață: doar ce rulează, uniform, pe scurt."""
    return {"inghetat": s["inghetat"], "ruleaza_acum":
            [{"sursa": "poarta serială", "cine": r["de"], "ce": r["nume"], "cmd": r["cmd"][:160], "de_la": r["ts_start"], "pid": r.get("pid")}
             for r in s["rulari"]] +
            [{"sursa": "în afara porții", "cine": "", "ce": p["tool"], "cmd": p["cmd"][:160], "de_la": p["inceput"], "pid": p["pid"]}
             for p in s["procese"]]}


def randuri(s):
    """Starea, ca rânduri de text (fără indentare); goală = nimic în lucru, nici înghețat."""
    out = [f"⏸ build-urile sunt înghețate: {s['inghetat']}"] if s["inghetat"] else []
    for r in s["rulari"]:
        out.append(f"▶ «{r['de']}» pe poarta «{r['nume']}»: {r['cmd'][:90]} (de la {r['ts_start'][11:16]}, sesiunea {r['session']})")
    for p in s["procese"]:
        out.append(f"▶ în afara porții: {p['tool']} — {p['cmd'][:90]} (pid {p['pid']}, în {p['cwd']}, de la {p['inceput'][11:16]})")
    return out


# ───────────────────────── logurile rulărilor ─────────────────────────
LOG_RANDURI = 200
LOG_PASTRATE = 50  # pe sesiune; cele mai vechi se șterg singure


def _cale_log(sid, pk):
    return os.path.join(core.DATA, "loguri", core.slug(sid), f"{int(pk)}.log")


def salveaza_log(sid, pk, text, curata):
    """Păstrează ultimele rânduri ale unei rulări, trecute prin [curata] (mascarea secretelor)."""
    randuri = curata(text).splitlines()[-LOG_RANDURI:]
    cale = _cale_log(sid, pk)
    folder = os.path.dirname(cale)
    os.makedirs(folder, mode=0o700, exist_ok=True)
    with open(cale, "w", encoding="utf-8", opener=lambda p, f: os.open(p, f, 0o600)) as f:
        f.write("\n".join(r[:2000] for r in randuri) + "\n")
    vechi = sorted((n for n in os.listdir(folder) if n.endswith(".log") and n[:-4].isdigit()),
                   key=lambda n: int(n[:-4]))[:-LOG_PASTRATE]
    for n in vechi:
        os.remove(os.path.join(folder, n))


def citeste_log(sid, pk):
    try:
        with open(_cale_log(sid, pk), encoding="utf-8") as f:
            return f.read()
    except FileNotFoundError:
        raise core.CanalError(f"rularea #{pk} nu are log păstrat")


def sterge_loguri(sid, pk=None):
    """Șterge logul unei rulări sau, fără [pk], toate logurile sesiunii. Întoarce câte."""
    if pk is not None:
        cai = [_cale_log(sid, pk)]
    else:
        folder = os.path.dirname(_cale_log(sid, 0))
        cai = [os.path.join(folder, n) for n in os.listdir(folder)] if os.path.isdir(folder) else []
    n = 0
    for cale in cai:
        if os.path.isfile(cale):
            os.remove(cale)
            n += 1
    return n
