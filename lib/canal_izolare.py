"""Izolarea proceselor grele: agenții ACP, build-urile și terminalele nu au voie să dărâme aplicația.

Trei straturi, de la cel mai tare la cel care merge oriunde pe Linux:
1. `systemd-run --user --scope`: fiecare agent/terminal stă în cutia lui de memorie, separată de aplicație, cu
   plafon impus de nucleul sistemului. Fără systemd de utilizator, stratul lipsește (se vede în `stare()`).
2. `oom_score_adj` ridicat: dacă memoria chiar se termină, sistemul alege întâi build-ul, apoi agentul, nu aplicația.
3. Paznicul: supervizorul măsoară memoria propriului arbore și oprește procesul cel mai lacom peste plafon.
"""
import json
import os
import shutil
import signal
import subprocess

import canal_core as core

SCOR_TERMINAL_UI = 300   # shell-ul owner-ului
SCOR_SUPERVIZOR = 400
SCOR_AGENT = 600
SCOR_COMANDA = 800       # build-urile și comenzile pornite de agent: primele sacrificate
SLICE = "aitalk-agenti.slice"
PAZNIC_SEC = float(os.environ.get("AITALK_MEM_PAZNIC_SEC") or 3)
_PROBA = {}


def ram_total_mb():
    try:
        with open("/proc/meminfo", encoding="ascii") as f:
            for linie in f:
                if linie.startswith("MemTotal:"):
                    return int(linie.split()[1]) // 1024
    except (OSError, ValueError, IndexError):
        pass
    return 0


def _cale_config():
    return os.path.join(core.DATA, "memorie.json")


