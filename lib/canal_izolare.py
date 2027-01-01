"""Izolarea proceselor grele, ca agenții ACP, build-urile și terminalele să nu dărâme aplicația.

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
import sqlite3
import subprocess
import sys
import time

import canal_core as core

SCOR_TERMINAL_UI = 300   # shell-ul owner-ului
SCOR_SUPERVIZOR = 400
SCOR_AGENT = 600
SCOR_COMANDA = 800       # build-urile și comenzile pornite de agent: primele sacrificate
SLICE = "aitalk-agenti.slice"
PAZNIC_SEC = float(os.environ.get("AITALK_MEM_PAZNIC_SEC") or 3)
_PROBA = {}              # XDG_RUNTIME_DIR → (rezultat, când); expiră: starea sistemului se poate schimba
PROBA_SEC = 30.0
_ZID = {"eroare": ""}    # de ce nu s-a putut pune plafonul comun pe slice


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


def limita_totala_mb(limita_agent=None):
    """Cât pot folosi toți agenții la un loc: 70% din RAM (cel puțin cât unul singur). 0 = fără."""
    limita = limita_agent_mb() if limita_agent is None else limita_agent
    return max(limita, ram_total_mb() * 70 // 100) if limita else 0


def limita_comuna(limita, al_meu, altii):
    """Plafonul valabil acum pentru un agent. Dacă toți la un loc trec de total, îl strânge doar pe cel
    mai mare (altfel toți ar opri câte un proces deodată)."""
    total = limita_totala_mb(limita)
    if total and al_meu and al_meu + sum(altii) > total and al_meu >= max(altii, default=0):
        return max(512, total - sum(altii))
    return limita


def _cale_terminale():
    return os.path.join(core.DATA, "memorie-terminale.json")


def publica_terminale(mb):
    """Portalul ține terminalele; supervizorii agenților află de aici câtă memorie folosesc."""
    try:
        core.scrie_atomic(_cale_terminale(), json.dumps(
            {"mb": int(mb), "pid": os.getpid(), "pornit": (pornit_la(os.getpid()) or b"").decode()}) + "\n")
    except OSError:
        pass


def memorie_terminale_mb():
    try:
        with open(_cale_terminale(), encoding="utf-8") as f:
            d = json.load(f)
        # momentul de start: un pid refolosit de alt program nu ține în viață o cifră veche
        acum = pornit_la(int(d["pid"]))
        return int(d["mb"]) if acum and acum.decode() == d["pornit"] else 0
    except (OSError, ValueError, KeyError, TypeError):
        return 0


def memorie_agenti_mb():
    """Memoria ultimei măsurători a fiecărui agent care are încă supervizor."""
    c = core.connect()
    try:
        return [r["memorie_mb"] for r in c.execute("SELECT pid, memorie_mb FROM acp_agents WHERE memorie_mb>0")
                if r["pid"] and os.path.exists(f"/proc/{r['pid']}")]
    except sqlite3.Error:
        return []
    finally:
        c.close()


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
    if systemd_disponibil():
        plafoneaza_slice(None, mb)
    return stare()


def systemd_disponibil(env=None):
    """Probă reală, reluată după PROBA_SEC: există systemd-run și chiar poate deschide o cutie pentru acest utilizator."""
    if os.environ.get("AITALK_FARA_SYSTEMD"):
        return False
    env = dict(os.environ if env is None else env)
    cheie = env.get("XDG_RUNTIME_DIR", "")
    if cheie not in _PROBA or time.monotonic() - _PROBA[cheie][1] > PROBA_SEC:
        exe = shutil.which("systemd-run")
        try:
            merge = bool(exe) and subprocess.run(
                [exe, "--user", "--scope", "--quiet", "--collect", "--", "true"], env=env,
                stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                timeout=5).returncode == 0
        except (OSError, subprocess.SubprocessError):
            merge = False
        _PROBA[cheie] = (merge, time.monotonic())
    return _PROBA[cheie][0]


def plafoneaza_slice(env, limita_mb):
    """Zidul comun: slice-ul tuturor cutiilor nu trece de total, oricâți agenți ar rula."""
    total = limita_totala_mb(limita_mb)
    valori = ([f"MemoryHigh={total}M", f"MemoryMax={total * 11 // 10}M"] if total
              else ["MemoryHigh=infinity", "MemoryMax=infinity"])
    try:
        r = subprocess.run(["systemctl", "--user", "set-property", "--runtime", SLICE, *valori], env=env,
                           stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE, timeout=5)
        eroare = "" if r.returncode == 0 else (r.stderr.decode("utf-8", "replace").strip()[:200] or f"cod {r.returncode}")
    except (OSError, subprocess.SubprocessError) as e:
        eroare = str(e)[:200]
    _ZID["eroare"] = eroare  # rămâne plafonul pe cutie și paznicul
    if eroare:
        print(f"[canal_izolare] plafonul comun nu s-a pus pe {SLICE}: {eroare}", file=sys.stderr)


def comanda_izolata(argv, env=None, limita_mb=None):
    """`argv` într-o cutie proprie, dacă sistemul poate. `systemd-run --scope` face exec: PID-ul rămâne același."""
    if not systemd_disponibil(env):
        return list(argv)
    limita = limita_agent_mb() if limita_mb is None else limita_mb
    plafoneaza_slice(env, limita)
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


def pornit_la(pid):
    """Momentul de start al procesului: deosebește un pid refolosit de cel pe care l-am măsurat."""
    try:
        with open(f"/proc/{pid}/stat", "rb") as f:
            return f.read().rsplit(b")", 1)[1].split()[19]
    except (OSError, IndexError):
        return None


def omoara(pid, pornit, semnal=signal.SIGKILL):
    """Trimite semnalul doar procesului văzut la scanare (pidfd ține identitatea fixă, unde există)."""
    try:
        fd = os.pidfd_open(pid) if hasattr(os, "pidfd_open") else None
    except OSError:
        return False
    try:
        if pornit is None or pornit_la(pid) != pornit:
            return False
        if fd is None:
            os.kill(pid, semnal)
        else:
            signal.pidfd_send_signal(fd, semnal)
        return True
    except OSError:
        return False
    finally:
        if fd is not None:
            os.close(fd)


def cu_marcaj(marcaj):
    """Procesele care au `marcaj` (NUME=valoare) în mediu: și demonii desprinși de arbore."""
    cautat = marcaj.encode()
    out = []
    try:
        intrari = os.listdir("/proc")
    except OSError:
        return out
    for d in intrari:
        if d.isdigit() and int(d) != os.getpid():
            try:
                with open(f"/proc/{d}/environ", "rb") as f:
                    if cautat in f.read().split(b"\0"):
                        out.append(int(d))
            except OSError:
                continue
    return out


def memorie_proces_mb(pid):
    """Memoria proprie a procesului, cu tot ce a ajuns în swap sau zram (altfel un proces mare mutat acolo
    pare mic). PSS: paginile partajate se împart, nu se numără de două ori."""
    for cale, chei in ((f"/proc/{pid}/smaps_rollup", ("Pss:", "SwapPss:")),
                       (f"/proc/{pid}/status", ("VmRSS:", "VmSwap:"))):
        try:
            with open(cale, encoding="ascii", errors="replace") as f:
                valori = [int(linie.split()[1]) for linie in f if linie.startswith(chei)]
        except (OSError, ValueError, IndexError):
            continue
        if valori:
            return sum(valori) // 1024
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
    mem, porniri = {}, {}
    for p in descendenti(radacina):
        porniri[p] = pornit_la(p)
        mem[p] = memorie_proces_mb(p)
    total = memorie_proces_mb(radacina) + sum(mem.values())
    if not limita_mb or total <= limita_mb or not mem:
        return total, None
    altii = {p: m for p, m in mem.items() if p != pid_agent}
    tinta = max(altii, key=altii.get) if altii else None
    if tinta is None or (altii[tinta] < max(100, limita_mb // 10) and pid_agent in mem):
        tinta = max(mem, key=mem.get)
    info = (tinta, _nume(tinta), mem[tinta])
    if not omoara(tinta, porniri[tinta]):
        return total, None
    return total, info


def stare():
    sistem = systemd_disponibil()
    zid = f"; atenție, plafonul comun nu s-a putut pune: {_ZID['eroare']}" if sistem and _ZID["eroare"] else ""
    return {"ram_mb": ram_total_mb(), "limita_agent_mb": limita_agent_mb(), "limita_totala_mb": limita_totala_mb(), "implicit_mb": limita_implicita_mb(),
            "cutii_sistem": sistem,
            "detalii": ("fiecare agent și terminal rulează în cutia lui de memorie, separată de aplicație" + zid if sistem else
                        "systemd de utilizator nu e disponibil: protecția vine din paznicul de memorie și din "
                        "prioritatea la oprire, fără zid impus de sistem")}
