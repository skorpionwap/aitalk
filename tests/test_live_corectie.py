"""Fereastra în direct a agentului: textul turului în curs și «Oprește și corectează»."""
import json
import os
import sys
import time
import unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import test_acp as baza  # noqa: E402 — același agent ACP fals și aceeași bază temporară

acp, core = baza.acp, baza.core


class LiveSiCorectie(baza.Baza):
    def porneste(self, mode):
        os.environ["FAKE_ACP_MODE"] = mode
        self.addCleanup(os.environ.pop, "FAKE_ACP_MODE", None)
        acp.start_agent(self.c, self.sid, "owner", "viu", comanda=[sys.executable, self.fake], cwd=self.dir)
        self.addCleanup(lambda: acp.opreste_confirmat(core.connect(self.db_path), self.sid, "owner", "viu"))

    def asteapta(self, conditie, mesaj, sec=20):
        termen = time.time() + sec
        while time.time() < termen:
            v = conditie()
            if v:
                return v
            time.sleep(0.2)
        self.fail(mesaj)

    def test_textul_turului_apare_in_direct_si_nu_ajunge_la_agenti(self):
        self.porneste("cancel")  # agentul scrie «lucrez…» și rămâne în tur până la session/cancel
        live = self.asteapta(lambda: acp.live_agenti(self.c, self.sid).get("viu"), "textul în direct nu a apărut")
        self.assertIn("lucrez", live["text"])
        for a in (acp.get_agent(self.c, self.sid, "viu"), acp.get_agent(self.c, self.sid, "viu", brut=True),
                  *acp.list_agents(self.c, self.sid)):
            self.assertNotIn("live_json", a)

    def test_corectia_opreste_turul_si_apoi_trimite_promptul(self):
        self.porneste("cancel")
        self.asteapta(lambda: acp.live_agenti(self.c, self.sid).get("viu"), "primul tur nu a pornit")
        r = acp.corecteaza_agent(self.c, self.sid, "owner", "viu", "fă doar minimul")
        self.assertTrue(r["tur_oprit"])
        rand = self.c.execute("SELECT actiune, text FROM acp_commands WHERE session=? AND handle='viu' ORDER BY id",
                              (self.sid,)).fetchall()
        self.assertEqual([x["actiune"] for x in rand], ["cancel", "prompt"])
        self.assertIn("fă doar minimul", json.loads(rand[1]["text"])["text"])
        # promptul de corecție chiar rulează după anulare (tur nou, cu text în direct nou)
        self.asteapta(lambda: self.c.execute(
            "SELECT status FROM acp_commands WHERE session=? AND handle='viu' AND actiune='prompt'",
            (self.sid,)).fetchone()["status"] == "in_lucru", "corecția a rămas în coadă")

    def test_corectie_fara_text_si_agent_necunoscut(self):
        acp.ensure_schema(self.c)
        with self.assertRaises(core.CanalError):
            acp.corecteaza_agent(self.c, self.sid, "owner", "viu", "  ")
        with self.assertRaises(core.CanalError):
            acp.corecteaza_agent(self.c, self.sid, "owner", "nimeni", "x")


if __name__ == "__main__":
    unittest.main()
