"""Lot 6: owner-ul alege la invitare când se trezește fiecare agent."""
import os
import sys
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "lib"))
import canal_acp as acp  # noqa: E402
import canal_core as core  # noqa: E402

from test_livrare import Baza  # noqa: E402


class Trezire(Baza):
    def porneste(self, **kw):
        return acp.start_agent(self.c, self.sid, "owner", "vera", preset="custom",
                               comanda=[sys.executable], spawn=False, **kw)

    def livrate(self):
        sup = acp.Supervisor.__new__(acp.Supervisor)
        sup.sid, sup.handle, sup._grupare_sec, sup.db = self.sid, "vera", 0, lambda: self.c
        self.prompturi = []
        sup._ruleaza_prompt = lambda blocuri, eticheta="": self.prompturi.append(blocuri[0]["text"])
        return sup._livreaza_mesaje()

    def scrie(self, text, **kw):
        return acp.post_in_canal(self.c, self.sid, "owner", text, **kw)["n"]

    def test_implicit_se_trezeste_la_orice_mesaj(self):
        self.porneste()
        self.scrie("salut tuturor")
        self.assertGreaterEqual(self.livrate(), 1)

    def test_chemat_asteapta_si_primeste_tot_la_chemare(self):
        self.porneste(trezire="chemat")
        self.livrate()  # golește ce a apărut la pornire
        self.scrie("salut tuturor")
        self.assertEqual(self.livrate(), 0)
        self.scrie("@vera verifică")
        self.assertEqual(self.livrate(), 2)
        self.assertIn("salut tuturor", self.prompturi[0])

    def test_destinatarul_si_raspunsul_la_el_il_cheama(self):
        self.porneste(trezire="chemat")
        self.livrate()
        self.scrie("doar tu", catre="vera")
        self.assertEqual(self.livrate(), 1)
        al_lui = acp.post_in_canal(self.c, self.sid, "vera", "am văzut")["n"]
        self.scrie("mulțumesc", raspuns_la=al_lui)
        self.assertEqual(self.livrate(), 1)

    def test_blocajul_nu_asteapta(self):
        self.porneste(trezire="chemat")
        self.livrate()
        self.scrie("nu pot continua", tip="blocaj")
        self.assertEqual(self.livrate(), 1)

    def test_se_poate_schimba_si_ramane_la_repornire(self):
        self.porneste(trezire="chemat")
        self.assertEqual(self.porneste()["trezire"], "chemat")
        acp.set_trezire(self.c, self.sid, "owner", "vera", "mereu")
        self.assertEqual(acp.get_agent(self.c, self.sid, "vera")["trezire"], "mereu")
        with self.assertRaises(core.CanalError):
            acp.set_trezire(self.c, self.sid, "owner", "vera", "uneori")


if __name__ == "__main__":
    unittest.main()
