"""Închiderea garantată a agenților ACP (brainstorming #3, #93 și #102 pct. 4).

Agent ACP fals (cel din test_acp), bază și CANAL_DATA separate.
"""
import atexit
import os
import shutil
import subprocess
import sys
import tempfile
import time
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "lib"))
sys.path.insert(0, os.path.join(ROOT, "tests"))
from test_acp import FAKE_AGENT  # noqa: E402
import canal_core as core  # noqa: E402
import canal_acp as acp  # noqa: E402
import canal_api as api  # noqa: E402

TMP = tempfile.mkdtemp(prefix="canal-inchidere-")
atexit.register(shutil.rmtree, TMP, True)


class Baza(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.mkdtemp(dir=TMP)
        vechi = (core.DATA, os.environ.get("CANAL_DATA"), os.environ.get("CANAL_DB"))
        self.addCleanup(self._restaureaza, vechi)
        core.DATA = os.environ["CANAL_DATA"] = self.dir
        self.db = os.environ["CANAL_DB"] = os.path.join(self.dir, "canal.db")
        self.fake = os.path.join(self.dir, "fake_acp.py")
        with open(self.fake, "w", encoding="utf-8") as f:
            f.write(FAKE_AGENT)
        self.c = core.connect(self.db)
        self.addCleanup(self.c.close)
        self.sid = core.new_session(self.c, "Inchidere", "scop", project_dir=self.dir)

    @staticmethod
    def _restaureaza(vechi):
        core.DATA = vechi[0]
        for cheie, val in (("CANAL_DATA", vechi[1]), ("CANAL_DB", vechi[2])):
            if val is None:
                os.environ.pop(cheie, None)
            else:
                os.environ[cheie] = val

    def porneste(self, handle="fals", sid=None):
        sid = sid or self.sid
        acp.start_agent(self.c, sid, "owner", handle, comanda=f"{sys.executable} {self.fake}")
        self.addCleanup(self._omoara, sid, handle)
        self.asteapta(lambda: (a := acp.get_agent(self.c, sid, handle))["status"] == "activ"
                      and not a["tur_de"], "agentul nu a ajuns liber")
        return acp.get_agent(self.c, sid, handle)["pid"]

    def _omoara(self, sid, handle):
        r = self.c.execute("SELECT pid FROM acp_agents WHERE session=? AND handle=?", (sid, handle)).fetchone()
        if r and r["pid"] and acp.proces_viu(r["pid"]):
            os.killpg(r["pid"], 9)

    def asteapta(self, conditie, mesaj, secunde=15):
        termen = time.time() + secunde
        while time.time() < termen:
            if conditie():
                return
            time.sleep(0.1)
        self.fail(mesaj)

    def rulare_in_curs(self, handle="fals"):
        core.run_start(self.c, self.sid, handle, "build", "make", pid=os.getpid(), ppid=os.getppid())

    def inchisa(self):
        return bool(core.get_session(self.c, self.sid)["closed_at"])

    def cerere(self, cale, **corp):
        return api.handle(self.c, "POST", cale, {}, {"de": "owner", **corp})

    def cli(self, *args):
        env = {k: v for k, v in os.environ.items() if k != "CANAL_SESIUNE"}
        return subprocess.run([sys.executable, os.path.join(ROOT, "canal"), *args],
                              env=env, capture_output=True, text=True, timeout=60)


class Inchidere(Baza):
    def test_inchiderea_sesiunii_opreste_agentii(self):
        pid = self.porneste()
        cod, r = self.cerere(f"/api/v1/sesiuni/{self.sid}/inchide")
        self.assertEqual(cod, 200)
        self.assertEqual(r["agenti_opriti"], [f"{self.sid}/fals"])
        self.assertTrue(self.inchisa())
        self.assertFalse(acp.proces_viu(pid))

    def test_actualizare_closed_opreste_agentii(self):
        pid = self.porneste()
        self.cerere(f"/api/v1/sesiuni/{self.sid}/actualizeaza", closed=True)
        self.assertFalse(acp.proces_viu(pid))

    def test_redeschiderea_nu_atinge_agentii(self):
        pid = self.porneste()
        self.cerere(f"/api/v1/sesiuni/{self.sid}/inchide", redeschide=True)
        self.assertTrue(acp.proces_viu(pid))

    def test_agent_cu_rulare_in_curs_blocheaza_fara_fortare(self):
        pid = self.porneste()
        self.rulare_in_curs()
        with self.assertRaisesRegex(core.CanalError, "fals.*rulare"):
            self.cerere(f"/api/v1/sesiuni/{self.sid}/inchide")
        self.assertFalse(self.inchisa())
        self.assertTrue(acp.proces_viu(pid))
        self.cerere(f"/api/v1/sesiuni/{self.sid}/inchide", forteaza=True)
        self.assertTrue(self.inchisa())
        self.assertFalse(acp.proces_viu(pid))

    def test_stergerea_cere_fortare_la_agent_ocupat(self):
        pid = self.porneste()
        self.rulare_in_curs()
        with self.assertRaises(core.CanalError):
            self.cerere(f"/api/v1/sesiuni/{self.sid}/sterge")
        core.get_session(self.c, self.sid)
        self.cerere(f"/api/v1/sesiuni/{self.sid}/sterge", forteaza=True)
        self.assertFalse(acp.proces_viu(pid))

    def test_inchidere_globala_cuprinde_toate_sesiunile(self):
        alta = core.new_session(self.c, "Alta", "scop", project_dir=self.dir)
        pids = [self.porneste(), self.porneste("doi", sid=alta)]
        self.assertEqual(len(acp.inchide_agenti(self.c)), 2)
        self.assertFalse(any(acp.proces_viu(p) for p in pids))

    def test_cli_inchide_opreste_agentii(self):
        pid = self.porneste()
        r = self.cli("sesiune", "inchide", self.sid)
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertFalse(acp.proces_viu(pid))


class Pauza(Baza):
    def test_canal_intra_din_cli_nu_reactiveaza_dezactivat(self):
        core.join(self.c, self.sid, "extern")
        core.set_participant_status(self.c, self.sid, "extern", "eliminat")
        r = self.cli("intra", "--sesiune", self.sid, "--de", "extern")
        self.assertNotEqual(r.returncode, 0)
        self.assertIn("owner", r.stderr)
        status = self.c.execute("SELECT status FROM participants WHERE session=? AND handle='extern'",
                                (self.sid,)).fetchone()["status"]
        self.assertEqual(status, "eliminat")


class LaIesireaDinAplicatie(Baza):
    """Închiderea ferestrei: cei liberi se opresc, cei ocupați rămân (fără eroare)."""

    def test_doar_libere(self):
        liber = self.porneste("liber")
        ocupat = self.porneste("ocupat")
        self.rulare_in_curs("ocupat")
        self.assertEqual(acp.inchide_agenti(self.c, doar_libere=True), [f"{self.sid}/liber"])
        self.assertFalse(acp.proces_viu(liber))
        self.assertTrue(acp.proces_viu(ocupat))


if __name__ == "__main__":
    unittest.main()
