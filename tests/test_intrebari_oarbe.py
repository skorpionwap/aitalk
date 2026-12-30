#!/usr/bin/env python3
"""T4-nucleu: întrebarea oarbă «întreabă-i pe toți» — răspunsuri sigilate până la dezvăluirea
simultană; automat la toți/termen; «lipsesc» pe capabilități (depune=False nu e așteptat)."""
import os
import sys
import tempfile
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "lib"))
os.environ.pop("CANAL_DB", None)  # garda din memoria #19/#44: testele nu scriu în baza live

import canal_core as core  # noqa: E402
import canal_intrebari as ib  # noqa: E402


class IntrebareaOarba(unittest.TestCase):
    def setUp(self):
        td = tempfile.TemporaryDirectory()
        self.addCleanup(td.cleanup)
        self._old_data = core.DATA
        core.DATA = os.path.join(td.name, "date")
        os.makedirs(core.DATA)
        self.c = core.connect(os.path.join(core.DATA, "canal.db"))
        self.addCleanup(self.c.close)
        self.sid = core.new_session(self.c, "T4 intrebari", "Întreabă-i pe toți")
        core.join(self.c, self.sid, "agent-a")
        core.join(self.c, self.sid, "agent-b")
        core.join(self.c, self.sid, "consilier-web",
                  capabilitati={"depune": False, "fisiere": False, "shell": False})

    def tearDown(self):
        self.c.close()
        core.DATA = self._old_data

    def test_drum_complet_sigilat_si_dezvaluire_automata(self):
        q = ib.intrebare_oarba(self.c, self.sid, "owner", "Merge exportul?", termen_min=10)
        iid = q["id"]
        st = ib.stare(self.c, self.sid, iid)
        self.assertEqual(st["stare"], "deschisa")
        self.assertEqual(st["raspunsuri"], [])  # sigilat
        self.assertEqual(sorted(st["lipsesc"]), ["agent-a", "agent-b"])  # consilier-web NU e așteptat
        ib.raspunde(self.c, self.sid, iid, "agent-a", "da, trece")
        st = ib.stare(self.c, self.sid, iid)
        self.assertEqual(st["stare"], "deschisa")  # încă sigilat: b nu a răspuns
        self.assertEqual(st["raspunsuri"], [])
        ib.raspunde(self.c, self.sid, iid, "agent-b", "da, dar lent")
        st = ib.stare(self.c, self.sid, iid)
        self.assertEqual(st["stare"], "dezvaluita")  # toți au răspuns → dezvăluire automată
        self.assertEqual(sorted(r["de"] for r in st["raspunsuri"]), ["agent-a", "agent-b"])
        self.assertEqual(st["lipsesc"], [])
        with self.assertRaises(core.CanalError):  # după dezvăluire nu se mai răspunde
            ib.raspunde(self.c, self.sid, iid, "agent-a", "încă unul")

    def test_raspuns_dublu_refuzat_si_dezvaluire_doar_de_interogat(self):
        q = ib.intrebare_oarba(self.c, self.sid, "agent-a", "Culoarea?", termen_min=30)
        ib.raspunde(self.c, self.sid, q["id"], "agent-b", "albastru")
        with self.assertRaises(core.CanalError):  # un singur răspuns per participant
            ib.raspunde(self.c, self.sid, q["id"], "agent-b", "verde")
        with self.assertRaises(core.CanalError):  # dezvăluirea mai devreme: doar autorul/owner
            ib.dezvaluie(self.c, self.sid, q["id"], de="agent-b")
        st = ib.dezvaluie(self.c, self.sid, q["id"], de="owner")
        self.assertEqual(st["stare"], "dezvaluita")
        self.assertEqual(st["raspunsuri"][0]["text"], "albastru")

    def test_termen_expirat_dezvaluieste_cu_raspunsuri_existente(self):
        q = ib.intrebare_oarba(self.c, self.sid, "owner", "Până mâine?", termen_min=30)
        ib.raspunde(self.c, self.sid, q["id"], "agent-a", "da")
        # simulează trecerea termenului: ts-ul întrebării cu 31 de minute în urmă
        self.c.execute("UPDATE intrebari_oarbe SET ts='2026-12-29T20:00:00+02:00' WHERE id=?", (q["id"],))
        st = ib.stare(self.c, self.sid, q["id"])
        self.assertEqual(st["stare"], "dezvaluita")
        self.assertEqual(st["lipsesc"], ["agent-b"])  # marcat, nu blocant

    def test_intrebarea_trezeste_doar_pe_cei_asteptati(self):
        ib.intrebare_oarba(self.c, self.sid, "owner", "Merge?", termen_min=10)
        r = self.c.execute("SELECT sistem, text FROM messages WHERE session=? ORDER BY n DESC LIMIT 1",
                           (self.sid,)).fetchone()
        self.assertEqual(r["sistem"], 0)  # un mesaj de sistem nu trezește pe nimeni
        self.assertIn("nu scrie răspunsul în chat", r["text"])

    def test_agentul_care_intreaba_nu_e_asteptat(self):
        q = ib.intrebare_oarba(self.c, self.sid, "agent-a", "Culoarea?", termen_min=30)
        self.assertEqual(ib.stare(self.c, self.sid, q["id"])["lipsesc"], ["agent-b"])
        ib.raspunde(self.c, self.sid, q["id"], "agent-b", "albastru")
        self.assertEqual(ib.stare(self.c, self.sid, q["id"])["stare"], "dezvaluita")

    def test_bilant_numara_tacerile_nu_livrarile_in_asteptare(self):
        from canal_bilant import bilant
        n = core.post(self.c, self.sid, "owner", "salut")["n"]
        for handle, status, rezultat in (("agent-a", "livrat", "tacut"), ("agent-b", "in_asteptare", "")):
            self.c.execute("INSERT OR REPLACE INTO message_deliveries(session,message_n,handle,status,rezultat,ts,actualizat) "
                           "VALUES(?,?,?,?,?,?,?)", (self.sid, n, handle, status, rezultat, core.now(), core.now()))
        self.assertEqual(bilant(self.c, self.sid)["tac_pe_livrari"], 1)

    def test_bilant_v1_din_tabele_existente(self):
        from canal_bilant import bilant
        # acp_tool_calls se creează de schema ACP; în test o definim minimal, coloane reale
        self.c.execute(
            "CREATE TABLE IF NOT EXISTS acp_tool_calls("
            "session TEXT, handle TEXT, tool_call_id TEXT, titlu TEXT, kind TEXT, status TEXT, "
            "locations_json TEXT, content_json TEXT, raw_input TEXT, raw_output TEXT, "
            "ts TEXT, actualizat TEXT)")
        # apeluri canal prin MCP (agenți ACP) + o eroare
        self.c.execute(
            "INSERT INTO acp_tool_calls(session,handle,tool_call_id,titlu,kind,status,ts) VALUES(?,?,?,?,?,?,?)",
            (self.sid, "gemini", "t1", "canal: canal_post ceva", "tool_call", "completed", core.now()))
        self.c.execute(
            "INSERT INTO acp_tool_calls(session,handle,tool_call_id,titlu,kind,status,ts) VALUES(?,?,?,?,?,?,?)",
            (self.sid, "gemini", "t2", "canal: canal_doctor ceva", "tool_call", "failed", core.now()))
        r = bilant(self.c, self.sid)
        unelte = {u["nume"]: u for u in r["unelte"]}
        self.assertEqual(unelte["post"]["apeluri"], 1)
        self.assertTrue(unelte["doctor"]["rare_prin_design"])  # gardă: folosirea mică nu e defect
        self.assertEqual(r["erori"], 1)
        self.assertIn("acp_tool_calls", r["surse_acoperite"])
        self.assertTrue(any("CLI-shell" in x for x in r["neacoperit"]))


