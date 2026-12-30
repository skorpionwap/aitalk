"""V1: sarcină «cu verificare» — contract, preluare, predare spre verificare, verdict."""
import os
import subprocess
import sys
import tempfile
import unittest
from unittest import mock

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "lib"))
os.environ.pop("CANAL_DB", None)  # moștenit de la poartă sau de la agentul ACP: ar duce testele în baza live

import canal_core as core  # noqa: E402
import canal_verificare as ver  # noqa: E402


class TestVerificare(unittest.TestCase):
    def setUp(self):
        env = mock.patch.dict(os.environ)
        env.start()
        self.addCleanup(env.stop)
        os.environ.pop("CANAL_DB", None)
        td = tempfile.TemporaryDirectory()
        self.addCleanup(td.cleanup)
        date = mock.patch.object(core, "DATA", td.name)
        date.start()
        self.addCleanup(date.stop)
        self.c = core.connect()
        self.addCleanup(self.c.close)
        self.sid = core.new_session(self.c, "Verificare", "scop")
        for handle in ("autor", "recenzor"):
            core.join(self.c, self.sid, handle)
        core.add_task(self.c, self.sid, "autor", "T1", "Export")

    def _stare(self):
        return ver.sarcina(self.c, self.sid, "T1")["stare"]

    def _preda(self, **schimbari):
        args = {"fisiere": ["lib/a.py"], "comanda": "python3 -m unittest"}
        args.update(schimbari)
        ver.preda_spre_verificare(self.c, self.sid, "autor", "T1", **args)

    def _marcheaza(self):
        ver.marcheaza(self.c, self.sid, "owner", "T1", "export CSV", "testul de export trece")

    def test_contractul_cere_livrabil_si_dovada(self):
        for livrabil, dovada in (("", "x"), ("x", "  ")):
            with self.assertRaises(core.CanalError):
                ver.marcheaza(self.c, self.sid, "owner", "T1", livrabil, dovada)
        self.assertIsNone(ver.contract(self.c, self.sid, "T1"))

    def test_preluarea_apare_in_contract(self):
        self._marcheaza()
        ver.preluare(self.c, self.sid, "autor", "T1")
        k = ver.contract(self.c, self.sid, "T1")
        self.assertEqual((k["livrabil"], k["dovada_ceruta"], k["preluat_de"]),
                         ("export CSV", "testul de export trece", "autor"))

    def test_doar_titularul_preia_contractul(self):
        self._marcheaza()
        with self.assertRaises(core.CanalError):
            ver.preluare(self.c, self.sid, "recenzor", "T1")
        self.assertIsNone(ver.contract(self.c, self.sid, "T1")["preluat_de"])

    def test_contractul_nu_se_rescrie_in_timpul_verificarii(self):
        self._marcheaza()
        self._preda()
        with self.assertRaises(core.CanalError):
            self._marcheaza()
        self.assertEqual(ver.contract(self.c, self.sid, "T1")["fisiere"], ["lib/a.py"])

    def test_predarea_fara_fisiere_sau_comanda_e_refuzata(self):
        self._marcheaza()
        for schimbari in ({"fisiere": []}, {"fisiere": ["  "]}, {"comanda": " "}):
            with self.assertRaises(core.CanalError):
                self._preda(**schimbari)
        self.assertEqual(self._stare(), "preluata")

    def test_predarea_trece_in_de_verificat(self):
        self._marcheaza()
        self._preda()
        self.assertEqual(self._stare(), "de_verificat")
        self.assertEqual(ver.contract(self.c, self.sid, "T1")["fisiere"], ["lib/a.py"])

    def test_sarcina_nemarcata_nu_se_preda_si_trece_direct_in_facut(self):
        with self.assertRaises(core.CanalError):
            self._preda()
        core.set_state(self.c, self.sid, "autor", "T1", "facut", text="verificat")
        self.assertEqual(self._stare(), "facut")

    def test_autorul_nu_poate_fi_recenzor(self):
        self._marcheaza()
        self._preda()
        with self.assertRaises(core.CanalError):
            ver.verdict(self.c, self.sid, "autor", "T1", "ok", "e bine")
        self.assertEqual(self._stare(), "de_verificat")

    def test_verdictul_ok_incheie_iar_de_corectat_intoarce(self):
        self._marcheaza()
        self._preda()
        ver.verdict(self.c, self.sid, "recenzor", "T1", "de_corectat", "lipsește antetul")
        self.assertEqual(self._stare(), "in_lucru")
        self._preda()
        ver.verdict(self.c, self.sid, "recenzor", "T1", "ok", "rulat: trece")
        self.assertEqual(self._stare(), "facut")


