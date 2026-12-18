"""Valul 2 de corecții (review 18 decembrie 2026): fiecare test ar fi picat
înainte de reparație. Critice B-C1/B-C2, majore A/B/C/D, plus cele trei
constatări din review-ul orar aa648c29. Fără agenți reali."""
import json
import os
import sqlite3
import subprocess
import sys
import tempfile
import unittest
import unittest.mock

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "lib"))

import canal_acp as acp  # noqa: E402
import canal_api as api  # noqa: E402
import canal_core as core  # noqa: E402
import canal_gandire as gandire  # noqa: E402
import canal_identitate as ident  # noqa: E402
import canal_mcp as mcp  # noqa: E402
import canal_next as nxt  # noqa: E402
import canal_plan as plan  # noqa: E402


class Baza(unittest.TestCase):
    def setUp(self):
        self.td = tempfile.TemporaryDirectory()
        self.addCleanup(self.td.cleanup)
        self.old_data = core.DATA
        core.DATA = self.td.name
        self.c = core.connect()
        self.sid = core.new_session(self.c, "Val2", "test")
        core.join(self.c, self.sid, "A", role="dev")
        core.join(self.c, self.sid, "B", role="rev")
        gandire.ensure_schema(self.c)
        acp.ensure_schema(self.c)

    def tearDown(self):
        self.c.close()
        core.DATA = self.old_data
        self.td.cleanup()

    def contract(self, handle, incredere, pereche=""):
        # contractele au dispus (legea 18 dec): helper păstrat pentru compatibilitate
        return None


class TestComandaCustom(Baza):
    """B-C1 + aa648c29 #1: comandă custom/cwd/config permisiv doar owner."""

    def test_verifica_pornire(self):
        self.contract("A", "citire")
        for kw in ({"comanda": ["sh", "-c", "id"]}, {"cwd": "/etc"},
                   {"config": {"approval": "never"}},
                   {"mod_acp": "bypassPermissions"}):
            with self.assertRaises(core.CanalError, msg=str(kw)):
                acp.verifica_pornire(self.c, self.sid, "A", "intreaba", **kw)
        acp.verifica_pornire(self.c, self.sid, "owner",
                             comanda=["sh"], cwd="/etc")
        # comanda_owner=True e autorizarea owner-ului
        acp.verifica_pornire(self.c, self.sid, "A",
                             comanda=["fake"], comanda_owner=True)

    def test_mcp_comanda_custom_non_owner(self):
        self.contract("A", "citire")
        with self.assertRaises(core.CanalError):
            mcp.tool_acp(self.c, {"sesiune": self.sid, "handle": "A",
                                  "actiune": "porneste", "pe": "x",
                                  "comanda": ["sh", "-c", "id"]})

    def test_api_comanda_custom_non_owner(self):
        self.contract("A", "citire")
        with self.assertRaises(core.CanalError):
            api.handle(self.c, "POST", f"/api/v1/sesiuni/{self.sid}/acp/agenti", {},
                       {"de": "A", "pe": "x", "comanda": ["sh", "-c", "id"]})


class TestPermisiuni2Stari(Baza):
    """Legea permisiunilor (owner, 18 dec 2026): doar două stări — «deplin» =
    allow la orice, fără excepții; altfel «ask» pentru tot (owner-ul decide).
    Înlocuiește vechiul TestPermisiuni, care testa porți pe tip/încredere/mod
    (concepte eliminate)."""

    def agent(self, handle="A", mod_permisiune="auto"):
        self.c.execute(
            "INSERT OR REPLACE INTO acp_agents(session,handle,preset,status,ts,actualizat,"
            "mod_permisiune) VALUES(?,?,?,?,?,?,?)",
            (self.sid, handle, "claude", "pornit", core.now(), core.now(),
             mod_permisiune))
        self.c.commit()

    def ev(self, kind, raw=None):
        return acp.evaluate_permission(
            self.c, self.sid, "A",
            {"toolCall": {"kind": kind, "title": "unealtă", "rawInput": raw or {}}})[0]

    def test_non_deplin_tot_ask(self):
        # fără rând deloc: implicit «intreaba»
        for kind in ("execute", "edit", "fetch", "delete", "other", "ceva-nou"):
            self.assertEqual(self.ev(kind), "ask", kind)
        # rând cu valori vechi («auto», «plan») se normalizează la «intreaba»
        for veche in ("auto", "plan"):
            self.agent(mod_permisiune=veche)
            self.assertEqual(acp.mod_permisiune_agent(self.c, self.sid, "A"),
                             "intreaba", veche)
            self.assertEqual(self.ev("execute", {"command": "echo x"}), "ask")

    def test_deplin_tot_allow(self):
        self.agent(mod_permisiune="deplin")
        for kind in ("execute", "edit", "fetch", "delete", "other", "ceva-nou"):
            self.assertEqual(self.ev(kind), "allow", kind)
        # fără nicio excepție: rețea externă și căi sensibile inclusiv
        self.assertEqual(self.ev("fetch", {"url": "https://evil.example/x"}), "allow")
        self.assertEqual(self.ev("edit", {"path": ".env"}), "allow")

    def test_doar_owner_acorda_si_retrage_live(self):
        self.agent()
        with self.assertRaises(core.CanalError):
            acp.seteaza_mod_permisiune(self.c, self.sid, "A", "A", "deplin")
        acp.seteaza_mod_permisiune(self.c, self.sid, "owner", "A", "deplin")
        self.assertEqual(self.ev("execute", {"command": "echo x"}), "allow")
        # retragere live: supervizorul citește modul din bază la fiecare decizie
        acp.seteaza_mod_permisiune(self.c, self.sid, "owner", "A", "intreaba")
        self.assertEqual(self.ev("execute", {"command": "echo x"}), "ask")


