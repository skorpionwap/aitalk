#!/usr/bin/env python3
"""Teste pentru: P1 (sistem=1 la eliminare, prefix unic @mențiuni, secretar absoarbe owner→toți),
P2 (preseturi de rol + PROJECT_MAP.md), P3 (risc pe sarcină legat de verificare + idle stall alert)."""
import os
import sys
import tempfile
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "lib"))
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
os.environ.pop("CANAL_DB", None)

import canal_acp as acp  # noqa: E402
import canal_api as api  # noqa: E402
import canal_core as core  # noqa: E402
import canal_invitatie as inv  # noqa: E402
import canal_proiecte as proiecte  # noqa: E402
import canal_verificare as ver  # noqa: E402
from test_livrare import Baza  # noqa: E402


class TestImbunatatiriEchipa(Baza):
    def test_p1_eliminare_posteaza_sistem_1(self):
        core.join(self.c, self.sid, "coleg")
        core.leave(self.c, self.sid, "coleg", by="owner")
        r = self.c.execute(
            "SELECT sistem, text FROM messages WHERE session=? AND text LIKE '%a fost eliminat din sesiune%'",
            (self.sid,),
        ).fetchone()
        self.assertIsNotNone(r)
        self.assertEqual(r["sistem"], 1)

    def test_p1_mentiuni_prefix_unic_si_ambiguu(self):
        # prefix unic @zcode -> zcode-glm-5-3-flash
        self.assertEqual(
            acp.mentiuni("salut @zcode, verifică", ["zcode-glm-5-3-flash", "claude-sonnet"]),
            ["zcode-glm-5-3-flash"],
        )
        # prefix ambiguu -> nu ghicește
        self.assertEqual(
            acp.mentiuni("salut @zcode, verifică", ["zcode-glm-5-3-flash", "zcode-glm-5-4"]),
            [],
        )
        # tokenuri tehnice @media rămân text
        self.assertEqual(acp.mentiuni("@media screen", ["zcode-glm-5-3-flash"]), [])

    def test_p1_secretar_activ_absoarbe_owner_catre_toti_pentru_dirijat(self):
        acp.start_agent(self.c, self.sid, "owner", "sec", preset="custom",
                        comanda=[sys.executable], spawn=False, trezire="mereu")
        acp.start_agent(self.c, self.sid, "owner", "dev", preset="custom",
                        comanda=[sys.executable], spawn=False, trezire="dirijat")
        core.set_secretar(self.c, self.sid, "sec")
        self.c.execute("UPDATE acp_agents SET status='activ', pid=? WHERE session=?", (os.getpid(), self.sid))
        self.c.commit()

        rand = {"de": "owner", "catre": "toți", "tip": "info", "text": "care e starea?", "privat": 0, "raspuns_la": None}
        # secretar activ -> dev pe dirijat NU se trezește la owner->toți
        self.assertIsNone(acp.motiv_trezire(self.c, self.sid, "dev", rand))
        # dar dacă owner menționează explicit @dev, dev SE trezește
        rand_m = dict(rand, text="@dev verifică tu")
        self.assertEqual(acp.motiv_trezire(self.c, self.sid, "dev", rand_m), "owner")
        # dacă secretarul e oprit, dev pe dirijat SE trezește ca fallback
        self.c.execute("UPDATE acp_agents SET status='oprit', pid=NULL WHERE session=? AND handle='sec'", (self.sid,))
        self.c.commit()
        self.assertEqual(acp.motiv_trezire(self.c, self.sid, "dev", rand), "owner")

    def test_p2_roluri_preset_start_agent_si_api(self):
        cod, presets = api.handle(self.c, "GET", "/api/v1/roluri-preset", {}, {})
        self.assertEqual(cod, 200)
        self.assertIn("secretar", presets)
        self.assertIn("reviewer", presets)

        r_rev = acp.start_agent(self.c, self.sid, "owner", "rev1", preset="custom",
                                comanda=[sys.executable], spawn=False, rol_preset="reviewer")
        self.assertEqual(r_rev["tip"], "reviewer")
        self.assertEqual(r_rev["trezire"], "chemat")
        self.assertIn("Reviewer", r_rev["rol"])

        r_sec = acp.start_agent(self.c, self.sid, "owner", "sec1", preset="custom",
                                comanda=[sys.executable], spawn=False, rol_preset="secretar")
        self.assertEqual(r_sec["tip"], "coordonator")
        self.assertEqual(r_sec["trezire"], "mereu")
        self.assertEqual(core.get_secretar(self.c, self.sid), "sec1")

    def test_p2_harta_proiect_generare_api_si_invitatie(self):
        with tempfile.TemporaryDirectory() as d:
            os.makedirs(os.path.join(d, "src"))
            with open(os.path.join(d, "README.md"), "w", encoding="utf-8") as f:
                f.write("# Test\n")
            core.update_session(self.c, self.sid, project_dir=d)

            cod, gen = api.handle(self.c, "POST", f"/api/v1/sesiuni/{self.sid}/harta", {},
                                  {"de": "owner", "genereaza": True, "scrie_fisier": True})
            self.assertEqual(cod, 200)
            self.assertIn("`src/`", gen["content"])
            self.assertTrue(os.path.isfile(os.path.join(d, "PROJECT_MAP.md")))

            cod2, cit = api.handle(self.c, "GET", f"/api/v1/sesiuni/{self.sid}/harta", {}, {})
            self.assertEqual(cod2, 200)
            self.assertEqual(cit["sursa"], "baza")

            txt = inv.build(self.c, self.sid, handle="dev1", acp=True)
            self.assertIn("Harta proiectului", txt)
            self.assertIn("`src/`", txt)

    def test_p3_risc_pe_sarcina_activeaza_verificarea(self):
        core.join(self.c, self.sid, "dev1")
        core.add_task(self.c, self.sid, "owner", "T-MIC", "Schimbare mică", pista="dev1", risc="mic")
        core.add_task(self.c, self.sid, "owner", "T-MED", "Logică nouă", pista="dev1", risc="mediu")
        core.add_task(self.c, self.sid, "owner", "T-MARE", "Migrare auth", pista="dev1", risc="mare")

        self.assertIsNone(ver.contract(self.c, self.sid, "T-MIC"))
        c_med = ver.contract(self.c, self.sid, "T-MED")
        c_mare = ver.contract(self.c, self.sid, "T-MARE")
        self.assertIsNotNone(c_med)
        self.assertIsNotNone(c_mare)
        self.assertIn("contraargument", c_mare["dovada_ceruta"])

        # ridicarea riscului pe T-MIC la mediu activează verificarea
        cod, _ = api.handle(self.c, "POST", f"/api/v1/sesiuni/{self.sid}/tablou/sarcini/T-MIC/risc", {},
                            {"de": "owner", "risc": "mediu"})
        self.assertEqual(cod, 200)
        self.assertIsNotNone(ver.contract(self.c, self.sid, "T-MIC"))

    def test_p3_idle_stall_alert_o_singura_data(self):
        acp.start_agent(self.c, self.sid, "owner", "dev1", preset="custom",
                        comanda=[sys.executable], spawn=False)
        sup = acp.Supervisor.__new__(acp.Supervisor)
        sup.sid, sup.handle, sup.db = self.sid, "dev1", lambda: self.c
        sup._ultima_activitate = 100.0
        sup._alerta_idle_trimisa = False

        # sub prag -> False
        self.assertFalse(sup._verifica_idle(240, acum=200.0))
        # peste prag -> True, postează mesaj sistem=1 și eveniment blocaj_idle
        self.assertTrue(sup._verifica_idle(240, acum=400.0))
        # a doua oară pe același tur -> False (nu spamează)
        self.assertFalse(sup._verifica_idle(240, acum=600.0))

        ev = self.c.execute("SELECT COUNT(*) FROM acp_events WHERE session=? AND handle='dev1' AND tip='blocaj_idle'",
                            (self.sid,)).fetchone()[0]
        self.assertEqual(ev, 1)
        msg = self.c.execute("SELECT sistem FROM messages WHERE session=? AND text LIKE '%nu a avut nicio activitate%'",
                             (self.sid,)).fetchone()
        self.assertIsNotNone(msg)
        self.assertEqual(msg["sistem"], 1)

    def test_p4_progres_implementare_vs_verificare_si_anunt_complet(self):
        core.join(self.c, self.sid, "dev1")
        core.add_task(self.c, self.sid, "owner", "S1", "Implementare 1", pista="dev1", risc="mic")
        core.add_task(self.c, self.sid, "owner", "S2", "Implementare 2", pista="dev1", risc="mediu")

        p0 = core.progres_sesiune(self.c, self.sid)
        self.assertEqual(p0["implementare"]["gata"], 0)
        self.assertEqual(p0["implementare"]["total"], 2)
        self.assertFalse(p0["implementare"]["completa"])
        self.assertEqual(p0["verificare"]["total"], 1)

        # S1 făcută (mic) -> implementare 1/2
        core.set_state(self.c, self.sid, "dev1", "S1", "facut", text="test ok", fara_dovada=True)
        p1 = core.progres_sesiune(self.c, self.sid)
        self.assertEqual(p1["implementare"]["gata"], 1)
        self.assertFalse(p1["implementare"]["completa"])

        # S2 predată spre verificare -> implementarea devine 2/2 completă, verificarea rămâne 0/1
        ver.preda_spre_verificare(self.c, self.sid, "dev1", "S2", ["a.py"], "pytest")
        p2 = core.progres_sesiune(self.c, self.sid)
        self.assertTrue(p2["implementare"]["completa"])
        self.assertEqual(p2["implementare"]["gata"], 2)
        self.assertEqual(p2["verificare"]["confirmate"], 0)
        self.assertEqual(p2["verificare"]["de_verificat"], ["S2"])

        # S-a postat automat anunțul sistem=1 de implementare completă
        anunt = self.c.execute(
            "SELECT sistem, text FROM messages WHERE session=? AND text LIKE '%Implementarea propusă e completă%'",
            (self.sid,),
        ).fetchone()
        self.assertIsNotNone(anunt)
        self.assertEqual(anunt["sistem"], 1)
        self.assertIn("2/2", anunt["text"])
        self.assertIn("0/1 confirmate", anunt["text"])


if __name__ == "__main__":
    unittest.main()
