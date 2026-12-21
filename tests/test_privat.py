"""Lot 6: mesajele private le văd doar autorul, destinatarul și owner-ul."""
import os
import sys
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "lib"))
import canal_acp as acp  # noqa: E402
import canal_core as core  # noqa: E402
import canal_next as next_mod  # noqa: E402

from test_livrare import Baza  # noqa: E402

SECRET = "parola-pisicii"


class Privat(Baza):
    def setUp(self):
        super().setUp()
        for h in ("vera", "dan"):
            acp.start_agent(self.c, self.sid, "owner", h, preset="custom", comanda=[sys.executable], spawn=False)
        self.sup("vera").livreaza()
        self.sup("dan").livreaza()

    def sup(self, handle, raspuns="am înțeles"):
        s = acp.Supervisor.__new__(acp.Supervisor)
        s.sid, s.handle, s._grupare_sec, s.db = self.sid, handle, 0, lambda: self.c
        s.prompturi = []

        def ruleaza(blocuri, eticheta=""):
            s.prompturi.append(blocuri[0]["text"])
            s._post(s._pentru_chat(raspuns), sistem=False)
        s._ruleaza_prompt = ruleaza
        s.livreaza = s._livreaza_mesaje
        return s

    def privat(self, text=SECRET, de="owner", catre="vera", **kw):
        return acp.post_in_canal(self.c, self.sid, de, text, catre=catre, privat=True, **kw)["n"]

    def vede(self, pentru):
        return any(SECRET in m["text"] for m in core.messages(self.c, self.sid, pentru=pentru))

    def test_cine_il_vede(self):
        self.privat()
        self.assertEqual([self.vede(h) for h in ("owner", "vera", "dan", None)], [True, True, False, False])
        self.assertEqual(core.search_messages(self.c, self.sid, SECRET, pentru="dan")["total"], 0)
        self.assertNotIn(SECRET, core.export_markdown(self.c, self.sid))

    def test_trezeste_doar_destinatarul(self):
        self.privat()
        dan = self.sup("dan")
        self.assertEqual(dan.livreaza(), 0)
        vera = self.sup("vera")
        self.assertEqual(vera.livreaza(), 1)
        self.assertIn("PRIVAT", vera.prompturi[0])

    def test_raspunsul_agentului_ramane_privat_si_intreg(self):
        self.privat()
        self.sup("vera", raspuns=SECRET + " " + "x" * 5000).livreaza()
        ultim = core.messages(self.c, self.sid, pentru="owner")[-1]
        self.assertEqual((ultim["de"], ultim["catre"], ultim["privat"]), ("vera", "owner", 1))
        self.assertGreater(len(ultim["text"]), 5000)
        self.assertEqual(core.list_docs(self.sid), [])
        self.assertEqual(self.sup("dan").livreaza(), 0)

    def test_public_si_privat_nu_intra_in_acelasi_tur(self):
        acp.post_in_canal(self.c, self.sid, "owner", "pentru toți")
        self.privat()
        vera = self.sup("vera")
        vera.livreaza()
        vera.livreaza()
        self.assertEqual([SECRET in p for p in vera.prompturi], [True, False])
        self.assertEqual([m["privat"] for m in core.messages(self.c, self.sid, pentru="owner")][-2:], [1, 0])

    def test_raspunsul_la_privat_e_privat_iar_strainul_nu_poate(self):
        n = self.privat()
        r = acp.post_in_canal(self.c, self.sid, "owner", SECRET + " încă una", raspuns_la=n)["n"]
        m = core.messages(self.c, self.sid, pentru="owner")[-1]
        self.assertEqual((m["n"], m["catre"], m["privat"]), (r, "vera", 1))
        with self.assertRaises(core.CanalError):
            acp.post_in_canal(self.c, self.sid, "dan", "ce e?", raspuns_la=n)
        with self.assertRaises(core.CanalError):
            next_mod.promote_message_to_memory(self.c, self.sid, n, author="dan")

    def test_cere_un_destinatar(self):
        with self.assertRaises(core.CanalError):
            self.privat(catre="toți")


if __name__ == "__main__":
    unittest.main()
