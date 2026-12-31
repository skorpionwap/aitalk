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

    def test_turul_oprit_nu_posteaza_text_neterminat_in_chat(self):
        self.porneste("cancel")
        self.asteapta(lambda: acp.live_agenti(self.c, self.sid).get("viu"), "primul tur nu a pornit")
        acp.cancel_agent(self.c, self.sid, "owner", "viu")
        self.asteapta(lambda: self.c.execute(
            "SELECT 1 FROM acp_events WHERE session=? AND handle='viu' AND tip='prompt_gata'", (self.sid,)).fetchone(),
            "turul nu s-a încheiat")
        time.sleep(0.5)
        self.assertEqual(self.c.execute("SELECT COUNT(*) FROM messages WHERE session=? AND de='viu'",
                                        (self.sid,)).fetchone()[0], 0)

    def test_corectia_trece_in_fata_prompturilor_puse_la_coada(self):
        self.porneste("cancel")
        self.asteapta(lambda: acp.live_agenti(self.c, self.sid).get("viu"), "primul tur nu a pornit")
        acp.prompt_agent(self.c, self.sid, "owner", "viu", text="după tur")
        acp.corecteaza_agent(self.c, self.sid, "owner", "viu", "întâi asta")
        texte = [json.loads(x["text"])["text"] for x in self.c.execute(
            "SELECT text FROM acp_commands WHERE session=? AND handle='viu' AND actiune='prompt' ORDER BY id",
            (self.sid,))]
        self.assertIn("întâi asta", texte[0])
        self.assertEqual(texte[1], "după tur")

    def test_un_prompt_ramas_deoparte_revine_la_coada(self):
        self.porneste("cancel")
        self.asteapta(lambda: acp.live_agenti(self.c, self.sid).get("viu"), "primul tur nu a pornit")
        r = acp.prompt_agent(self.c, self.sid, "owner", "viu", text="după tur")
        # exact ce lasă în urmă un portal oprit în mijlocul corecției
        self.c.execute("UPDATE acp_commands SET status='amanata', procesat_la='2000-01-01T00:00:00+00:00' "
                       "WHERE id=?", (r["id"],))
        acp.cancel_agent(self.c, self.sid, "owner", "viu")
        self.asteapta(lambda: self.c.execute("SELECT status FROM acp_commands WHERE id=?", (r["id"],))
                      .fetchone()["status"] in ("in_lucru", "procesata"), "promptul a rămas «amanata»")

    def test_repunerea_nu_depinde_de_fusul_orar(self):
        """Baza scrie ora locală cu offset: un minut și jumătate vechime înseamnă un minut și jumătate oriunde."""
        import datetime
        self.porneste("cancel")
        self.asteapta(lambda: acp.live_agenti(self.c, self.sid).get("viu"), "primul tur nu a pornit")
        acp.cancel_agent(self.c, self.sid, "owner", "viu")
        for ore in (3, -5):
            fus = datetime.timezone(datetime.timedelta(hours=ore))
            vechi = (datetime.datetime.now(fus) - datetime.timedelta(seconds=90)).isoformat(timespec="seconds")
            cur = self.c.execute(
                "INSERT INTO acp_commands(session,handle,actiune,text,creat_de,ts,status,procesat_la) "
                "VALUES(?,?,?,?,?,?,'amanata',?)",
                (self.sid, "viu", "prompt", '{"text": "după tur"}', "owner", core.now(), vechi))
            self.asteapta(lambda: self.c.execute("SELECT status FROM acp_commands WHERE id=?", (cur.lastrowid,))
                          .fetchone()["status"] != "amanata", f"promptul cu offset {ore} a rămas «amanata»")
            self.asteapta(lambda: self.c.execute("SELECT status FROM acp_commands WHERE id=?", (cur.lastrowid,))
                          .fetchone()["status"] == "in_lucru", "promptul recuperat nu a pornit")
            time.sleep(0.5)
            acp.cancel_agent(self.c, self.sid, "owner", "viu")  # turul fals nu se încheie singur

    def test_corectie_fara_text_si_agent_necunoscut(self):
        acp.ensure_schema(self.c)
        with self.assertRaises(core.CanalError):
            acp.corecteaza_agent(self.c, self.sid, "owner", "viu", "  ")
        with self.assertRaises(core.CanalError):
            acp.corecteaza_agent(self.c, self.sid, "owner", "nimeni", "x")


if __name__ == "__main__":
    unittest.main()
