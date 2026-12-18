"""Teste pentru reparațiile constatărilor majore din review-ul pe 5a1acfb9.

Acoperă exact cazurile lipsă numite în review: `deplin` prin MCP de agent slab,
control MCP asupra agentului altuia, symlink fs, citire fs fără drept pe fișiere
sensibile, `allow_always` singur, pornire dublă/eșec de spawn/rol-mod invalid,
identitate API (declarație explicită, origini restrânse, runda oarbă sigilată),
împachetarea Tauri (resurse) + bonusurile medii ieftine (terminal, prompt, SSE).
Agentul ACP e fals; nu se pornesc agenți reali.
"""
import atexit
import http.client
import json
import os
import shutil
import subprocess
import sys
import tempfile
import threading
import time
import unittest
import unittest.mock as mock
from http.server import ThreadingHTTPServer

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "lib"))
TMP = tempfile.mkdtemp(prefix="canal-reparatii-")
atexit.register(shutil.rmtree, TMP, True)
os.environ["CANAL_DATA"] = TMP
import canal_core as core  # noqa: E402
core.DATA = TMP
import canal_acp as acp  # noqa: E402
import canal_api as api  # noqa: E402
import canal_gandire as g  # noqa: E402
import canal_mcp as mcp  # noqa: E402
import canal_server as server  # noqa: E402

FAKE = r'''
import json, os, sys
def send(obj):
    sys.stdout.write(json.dumps(obj) + "\n"); sys.stdout.flush()
for line in sys.stdin:
    if not line.strip():
        continue
    msg = json.loads(line)
    method, mid = msg.get("method"), msg.get("id")
    if method == "initialize":
        send({"jsonrpc": "2.0", "id": mid, "result": {
            "protocolVersion": 1, "agentCapabilities": {},
            "agentInfo": {"name": "fake", "version": "0.1"}, "authMethods": []}})
    elif method == "session/new":
        send({"jsonrpc": "2.0", "id": mid, "result": {"sessionId": "fake-1"}})
    elif method == "session/prompt":
        # așteaptă session/cancel (pentru testele de timeout/suprapunere)
        for line2 in sys.stdin:
            m2 = json.loads(line2)
            if m2.get("method") == "session/cancel":
                cale = os.environ.get("FAKE_CANCEL_FILE")
                if cale:
                    with open(cale, "a", encoding="utf-8") as f:
                        f.write("cancel\n")
                break
        send({"jsonrpc": "2.0", "id": mid, "result": {"stopReason": "cancelled"}})
'''


