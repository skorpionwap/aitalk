#!/usr/bin/env python3
"""Teste pentru rolul extins de Secretar de serviciu / dispecer (piese 1, 2, 5)."""
import os
import sys
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "lib"))
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
os.environ.pop("CANAL_DB", None)

import canal_acp as acp  # noqa: E402
import canal_api as api  # noqa: E402
import canal_core as core  # noqa: E402
import canal_invitatie as inv  # noqa: E402
from test_livrare import Baza  # noqa: E402


class TestSecretarDispecer(Baza):
    def _sup(self, handle):
        sup = acp.Supervisor.__new__(acp.Supervisor)
        sup.sid, sup.handle, sup._grupare_sec, sup.db = self.sid, handle, 0, lambda: self.c
        sup.client = None
        sup.agent = acp.get_agent(self.c, self.sid, handle)
        self.prompturi = []
        sup._ruleaza_prompt = lambda blocuri, eticheta="": self.prompturi.append(blocuri[0]["text"])
        return sup

    def test_p1_reguli_skill_si_invitatie_secretar(self):
        self.assertIn("@handle", core.SARCINILE_SECRETARULUI)
        self.assertIn("a doua părere", core.SARCINILE_SECRETARULUI)
        self.assertIn("blocaj", core.SARCINILE_SECRETARULUI)
        self.assertTrue(os.path.isfile(os.path.join(ROOT, ".agents", "skills", "canal-secretar", "SKILL.md")))
        core.join(self.c, self.sid, "sec", role="secretar")
        core.set_secretar(self.c, self.sid, "sec")
        txt = inv.build(self.c, self.sid, handle="sec", acp=True)
        self.assertIn("canal-secretar", txt)

    def test_p2_secretar_acp_pe_chemat_se_trezeste_la_owner_nu_la_colegi(self):
        acp.start_agent(self.c, self.sid, "owner", "sec", preset="custom",
                        comanda=[sys.executable], spawn=False, trezire="chemat")
        acp.start_agent(self.c, self.sid, "owner", "dev", preset="custom",
                        comanda=[sys.executable], spawn=False, trezire="chemat")
        core.set_secretar(self.c, self.sid, "sec")
        # consumăm anunțul inițial de numire ca secretar (catre=sec)
        self.assertEqual(self._sup("sec")._livreaza_mesaje(), 1)
        # mesaj de la coleg către toți -> secretarul pe chemat NU se trezește (fără bucle)
        acp.post_in_canal(self.c, self.sid, "dev", "lucrez la ceva")
        self.assertEqual(self._sup("sec")._livreaza_mesaje(), 0)
        # mesaj de la owner către toți -> secretarul pe chemat SE trezește, dev rămâne adormit
        acp.post_in_canal(self.c, self.sid, "owner", "care e starea?")
        self.assertEqual(self._sup("dev")._livreaza_mesaje(), 0)
        self.assertEqual(self._sup("sec")._livreaza_mesaje(), 2)  # primește lotul curent (coleg + owner)

    def test_p2_avertizare_cand_secretarul_e_oprit_sau_fara_cota(self):
        acp.start_agent(self.c, self.sid, "owner", "sec", preset="custom",
                        comanda=[sys.executable], spawn=False, trezire="chemat")
        acp.start_agent(self.c, self.sid, "owner", "dev", preset="custom",
                        comanda=[sys.executable], spawn=False, trezire="chemat")
        core.set_secretar(self.c, self.sid, "sec")
        # 1. sec e oprit
        self.c.execute("UPDATE acp_agents SET status='oprit', pid=NULL WHERE session=? AND handle='sec'", (self.sid,))
        self.c.commit()
        r = acp.post_in_canal(self.c, self.sid, "owner", "cine mă ajută?", idempotency_key="k-sec-1")
        self.assertTrue(r.get("avertisment_secretar"))
        self.assertIn("oprit", r["avertisment_secretar"])
        self.assertIn("în așteptare la el", r["avertisment_secretar"])
        self.assertNotIn("nu a ajuns", r["avertisment_secretar"])
        # retrimitere cu aceeași cheie de idempotență -> NU postează a doua avertizare (#5)
        r_dup = acp.post_in_canal(self.c, self.sid, "owner", "cine mă ajută?", idempotency_key="k-sec-1")
        self.assertTrue(r_dup.get("duplicat"))
        avertizari = self.c.execute(
            "SELECT COUNT(*) FROM messages WHERE session=? AND sistem=1 AND text LIKE '%Secretarul «sec»%'",
            (self.sid,)).fetchone()[0]
        self.assertEqual(avertizari, 1)

        # 2. sec pornit dar ultima livrare e eșuată pe cotă cu reia_dupa în viitor
        self.c.execute("UPDATE acp_agents SET status='activ', pid=? WHERE session=? AND handle='sec'",
                       (os.getpid(), self.sid))
        n_cota = core.post(self.c, self.sid, "owner", "anterior")["n"]
        self.c.execute("INSERT OR REPLACE INTO message_deliveries(session,message_n,handle,status,motiv,reia_dupa,ts,actualizat) "
                       "VALUES(?,?,?,'esuat','cota','2099-01-01T00:00:00+00:00',?,?)",
                       (self.sid, n_cota, "sec", core.now(), core.now()))
        self.c.commit()
        r_cota = acp.post_in_canal(self.c, self.sid, "owner", "mai merge?")
        self.assertTrue(r_cota.get("avertisment_secretar"))
        self.assertIn("fără cotă", r_cota["avertisment_secretar"])

        # 3. dacă owner menționează direct pe @dev, nu e nevoie de avertizare de secretar
        r2 = acp.post_in_canal(self.c, self.sid, "owner", "@dev uită-te tu")
        self.assertFalse(r2.get("avertisment_secretar"))

    def test_p5_previzualizare_reflecta_secretarul_si_starea_lui(self):
        acp.start_agent(self.c, self.sid, "owner", "sec", preset="custom",
                        comanda=[sys.executable], spawn=False, trezire="chemat")
        acp.start_agent(self.c, self.sid, "owner", "dev", preset="custom",
                        comanda=[sys.executable], spawn=False, trezire="chemat")
        core.set_secretar(self.c, self.sid, "sec")
        self.c.execute("UPDATE acp_agents SET status='activ', pid=? WHERE session=?", (os.getpid(), self.sid))
        self.c.commit()

        prev = acp.previzualizare_livrare(self.c, self.sid, "toți", "ce facem azi?", de="owner")
        p_sec = next(x for x in prev if x["handle"] == "sec")
        p_dev = next(x for x in prev if x["handle"] == "dev")
        self.assertTrue(p_sec["acum"])
        self.assertEqual(p_sec["motiv"], "secretar")
        self.assertTrue(p_sec.get("secretar"))
        self.assertFalse(p_dev["acum"])

        # secretar oprit -> previzualizarea semnalează explicit «secretar oprit»
        self.c.execute("UPDATE acp_agents SET status='oprit', pid=NULL WHERE session=? AND handle='sec'", (self.sid,))
        self.c.commit()
        prev2 = acp.previzualizare_livrare(self.c, self.sid, "toți", "ce facem azi?", de="owner")
        p_sec2 = next(x for x in prev2 if x["handle"] == "sec")
        self.assertFalse(p_sec2["acum"])
        # 3. secretar viu dar fără cotă -> acum rămâne True (nu e exclus din doar!), dar cu avertisment (#3)
        self.c.execute("UPDATE acp_agents SET status='activ', pid=? WHERE session=? AND handle='sec'",
                       (os.getpid(), self.sid))
        n_c = core.post(self.c, self.sid, "owner", "anterior")["n"]
        self.c.execute("INSERT OR REPLACE INTO message_deliveries(session,message_n,handle,status,motiv,reia_dupa,ts,actualizat) "
                       "VALUES(?,?,?,'esuat','cota','2099-01-01T00:00:00+00:00',?,?)",
                       (self.sid, n_c, "sec", core.now(), core.now()))
        self.c.commit()
        prev3 = acp.previzualizare_livrare(self.c, self.sid, "toți", "ce facem azi?", de="owner")
        p_sec3 = next(x for x in prev3 if x["handle"] == "sec")
        self.assertTrue(p_sec3["acum"])
        self.assertIn("fără cotă", p_sec3.get("avertisment") or "")

    def test_p4_api_secretar_poate_trece_ceilalti_pe_chemat(self):
        acp.start_agent(self.c, self.sid, "owner", "sec", preset="custom",
                        comanda=[sys.executable], spawn=False, trezire="mereu")
        acp.start_agent(self.c, self.sid, "owner", "dev1", preset="custom",
                        comanda=[sys.executable], spawn=False, trezire="mereu")
        acp.start_agent(self.c, self.sid, "owner", "dev2", preset="custom",
                        comanda=[sys.executable], spawn=False, trezire="dirijat")
        cod, r = api.handle(self.c, "POST", f"/api/v1/sesiuni/{self.sid}/secretar", {},
                            {"de": "owner", "handle": "sec", "trece_ceilalti_chemat": True})
        self.assertEqual(cod, 200)
        self.assertEqual(r["secretar"], "sec")
        self.assertEqual(sorted(r["trecuti_pe_chemat"]), ["dev1", "dev2"])
        self.assertEqual(acp.get_agent(self.c, self.sid, "dev1")["trezire"], "chemat")
        self.assertEqual(acp.get_agent(self.c, self.sid, "dev2")["trezire"], "chemat")
        self.assertEqual(acp.get_agent(self.c, self.sid, "sec")["trezire"], "mereu")

    def test_p3_drepturi_local_ollama_secretar_delegabili_doar_netreziti(self):
        acp.start_agent(self.c, self.sid, "owner", "loc", preset="ollama",
                        comanda=[sys.executable], spawn=False)
        acp.start_agent(self.c, self.sid, "owner", "dev-chemat", preset="custom",
                        comanda=[sys.executable], spawn=False, trezire="chemat")
        acp.start_agent(self.c, self.sid, "owner", "dev-mereu", preset="custom",
                        comanda=[sys.executable], spawn=False, trezire="mereu")
        self.c.execute("UPDATE acp_agents SET status='activ', pid=? WHERE session=?", (os.getpid(), self.sid))
        core.set_secretar(self.c, self.sid, "loc")
        self.c.commit()

        sup = self._sup("loc")
        rand_toti = {"message_n": 99, "de": "owner", "catre": "toți", "tip": "info", "text": "repară testul X",
                     "privat": 0, "raspuns_la": None}
        dr = sup._drepturi_local(rand_toti)
        self.assertEqual(dr["nivel"], "tot")
        # secretarul preia mesajul și pentru «mereu»: netrezit, deci i se poate delega
        self.assertEqual(sorted(dr["delegabili"]), ["dev-chemat", "dev-mereu"])

        # promptul Ollama-secretar când are delegabili ÎI PERMITE să delege, nu îl pune pe [[tac]] (#2)
        prompt_loc, _ = sup._prompt_local([rand_toti])
        self.assertIn("trimite_agentului", prompt_loc)
        self.assertIn("dev-chemat", prompt_loc)
        self.assertNotIn("nu te apuca de ea", prompt_loc)

        # fără colegi porniți, delegabili e gol și nivelul nu devine «tot»
        self.c.execute("UPDATE acp_agents SET status='oprit' WHERE session=? AND handle<>'loc'", (self.sid,))
        dr2 = sup._drepturi_local(rand_toti)
        self.assertEqual(dr2["delegabili"], [])
        self.assertNotEqual(dr2["nivel"], "tot")
        prompt_loc2, _ = sup._prompt_local([rand_toti])
        self.assertIn("nu există colegi disponibili", prompt_loc2)


if __name__ == "__main__":
    unittest.main()