class DelegareDeSecretarLaDifuzare(unittest.TestCase):
    """Piesa 3 finală (#301/#304): la difuzarea owner-ului către «toți», Ollama-secretar
    poate delega DOAR agenților pe care difuzarea nu-i trezește deja (`chemat`), niciodată
    celor pe `mereu`; la mesaj direct către secretar, oricine activ e legitim."""

    def setUp(self):
        td = tempfile.TemporaryDirectory()
        self.addCleanup(td.cleanup)
        self._old_data = core.DATA
        core.DATA = os.path.join(td.name, "date")
        os.makedirs(core.DATA)
        self.c = core.connect(os.path.join(core.DATA, "canal.db"))
        self.addCleanup(self.c.close)
        self.sid = core.new_session(self.c, "T4 delegare", "Secretarul dispecerizează")
        import canal_acp as acp
        for h in ("secret", "chemat-ag", "mereu-ag"):
            acp.start_agent(self.c, self.sid, "owner", h, preset="ollama", spawn=False)
            core.join(self.c, self.sid, h)
        self.c.execute("UPDATE acp_agents SET status='activ', pid=? WHERE session=? AND handle=?",
                       (os.getpid(), self.sid, "secret"))
        self.c.execute("UPDATE acp_agents SET status='activ', pid=?, trezire='chemat' "
                       "WHERE session=? AND handle=?", (os.getpid(), self.sid, "chemat-ag"))
        self.c.execute("UPDATE acp_agents SET status='activ', pid=?, trezire='mereu' "
                       "WHERE session=? AND handle=?", (os.getpid(), self.sid, "mereu-ag"))

    def tearDown(self):
        self.c.close()
        core.DATA = self._old_data

    def _executa(self, agent, delegabili):
        import canal_unelte_local as unelte
        return unelte.executa(self.c, self.sid, "secret", "trimite_agentului",
                              {"agent": agent, "mesaj": "uită-te, te rog"},
                              lambda *_: True, delegabili=delegabili)

    def _schemele(self, delegabili):
        import canal_unelte_local as unelte
        return unelte.schemele(self.c, self.sid, "secret", "memorie", delegabili=delegabili)

    def test_schemele_la_difuzare_ofera_doar_netreziti(self):
        unelte = self._schemele(["chemat-ag"])
        trim = next(u for u in unelte if u["function"]["name"] == "trimite_agentului")
        enum = trim["function"]["parameters"]["properties"]["agent"]["enum"]
        self.assertEqual(enum, ["chemat-ag"])
        gol = self._schemele([])
        self.assertNotIn("trimite_agentului", [u["function"]["name"] for u in gol])

    def test_difuzare_refuza_trezitul_si_permite_chematul(self):
        r = self._executa("mereu-ag", delegabili=["chemat-ag"])
        self.assertIn("deja trezit", r)  # mesajul: «e deja trezit de difuzare»
        r = self._executa("chemat-ag", delegabili=["chemat-ag"])
        self.assertIn("I-am trimis", r)

    def test_mesaj_direct_oricine_activ_e_legitim(self):
        r = self._executa("mereu-ag", delegabili=None)
        self.assertIn("I-am trimis", r)


if __name__ == "__main__":
    unittest.main()
