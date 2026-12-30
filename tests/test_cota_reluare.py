"""Cota abonamentului: se reia periodic și după tururi, dar nu la fiecare 0,5 s."""
import os
import sys
import time
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "lib"))
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
os.environ.pop("CANAL_DB", None)
import canal_acp as acp  # noqa: E402
import canal_core as core  # noqa: E402
from test_livrare import Baza  # noqa: E402


class Fals:
    COTA_INTERVAL = acp.Supervisor.COTA_INTERVAL
    COTA_DUPA_TUR = acp.Supervisor.COTA_DUPA_TUR
    _reimprospateaza_cota = acp.Supervisor._reimprospateaza_cota

    def __init__(self):
        self.apeluri = 0

    def _cere_cota(self):
        self.apeluri += 1


class ReluareCota(unittest.TestCase):
    def test_prima_data_apoi_rar_si_mai_des_dupa_tur(self):
        s = Fals()
        s._reimprospateaza_cota()
        self.assertEqual(s.apeluri, 1)
        s._reimprospateaza_cota()
        s._reimprospateaza_cota(dupa_tur=True)  # prea devreme chiar și după tur
        self.assertEqual(s.apeluri, 1)
        s._cota_la = time.time() - (acp.Supervisor.COTA_DUPA_TUR + 1)
        s._reimprospateaza_cota()  # degeaba: intervalul lung nu a trecut
        self.assertEqual(s.apeluri, 1)
        s._reimprospateaza_cota(dupa_tur=True)
        self.assertEqual(s.apeluri, 2)
        s._cota_la = time.time() - (acp.Supervisor.COTA_INTERVAL + 1)
        s._reimprospateaza_cota()
        self.assertEqual(s.apeluri, 3)

    def test_ferestre_din_raspunsul_adaptorului(self):
        r = {"pools": [{"meters": [{"meterId": "five_hour", "usedPercent": 10.5, "resetsAt": "2026-12-22T15:40:00Z"},
                                   {"meterId": "seven_day", "usedPercent": 69, "resetsAt": "2026-12-23T10:00:00Z"}]}]}
        self.assertEqual([(f["eticheta"], f["procent"]) for f in acp.ferestre_cota(r)], [("5 ore", 10.5), ("săptămâna", 69)])
        self.assertEqual(acp.ferestre_cota({"pools": []}), [])  # fără agent activ, adaptorul n-are nimic de spus


class L2StareLivrareSiReluare(Baza):
    """L2: motiv, reia_dupa, incercari, rezultat pe message_deliveries + reia_livrare idempotent."""

    def _sup(self, handle="vera"):
        sup = acp.Supervisor.__new__(acp.Supervisor)
        sup.sid, sup.handle, sup._grupare_sec, sup.db = self.sid, handle, 0, lambda: self.c
        sup.client = None
        sup.agent = acp.get_agent(self.c, self.sid, handle)
        return sup

    def test_esec_cota_reluare_idempotenta_si_nota_de_reluare(self):
        acp.start_agent(self.c, self.sid, "owner", "vera", preset="custom",
                        comanda=[sys.executable], spawn=False)
        n = acp.post_in_canal(self.c, self.sid, "owner", "verifică fișierul")["n"]

        sup = self._sup()
        def pica_cota(blocuri, eticheta=""):
            raise acp.AcpError("session/prompt: You've hit your 5-hour limit · resets 1am (Europe/Bucharest)")
        sup._ruleaza_prompt = pica_cota
        self.assertEqual(sup._livreaza_mesaje(), 1)

        liv = core.livrari_mesaj(self.c, self.sid, n)[0]
        self.assertEqual(liv["status"], "esuat")
        self.assertEqual(liv["motiv"], "cota")
        self.assertTrue(liv["reia_dupa"].endswith(":00+02:00") or ":01:00" in liv["reia_dupa"] or "T01:00" in liv["reia_dupa"], liv)
        self.assertEqual(liv["incercari"], 1)

        # Doar owner poate relua; două apeluri consecutive întorc 1, apoi 0 (fără dubluri)
        with self.assertRaises(core.CanalError):
            acp.reia_livrare(self.c, self.sid, "vera", "vera", n=n)
        self.assertEqual(acp.reia_livrare(self.c, self.sid, "owner", "vera", n=n), 1)
        self.assertEqual(acp.reia_livrare(self.c, self.sid, "owner", "vera", n=n), 0)
        liv_re = core.livrari_mesaj(self.c, self.sid, n)[0]
        self.assertEqual(liv_re["status"], "in_asteptare")
        self.assertEqual(liv_re["motiv"], "")
        self.assertEqual(liv_re["reia_dupa"], "")

        # La a doua livrare, promptul spune că e o reluare și rezultatul [[tac]] lasă rezultat="tacut"
        prompturi = []
        def tace(blocuri, eticheta=""):
            prompturi.append(blocuri[0]["text"])
            sup._ultimul_rezultat = "tacut"
            return "end_turn"
        sup._ruleaza_prompt = tace
        self.assertEqual(sup._livreaza_mesaje(), 1)
        self.assertIn("reluare", prompturi[0].lower())
        liv2 = core.livrari_mesaj(self.c, self.sid, n)[0]
        self.assertEqual(liv2["status"], "livrat")
        self.assertEqual(liv2["rezultat"], "tacut")
        self.assertEqual(liv2["incercari"], 2)

    def test_p1_capabilitati_runtime_fara_imagini(self):
        acp.start_agent(self.c, self.sid, "owner", "vera", preset="custom",
                        comanda=[sys.executable], spawn=False)
        sup = self._sup()
        class FakeClient:
            agent_info = {"name": "fake"}
            agent_capabilities = {"promptCapabilities": {"image": False, "embeddedContext": True}}
            auth_methods = []
            config_options = []
            modes = {}
            available_commands = []
            title = ""
            def supports(self, cale):
                if cale == "promptCapabilities.image":
                    return False
                if cale == "promptCapabilities.embeddedContext":
                    return True
                return False
        sup.client = FakeClient()
        sup._salveaza_starea_clientului()
        caps = core.capabilitati(self.c, self.sid, "vera")
        self.assertEqual(caps["tip"], "acp")
        self.assertFalse(caps["imagini"])
        self.assertTrue(caps["atasamente"])
        self.assertTrue(caps["rezervari"])
        self.assertEqual(caps["trezire"], "mereu")


if __name__ == "__main__":
    unittest.main()
