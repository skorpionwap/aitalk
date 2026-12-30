"""Cota contului (#291): se păstrează doar ce anunță agentul."""
import os
import sys
import unittest
import datetime
from zoneinfo import ZoneInfo

sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "lib"))
import canal_acp as acp  # noqa: E402

RASPUNS = {"pools": [
    {"poolId": "plan", "meters": [
        {"meterId": "five_hour", "label": "5-hour limit", "usedPercent": 64.5, "resetsAt": "2026-12-21T15:50:00.000Z"},
        {"meterId": "seven_day", "label": "Weekly limit"}]},
    {"poolId": "extra_usage", "state": "unavailable", "meters": []}]}


class Cota(unittest.TestCase):
    def test_recunoaste_mesajul_reali_cu_limita_de_cinci_ore(self):
        mesaj = "You've hit your 5-hour limit · resets 1am (Europe/Bucharest) · out of usage"
        self.assertTrue(acp.is_quota_error(mesaj))
        self.assertTrue(acp.is_quota_error("You have hit your 5 hour limit; resets at 01:00"))
        self.assertFalse(acp.is_quota_error("The configured window resets at 1am"))
        acum = datetime.datetime(2026, 12, 29, 22, 30, tzinfo=ZoneInfo("Europe/Bucharest"))
        self.assertEqual(acp.ora_resetare(mesaj, acum), "2026-12-30T01:00:00+02:00")
        self.assertFalse(acp.is_quota_error("HTTP Error 400"))
        # eroarea ACP reala (#193): prefixul session/prompt nu e fus orar
        self.assertEqual(acp.ora_resetare("session/prompt: eroare ACP -32003: resets 1am (Europe/Bucharest)", acum), "2026-12-30T01:00:00+02:00")

    def test_doar_ferestrele_cu_date(self):
        self.assertEqual(acp.ferestre_cota(RASPUNS), [{"id": "five_hour", "eticheta": "5 ore",
                                                       "procent": 64.5, "reset": "2026-12-21T15:50:00.000Z"}])

    def test_raspuns_gol_sau_strain(self):
        for r in (None, {}, {"pools": None}):
            self.assertEqual(acp.ferestre_cota(r), [])


if __name__ == "__main__":
    unittest.main()
