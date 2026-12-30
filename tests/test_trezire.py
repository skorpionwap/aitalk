"""Lot 6: owner-ul alege la invitare când se trezește fiecare agent."""
import os
import sys
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "lib"))
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
os.environ.pop("CANAL_DB", None)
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


class T1DirijatSiT2Previzualizare(Baza):
    """T1: modul «dirijat» + amanare_max_min; T2: previzualizare_livrare."""

    def setUp(self):
        super().setUp()
        core.join(self.c, self.sid, "coleg")
        acp.start_agent(self.c, self.sid, "owner", "vera", preset="custom",
                        comanda=[sys.executable], spawn=False, trezire="dirijat")

    def _livrate(self):
        sup = acp.Supervisor.__new__(acp.Supervisor)
        sup.sid, sup.handle, sup._grupare_sec, sup.db = self.sid, "vera", 0, lambda: self.c
        self.prompturi = []
        sup._ruleaza_prompt = lambda blocuri, eticheta="": self.prompturi.append(blocuri[0]["text"])
        return sup._livreaza_mesaje()

    def test_dirijat_asteapta_la_info_coleg_dar_trezeste_la_owner_mentiune_raspuns_blocaj_si_termen(self):
        self.assertIn("dirijat", acp.TREZIRI)
        self.assertEqual(acp.get_agent(self.c, self.sid, "vera")["amanare_max_min"], 30)

        # info către toți de la un coleg -> așteaptă (motiv None)
        n_info = acp.post_in_canal(self.c, self.sid, "coleg", "lucrez la refactor")["n"]
        self.assertEqual(self._livrate(), 0)

        # termenul maxim depășit -> livrează grupat
        self.c.execute("UPDATE message_deliveries SET ts='2020-01-01T00:00:00+00:00' "
                       "WHERE session=? AND handle='vera' AND message_n=?", (self.sid, n_info))
        self.c.commit()
        self.assertEqual(self._livrate(), 1)
        self.assertIn("lucrez la refactor", self.prompturi[0])

        # owner -> trezește imediat
        acp.post_in_canal(self.c, self.sid, "owner", "status rapid")
        self.assertEqual(self._livrate(), 1)

        # blocaj de la coleg -> trezește imediat
        acp.post_in_canal(self.c, self.sid, "coleg", "pică build-ul", tip="blocaj")
        self.assertEqual(self._livrate(), 1)

        # răspuns la mesajul ei -> trezește imediat
        al_ei = acp.post_in_canal(self.c, self.sid, "vera", "am rezolvat")["n"]
        acp.post_in_canal(self.c, self.sid, "coleg", "verific acum", raspuns_la=al_ei)
        self.assertEqual(self._livrate(), 1)

        # mențiune directă de la coleg -> trezește imediat
        acp.post_in_canal(self.c, self.sid, "coleg", "salut @vera, uită-te la diff")
        self.assertEqual(self._livrate(), 1)

        # schimbare de fază -> trezește imediat (fără mențiune)
        acp.post_in_canal(self.c, self.sid, "coleg", "Faza sesiunii a trecut la implementare")
        self.assertEqual(self._livrate(), 1)

        # atribuirea unei recenzii pentru vera -> trezește imediat (fără @mențiune)
        acp.post_in_canal(self.c, self.sid, "coleg", "Sarcina V1 e în de_verificat, verificator ales: vera")
        self.assertEqual(self._livrate(), 1)

    def test_t2_previzualizare_livrare(self):
        self.c.execute("UPDATE acp_agents SET status='activ', pid=? WHERE session=? AND handle='vera'",
                       (os.getpid(), self.sid))
        self.c.commit()
        # coleg scrie info către toți -> vera (dirijat) nu se trezește acum
        prev1 = acp.previzualizare_livrare(self.c, self.sid, "toți", "un simplu update", de="coleg")
        v1 = next(x for x in prev1 if x["handle"] == "vera")
        self.assertFalse(v1["acum"])
        # owner scrie către toți -> vera se trezește acum cu motiv="owner"
        prev2 = acp.previzualizare_livrare(self.c, self.sid, "toți", "schimbare prioritate", de="owner")
        v2 = next(x for x in prev2 if x["handle"] == "vera")
        self.assertTrue(v2["acum"])
        self.assertEqual(v2["motiv"], "owner")


if __name__ == "__main__":
    unittest.main()