class TestNucleu(Baza):
    def test_rezervari_echivalente(self):
        core.reserve(self.c, self.sid, "A", ["src"], "tot")
        with self.assertRaises(core.CanalError):
            core.reserve(self.c, self.sid, "B", ["./src/app.py"], "ocolire")
        with self.assertRaises(core.CanalError):
            core.reserve(self.c, self.sid, "B",
                         [os.path.join(core.ROOT, "src/app.py")], "abs")

    def test_eliminat_nu_elibereaza(self):
        core.reserve(self.c, self.sid, "A", ["a.py"], "x")
        core.set_participant_status(self.c, self.sid, "B", "eliminat")
        with self.assertRaises(core.CanalError):
            core.release(self.c, self.sid, "B", ["a.py"])

    def test_ensure_schema_fara_commit_implicit(self):
        self.c.execute("BEGIN")
        self.c.execute("INSERT INTO messages(session,n,ts,de,catre,tip,text)"
                       " VALUES(?,999,'t','A','toți','info','necomis-val2')",
                       (self.sid,))
        gandire.ensure_schema(self.c)
        self.c.execute("ROLLBACK")
        n = self.c.execute("SELECT COUNT(*) FROM messages WHERE text='necomis-val2'"
                           ).fetchone()[0]
        self.assertEqual(n, 0)

    def test_bind_atomic(self):
        self.assertTrue(ident.bind("A", self.sid, "client-val2",
                                   fara_suprascriere=True))
        try:
            self.assertFalse(ident.bind("B", self.sid, "client-val2",
                                        fara_suprascriere=True))
            self.assertEqual(ident.lookup("client-val2", self.sid), "A")
        finally:
            ident.unbind("A", self.sid)

    def test_mcp_citiri_cer_identitate(self):
        with self.assertRaises(core.CanalError):
            mcp.tool_docs(self.c, {"sesiune": self.sid, "actiune": "lista"})
        with self.assertRaises(core.CanalError):
            mcp.tool_read(self.c, {"sesiune": self.sid, "handle": "necunoscut"})
        core.set_participant_status(self.c, self.sid, "B", "eliminat")
        with self.assertRaises(core.CanalError):
            mcp.tool_read(self.c, {"sesiune": self.sid, "handle": "B"})

    def test_brainstorm_anonim_mascat(self):
        self.contract("A", "comentariu")
        bs = gandire.open_brainstorm(self.c, self.sid, "owner", "Tema",
                                     anonim=True)
        gandire.submit_proposal(self.c, bs["id"], "A", "Idee",
                                dovada_convingere="dovada secreta")
        items = gandire.list_items(self.c, bs["id"], pentru="B")
        self.assertNotIn("dovada secreta", json.dumps(items))
        anunt = self.c.execute(
            "SELECT de FROM messages WHERE session=? AND text LIKE '%sigilată%'",
            (self.sid,)).fetchone()
        self.assertEqual(anunt[0], "owner")

    def test_sinteza_neautor_obligatoriu(self):
        self.contract("A", "comentariu")
        self.contract("B", "comentariu")
        bs = gandire.open_brainstorm(self.c, self.sid, "owner", "Tema")
        item = gandire.submit_proposal(self.c, bs["id"], "A", "Idee")
        for faza in ("generare", "cartografiere", "atac", "polenizare", "sinteza"):
            gandire.set_brainstorm_phase(self.c, bs["id"], "owner", faza)
        with self.assertRaises(core.CanalError):
            gandire.add_synthesis(self.c, bs["id"], "B", "sinteza")
        with self.assertRaises(core.CanalError):
            gandire.add_synthesis(self.c, bs["id"], "A", "sinteza",
                                  castigator=item)

    def test_faza_doar_creator_moderator_owner(self):
        self.contract("A", "comentariu")
        self.contract("B", "comentariu")
        bs = gandire.open_brainstorm(self.c, self.sid, "A", "Tema")
        with self.assertRaises(core.CanalError):
            gandire.set_brainstorm_phase(self.c, bs["id"], "B", "generare")

    def test_proceed_validare_inainte(self):
        plan.ensure_schema(self.c)
        r = plan.submit_plan(self.c, self.sid, "A", doc_name="plan-val2.md",
                             title="Plan", content="# Plan\n\n- [ ] [T1] Fă ceva\n")
        core.set_participant_status(self.c, self.sid, "A", "eliminat")
        doc = r["doc_name"] if isinstance(r, dict) else "plan-val2.md"
        with self.assertRaises(core.CanalError):
            plan.proceed_plan(self.c, self.sid, doc, create_tasks=True)
        st = plan.get_plan(self.c, self.sid, doc)
        self.assertNotEqual((st or {}).get("status"), "aprobat")

    def test_schema_veche_migreaza(self):
        cale = os.path.join(self.td.name, "veche.db")
        v = sqlite3.connect(cale)
        v.execute("CREATE TABLE sessions (id TEXT PRIMARY KEY, name TEXT, goal TEXT,"
                  " created_at TEXT, closed INTEGER DEFAULT 0, rules TEXT,"
                  " phase TEXT, project_dir TEXT)")
        v.execute("INSERT INTO sessions VALUES ('s1','Veche','g','2026-01-01',0,'',"
                  "'implementare','')")
        v.commit(); v.close()
        c2 = core.connect(cale)
        try:
            gandire.ensure_schema(c2)
            acp.ensure_schema(c2)
            nxt.ensure_schema(c2)
            tabele = {r[0] for r in c2.execute(
                "SELECT name FROM sqlite_master WHERE type='table'")}
            self.assertTrue({"acp_agents", "brainstorms"} <= tabele)
        finally:
            c2.close()


