"""Reparațiile din review-ul pe date, comenzi și MCP."""
import os
import subprocess
import sys
import tempfile
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "lib"))
import canal_core as core  # noqa: E402
import canal_intrebari as ib  # noqa: E402
import canal_intrebari_owner as io  # noqa: E402


class Comenzi(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.env = {k: v for k, v in os.environ.items() if not k.startswith("CANAL_")}
        self.env.update(CANAL_DATA=self.tmp.name, HOME=self.tmp.name, XDG_DATA_HOME=self.tmp.name)
        self.c = core.connect(os.path.join(self.tmp.name, "canal.db"))
        self.addCleanup(self.c.close)
        self.sid = core.new_session(self.c, "T", "")
        core.join(self.c, self.sid, "dev")
        core.join(self.c, self.sid, "rev")

    def canal(self, *args):
        return subprocess.run([sys.executable, os.path.join(ROOT, "canal"), *args, "--sesiune", self.sid],
                              env=self.env, capture_output=True, text=True, timeout=60)

    def cursor(self, handle):
        return self.c.execute("SELECT last_read_n FROM participants WHERE session=? AND handle=?",
                              (self.sid, handle)).fetchone()[0]

    def test_citirea_partiala_nu_marcheaza_ce_n_a_aratat(self):
        for i in range(5):
            core.post(self.c, self.sid, "rev", f"m{i}")
        inainte = self.cursor("dev")
        self.assertEqual(self.canal("citeste", "--de", "dev", "--ultimele", "1").returncode, 0)
        self.assertEqual(self.cursor("dev"), inainte)
        self.canal("citeste", "--de", "dev")
        self.assertGreater(self.cursor("dev"), inainte)

    def test_intrebarea_oarba_din_linia_de_comanda(self):
        r = self.canal("intrebari", "noua", "--de", "dev", "--text", "A sau B?")
        self.assertEqual(r.returncode, 0, r.stderr)
        r = self.canal("intrebari", "raspunde", "--de", "rev", "--id", "1", "--text", "A")
        self.assertEqual(r.returncode, 0, r.stderr)
        r = self.canal("intrebari", "raspunde", "--id", "1", "--text", "fără nume")
        self.assertNotEqual(r.returncode, 0)
        self.assertNotIn("Traceback", r.stderr)

    def test_sesiunea_stearsa_nu_lasa_intrebari_in_urma(self):
        io.intreaba(self.c, self.sid, "dev", "Șterg?", tip="da_nu")
        ib.intrebare_oarba(self.c, self.sid, "dev", "A sau B?", 5)
        ib.raspunde(self.c, self.sid, 1, "rev", "A")
        core.delete_session(self.c, self.sid)
        for tabel in ("intrebari_owner", "intrebari_oarbe", "intrebari_raspunsuri"):
            self.assertEqual(self.c.execute(f"SELECT COUNT(*) FROM {tabel}").fetchone()[0], 0, tabel)

    def test_brainstormingul_nu_se_inchide_fara_decizie(self):
        import canal_gandire as g
        g.ensure_schema(self.c)
        b = g.open_brainstorm(self.c, self.sid, "dev", "T", "P", nivel="minimal")
        with self.assertRaisesRegex(core.CanalError, "decizie"):
            g.set_brainstorm_phase(self.c, b["id"] if isinstance(b, dict) else b, "dev", "inchis")

    def test_harta_din_linia_de_comanda_nu_calca_fisierul_scris_de_om(self):
        import canal_proiecte as p
        fisier = os.path.join(self.tmp.name, "PROJECT_MAP.md")
        with open(fisier, "w", encoding="utf-8") as f:
            f.write("scris de mine")
        with self.assertRaisesRegex(core.CanalError, "există deja"):
            p.genereaza_harta(self.c, self.tmp.name, scrie_fisier=True)
        p.set_harta(self.c, self.tmp.name, "nou", scrie_fisier=True, suprascrie=True)
        with open(fisier + ".bak", encoding="utf-8") as f:
            self.assertEqual(f.read(), "scris de mine")


if __name__ == "__main__":
    unittest.main()
