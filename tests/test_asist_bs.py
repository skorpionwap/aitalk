"""Asistentul din dezbatere: harta după sens, proiectul de decizie și numărătoarea fără asistentul local."""
import atexit
import os
import shutil
import sys
import tempfile
import unittest
from unittest import mock

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "lib"))
TMP = tempfile.mkdtemp(prefix="canal-asist-bs-")
atexit.register(shutil.rmtree, TMP, True)
os.environ["CANAL_DATA"] = TMP
import canal_acp as acp  # noqa: E402
import canal_asist_bs as ab  # noqa: E402
import canal_core as core  # noqa: E402
import canal_gandire as g  # noqa: E402


class AsistentDezbatere(unittest.TestCase):
    def setUp(self):
        p = mock.patch.object(acp, "_e_supervizor", return_value=True)
        p.start()
        self.addCleanup(p.stop)
        self.c = core.connect()
        self.addCleanup(self.c.close)
        self.sid = core.new_session(self.c, "d", "scop", sid=f"d-{self._testMethodName[:40]}")
        for h in ("claude", "codex"):
            core.join(self.c, self.sid, h)
        acp.start_agent(self.c, self.sid, "owner", "gemma", preset="ollama", spawn=False)
        self.c.execute("UPDATE acp_agents SET status='activ', pid=? WHERE session=?", (os.getpid(), self.sid))
        self.c.execute("UPDATE participants SET status='activ' WHERE session=?", (self.sid,))
        g.open_brainstorm(self.c, self.sid, "owner", "Cum arătăm modificările", problema="listă de fișiere", criterii="simplu")
        self.bid = g.active_brainstorm(self.c, self.sid)["id"]
        g.set_brainstorm_phase(self.c, self.bid, "owner", "generare")
        self.p1 = g.submit_proposal(self.c, self.bid, "claude", "pagină cu listă de fișiere și diff")
        self.p2 = g.submit_proposal(self.c, self.bid, "codex", "doar un buton de commit în bara de sus")
        self.i1 = self.p1["id"] if isinstance(self.p1, dict) else self.p1

    def test_asistentul_local_nu_e_asteptat_in_runda_oarba(self):
        d = g.depuneri(self.c, self.bid)
        self.assertEqual(d["lipsesc"], [])
        self.assertEqual(sorted(d["depus"]), ["claude", "codex"])

    def test_ideile_sigilate_nu_se_cer(self):
        with self.assertRaises(core.CanalError):
            ab.cere(self.c, self.sid, self.bid, "gemma", "harta")

    def test_harta_si_decizia(self):
        g.set_brainstorm_phase(self.c, self.bid, "owner", "cartografiere")
        r = ab.cere(self.c, self.sid, self.bid, "gemma", "harta")
        m = [x for x in core.messages(self.c, self.sid, pentru="owner") if x["n"] == r["n"]][0]
        self.assertTrue(m["privat"])
        self.assertIn("pagină cu listă", m["text"])
        self.assertEqual(ab.raspuns(self.c, self.sid, self.bid, "gemma", r["n"], "harta")["stare"], "asteapta")
        core.post(self.c, self.sid, "gemma", f"FAMILIA: pagină — ideile #{self.i1}, #99 — aceeași direcție",
                  catre="owner", raspuns_la=r["n"])
        out = ab.raspuns(self.c, self.sid, self.bid, "gemma", r["n"], "harta")
        self.assertEqual(out["stare"], "gata")
        self.assertEqual(out["necunoscute"], [99])  # a citat o idee care nu există
        d = ab.cere(self.c, self.sid, self.bid, "gemma", "decizie")
        core.post(self.c, self.sid, "gemma", f"DECIZIE: Mergem cu pagina.\nMOTIV: Cere mai puțin (#{self.i1}).\nMINORITATE: niciun dezacord",
                  catre="owner", raspuns_la=d["n"])
        out = ab.raspuns(self.c, self.sid, self.bid, "gemma", d["n"], "decizie")
        self.assertEqual((out["decizie"], out["motiv"], out["minoritate"]),
                         ("Mergem cu pagina.", f"Cere mai puțin (#{self.i1}).", "niciun dezacord"))
        with self.assertRaises(core.CanalError):
            ab.cere(self.c, self.sid, self.bid, "gemma", "altceva")


if __name__ == "__main__":
    unittest.main()
