"""Lot 1 (plan-implementare.md): chat doar cu răspunsul final, stare anunțată, faze aliniate, comenzi legate."""
import os
import re
import subprocess
import sys
import tempfile
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "lib"))
TMP = tempfile.mkdtemp(prefix="canal-lot1-")
os.environ["CANAL_DATA"] = TMP
os.environ.pop("CANAL_DB", None)

import canal_core as core  # noqa: E402
import canal_acp as acp  # noqa: E402
import canal_digest as digest  # noqa: E402


class Segmente(unittest.TestCase):
    def test_doar_ultimul_segment(self):
        self.assertEqual(acp.segment_final(["verific", "rezultat"], [1]), ("rezultat", "verific"))

    def test_tacere_dupa_naratiune(self):
        self.assertEqual(acp.segment_final(["salvez în memorie:", acp.TACERE], [1])[0], acp.TACERE)

    def test_raport_inainte_de_ultima_unealta_nu_se_pierde(self):
        self.assertEqual(acp.segment_final(["raport"], [1]), ("raport", ""))

    def test_fara_unelte_si_gol(self):
        self.assertEqual(acp.segment_final(["a", "b"], []), ("ab", ""))
        self.assertEqual(acp.segment_final([], [0]), ("", ""))


class Stare(unittest.TestCase):
    def setUp(self):
        self.c = core.connect(os.path.join(tempfile.mkdtemp(dir=TMP), "canal.db"))
        self.sid = core.new_session(self.c, "Lot unu", goal="scop vechi")
        core.join(self.c, self.sid, "a")

    def test_prinde_arata_faza_si_scopul_curent(self):
        core.update_session(self.c, self.sid, phase="analiza")
        text = digest.prinde(self.c, self.sid, "a")
        self.assertIn("Stare acum — fază: analiza · scop: scop vechi", text)

    def test_schimbarea_apare_ca_mesaj_de_sistem_o_singura_data(self):
        core.update_session(self.c, self.sid, phase="analiza", goal="scop nou")
        core.update_session(self.c, self.sid, phase="analiza", goal="scop nou")
        rows = self.c.execute("SELECT text,sistem FROM messages WHERE session=?", (self.sid,)).fetchall()
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]["sistem"], 1)
        self.assertIn("faza: implementare → analiza", rows[0]["text"])


class Aliniere(unittest.TestCase):
    def test_fazele_din_interfata_sunt_cele_din_nucleu(self):
        ts = open(os.path.join(ROOT, "desktop-tauri/src/api/types.ts"), encoding="utf-8").read()
        faze = re.findall(r'"([a-z]+)"', re.search(r"SESSION_PHASES = \[(.*?)\]", ts).group(1))
        c = core.connect(os.path.join(tempfile.mkdtemp(dir=TMP), "canal.db"))
        sid = core.new_session(c, "Faze")
        for f in faze:
            core.update_session(c, sid, phase=f)
        self.assertEqual(faze, ["planificare", "analiza", "implementare", "verificare"])

    def test_predictie_si_gandire_sunt_legate(self):
        for cmd in ("predictie", "gandire"):
            r = subprocess.run([sys.executable, os.path.join(ROOT, "canal"), cmd, "--help"],
                               capture_output=True, text=True, env=dict(os.environ, CANAL_DATA=TMP))
            self.assertEqual(r.returncode, 0, r.stderr)


if __name__ == "__main__":
    unittest.main()
