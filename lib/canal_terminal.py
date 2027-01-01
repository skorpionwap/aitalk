"""Terminalele owner-ului în aplicație: un PTY real pentru fiecare, ținut de portal, în cutia lui de memorie.

Trăiesc cât portalul (supraviețuiesc reîncărcării interfeței, nu repornirii portalului). Ieșirea nu se scrie în bază
și nu ajunge la agenți. Rulat ca program, fișierul e «puntea» care leagă shell-ul de terminalul lui."""
import base64
import os
import shutil
import signal
import struct
import subprocess
import sys
import threading
import time
import uuid

if __name__ == "__main__":  # puntea: sesiune nouă → PTY-ul devine terminalul de control → exec
    import fcntl
    import termios
    try:
        fcntl.ioctl(0, termios.TIOCSCTTY, 0)
    except OSError:
        pass
    os.execvp(sys.argv[1], sys.argv[1:])

import fcntl  # noqa: E402
import pty  # noqa: E402
import termios  # noqa: E402

import canal_core as core  # noqa: E402
import canal_izolare as izolare  # noqa: E402

MAX_TERMINALE = 8
MAX_INCHEIATE = 4          # terminale terminate păstrate ca să li se mai vadă ieșirea
TAMPON_MAX = 256 * 1024
ASTEPTARE_MAX = 20.0
# unelte de linie de comandă oferite ca butoane, dacă sunt instalate
CLIENTI = ("claude", "codex", "gemini", "opencode", "agy", "zcode", "copilot", "kilo", "kiro-cli", "vibe", "aider")

_TERMINALE = {}
_LACAT = threading.Lock()


class Terminal:
    def __init__(self, sid, titlu, argv, cwd, env, cols, rows):
        self.id = uuid.uuid4().hex[:12]
        self.sid, self.titlu, self.cwd = sid, titlu, cwd
        self.pornit = core.now()
        self.tampon = bytearray()
        self.inceput = 0          # poziția absolută a primului octet din tampon
        self.cod = None
        self.cond = threading.Condition()
        principal, secundar = pty.openpty()
        self.fd = principal
        self.marime(cols, rows)
        punte = [sys.executable, os.path.abspath(__file__), *argv]
        self.marcaj = f"AITALK_TERMINAL={self.id}"  # moștenit de tot ce pornește de aici
        env = dict(env, AITALK_TERMINAL=self.id)
        try:
            self.proc = subprocess.Popen(izolare.comanda_izolata(punte, env), cwd=cwd, env=env, stdin=secundar,
                                         stdout=secundar, stderr=secundar, start_new_session=True, close_fds=True)
        except OSError as e:
            os.close(principal)
            raise core.CanalError(f"terminalul nu a pornit: {e}")
        finally:
            os.close(secundar)
        izolare.prioritate(self.proc.pid, izolare.SCOR_TERMINAL_UI)
        threading.Thread(target=self._citeste, daemon=True).start()
        threading.Thread(target=self._pazeste, daemon=True).start()

    def _pazeste(self):
        """Același paznic ca la agenți: peste plafon oprește procesul cel mai lacom din terminal."""
        while True:
            with self.cond:
                if self.cond.wait_for(lambda: self.cod is not None, izolare.PAZNIC_SEC):
                    break
            proprie = izolare.limita_agent_mb()
            with _LACAT:
                vii = [t for t in _TERMINALE.values() if t.cod is None and t is not self]
            al_meu = getattr(self, "_memorie_mb", 0)
            celelalte = [getattr(t, "_memorie_mb", 0) for t in vii]
            izolare.publica_terminale(al_meu + sum(celelalte))
            limita = izolare.limita_comuna(proprie, al_meu, celelalte + izolare.memorie_agenti_mb())
            total, oprit = izolare.verifica_plafon(self.proc.pid, limita, self.proc.pid)
            self._memorie_mb = total
            if oprit:
                self._adauga(f"\r\n[memorie: {total} din {limita} MB; am oprit procesul cel mai lacom, "
                             f"{oprit[2]} MB]\r\n".encode())
        with _LACAT:  # terminalul s-a încheiat: nu mai intră în total
            izolare.publica_terminale(sum(getattr(t, "_memorie_mb", 0)
                                          for t in _TERMINALE.values() if t.cod is None))

    def _citeste(self):
        while True:
            try:
                bucata = os.read(self.fd, 8192)
            except OSError:
                bucata = b""
            if not bucata:
                break
            self._adauga(bucata)
        cod = self.proc.wait()
        with self.cond:
            self.cod = cod
            self.cond.notify_all()

    def _adauga(self, bucata):
        with self.cond:
            self.tampon += bucata
            prea = len(self.tampon) - TAMPON_MAX
            if prea > 0:
                del self.tampon[:prea]
                self.inceput += prea
            self.cond.notify_all()

    def citeste(self, de_la, asteapta):
        termen = time.monotonic() + max(0.0, min(asteapta, ASTEPTARE_MAX))
        with self.cond:
            while self.inceput + len(self.tampon) <= de_la and self.cod is None:
                ramas = termen - time.monotonic()
                if ramas <= 0:
                    break
                self.cond.wait(ramas)
            start = max(0, de_la - self.inceput)
            date = bytes(self.tampon[start:])
            return {"date": base64.b64encode(date).decode("ascii"), "pana_la": self.inceput + len(self.tampon),
                    "cod": self.cod, "pierdut": de_la < self.inceput}

    def scrie(self, text):
        if self.cod is not None:
            raise core.CanalError("terminalul s-a închis")
        date = text.encode("utf-8")
        try:
            while date:
                date = date[os.write(self.fd, date):]
        except OSError:
            raise core.CanalError("terminalul s-a închis")

    def marime(self, cols, rows):
        cols, rows = max(20, min(int(cols or 80), 400)), max(5, min(int(rows or 24), 200))
        try:
            fcntl.ioctl(self.fd, termios.TIOCSWINSZ, struct.pack("HHHH", rows, cols, 0, 0))
        except OSError:
            pass  # închis între timp: nu mai are ce redimensiona

    def inchide(self):
        # shell-ul și tot ce a pornit, inclusiv joburile cu grup propriu
        tinte = {p: izolare.pornit_la(p) for p in izolare.descendenti(self.proc.pid)}
        for semnal in (signal.SIGHUP, signal.SIGKILL):
            for p in izolare.cu_marcaj(self.marcaj):  # și demonii reparentați
                tinte.setdefault(p, izolare.pornit_la(p))
            for pid, pornit in tinte.items():
                izolare.omoara(pid, pornit, semnal)
            if self.proc.poll() is None:  # neculeas încă: pid-ul e sigur al shell-ului
                try:
                    os.kill(self.proc.pid, semnal)
                except OSError:
                    pass
            try:
                self.proc.wait(timeout=1)
            except subprocess.TimeoutExpired:
                pass
        try:
            os.close(self.fd)
        except OSError:
            pass

    def vedere(self):
        return {"id": self.id, "titlu": self.titlu, "cwd": self.cwd, "pornit": self.pornit, "cod": self.cod,
                "memorie_mb": sum(izolare.memorie_proces_mb(p) for p in
                                  [self.proc.pid, *izolare.descendenti(self.proc.pid)]) if self.cod is None else 0}