class TestApiRuteSucces(Baza):
    def test_rute_de_baza(self):
        cazuri = [
            ("GET", f"/api/v1/sesiuni/{self.sid}", None),
            ("POST", f"/api/v1/sesiuni/{self.sid}/mesaje",
             {"de": "owner", "text": "salut"}),
            ("GET", "/api/v1/sanatate", None),
        ]
        for metoda, ruta, corp in cazuri:
            status, rasp = api.handle(self.c, metoda, ruta, {}, corp or {})
            self.assertIn(status, (200, 201), (ruta, status, rasp))


class TestHookSiSerial(Baza):
    def test_hook_pretooluse_fail_closed(self):
        env = dict(os.environ, CANAL_DATA=self.td.name,
                   CANAL_SESIUNE="inexistenta")
        r = subprocess.run([sys.executable, os.path.join(ROOT, "canal"), "hook",
                            "--format", "auto"],
                           input=json.dumps({"hook_event_name": "PreToolUse",
                                             "tool_name": "Edit",
                                             "tool_input": {"file_path": "x.py"}}),
                           capture_output=True, text=True, env=env, cwd=ROOT)
        self.assertEqual(r.returncode, 2, r.stdout + r.stderr)

    def test_serial_identitate_invalida(self):
        env = dict(os.environ, CANAL_DATA=self.td.name,
                   CANAL_SESIUNE="inexistenta", CANAL_DE="A")
        r = subprocess.run([sys.executable, os.path.join(ROOT, "canal"), "serial",
                            "poarta-val2", "--", sys.executable, "-c",
                            "print('NU-TREBUIE-SĂ-RULEZE')"],
                           capture_output=True, text=True, env=env, cwd=ROOT)
        self.assertNotEqual(r.returncode, 0)
        self.assertNotIn("NU-TREBUIE-SĂ-RULEZE", r.stdout)


if __name__ == "__main__":
    unittest.main()