def limita_implicita_mb():
    return max(1024, ram_total_mb() * 45 // 100) if ram_total_mb() else 0


def limita_agent_mb():
    """Plafonul unui agent (cu tot ce pornește). 0 = fără plafon."""
    # ce a ales owner-ul în Setări bate variabila de mediu, altfel salvarea n-ar avea efect
    try:
        with open(_cale_config(), encoding="utf-8") as f:
            brut = json.load(f).get("limita_agent_mb")
    except (OSError, ValueError, AttributeError):
        brut = None
    if brut is None:
        brut = os.environ.get("AITALK_MEM_AGENT_MB")
    try:
        return max(0, int(brut)) if brut is not None else limita_implicita_mb()
    except (TypeError, ValueError):
        return limita_implicita_mb()


def seteaza_limita(mb):
    try:
        mb = int(mb)
    except (TypeError, ValueError):
        raise core.CanalError("limita de memorie trebuie să fie un număr de MB")
    if mb and (mb < 512 or (ram_total_mb() and mb > ram_total_mb())):
        raise core.CanalError(f"limita trebuie să fie între 512 și {ram_total_mb()} MB (0 = fără limită)")
    os.makedirs(core.DATA, exist_ok=True)
    core.scrie_atomic(_cale_config(), json.dumps({"limita_agent_mb": mb}) + "\n")
    return stare()


def systemd_disponibil(env=None):
    """Probă reală, o dată pe proces: există systemd-run și chiar poate deschide o cutie pentru acest utilizator."""
    if os.environ.get("AITALK_FARA_SYSTEMD"):
        return False
    env = dict(os.environ if env is None else env)
    cheie = env.get("XDG_RUNTIME_DIR", "")
    if cheie not in _PROBA:
        exe = shutil.which("systemd-run")
        try:
            _PROBA[cheie] = bool(exe) and subprocess.run(
                [exe, "--user", "--scope", "--quiet", "--collect", "--", "true"], env=env,
                stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                timeout=5).returncode == 0
        except (OSError, subprocess.SubprocessError):
            _PROBA[cheie] = False
    return _PROBA[cheie]


def comanda_izolata(argv, env=None, limita_mb=None):
    """`argv` într-o cutie proprie, dacă sistemul poate. `systemd-run --scope` face exec: PID-ul rămâne același."""
    if not systemd_disponibil(env):
        return list(argv)
    limita = limita_agent_mb() if limita_mb is None else limita_mb
    prefix = ["systemd-run", "--user", "--scope", "--quiet", "--collect", f"--slice={SLICE}"]
    if limita:
        # MemoryHigh încetinește și recuperează; MemoryMax e zidul
        prefix += ["-p", f"MemoryHigh={limita}M", "-p", f"MemoryMax={limita * 12 // 10}M",
                   "-p", f"MemorySwapMax={limita // 4}M"]
    return [*prefix, "--", *argv]


def prioritate(pid, scor):
    """Cine e sacrificat întâi la lipsă de memorie. Doar ridică scorul (atât poate un utilizator obișnuit)."""
    try:
        cale = f"/proc/{int(pid)}/oom_score_adj"
        with open(cale, encoding="ascii") as f:
            if int(f.read().strip()) >= scor:
                return
        with open(cale, "w", encoding="ascii") as f:
            f.write(str(int(scor)))
    except (OSError, ValueError):
        pass


def descendenti(radacina):
    """Toți urmașii unui proces (și cei cu grup/sesiune proprie, cât timp părintele trăiește)."""
    copii = {}
    try:
        intrari = os.listdir("/proc")
    except OSError:
        return []
    for d in intrari:
        if not d.isdigit():
            continue
        try:
            with open(f"/proc/{d}/stat", "rb") as f:
                ppid = int(f.read().rsplit(b")", 1)[1].split()[1])
        except (OSError, ValueError, IndexError):
            continue
        copii.setdefault(ppid, []).append(int(d))
    out, de_vazut = [], [int(radacina)]
    while de_vazut:
        for p in copii.get(de_vazut.pop(), []):
            out.append(p)
            de_vazut.append(p)
    return out


def memorie_proces_mb(pid):
    """Memoria proprie a procesului (PSS: paginile partajate se împart, nu se numără de două ori)."""
    for cale, cheie in ((f"/proc/{pid}/smaps_rollup", "Pss:"), (f"/proc/{pid}/status", "VmRSS:")):
        try:
            with open(cale, encoding="ascii", errors="replace") as f:
                for linie in f:
                    if linie.startswith(cheie):
                        return int(linie.split()[1]) // 1024
        except (OSError, ValueError, IndexError):
            continue
    return 0


def _nume(pid):
    try:
        with open(f"/proc/{pid}/cmdline", "rb") as f:
            parti = f.read().split(b"\0")
        return " ".join(p.decode("utf-8", "replace") for p in parti if p)[:120] or f"pid {pid}"
    except OSError:
        return f"pid {pid}"


def verifica_plafon(radacina, limita_mb, pid_agent=None):
    """Măsoară arborele; peste plafon oprește procesul cel mai lacom (întâi ce a pornit agentul, la urmă agentul).
    Întoarce (total_mb, None) sau (total_mb, (pid, comandă, mb))."""
    mem = {p: memorie_proces_mb(p) for p in descendenti(radacina)}
    total = memorie_proces_mb(radacina) + sum(mem.values())
    if not limita_mb or total <= limita_mb or not mem:
        return total, None
    altii = {p: m for p, m in mem.items() if p != pid_agent}
    tinta = max(altii, key=altii.get) if altii else None
    if tinta is None or (altii[tinta] < max(100, limita_mb // 10) and pid_agent in mem):
        tinta = max(mem, key=mem.get)
    info = (tinta, _nume(tinta), mem[tinta])
    try:
        os.kill(tinta, signal.SIGKILL)
    except OSError:
        return total, None
    return total, info


def stare():
    sistem = systemd_disponibil()
    return {"ram_mb": ram_total_mb(), "limita_agent_mb": limita_agent_mb(), "implicit_mb": limita_implicita_mb(),
            "cutii_sistem": sistem,
            "detalii": ("fiecare agent și terminal rulează în cutia lui de memorie, separată de aplicație" if sistem else
                        "systemd de utilizator nu e disponibil: protecția vine din paznicul de memorie și din "
                        "prioritatea la oprire, fără zid impus de sistem")}