def clienti_instalati():
    return [n for n in CLIENTI if shutil.which(n)]


def _cwd(c, sid):
    d = core.get_session(c, sid)["project_dir"] or ""
    d = os.path.expanduser(d)
    return d if d and os.path.isdir(d) else os.path.expanduser("~")


def lista(c, sid):
    core.get_session(c, sid)
    with _LACAT:
        ale = [t for t in _TERMINALE.values() if t.sid == sid]
    return {"terminale": [t.vedere() for t in ale], "clienti": clienti_instalati(), "cwd": _cwd(c, sid)}


def porneste(c, sid, client="", cols=80, rows=24):
    """Shell de login în folderul proiectului; cu `client`, deschide direct unealta aceea."""
    client = (client or "").strip()
    if client and client not in clienti_instalati():
        raise core.CanalError(f"«{client}» nu e printre uneltele instalate")
    shell = os.environ.get("SHELL") or shutil.which("bash") or "/bin/sh"
    # după ce unealta iese, rămâi în shell, nu într-un terminal mort
    argv = [shell, "-l", "-c", f'{client}; exec "$0" -l', shell] if client else [shell, "-l"]
    env = dict(os.environ, TERM="xterm-256color", COLORTERM="truecolor")
    for k in ("CANAL_MCP_HANDLE", "CANAL_MCP_SESIUNE"):
        env.pop(k, None)
    with _LACAT:
        if sum(1 for t in _TERMINALE.values() if t.cod is None) >= MAX_TERMINALE:
            raise core.CanalError(f"sunt deja {MAX_TERMINALE} terminale deschise: închide unul")
        incheiate = [t for t in _TERMINALE.values() if t.cod is not None]
        de_curatat = [_TERMINALE.pop(t.id) for t in incheiate[:max(0, len(incheiate) - MAX_INCHEIATE)]]
        t = Terminal(sid, client or os.path.basename(shell), argv, _cwd(c, sid), env, cols, rows)
        _TERMINALE[t.id] = t
    for vechi in de_curatat:
        vechi.inchide()
    return t.vedere()


def ia(sid, tid):
    with _LACAT:
        t = _TERMINALE.get(tid)
    if not t or t.sid != sid:
        raise core.CanalError("terminalul nu mai există (portalul a fost repornit sau l-ai închis)")
    return t


def inchide(sid, tid):
    t = ia(sid, tid)
    with _LACAT:
        _TERMINALE.pop(tid, None)
    t.inchide()
    return {"ok": True}


def inchide_toate(sid=None):
    with _LACAT:
        ale = [t for t in _TERMINALE.values() if sid is None or t.sid == sid]
        for t in ale:
            _TERMINALE.pop(t.id, None)
    for t in ale:
        t.inchide()
    return len(ale)
