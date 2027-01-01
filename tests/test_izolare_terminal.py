"""Protecția memoriei și terminalul din aplicație, cu procese reale."""
import base64
import os
import signal
import subprocess
import sys
import tempfile
import time
import unittest
from unittest import mock

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "lib"))
import canal_api as api  # noqa: E402
import canal_core as core  # noqa: E402
import canal_izolare as izolare  # noqa: E402
import canal_terminal as terminal  # noqa: E402

LACOM = "b=bytearray(180*1024*1024); b[::4096]=b'x'*len(b[::4096]); import time; time.sleep(60)"


class Baza(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        for p in (mock.patch.object(core, "DATA", self.tmp.name),
                  mock.patch.dict(os.environ, {"AITALK_FARA_SYSTEMD": "1", "SHELL": "/bin/sh"})):
            p.start()
            self.addCleanup(p.stop)


class Memorie(Baza):
    def test_peste_plafon_cade_cel_mai_lacom_nu_agentul(self):
        # «agentul» (mic) și un «build» (mare), amândoi copii ai acestui proces
        agent = subprocess.Popen([sys.executable, "-c", "import time; time.sleep(60)"])
        build = subprocess.Popen([sys.executable, "-c", LACOM])
        self.addCleanup(lambda: [p.kill() or p.wait() for p in (agent, build)])
        termen = time.time() + 20
        while time.time() < termen and izolare.memorie_proces_mb(build.pid) < 170:
            time.sleep(0.1)
        baza = izolare.memorie_proces_mb(os.getpid())
        total, oprit = izolare.verifica_plafon(os.getpid(), baza + 120, pid_agent=agent.pid)
        self.assertEqual(oprit[0], build.pid)
        self.assertGreater(total, baza + 120)
        self.assertEqual(build.wait(timeout=5), -9)
        self.assertIsNone(agent.poll())
        self.assertIsNone(izolare.verifica_plafon(os.getpid(), baza + 120, pid_agent=agent.pid)[1])

    def test_limita_se_salveaza_si_se_valideaza(self):
        self.assertEqual(izolare.seteaza_limita(2048)["limita_agent_mb"], 2048)
        self.assertEqual(izolare.seteaza_limita(0)["limita_agent_mb"], 0)
        for gresit in (100, -5, "mult", 10 ** 9):
            with self.assertRaises(core.CanalError):
                izolare.seteaza_limita(gresit)

    def test_fara_systemd_comanda_ramane_neschimbata_cu_el_primeste_plafon(self):
        self.assertEqual(izolare.comanda_izolata(["x", "y"], {}), ["x", "y"])
        with mock.patch.object(izolare, "systemd_disponibil", return_value=True), \
                mock.patch.object(izolare, "plafoneaza_slice"):
            cmd = izolare.comanda_izolata(["x", "y"], {}, limita_mb=1000)
        self.assertEqual(cmd[:4], ["systemd-run", "--user", "--scope", "--quiet"])
        self.assertIn("MemoryMax=1200M", cmd)
        self.assertEqual(cmd[-3:], ["--", "x", "y"])

    def test_prioritatea_la_oprire_doar_creste(self):
        p = subprocess.Popen([sys.executable, "-c", "import time; time.sleep(30)"])
        self.addCleanup(lambda: p.kill() or p.wait())
        izolare.prioritate(p.pid, 700)
        izolare.prioritate(p.pid, 100)
        with open(f"/proc/{p.pid}/oom_score_adj") as f:
            self.assertEqual(f.read().strip(), "700")


class Terminal(Baza):
    def setUp(self):
        super().setUp()
        self.c = core.connect(os.path.join(self.tmp.name, "canal.db"))
        self.addCleanup(self.c.close)
        self.proiect = os.path.join(self.tmp.name, "proiect")
        os.mkdir(self.proiect)
        self.sid = core.new_session(self.c, "T", "", project_dir=self.proiect)
        self.addCleanup(terminal.inchide_toate)

    def cere(self, metoda, coada, q=None, **corp):
        return api.handle(self.c, metoda, f"/api/v1/sesiuni/{self.sid}/terminale{coada}", q or {},
                          {"de": "owner", **corp})[1]

    def pana_la(self, tid, text):
        primit, de_la, termen = b"", 0, time.time() + 15
        while time.time() < termen:
            r = self.cere("GET", f"/{tid}", {"de_la": str(de_la), "asteapta": "1"})
            primit += base64.b64decode(r["date"])
            de_la = r["pana_la"]
            if text in primit:
                return primit
        self.fail(f"nu a apărut {text!r} în {primit[-500:]!r}")

    def test_comenzi_folder_marime_si_inchidere(self):
        t = self.cere("POST", "", cols=100, rows=30)
        self.cere("POST", f"/{t['id']}/scrie", date="pwd; echo GATA-$((6*7)); stty size; test -t 0 && echo ESTE-TT$((0))Y\n")
        out = self.pana_la(t["id"], b"ESTE-TT0Y")
        self.assertIn(os.path.realpath(self.proiect).encode(), out)
        self.assertIn(b"GATA-42", out)
        self.assertIn(b"30 100", out)
        self.assertEqual([x["id"] for x in self.cere("GET", "")["terminale"]], [t["id"]])
        # Ctrl+C oprește comanda, nu terminalul
        self.cere("POST", f"/{t['id']}/scrie", date="sleep 30\n")
        time.sleep(0.5)
        self.cere("POST", f"/{t['id']}/scrie", date="\x03")
        self.cere("POST", f"/{t['id']}/scrie", date="echo DUPA-$((1+1))\n")
        self.pana_la(t["id"], b"DUPA-2")
        self.cere("POST", f"/{t['id']}/inchide")
        self.assertEqual(self.cere("GET", "")["terminale"], [])
        with self.assertRaisesRegex(core.CanalError, "nu mai există"):
            self.cere("GET", f"/{t['id']}")

    def test_inchiderea_omoara_si_ce_ruleaza_in_fundal(self):
        t = self.cere("POST", "")
        self.cere("POST", f"/{t['id']}/scrie", date="sleep 61 & echo PID=$!.$((5*5))\n")
        out = self.pana_la(t["id"], b".25")
        import re
        pid = int(re.findall(rb"PID=(\d+)\.", out)[-1])
        self.cere("POST", f"/{t['id']}/inchide")
        termen = time.time() + 5
        while time.time() < termen and os.path.exists(f"/proc/{pid}") and \
                open(f"/proc/{pid}/stat").read().rsplit(")", 1)[1].split()[0] != "Z":
            time.sleep(0.1)
        self.assertFalse(os.path.exists(f"/proc/{pid}") and
                         open(f"/proc/{pid}/stat").read().rsplit(")", 1)[1].split()[0] != "Z")

    def test_terminalele_incheiate_nu_se_aduna(self):
        for _ in range(terminal.MAX_INCHEIATE + 3):
            t = self.cere("POST", "")
            self.cere("POST", f"/{t['id']}/scrie", date="exit\n")
            termen = time.time() + 10
            while time.time() < termen and terminal.ia(self.sid, t["id"]).cod is None:
                time.sleep(0.05)
        self.assertLessEqual(len(self.cere("GET", "")["terminale"]), terminal.MAX_INCHEIATE + 1)

    def test_paznicul_opreste_procesul_lacom_din_terminal(self):
        with mock.patch.object(izolare, "PAZNIC_SEC", 0.3), \
                mock.patch.object(izolare, "limita_agent_mb", return_value=150):
            t = self.cere("POST", "")
            self.cere("POST", f"/{t['id']}/scrie",
                      date=f"{sys.executable} -c \"b=bytearray(300*1024*1024); import time; time.sleep(60)\"; echo VIU-$((2+3))\n")
            out = self.pana_la(t["id"], b"VIU-5")  # shell-ul supraviețuiește
        self.assertIn("am oprit procesul".encode(), out)

    def test_inchiderea_omoara_si_un_demon_desprins(self):
        t = self.cere("POST", "")
        self.cere("POST", f"/{t['id']}/scrie", date="setsid -f sleep 62; echo PLECAT-$((3+4))\n")
        self.pana_la(t["id"], b"PLECAT-7")
        marcaj = f"AITALK_TERMINAL={t['id']}"
        termen = time.time() + 5
        while time.time() < termen and len(izolare.cu_marcaj(marcaj)) < 2:
            time.sleep(0.1)
        ale = izolare.cu_marcaj(marcaj)
        self.assertGreaterEqual(len(ale), 2)
        self.cere("POST", f"/{t['id']}/inchide")
        time.sleep(0.5)
        self.assertEqual(izolare.cu_marcaj(marcaj), [])

    def test_doar_owner_si_doar_unelte_instalate(self):
        with self.assertRaises(core.CanalError):
            api.handle(self.c, "POST", f"/api/v1/sesiuni/{self.sid}/terminale", {}, {"de": "dev"})
        with self.assertRaisesRegex(core.CanalError, "instalate"):
            self.cere("POST", "", client="rm -rf /")



class Margini(unittest.TestCase):
    def test_plafonul_comun_strange_doar_cel_mai_mare(self):
        with mock.patch.object(izolare, "ram_total_mb", return_value=10000):
            self.assertEqual(izolare.limita_totala_mb(4000), 7000)
            self.assertEqual(izolare.limita_comuna(4000, 3000, [2000]), 4000)        # încap toți
            self.assertEqual(izolare.limita_comuna(4000, 3500, [3000, 2000]), 2000)  # cel mai mare cedează
            self.assertEqual(izolare.limita_comuna(4000, 2000, [3500, 3000]), 4000)  # ceilalți nu
            self.assertEqual(izolare.limita_comuna(0, 9000, [9000]), 0)              # fără plafon

    def test_memoria_din_swap_se_numara(self):
        rollup = "Rss: 999999 kB\nPss: 204800 kB\nSwap: 999999 kB\nSwapPss: 102400 kB\n"
        with mock.patch("builtins.open", mock.mock_open(read_data=rollup)):
            self.assertEqual(izolare.memorie_proces_mb(1), 300)

    def test_un_pid_refolosit_nu_e_omorat(self):
        p = subprocess.Popen(["sleep", "30"])
        self.addCleanup(p.wait)
        self.addCleanup(p.kill)
        self.assertFalse(izolare.omoara(p.pid, b"1"))  # alt moment de start = alt proces
        self.assertIsNone(p.poll())
        self.assertTrue(izolare.omoara(p.pid, izolare.pornit_la(p.pid)))
        self.assertEqual(p.wait(timeout=5), -signal.SIGKILL)

if __name__ == "__main__":
    unittest.main()
