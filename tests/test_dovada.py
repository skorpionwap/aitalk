"""V2: dovada rulată de canal și ștampila ei."""
import os
import subprocess
import sys
import tempfile
import unittest
from unittest import mock

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "lib"))
os.environ.pop("CANAL_DB", None)  # moștenit de la poartă sau de la agentul ACP: ar duce testele în baza live

import canal_acp as acp  # noqa: E402
import canal_core as core  # noqa: E402
import canal_mcp as mcp  # noqa: E402
import canal_verificare as ver  # noqa: E402


class TestDovada(unittest.TestCase):
    def setUp(self):
        env = mock.patch.dict(os.environ)
        env.start()
        self.addCleanup(env.stop)
        os.environ.pop("CANAL_DB", None)
        td = tempfile.TemporaryDirectory()
        self.addCleanup(td.cleanup)
        self.proiect = os.path.join(td.name, "proiect")
        os.mkdir(self.proiect)
        os.environ["CANAL_DATA"] = td.name
        date = mock.patch.object(core, "DATA", td.name)
        date.start()
        self.addCleanup(date.stop)
        self.c = core.connect()
        self.addCleanup(self.c.close)
        self.sid = core.new_session(self.c, "Dovada", "scop", project_dir=self.proiect)
        for h in ("autor", "recenzor"):
            core.join(self.c, self.sid, h)
        core.add_task(self.c, self.sid, "autor", "T1", "Export")
        ver.marcheaza(self.c, self.sid, "owner", "T1", "export", "testul trece")
        self._scrie("v1")

    def _scrie(self, text):
        with open(os.path.join(self.proiect, "a.txt"), "w") as f:
            f.write(text)

    def _preda(self, comanda):
        ver.preda_spre_verificare(self.c, self.sid, "autor", "T1", ["a.txt"], comanda)

    def test_exit_0_confirma_iar_fisierul_schimbat_expira(self):
        self._preda("grep -q v1 a.txt")
        r = ver.ruleaza_dovada(self.c, self.sid, "T1")
        self.assertEqual(r["stare"], "confirmat")
        self.assertIsNotNone(r["run_pk"])
        self.assertEqual(ver.stampila(self.c, self.sid, "T1"), "confirmat")
        self._scrie("v2")
        self.assertEqual(ver.stampila(self.c, self.sid, "T1"), "expirat")

    def test_exit_1_infirma(self):
        self._preda("exit 1")
        self.assertEqual(ver.ruleaza_dovada(self.c, self.sid, "T1")["stare"], "infirmat")

    def test_autor_acp_fara_acces_deplin_nu_ruleaza_nimic(self):
        acp.start_agent(self.c, self.sid, "owner", "bot", preset="custom",
                        comanda=[sys.executable, "-c", "pass"], mod_permisiune="intreaba", spawn=False)
        core.add_task(self.c, self.sid, "bot", "T2", "Alta")
        ver.marcheaza(self.c, self.sid, "owner", "T2", "x", "y")
        semn = os.path.join(self.proiect, "rulat")
        ver.preda_spre_verificare(self.c, self.sid, "bot", "T2", ["a.txt"], f"touch {semn}")
        r = ver.ruleaza_dovada(self.c, self.sid, "T2", de="recenzor")
        self.assertEqual((r["stare"], os.path.exists(semn)), ("neverificabil", False))

    def test_recenzorul_ales_are_alt_model_altfel_e_anuntat_owner_ul(self):
        for handle, preset in (("c1", "claude"), ("c2", "claude"), ("x", "custom")):
            core.join(self.c, self.sid, handle)
        acp.ensure_schema(self.c)
        for handle, preset in (("c1", "claude"), ("c2", "claude")):
            self.c.execute("INSERT INTO acp_agents(session,handle,preset,comanda,cwd,pid,status,ts,actualizat) "
                           "VALUES(?,?,?,'[]','',?,'activ','','')", (self.sid, handle, preset, os.getpid()))
        self.assertIsNone(ver.alege_recenzor(self.c, self.sid, "c1"))
        core.add_task(self.c, self.sid, "c1", "T3", "Fără pereche")
        ver.marcheaza(self.c, self.sid, "owner", "T3", "x", "y")
        ver.preda_spre_verificare(self.c, self.sid, "c1", "T3", ["a.txt"], "true")
        self.assertIsNone(ver.trimite_automat(self.c, self.sid, "T3"))
        self.assertEqual(ver.sarcina(self.c, self.sid, "T3")["stare"], "de_verificat")
        self.assertEqual(core.messages(self.c, self.sid)[-1]["catre"], "owner")
        self.c.execute("INSERT INTO acp_agents(session,handle,preset,comanda,cwd,pid,status,ts,actualizat) "
                       "VALUES(?,'x','codex','[]','',?,'activ','','')", (self.sid, os.getpid()))
        self.assertEqual(ver.alege_recenzor(self.c, self.sid, "c1"), "x")

    def test_preda_trezeste_si_dovada_se_ruleaza_din_cli_si_mcp(self):
        env = dict(os.environ, CANAL_DATA=core.DATA, PYTHONDONTWRITEBYTECODE="1")
        for k in ("CANAL_DB", "CANAL_DE", "CANAL_SESIUNE"):
            env.pop(k, None)

        def cli(*args):
            r = subprocess.run([sys.executable, os.path.join(ROOT, "canal"), "tablou", "verificare", *args,
                                "--task", "T1", "--de", "autor", "--sesiune", self.sid],
                               capture_output=True, text=True, env=env, timeout=60)
            self.assertEqual(r.returncode, 0, r.stderr)
            return r.stdout

        cli("preda", "--fisiere", "a.txt", "--comanda", "true")
        anunt = [m for m in core.messages(self.c, self.sid) if "așteaptă verificare" in str(m)]
        self.assertEqual(len(anunt), 1)
        self.assertIn("confirmat", cli("dovada"))
        self.assertEqual(ver.stampila(self.c, self.sid, "T1"), "confirmat")
        r = mcp.TOOL_FUNCS["canal_board"](self.c, {"actiune": "verificare", "sub": "dovada", "task": "T1",
                                                   "handle": "autor", "sesiune": self.sid})
        self.assertEqual(r["stare"], "confirmat")


if __name__ == "__main__":
    unittest.main()
