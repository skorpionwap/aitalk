"""Cota abonamentului: se reia periodic și după tururi, dar nu la fiecare 0,5 s."""
import os
import sys
import time
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "lib"))
import canal_acp as acp  # noqa: E402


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


if __name__ == "__main__":
    unittest.main()
