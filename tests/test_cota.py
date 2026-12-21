"""Cota contului (#291): se păstrează doar ce anunță agentul."""
import os
import sys
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "lib"))
import canal_acp as acp  # noqa: E402

RASPUNS = {"pools": [
    {"poolId": "plan", "meters": [
        {"meterId": "five_hour", "label": "5-hour limit", "usedPercent": 64.5, "resetsAt": "2026-12-21T15:50:00.000Z"},
        {"meterId": "seven_day", "label": "Weekly limit"}]},
    {"poolId": "extra_usage", "state": "unavailable", "meters": []}]}


class Cota(unittest.TestCase):
    def test_doar_ferestrele_cu_date(self):
        self.assertEqual(acp.ferestre_cota(RASPUNS), [{"id": "five_hour", "eticheta": "5 ore",
                                                       "procent": 64.5, "reset": "2026-12-21T15:50:00.000Z"}])

    def test_raspuns_gol_sau_strain(self):
        for r in (None, {}, {"pools": None}):
            self.assertEqual(acp.ferestre_cota(r), [])


if __name__ == "__main__":
    unittest.main()
