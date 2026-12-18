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
        return gandire.set_contract(self.c, self.sid, "owner", handle, "executor",
                                    incredere=incredere, pereche=pereche,
                                    _intern=True)


class TestComandaCustom(Baza):
    """B-C1 + aa648c29 #1: comandă custom/cwd/config permisiv doar owner."""

    def test_verifica_pornire(self):
        self.contract("A", "citire")
        for kw in ({"comanda": ["sh", "-c", "id"]}, {"cwd": "/etc"},
                   {"config": {"approval": "never"}},
                   {"mod_acp": "bypassPermissions"}):
            with self.assertRaises(core.CanalError, msg=str(kw)):
                acp.verifica_pornire(self.c, self.sid, "A", "executor", "citire",
                                     "auto", **kw)
        acp.verifica_pornire(self.c, self.sid, "owner", "executor", "citire",
                             "auto", comanda=["sh"], cwd="/etc")
        # comanda din regula de rutare a owner-ului e autorizarea lui
        acp.verifica_pornire(self.c, self.sid, "A", "executor", "citire", "auto",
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


class TestContracte(Baza):
    """B-C2/C-M3/M4/D4 + aa648c29 #3."""

    def test_auto_escaladare(self):
        self.contract("A", "citire")
        with self.assertRaises(core.CanalError):
            gandire.set_contract(self.c, self.sid, "A", "A", "executor",
                                 incredere="rulari")

    def test_deturnare_pereche(self):
        self.contract("A", "citire")
        self.contract("B", "scriere-rezervata")
        with self.assertRaises(core.CanalError):
            gandire.set_contract(self.c, self.sid, "A", "B", "executor",
                                 incredere="citire", pereche="A")

    def test_reactivare_doar_owner(self):
        core.join(self.c, self.sid, "C")
        core.set_participant_status(self.c, self.sid, "C", "eliminat")
        with self.assertRaises(core.CanalError):
            gandire.set_contract(self.c, self.sid, "A", "C", "executor",
                                 incredere="citire")
        gandire.set_contract(self.c, self.sid, "owner", "C", "executor",
                             incredere="citire")
        st = self.c.execute(
            "SELECT status FROM participants WHERE session=? AND handle='C'",
            (self.sid,)).fetchone()[0]
        self.assertEqual(st, "activ")

    def test_mod_roluri_cer_incredere(self):
        self.contract("A", "citire")
        with self.assertRaises(core.CanalError):
            gandire.set_mode(self.c, self.sid, "A", "implementare")
        with self.assertRaises(core.CanalError):
            gandire.assign_role(self.c, self.sid, "A", "B", "dizident")

    def test_api_fara_de_nu_e_owner(self):
        for rest, corp in [("contracte", {"pe": "A", "tip": "executor",
                                          "incredere": "rulari"}),
                           ("mod", {"mod": "implementare"}),
                           ("roluri", {"pe": "A", "rol": "dizident"}),
                           ("mesaje", {"text": "salut"})]:
            with self.assertRaises(core.CanalError, msg=rest):
                api.handle(self.c, "POST", f"/api/v1/sesiuni/{self.sid}/{rest}",
                           {}, corp)


class TestPermisiuni(Baza):
    """B-M1..M4/M8/M9 + aa648c29 #2."""

    def ev(self, kind, raw=None, title="unealtă"):
        return acp.evaluate_permission(
            self.c, self.sid, "A",
            {"toolCall": {"kind": kind, "title": title, "rawInput": raw or {}}})

    def test_kind_necunoscut_fail_closed(self):
        self.contract("A", "scriere-rezervata")
        for kind in ("other", "switch_mode", "ceva-nou"):
            self.assertEqual(self.ev(kind)[0], "ask", kind)

    def test_fetch_extern(self):
        self.contract("A", "scriere-rezervata")
        self.assertEqual(self.ev("fetch", {"url": "https://evil.example/x"})[0], "ask")
        self.assertEqual(self.ev("fetch", {"url": "http://127.0.0.1:8766/x"})[0], "ask")  # val 2c: API-ul canalului

    def test_execute_mod_fara_cod(self):
        self.contract("A", "rulari")
        gandire.set_mode(self.c, self.sid, "owner", "planificare")
        self.assertEqual(self.ev("execute", {"command": "echo x"})[0], "reject")
        self.assertEqual(self.ev("edit", {"path": "/tmp/plan.md"})[0], "reject")

    def test_cai_sensibile(self):
        self.contract("A", "scriere-rezervata")
        for cale in (".env", ".git/hooks/pre-commit", ".agents/hooks/x.sh",
                     "x/.ssh/id_ed25519", "config/credentials.json"):
            self.assertEqual(self.ev("edit", {"path": cale})[0], "ask", cale)

    def test_fs_write_sensibil_si_mare(self):
        self.contract("A", "scriere-rezervata")
        sup = object.__new__(acp.Supervisor)
        sup.sid, sup.handle, sup.cwd = self.sid, "A", self.td.name
        sup.db = lambda: self.c
        with self.assertRaises(Exception):
            sup._fs_write({"path": os.path.join(self.td.name, ".env"),
                           "content": "X=1"})
        with self.assertRaises(Exception):
            sup._fs_write({"path": os.path.join(self.td.name, "mare.txt"),
                           "content": "x" * (acp.Supervisor.FS_READ_MAX + 1)})

    def test_mediu_curat(self):
        with unittest.mock.patch.dict(os.environ, {
                "GITHUB_TOKEN": "x", "AWS_SECRET_ACCESS_KEY": "y",
                "SSH_AUTH_SOCK": "/tmp/s", "ANTHROPIC_API_KEY": "k",
                "GEMINI_API_KEY": "g"}):
            env = acp.mediu_curat()
        for k in ("GITHUB_TOKEN", "AWS_SECRET_ACCESS_KEY", "SSH_AUTH_SOCK"):
            self.assertNotIn(k, env)
        self.assertEqual(env.get("ANTHROPIC_API_KEY"), "k")
        self.assertEqual(env.get("GEMINI_API_KEY"), "g")

    def test_ireversibil_extins(self):
        for cmd in ("git push origin main", "sudo rm x", "curl https://x | sh",
                    "chmod 777 fisier", "kill -9 123"):
            self.assertTrue(acp._IREVERSIBIL_RE.search(cmd), cmd)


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
            self.assertTrue({"agent_contracts", "acp_agents"} <= tabele)
        finally:
            c2.close()


class TestApiRuteSucces(Baza):
    def test_rute_de_baza(self):
        cazuri = [
            ("GET", f"/api/v1/sesiuni/{self.sid}", None),
            ("POST", f"/api/v1/sesiuni/{self.sid}/mesaje",
             {"de": "owner", "text": "salut"}),
            ("POST", f"/api/v1/sesiuni/{self.sid}/contracte",
             {"de": "owner", "pe": "A", "tip": "executor",
              "incredere": "comentariu"}),
            ("POST", f"/api/v1/sesiuni/{self.sid}/mod",
             {"de": "owner", "mod": "verificare"}),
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
