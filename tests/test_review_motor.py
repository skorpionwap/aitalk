"""Review pe motorul ACP: oprirea unui agent blocat, procesele copil, sesiunea închisă.
Supervizor real, agent fals (subproces Python); nu pornesc agenți adevărați."""
import atexit
import os
import shutil
import signal
import sys
import tempfile
import time
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "lib"))
TMP = tempfile.mkdtemp(prefix="canal-motor-")
atexit.register(shutil.rmtree, TMP, True)
os.environ.setdefault("CANAL_DATA", TMP)
import canal_core as core  # noqa: E402
import canal_acp as acp  # noqa: E402
import canal_izolare as izolare  # noqa: E402

FALS = r'''
import json, subprocess, sys
MOD = sys.argv[1]
def send(o): sys.stdout.write(json.dumps(o) + "\n"); sys.stdout.flush()
for line in sys.stdin:
    m = json.loads(line); meth = m.get("method"); i = m.get("id")
    if meth == "initialize":
        send({"jsonrpc": "2.0", "id": i, "result": {"protocolVersion": 1, "authMethods": [],
              "agentCapabilities": {"sessionCapabilities": {"close": {}}}}})
    elif meth == "session/new":
        send({"jsonrpc": "2.0", "id": i, "result": {"sessionId": "s1"}})
    elif meth == "session/close":
        send({"jsonrpc": "2.0", "id": i, "result": {}})
    elif meth == "session/prompt":
        if MOD == "copil":
            p = subprocess.Popen(["sleep", "120"], stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                                 stderr=subprocess.DEVNULL)
            open("copil.pid", "w").write(str(p.pid))
        if "BLOCHEAZA" in m["params"]["prompt"][0]["text"]:
            continue  # ignoră și session/cancel
        send({"jsonrpc": "2.0", "id": i, "result": {"stopReason": "end_turn"}})
'''


class Motor(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp(dir=TMP)
        self.fals = os.path.join(self.tmp, "fals.py")
        with open(self.fals, "w", encoding="utf-8") as f:
            f.write(FALS)
        self.vechi = (core.DATA, dict(os.environ))
        os.environ.update(CANAL_DATA=self.tmp, CANAL_DB=os.path.join(self.tmp, "canal.db"),
                          AITALK_FARA_SYSTEMD="1", CANAL_ACP_GRUPARE_SEC="0", CANAL_ACP_STOP_GRATIE_SEC="1")
        core.DATA = self.tmp
        self.c = core.connect()
        acp.ensure_schema(self.c)
        self.sid = core.new_session(self.c, "m", "s", project_dir=self.tmp)
        core.join(self.c, self.sid, "A")

    def tearDown(self):
        a = self.agent()
        if a and a["pid"] and acp.proces_viu(a["pid"], "A"):  # doar ce am pornit eu
            for pid in [*izolare.descendenti(a["pid"]), a["pid"]]:
                try:
                    os.kill(pid, signal.SIGKILL)
                except OSError:
                    pass
        self.c.close()
        core.DATA = self.vechi[0]
        os.environ.clear()
        os.environ.update(self.vechi[1])

    def agent(self):
        return self.c.execute("SELECT status, tur_de, pid FROM acp_agents WHERE session=? AND handle='A'",
                              (self.sid,)).fetchone()

    def asteapta(self, f, secunde=30):
        capat = time.time() + secunde
        while time.time() < capat:
            if f():
                return True
            time.sleep(0.2)
        self.fail("condiția nu s-a îndeplinit la timp")

    def porneste(self, mod):
        acp.start_agent(self.c, self.sid, "owner", "A", comanda=[sys.executable, self.fals, mod], cwd=self.tmp)
        self.asteapta(lambda: self.agent()["status"] == "activ" and not self.agent()["tur_de"] and self.c.execute(
            "SELECT 1 FROM acp_events WHERE session=? AND tip='prompt_gata'", (self.sid,)).fetchone())

    def test_opreste_inchide_si_un_agent_care_ignora_anularea(self):
        self.porneste("blocat")
        core.post(self.c, self.sid, "owner", "BLOCHEAZA @A")
        self.asteapta(lambda: self.agent()["tur_de"])
        r = acp.opreste_confirmat(self.c, self.sid, "owner", "A", asteapta=20)
        self.assertTrue(r["proces_mort"], r)
        self.assertEqual(self.agent()["status"], "oprit")

    def test_oprirea_nu_lasa_procese_copil(self):
        self.porneste("copil")
        with open(os.path.join(self.tmp, "copil.pid"), encoding="utf-8") as f:
            copil = int(f.read())
        self.assertTrue(acp.opreste_confirmat(self.c, self.sid, "owner", "A", asteapta=20)["proces_mort"])
        self.asteapta(lambda: not acp.proces_viu(copil), 10)

    def test_dupa_inchiderea_sesiunii_mesajele_asteapta(self):
        self.porneste("normal")
        acp.session_op_agent(self.c, self.sid, "owner", "A", "inchide", asteapta=10)
        core.post(self.c, self.sid, "owner", "salut @A")
        time.sleep(2)
        stari = [r["status"] for r in self.c.execute(
            "SELECT status FROM message_deliveries WHERE session=? AND handle='A'", (self.sid,))]
        self.assertEqual(stari, ["in_asteptare"])


if __name__ == "__main__":
    unittest.main()