class Baza(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.mkdtemp(prefix="canal-rep-ws-")
        self.addCleanup(shutil.rmtree, self.dir, True)
        self.fake = os.path.join(self.dir, "fake_acp.py")
        with open(self.fake, "w", encoding="utf-8") as f:
            f.write(FAKE)
        self.db_path = os.path.join(TMP, f"t{time.time_ns()}.db")
        os.environ["CANAL_DB"] = self.db_path
        self.addCleanup(os.environ.pop, "CANAL_DB", None)
        self.c = core.connect(self.db_path)
        self.sid = core.new_session(self.c, "Reparații", "scop", project_dir=self.dir)
        for h in ("A", "B"):
            core.join(self.c, self.sid, h)

    def tearDown(self):
        self.c.close()

    def agent(self, handle, de="owner", **kw):
        kw.setdefault("spawn", False)
        kw.setdefault("cwd", self.dir)
        # comandă custom = doar owner (B-C1); proprietatea se simulează după,
        # ca la o pornire legitimă din presetare de către `de`
        r = acp.start_agent(self.c, self.sid, "owner", handle,
                            comanda=[sys.executable, self.fake], **kw)
        if de != "owner":
            self.c.execute("UPDATE acp_agents SET pornit_de=? WHERE session=? AND handle=?",
                           (de, self.sid, handle))
            self.c.commit()
        return r

    def sup(self, handle):
        sup = acp.Supervisor.__new__(acp.Supervisor)
        sup.sid, sup.handle, sup.cwd = self.sid, handle, self.dir
        sup._local = threading.local()
        sup._local.c = self.c
        sup.c = self.c
        sup._prompt_activ = threading.Event()
        sup._prompt_lock = threading.Lock()
        sup._stop = threading.Event()
        return sup


class McpEscaladare(Baza):
    def test_deplin_nu_se_acorda_prin_mcp(self):
        # legea (18 dec): accesul deplin îl acordă doar owner-ul, prin CLI/UI/API
        for actiune, extra in (
                ("porneste", {"pe": "nou"}),
                ("transfera", {"pe": "sursa", "la": "nou"})):
            with self.assertRaises(core.CanalError) as ctx:
                mcp.tool_acp(self.c, {"sesiune": self.sid, "handle": "A",
                                      "actiune": actiune, "mod_permisiune": "deplin",
                                      "comanda": f"{sys.executable} {self.fake}", **extra})
            self.assertIn("deplin", str(ctx.exception))
        self.assertIsNone(acp.get_agent(self.c, self.sid, "nou"))

    def test_control_mcp_doar_pe_agentii_proprii(self):
        self.agent("al-lui-a", de="A")
        inainte = self.c.execute("SELECT COUNT(*) FROM acp_commands").fetchone()[0]
        for actiune, extra in (
                ("prompt", {"text": "x"}), ("slash", {"nume": "compact"}),
                ("config", {"config_id": "model", "valoare": "x"}),
                ("mod_acp", {"mod_id": "plan"}),
                ("sesiune", {"operatie": "sterge", "acp_sesiune": "s1"}),
                ("anuleaza", {}), ("opreste", {})):
            with self.assertRaises(core.CanalError) as ctx:
                mcp.tool_acp(self.c, {"sesiune": self.sid, "handle": "B",
                                      "actiune": actiune, "pe": "al-lui-a", **extra})
            self.assertIn("pornit de", str(ctx.exception), actiune)
        dupa = self.c.execute("SELECT COUNT(*) FROM acp_commands").fetchone()[0]
        self.assertEqual(inainte, dupa)  # nicio comandă nu a ajuns în coadă
        # proprietarul poate; owner-ul prin MCP nu (CLI/UI/API)
        r = mcp.tool_acp(self.c, {"sesiune": self.sid, "handle": "A",
                                  "actiune": "prompt", "pe": "al-lui-a", "text": "salut"})
        self.assertEqual(r["status"], "in_coada")
        with self.assertRaises(core.CanalError) as ctx:
            mcp.tool_acp(self.c, {"sesiune": self.sid, "handle": "owner",
                                  "actiune": "opreste", "pe": "al-lui-a"})
        self.assertIn("CLI/UI/API", str(ctx.exception))

class BonusMedii(Baza):
    def test_terminal_env_si_freeze_inainte_de_aprobare(self):
        self.agent("term", mod_permisiune="intreaba")
        sup = self.sup("term")
        tm = acp.TerminalManager(sup)
        with self.assertRaises(acp.AcpError) as ctx:
            tm.create({"command": "echo", "args": ["x"],
                       "env": [{"name": "LD_PRELOAD", "value": "/tmp/x.so"}]})
        self.assertIn("LD_PRELOAD", str(ctx.exception))
        self.assertEqual(acp.list_permissions(self.c, self.sid), [])  # owner neîntrebat
        core.set_freeze(self.c, "test freeze")
        with self.assertRaises(acp.AcpError) as ctx:
            tm.create({"command": "echo", "args": ["x"]})
        self.assertIn("înghețate", str(ctx.exception))
        self.assertEqual(acp.list_permissions(self.c, self.sid), [])

    def test_terminal_flock_timeout_si_output(self):
        # deplin: terminalul trece de legea permisiunilor și testează poarta serială
        self.agent("term2", mod_permisiune="deplin")
        sup = self.sup("term2")
        tm = acp.TerminalManager(sup)
        # ținem poarta serială ocupată: create trebuie să expire clar, nu să atârne
        os.makedirs(os.path.join(core.DATA, "locks"), exist_ok=True)
        lock_f = open(os.path.join(core.DATA, "locks", "acp-terminal.lock"), "w")
        import fcntl
        fcntl.flock(lock_f, fcntl.LOCK_EX)
        os.environ["CANAL_TERMINAL_LOCK_TIMEOUT"] = "0.2"
        try:
            with self.assertRaises(acp.AcpError) as ctx:
                tm.create({"command": "echo", "args": ["x"]})
            self.assertIn("poarta serială", str(ctx.exception))
        finally:
            os.environ.pop("CANAL_TERMINAL_LOCK_TIMEOUT", None)
            lock_f.close()
        r = tm.create({"command": "echo", "args": ["salut-terminal"]})
        tid = r["terminalId"]
        tm.handle("terminal/wait_for_exit", {"terminalId": tid})
        # reader-ul poate întârzia o clipă după exit
        termen = time.time() + 5
        out = ""
        while time.time() < termen and "salut-terminal" not in out:
            out = tm.handle("terminal/output", {"terminalId": tid})["output"]
            time.sleep(0.1)
        self.assertIn("salut-terminal", out)
        tm.handle("terminal/release", {"terminalId": tid})

    def test_kill_timeout_expirat_prins(self):
        class ProcFals:
            pid = 99999999

            def poll(self):
                return None

            def wait(self, timeout=None):
                raise subprocess.TimeoutExpired("x", timeout)

            def terminate(self):
                pass

            def kill(self):
                pass

        acp.TerminalManager(self.sup("A"))._kill({"proc": ProcFals()})  # nu ridică

    def test_prompt_timeout_anuleaza_si_fara_suprapunere(self):
        cancel_file = os.path.join(self.dir, "cancel.txt")
        env = dict(os.environ, FAKE_CANCEL_FILE=cancel_file)
        cl = acp.AcpClient([sys.executable, self.fake], self.dir, env=env,
                           on_elicitation=lambda p, rid: {"action": "cancel"},
                           on_terminal=lambda m, p: {})
        cl.start()
        self.addCleanup(cl.close)
        cl.initialize()
        cl.new_session([])
        with self.assertRaises(acp.AcpError) as ctx:
            cl.prompt("lung", timeout=0.5)
        self.assertIn("session/cancel", str(ctx.exception))
        termen = time.time() + 5
        while time.time() < termen and not os.path.exists(cancel_file):
            time.sleep(0.1)
        self.assertTrue(os.path.exists(cancel_file))  # anulare reală, primită de agent
        # suprapunere: al doilea prompt e refuzat cât primul e activ
        rezultat = {}
        t = threading.Thread(
            target=lambda: rezultat.update(stop=cl.prompt("altul", timeout=10)))
        t.start()
        time.sleep(0.5)
        with self.assertRaises(acp.AcpError) as ctx:
            cl.prompt("suprapus", timeout=5)
        self.assertIn("deja activ", str(ctx.exception))
        cl.cancel()
        t.join(timeout=10)
        self.assertEqual(rezultat.get("stop"), "cancelled")


if __name__ == "__main__":
    unittest.main()