class V4CabluVerificare(unittest.TestCase):
    """V4: CLI (`canal tablou verificare …`) și MCP (`canal_board` actiune=verificare)
    pe exact contractul lui V1; drumul complet marcheaza → preluare → preda → verdict."""
    def setUp(self):
        env = mock.patch.dict(os.environ)
        env.start()
        self.addCleanup(env.stop)
        os.environ.pop("CANAL_DB", None)
        td = tempfile.TemporaryDirectory()
        self.addCleanup(td.cleanup)
        self.tmp = td.name
        os.environ["CANAL_DATA"] = self.tmp  # aceeași bază pentru procesul de test și subprocessul CLI
        date = mock.patch.object(core, "DATA", self.tmp)
        date.start()
        self.addCleanup(date.stop)
        self.c = core.connect()
        self.addCleanup(self.c.close)
        self.sid = core.new_session(self.c, "V4 cablu", "CLI+MCP pentru verificare")
        for handle in ("autor", "recenzor"):
            core.join(self.c, self.sid, handle)
        core.add_task(self.c, self.sid, "autor", "T1", "Export", pista="autor")

    def tearDown(self):
        self.c.close()

    def _stare(self, task):
        tasks, _ = core.derive(core.board_events(self.c, self.sid))
        return [t["stare"] for t in tasks if t["task"] == task][0]

    def _mcp(self, **args):
        import canal_mcp
        args.setdefault("handle", "autor")
        args["sesiune"] = self.sid
        return canal_mcp.tool_board(self.c, args)

    def _cli(self, *args, de="autor"):
        env = dict(os.environ, CANAL_DATA=self.tmp)
        return subprocess.run([sys.executable, os.path.join(ROOT, "canal"), "tablou",
                               "verificare", *args, "--sesiune", self.sid, "--de", de],
                              capture_output=True, text=True, env=env, cwd=ROOT, timeout=60)

    def test_mcp_drum_complet(self):
        self._mcp(actiune="verificare", sub="marcheaza", task="T1",
                  livrabil="exportul", dovada_ceruta="testul trece")
        self._mcp(actiune="verificare", sub="preluare", task="T1")
        self._mcp(actiune="verificare", sub="preda", task="T1",
                  fisiere=["export.csv"], comanda="python3 -m unittest test_export")
        self.assertEqual(self._stare("T1"), "de_verificat")
        with self.assertRaises(core.CanalError):  # autorul nu-și dă verdictul singur
            self._mcp(actiune="verificare", sub="verdict", task="T1", verdict="ok", text="auto")
        self._mcp(handle="recenzor", actiune="verificare", sub="verdict",
                  task="T1", verdict="ok", text="am rulat comanda, trece")
        self.assertEqual(self._stare("T1"), "facut")

    def test_cli_drum_complet(self):
        r1 = self._cli("marcheaza", "--task", "T1", "--livrabil", "exportul", "--dovada-ceruta", "testul")
        self.assertEqual(r1.returncode, 0, r1.stderr + r1.stdout)
        r2 = self._cli("preluare", "--task", "T1")
        self.assertEqual(r2.returncode, 0, r2.stderr + r2.stdout)
        r3 = self._cli("preda", "--task", "T1", "--fisiere", "export.csv,note.md",
                       "--comanda", "python3 -m unittest test_export")
        self.assertEqual(r3.returncode, 0, r3.stderr + r3.stdout)
        self.assertEqual(self._stare("T1"), "de_verificat")
        r4 = self._cli("verdict", "--task", "T1", "--verdict", "ok",
                       "--text", "am rulat comanda, trece", de="recenzor")
        self.assertEqual(r4.returncode, 0, r4.stderr + r4.stdout)
        self.assertEqual(self._stare("T1"), "facut")

    def test_schema_si_descriere_canal_board(self):
        import canal_mcp
        t = next(x for x in canal_mcp.TOOLS if x["name"] == "canal_board")
        self.assertIn("verificare", t["inputSchema"]["properties"]["actiune"]["enum"])
        self.assertIn("verificare", t["description"])
        self.assertIn("sub", t["inputSchema"]["properties"])


if __name__ == "__main__":
    unittest.main()
