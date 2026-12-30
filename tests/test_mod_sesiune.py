"""P7: modurile de sesiune liber | doi_ochi | audit | decizie."""
import os
import subprocess
import sys
import tempfile
import unittest
from unittest import mock

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "lib"))
os.environ.pop("CANAL_DB", None)

import canal_core as core  # noqa: E402
import canal_gandire as g  # noqa: E402
import canal_verificare as ver  # noqa: E402


class Baza(unittest.TestCase):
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
        self.sid = core.new_session(self.c, "Moduri", "scop")
        for h in ("a", "b"):
            core.join(self.c, self.sid, h)


class TestModSesiune(Baza):
    def test_implicit_liber_si_doar_owner_il_schimba(self):
        self.assertEqual(g.mod_sesiune(self.c, self.sid), "liber")
        for de, mod in (("a", "audit"), ("owner", "altceva")):
            with self.assertRaises(core.CanalError):
                g.set_mod_sesiune(self.c, self.sid, de, mod)

    def test_doi_ochi_cere_verificare_doar_sarcinilor_noi(self):
        core.add_task(self.c, self.sid, "a", "veche", "Veche")
        g.set_mod_sesiune(self.c, self.sid, "owner", "doi_ochi")
        core.add_task(self.c, self.sid, "a", "noua", "Nouă")
        self.assertIsNone(ver.contract(self.c, self.sid, "veche"))
        self.assertEqual(ver.contract(self.c, self.sid, "noua")["livrabil"], "Nouă")
        with self.assertRaises(core.CanalError):
            core.set_state(self.c, self.sid, "a", "noua", "facut", text="gata")

    def test_audit_pune_faza_analiza(self):
        g.set_mod_sesiune(self.c, self.sid, "owner", "audit")
        self.assertEqual(core.get_session(self.c, self.sid)["phase"], "analiza")

    def test_decizie_anunta_si_refuza_avansarea_fara_propuneri(self):
        g.set_mod_sesiune(self.c, self.sid, "owner", "decizie")
        self.assertIn("propuner", core.messages(self.c, self.sid)[-1]["text"])
        bid = g.open_brainstorm(self.c, self.sid, "owner", "Alegere", problema="care?")
        bid = bid["id"] if isinstance(bid, dict) else bid
        faza = lambda: self.c.execute("SELECT faza FROM brainstorms WHERE id=?", (bid,)).fetchone()[0]
        if faza() == "incadrare":
            g.set_brainstorm_phase(self.c, bid, "owner", "generare")
        with self.assertRaises(core.CanalError):
            g.set_brainstorm_phase(self.c, bid, "owner", "cartografiere")


class TestModCli(Baza):
    def _cli(self, *args):
        env = dict(os.environ, CANAL_DATA=core.DATA, PYTHONDONTWRITEBYTECODE="1")
        for k in ("CANAL_DB", "CANAL_DE", "CANAL_SESIUNE"):
            env.pop(k, None)
        return subprocess.run([sys.executable, os.path.join(ROOT, "canal"), "sesiune", "mod", self.sid, *args],
                              capture_output=True, text=True, env=env, timeout=30)

    def test_owner_schimba_modul_iar_un_agent_nu(self):
        self.assertEqual(self._cli().stdout.strip(), "liber")
        self.assertNotEqual(self._cli("--pe", "audit", "--de", "a").returncode, 0)
        r = self._cli("--pe", "doi_ochi", "--de", "owner")
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertEqual(g.mod_sesiune(self.c, self.sid), "doi_ochi")


if __name__ == "__main__":
    unittest.main()
