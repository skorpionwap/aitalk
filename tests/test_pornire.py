"""Lot 10: scop obligatoriu, invitație scurtă, brainstorming cu pas următor."""
import os
import sys
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "lib"))
import canal_api as api  # noqa: E402
import canal_core as core  # noqa: E402
import canal_gandire as gandire  # noqa: E402
import canal_invitatie as inv  # noqa: E402

from test_livrare import Baza  # noqa: E402


class Pornire(Baza):
    def cere(self, metoda, cale, d=None, q=None):
        return api.handle(self.c, metoda, "/api/v1/" + cale, q or {}, d or {})[1]

    def test_sesiunea_din_interfata_cere_scop(self):
        with self.assertRaises(core.CanalError):
            self.cere("POST", "sesiuni", {"nume": "Fără scop", "scop": "  "})
        self.assertTrue(self.cere("POST", "sesiuni", {"nume": "Cu scop", "scop": "repar"})["id"])
        sid = self.cere("POST", "sesiuni", {"nume": "", "scop": "repar butonul de salvare din pagina mare"})["id"]
        self.assertEqual(core.get_session(self.c, sid)["name"], "repar butonul de salvare din pagina")

    def test_invitatia_scurta_trimite_la_restul(self):
        scurta = inv.build(self.c, self.sid, "X", "test")
        lunga = inv.build(self.c, self.sid, "X", "test", completa=True)
        self.assertLess(len(scurta), len(lunga) // 3)
        for bucata in ("intra --sesiune", "prinde --sesiune", "rezerva", "--completa",
                       f"sesiune reguli {self.sid}", "asteapta"):
            self.assertIn(bucata, scurta)
        core.set_rules(self.c, self.sid, "Regula mea: fără framework-uri.")
        self.assertIn("fără framework-uri", inv.build(self.c, self.sid, "X"))


class NumeleOwnerului(Baza):
    def test_nume_de_afisare_fara_sa_schimbe_identitatea(self):
        def cere(metoda, cale, d=None):
            return api.handle(self.c, metoda, "/api/v1/" + cale, {}, d or {})[1]

        with self.assertRaises(core.CanalError):
            cere("POST", "owner/nume", {"de": "A", "nume": "Ana"})
        core.join(self.c, self.sid, "Bot")
        with self.assertRaises(core.CanalError):
            cere("POST", "owner/nume", {"de": "owner", "nume": "bot"})
        self.assertEqual(cere("POST", "owner/nume", {"de": "owner", "nume": "  Ana   Maria "})["nume"], "Ana Maria")
        self.assertEqual(api.snapshot(self.c, self.sid)["owner_nume"], "Ana Maria")
        self.assertIn("Ana Maria", inv.build(self.c, self.sid, "Bot"))
        self.assertEqual(core.post(self.c, self.sid, "owner", "salut")["n"] > 0, True)
        cere("POST", "owner/nume", {"de": "owner", "nume": ""})
        self.assertNotIn("Ana Maria", inv.build(self.c, self.sid, "Bot"))


class PasulUrmator(Baza):
    def setUp(self):
        super().setUp()
        for h in ("A", "B"):
            core.join(self.c, self.sid, h)
        # doar A și B sunt agenți activi în dezbatere
        for r in core.participants(self.c, self.sid):
            if r["kind"] == "agent" and r["handle"] not in ("A", "B"):
                core.set_participant_status(self.c, self.sid, r["handle"], "inactiv")

    def deschide(self, **k):
        bid = gandire.open_brainstorm(self.c, self.sid, "owner", "idei", **k)["id"]
        gandire.set_brainstorm_phase(self.c, bid, "owner", "generare")
        return bid

    def test_cine_a_depus_cine_lipseste_si_ce_urmeaza(self):
        bid = self.deschide()
        gandire.submit_proposal(self.c, bid, "A", "prima")
        s = gandire.brainstorm_state(self.c, bid)
        self.assertEqual((s["depuneri"]["depus"], s["depuneri"]["lipsesc"]), (["A"], ["B"]))
        self.assertEqual(s["pas_urmator"]["faza"], "cartografiere")
        gandire.submit_proposal(self.c, bid, "B", "a doua")
        # fără «automat» nu se mișcă nimic singur
        self.assertEqual(gandire.brainstorm_state(self.c, bid)["faza"], "generare")

    def test_automat_doar_cand_il_porneste_ownerul(self):
        bid = self.deschide()
        with self.assertRaises(core.CanalError):
            gandire.set_auto(self.c, bid, "A", True)
        gandire.set_auto(self.c, bid, "owner", True)
        gandire.submit_proposal(self.c, bid, "A", "prima")
        self.assertEqual(gandire.brainstorm_state(self.c, bid)["faza"], "generare")
        gandire.submit_proposal(self.c, bid, "B", "a doua")
        self.assertEqual(gandire.brainstorm_state(self.c, bid)["faza"], "cartografiere")

    def test_la_anonim_se_vede_doar_numarul(self):
        bid = self.deschide(anonim=True)
        gandire.submit_proposal(self.c, bid, "A", "prima")
        d = gandire.brainstorm_state(self.c, bid)["depuneri"]
        self.assertEqual(d, {"depus": None, "lipsesc": None, "depuse": 1, "asteptate": 2})

    def test_pasii_duc_la_decizie(self):
        for nivel, asteptat in (("minimal", ["generare", "cartografiere"]),
                                ("complet", ["generare", "cartografiere", "atac", "polenizare",
                                             "sinteza", "decizie"])):
            bid = gandire.open_brainstorm(self.c, self.sid, "owner", nivel, nivel=nivel)["id"]
            drum = []
            while (pas := gandire.brainstorm_state(self.c, bid)["pas_urmator"])["actiune"] == "faza":
                gandire.set_brainstorm_phase(self.c, bid, "owner", pas["faza"])
                drum.append(pas["faza"])
            self.assertEqual(drum, asteptat)


if __name__ == "__main__":
    unittest.main()
