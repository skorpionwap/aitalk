"""Lot 12: repornire la cerere, sarcini importante, paza lasă cititul."""
import os
import sys
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "lib"))
import canal_acp as acp  # noqa: E402
import canal_core as core  # noqa: E402

from test_livrare import Baza  # noqa: E402


class Important(Baza):
    def setUp(self):
        super().setUp()
        for h in ("A", "B"):
            core.join(self.c, self.sid, h)
        core.add_task(self.c, self.sid, "A", "t1", "treabă mare")

    def gata(self, de="A"):
        core.set_state(self.c, self.sid, de, "t1", "facut", "am verificat")

    def recenzie(self, de, verdict="ok"):
        core.add_review(self.c, self.sid, de, "A", verdict, "citit", task="t1")

    def test_gata_doar_dupa_verificarea_altuia(self):
        core.set_important(self.c, self.sid, "owner", "t1")
        with self.assertRaises(core.CanalError):
            self.gata()
        self.recenzie("A")
        self.recenzie("B", "de_corectat")
        with self.assertRaises(core.CanalError):
            self.gata()
        self.recenzie("B")
        self.gata()

    def test_verificarea_veche_nu_mai_tine_dupa_alta_lucrare(self):
        core.set_important(self.c, self.sid, "A", "t1")
        self.recenzie("B")
        core.set_state(self.c, self.sid, "A", "t1", "in_lucru")
        with self.assertRaises(core.CanalError):
            self.gata()

    def test_cine_pune_si_cine_scoate_marca(self):
        with self.assertRaises(core.CanalError):
            core.set_important(self.c, self.sid, "B", "t1")
        core.set_important(self.c, self.sid, "A", "t1")
        with self.assertRaises(core.CanalError):
            core.set_important(self.c, self.sid, "A", "t1", False)
        core.set_important(self.c, self.sid, "owner", "t1", False)
        self.gata()


class Citire(unittest.TestCase):
    def test_trec_doar_comenzile_care_citesc(self):
        for ok in ("cat a.py", "grep -n 'x|y' a.py | head -3", "cd /tmp && git status --short",
                   "git -C /tmp log --oneline 2>&1 | tail -2", "ls a; wc -l b.py", "rg foo src 2>/dev/null"):
            self.assertTrue(core.doar_citeste(ok), ok)
        for rau in ("rm a.py", "cat a > b", "cat a\nrm b", "ls && sed -i s/a/b/ f", "echo $(rm a)",
                    "git checkout a.py", "git -c alias.log=!rm log", "git diff --output=a", "find . -delete",
                    "FOO=1 cat a", "cat a & rm b", "grep x a | tee b", "rg --pre ./x foo", "", "python3 x.py"):
            self.assertFalse(core.doar_citeste(rau), rau)


class Repornire(Baza):
    def test_owner_reporneste_cu_aceleasi_alegeri_si_contextul_canalului(self):
        acp.start_agent(self.c, self.sid, "owner", "w", preset="custom", comanda="true", rol="lucrător",
                        sarcina="fă X", spawn=False, trezire="chemat")
        acp.ensure_schema(self.c)
        self.c.execute("UPDATE acp_agents SET status='oprit', pid=NULL WHERE handle='w'")
        core.reserve(self.c, self.sid, "w", ["x.py"], "edit")
        with self.assertRaises(core.CanalError):
            acp.restart_agent(self.c, self.sid, "w", "w", spawn=False)
        for _ in range(2):
            acp.restart_agent(self.c, self.sid, "owner", "w", spawn=False)
            a = acp.get_agent(self.c, self.sid, "w")
            self.c.execute("UPDATE acp_agents SET status='oprit' WHERE handle='w'")
            rol = next(p["role"] for p in core.participants(self.c, self.sid) if p["handle"] == "w")
            self.assertEqual((a["trezire"], rol, a["sarcina"].count("fă X"),
                              a["sarcina"].count("### Reluare")), ("chemat", "lucrător", 1, 1))
            self.assertIn("x.py", a["sarcina"])


if __name__ == "__main__":
    unittest.main()
