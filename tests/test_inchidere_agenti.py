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
        # «activ, fără tur» apare și în clipa dinaintea invitației: liber = primul tur chiar s-a încheiat
        self.asteapta(lambda: (a := acp.get_agent(self.c, sid, handle))["status"] == "activ" and not a["tur_de"]
                      and self.c.execute("SELECT 1 FROM acp_events WHERE session=? AND handle=? AND tip='prompt_gata'",
                                         (sid, handle)).fetchone(), "agentul nu a ajuns liber")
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


class OprireSiStergere(Baza):
    """«Oprit» e un fapt verificat pe PID; «Șterge agentul» îl scoate de peste tot, dar păstrează istoricul sesiunii."""

    def ac(self, handle, actiune, **corp):
        return self.cerere(f"/api/v1/sesiuni/{self.sid}/acp/agenti/{handle}/{actiune}", **corp)

    def test_oprirea_confirmata_asteapta_moartea_procesului(self):
        pid = self.porneste()
        cod, r = self.ac("fals", "opreste", confirmat=True)
        self.assertEqual(cod, 200)
        self.assertEqual((r["pid"], r["proces_mort"]), (pid, True))
        self.assertFalse(acp.proces_viu(pid))

    def test_oprirea_confirmata_a_unui_agent_deja_mort(self):
        pid = self.porneste()
        self.ac("fals", "opreste", confirmat=True)
        cod, r = self.ac("fals", "opreste", confirmat=True)
        self.assertTrue(r["proces_mort"])

    def test_stergerea_opreste_si_curata_agentul_peste_tot(self):
        pid = self.porneste()
        mesaje = self.c.execute("SELECT COUNT(*) FROM messages WHERE session=?", (self.sid,)).fetchone()[0]
        self.c.execute("INSERT INTO acp_usage(session,handle,used,size,ts) VALUES(?,?,?,?,?)",
                       (self.sid, "fals", 10, 100, core.now()))
        cod, r = self.ac("fals", "sterge")
        self.assertEqual((cod, r["sters"]), (200, "fals"))
        self.assertFalse(acp.proces_viu(pid))
        for t in ("acp_agents", "acp_events", "acp_commands", "acp_agent_sessions", "acp_tool_calls", "acp_terminals"):
            self.assertEqual(self.c.execute(f"SELECT COUNT(*) FROM {t} WHERE session=? AND handle='fals'", (self.sid,)).fetchone()[0], 0, t)
        self.assertIsNone(self.c.execute("SELECT 1 FROM participants WHERE session=? AND handle='fals'", (self.sid,)).fetchone())
        self.assertIsNone(acp.get_agent(self.c, self.sid, "fals"))
        # istoricul sesiunii rămâne: mesajele (plus cel de sistem despre eliminare) și consumul
        self.assertGreaterEqual(self.c.execute("SELECT COUNT(*) FROM messages WHERE session=?", (self.sid,)).fetchone()[0], mesaje)
        self.assertEqual(self.c.execute("SELECT COUNT(*) FROM acp_usage WHERE session=? AND handle='fals'", (self.sid,)).fetchone()[0], 1)

    def test_agent_ocupat_cere_fortare_si_nu_se_atinge(self):
        pid = self.porneste()
        self.rulare_in_curs()
        with self.assertRaisesRegex(core.CanalError, "ocupat"):
            self.ac("fals", "sterge")
        self.assertTrue(acp.proces_viu(pid))
        self.assertIsNotNone(acp.get_agent(self.c, self.sid, "fals"))
        cod, r = self.ac("fals", "sterge", forteaza=True)
        self.assertEqual(cod, 200)
        self.assertFalse(acp.proces_viu(pid))

    # ── supervizor mort, dar copii rămași vii (terminalele au sesiune proprie: nu mor cu supervizorul) ──
    def _agent_mort_cu_terminal_viu(self, handle="orfan", comanda=None):
        acp.start_agent(self.c, self.sid, "owner", handle, comanda=f"{sys.executable} {self.fake}", spawn=False)
        self.c.execute("UPDATE acp_agents SET pid=?, status='activ' WHERE session=? AND handle=?", (2 ** 22 + 11, self.sid, handle))
        proc = subprocess.Popen(["sleep", "300"], start_new_session=True)
        self.addCleanup(lambda: (proc.poll() is None) and (os.killpg(proc.pid, 9), proc.wait()))
        self.c.execute("INSERT INTO acp_terminals(session,handle,terminal_id,comanda,pid,status,ts,actualizat) VALUES(?,?,?,?,?,?,?,?)",
                       (self.sid, handle, "t1", comanda or "sleep", proc.pid, "ruleaza", core.now(), core.now()))
        return proc

    def test_supervizor_mort_cu_terminal_viu_nu_se_sterge_fara_fortare(self):
        proc = self._agent_mort_cu_terminal_viu()
        with self.assertRaisesRegex(core.CanalError, "ocupat.*terminal"):
            self.ac("orfan", "sterge")
        self.assertIsNone(proc.poll(), "terminalul nu trebuie atins")
        self.assertIsNotNone(acp.get_agent(self.c, self.sid, "orfan"))

    def test_cu_fortare_opreste_terminalul_orfan_si_raporteaza(self):
        proc = self._agent_mort_cu_terminal_viu()
        cod, r = self.ac("orfan", "sterge", forteaza=True)
        self.assertEqual(cod, 200)
        self.assertEqual([x["pid"] for x in r["procese_oprite"]], [proc.pid])
        proc.wait(timeout=10)
        self.assertIsNone(acp.get_agent(self.c, self.sid, "orfan"))

    def test_terminal_cu_pid_reutilizat_de_alt_program_nu_se_omoara(self):
        # rândul spune «cat», procesul viu e «sleep»: pid-ul a fost refolosit de altceva
        proc = self._agent_mort_cu_terminal_viu(comanda="cat")
        cod, r = self.ac("orfan", "sterge")  # nu e ocupat: nimic nu mai e al agentului
        self.assertEqual((cod, r["procese_oprite"]), (200, []))
        self.assertIsNone(proc.poll(), "un proces străin nu se omoară")

    def test_terminal_mort_pe_rand_nu_blocheaza_stergerea(self):
        proc = self._agent_mort_cu_terminal_viu()
        os.killpg(proc.pid, 9)
        proc.wait()
        cod, r = self.ac("orfan", "sterge")
        self.assertEqual(cod, 200)

    def test_refuzul_ocupat_poarta_cod_pentru_interfata(self):
        self.porneste()
        self.rulare_in_curs()
        try:
            self.ac("fals", "sterge")
        except core.CanalError as e:
            self.assertEqual(e.cod, "ocupat")
        else:
            self.fail("trebuia refuzat")

    def test_numai_owner_sterge(self):
        self.porneste()
        with self.assertRaisesRegex(core.CanalError, "owner"):
            api.handle(self.c, "POST", f"/api/v1/sesiuni/{self.sid}/acp/agenti/fals/sterge", {}, {"de": "fals"})
        self.assertIsNotNone(acp.get_agent(self.c, self.sid, "fals"))

    def test_agent_inexistent(self):
        with self.assertRaisesRegex(core.CanalError, "nu există"):
            self.ac("nimeni", "sterge")


if __name__ == "__main__":
    unittest.main()
