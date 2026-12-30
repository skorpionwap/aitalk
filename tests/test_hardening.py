import json
import os
import subprocess
import sys
import tempfile
import threading
import unittest
import urllib.error
import urllib.request
from http.server import ThreadingHTTPServer

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "lib"))

import canal_core as core  # noqa: E402
import canal_api as api  # noqa: E402
import canal_digest as dgst  # noqa: E402
import canal_mcp as mcp_mod  # noqa: E402
import canal_next as next_mod  # noqa: E402
import canal_plan as plan_mod  # noqa: E402
import canal_rulari as rulari  # noqa: E402
import canal_server as srv  # noqa: E402


class TestHardeningBatch(unittest.TestCase):
    def setUp(self):
        self.td = tempfile.TemporaryDirectory()
        self.addCleanup(self.td.cleanup)
        self.old_data = core.DATA
        core.DATA = self.td.name
        self.old_db_env = os.environ.get("CANAL_DB")
        self.db_path = os.path.join(self.td.name, "canal.db")
        os.environ["CANAL_DB"] = self.db_path
        self.c = core.connect(self.db_path)
        self.sid = core.new_session(self.c, "Hardening", "test")
        core.join(self.c, self.sid, "agent1", role="dev")
        core.join(self.c, self.sid, "agent2", role="rev")

    def tearDown(self):
        self.c.close()
        core.DATA = self.old_data
        if self.old_db_env is None:
            os.environ.pop("CANAL_DB", None)
        else:
            os.environ["CANAL_DB"] = self.old_db_env
        self.td.cleanup()

    def test_reserve_conflict_does_not_overwrite(self):
        core.reserve(self.c, self.sid, "agent1", ["a.py"], "edit")
        with self.assertRaises(core.CanalError):
            core.reserve(self.c, self.sid, "agent2", ["a.py"], "steal")
        res = {r["path"]: r["handle"] for r in core.reservations(self.c, self.sid)}
        self.assertEqual(res.get("a.py"), "agent1")

    def test_cd_root_does_not_hit_descendant_reservation(self):
        root = os.path.abspath(self.td.name)
        reserved = os.path.join(root, "tests", "a.py")
        read_only = core.shell_candidati(f"cd {root} && echo salut", root)
        self.assertFalse(any(core.cale_atinsa_de(p, reserved) for p in read_only), read_only)

        destructive = core.shell_candidati(f"cd {root} && rm tests/a.py", root)
        self.assertTrue(any(core.cale_atinsa_de(p, reserved) for p in destructive), destructive)

    def test_eliminated_participant_rejected_by_actor_and_post(self):
        core.set_participant_status(self.c, self.sid, "agent2", "eliminat")
        with self.assertRaises(core.CanalError):
            core.post(self.c, self.sid, "agent2", "mesaj interzis")
        with self.assertRaises(core.CanalError):
            core.reserve(self.c, self.sid, "agent2", ["b.py"], "edit")

    def test_analiza_phase_blocks_code_reservation(self):
        self.c.execute("UPDATE sessions SET phase='analiza' WHERE id=?", (self.sid,))
        with self.assertRaises(core.CanalError):
            core.reserve(self.c, self.sid, "agent1", ["src/app.py"], "edit")
        self.assertEqual(core.reserve(self.c, self.sid, "agent1", ["docs/note.md"], "doc"), 1)

    def test_acordat_requires_extern_action_kind(self):
        app_commit = next_mod.request_approval(self.c, self.sid, "agent1", "commit", "a.py", "commit")
        next_mod.decide_approval(self.c, self.sid, app_commit["id"], author="owner", approve=True)
        self.assertFalse(rulari.acordat(self.c, self.sid, "agent1"))

        app_ext = next_mod.request_approval(self.c, self.sid, "agent1", "extern", "build", "deblocare")
        next_mod.decide_approval(self.c, self.sid, app_ext["id"], author="owner", approve=True)
        self.assertTrue(rulari.acordat(self.c, self.sid, "agent1"))

    def test_cmd_serial_preserves_inner_double_dash(self):
        env = dict(os.environ, CANAL_DATA=self.td.name)
        p = subprocess.run(
            [
                os.path.join(ROOT, "canal"),
                "serial",
                "--sesiune",
                self.sid,
                "testgate",
                "--",
                sys.executable,
                "-c",
                "import sys; print('|'.join(sys.argv[1:]))",
                "--",
                "inner",
            ],
            cwd=ROOT,
            env=env,
            capture_output=True,
            text=True,
        )
        self.assertEqual(p.returncode, 0, p.stderr)
        self.assertIn("--|inner", p.stdout)

    def test_rezumat_intrare_advances_cursor(self):
        for i in range(12):
            core.post(self.c, self.sid, "agent1", f"mesaj {i}")
        core.add_task(self.c, self.sid, "agent1", "T-INC", "Sarcina activa")
        txt = dgst.rezumat_intrare(self.c, self.sid, "agent2", tail_msgs=4)
        self.assertIn("Rezumat incremental", txt)
        self.assertIn("T-INC", txt)
        self.assertIn("mesaj 11", txt)
        self.assertNotIn("mesaj 0\n", txt)
        row = self.c.execute("SELECT last_read_n FROM participants WHERE session=? AND handle='agent2'", (self.sid,)).fetchone()
        self.assertEqual(row["last_read_n"], 12)

    def test_integrator_preset_and_dod_unreserved_dirty_check(self):
        self.assertIn("Integrator", next_mod.ROLE_PRESETS)
        dod = next_mod.definition_of_done(self.c, self.sid, root=self.td.name)
        keys = [ch["key"] for ch in dod["checks"]]
        self.assertIn("unreserved_dirty", keys)

    def test_delete_session_removes_data_and_docs(self):
        sid2 = core.new_session(self.c, "De Sters", "test")
        core.join(self.c, sid2, "agent1", role="dev")
        core.post(self.c, sid2, "agent1", "salut")
        core.reserve(self.c, sid2, "agent1", ["x.py"], "edit")
        core.save_doc(self.c, sid2, "note.md", "continut")
        doc_dir = os.path.join(self.td.name, "docs", sid2)
        self.assertTrue(os.path.isdir(doc_dir))
        aid = core.delete_session(self.c, sid2)
        self.assertFalse(os.path.isdir(doc_dir))
        self.assertTrue(os.path.isfile(os.path.join(self.td.name, "arhiva", aid, "documente", "note.md")))
        with self.assertRaises(core.CanalError):
            core.get_session(self.c, sid2)
        self.assertEqual(self.c.execute("SELECT COUNT(*) FROM messages WHERE session=?", (sid2,)).fetchone()[0], 0)
        self.assertEqual(self.c.execute("SELECT COUNT(*) FROM reservations WHERE session=?", (sid2,)).fetchone()[0], 0)

    def test_delete_doc_requires_plan_confirmation_and_owner(self):
        core.save_doc(self.c, self.sid, "plan.md", "# Plan\n\n- pas")
        plan = plan_mod.submit_plan(self.c, self.sid, "owner", doc_name="plan.md", title="Plan",
                                    content="# Plan\n\n- pas")
        plan_mod.add_doc_comment(self.c, self.sid, "plan.md", "agent1", text="comentariu")

        with self.assertRaisesRegex(core.CanalError, "confirmă separat"):
            core.delete_doc(self.c, self.sid, "owner", "plan.md")
        with self.assertRaises(core.CanalError):
            api.handle(self.c, "DELETE", f"/api/v1/sesiuni/{self.sid}/documente/plan.md", {}, {"de": "agent1"})
        with self.assertRaisesRegex(core.CanalError, "fără directoare"):
            core.delete_doc(self.c, self.sid, "owner", "../plan.md", confirm_plan=True)

        code, result = api.handle(self.c, "POST", f"/api/v1/sesiuni/{self.sid}/documente/plan.md/sterge", {},
                                  {"de": "owner", "confirm_plan": True})
        self.assertEqual((code, result["planuri_abandonate"]), (200, 1))
        self.assertEqual(core.list_docs(self.sid), [])
        self.assertEqual(plan_mod.list_doc_comments(self.c, self.sid, "plan.md"), [])
        state = self.c.execute("SELECT status FROM plans WHERE session=? AND doc_name=? AND version=?",
                               (self.sid, "plan.md", plan["version"])).fetchone()["status"]
        self.assertEqual(state, "abandonat")
        with self.assertRaisesRegex(core.CanalError, "nu poate fi aprobat"):
            plan_mod.proceed_plan(self.c, self.sid, "plan.md", "owner")

    def test_join_does_not_reactivate_eliminated_participant(self):
        core.set_participant_status(self.c, self.sid, "agent2", "eliminat")
        with self.assertRaises(core.CanalError):
            core.post(self.c, self.sid, "agent2", "blocat")
        with self.assertRaisesRegex(core.CanalError, "reactivarea o face owner-ul"):
            core.join(self.c, self.sid, "agent2", role="rev")
        self.assertEqual(next(p for p in core.participants(self.c, self.sid)
                              if p["handle"] == "agent2")["status"], "eliminat")

    def test_handover_nested_fields_in_derive_and_rejects_eliminat(self):
        core.add_task(self.c, self.sid, "agent1", "T-HO", "Predare structurata")
        core.reserve(self.c, self.sid, "agent1", ["app.py"], "edit")
        core.handover(
            self.c, self.sid, "agent1", "T-HO", "agent2",
            text="predat", functii="api()", stare_teste="10/10 OK", buguri="niciunul"
        )
        tasks, _ = core.derive(core.board_events(self.c, self.sid))
        t = next(x for x in tasks if x["task"] == "T-HO")
        self.assertEqual(t["predare"]["fisiere"], ["app.py"])
        self.assertEqual(t["predare"]["functii"], "api()")
        self.assertEqual(t["predare"]["stare_teste"], "10/10 OK")
        self.assertEqual(t["predare"]["buguri"], "niciunul")

        core.set_participant_status(self.c, self.sid, "agent2", "eliminat")
        with self.assertRaises(core.CanalError):
            core.handover(self.c, self.sid, "agent1", "T-HO", "agent2", text="nu merge")

    def test_mcp_canal_asteapta_returns_new_message_and_timeout(self):
        core.post(self.c, self.sid, "agent1", "mesaj pentru agent2")
        res = mcp_mod.tool_asteapta(self.c, {"sesiune": self.sid, "handle": "agent2", "timeout": 1})
        self.assertFalse(res["timeout"])
        self.assertEqual(len(res["mesaje_noi"]), 1)
        self.assertEqual(res["mesaje_noi"][0]["text"], "mesaj pentru agent2")
        res2 = mcp_mod.tool_asteapta(self.c, {"sesiune": self.sid, "handle": "agent2", "timeout": 1})
        self.assertTrue(res2["timeout"])
        self.assertEqual(res2["mesaje_noi"], [])

    def test_instalare_proiect_extern_writes_claude_hooks(self):
        with tempfile.TemporaryDirectory() as proj_dir:
            env = dict(os.environ, CANAL_DATA=self.td.name)
            p = subprocess.run(
                [os.path.join(ROOT, "canal"), "instalare", "--sesiune", self.sid, "--client", "claude", "--proiect", proj_dir, "--scrie"],
                cwd=ROOT, env=env, capture_output=True, text=True,
            )
            self.assertEqual(p.returncode, 0, p.stderr)
            self.assertTrue(os.path.isfile(os.path.join(proj_dir, ".claude", "settings.json")))
            self.assertTrue(os.path.isfile(os.path.join(proj_dir, ".mcp.json")))

    def test_instalare_global_claude_works_without_sessions_and_hook_runs(self):
        with tempfile.TemporaryDirectory() as fake_home, tempfile.TemporaryDirectory() as empty_data:
            env = dict(os.environ, HOME=fake_home, CANAL_DATA=empty_data)
            p = subprocess.run(
                [os.path.join(ROOT, "canal"), "instalare", "--client", "claude", "--global", "--scrie"],
                cwd=ROOT, env=env, capture_output=True, text=True,
            )
            self.assertEqual(p.returncode, 0, p.stderr)
            settings_path = os.path.join(fake_home, ".claude", "settings.json")
            mcp_path = os.path.join(fake_home, ".claude.json")
            self.assertTrue(os.path.isfile(settings_path))
            self.assertTrue(os.path.isfile(mcp_path))
            with open(settings_path, encoding="utf-8") as f:
                cfg = json.load(f)
            cmd_start = cfg["hooks"]["SessionStart"][0]["hooks"][0]["command"]
            self.assertNotIn("--sesiune", cmd_start)
            self.assertIn("--format zcode", cmd_start)
            with open(mcp_path, encoding="utf-8") as f:
                mcp = json.load(f)
            self.assertNotIn("env", mcp["mcpServers"]["canal"])

            # Verify generated hook command executes without argparse error even without --sesiune
            p_hook = subprocess.run(
                [os.path.join(ROOT, "canal"), "hook", "--format", "zcode"],
                cwd=ROOT, env=env, input="{}", capture_output=True, text=True,
            )
            self.assertEqual(p_hook.returncode, 0, p_hook.stderr)

    def test_instalare_global_and_proiect_rejected(self):
        with tempfile.TemporaryDirectory() as proj_dir:
            env = dict(os.environ, CANAL_DATA=self.td.name)
            p = subprocess.run(
                [os.path.join(ROOT, "canal"), "instalare", "--client", "claude", "--global", "--proiect", proj_dir],
                cwd=ROOT, env=env, capture_output=True, text=True,
            )
            self.assertNotEqual(p.returncode, 0)

    def test_instalare_antigravity_merges_existing_hooks_and_uses_agy_format(self):
        with tempfile.TemporaryDirectory() as fake_home:
            hooks_dir = os.path.join(fake_home, ".gemini", "antigravity")
            os.makedirs(hooks_dir, exist_ok=True)
            hooks_path = os.path.join(hooks_dir, "hooks.json")
            existing = {
                "hooks": {
                    "SessionStart": [{"matcher": ".*", "hooks": [{"type": "command", "command": "echo custom-start"}]}],
                    "PostToolUse": [{"matcher": ".*", "hooks": [{"type": "command", "command": "echo keep-me"}]}],
                }
            }
            with open(hooks_path, "w", encoding="utf-8") as f:
                json.dump(existing, f)

            env = dict(os.environ, HOME=fake_home, CANAL_DATA=self.td.name)
            p = subprocess.run(
                [os.path.join(ROOT, "canal"), "instalare", "--client", "antigravity", "--global", "--scrie"],
                cwd=ROOT, env=env, capture_output=True, text=True,
            )
            self.assertEqual(p.returncode, 0, p.stderr)
            self.assertTrue(os.path.isfile(hooks_path + ".bak"))

            with open(hooks_path, encoding="utf-8") as f:
                merged = json.load(f)
            self.assertIn("PostToolUse", merged["hooks"])
            self.assertEqual(merged["hooks"]["PostToolUse"][0]["hooks"][0]["command"], "echo keep-me")
            start_cmds = [h["command"] for g in merged["hooks"]["SessionStart"] for h in g["hooks"]]
            self.assertIn("echo custom-start", start_cmds)
            portal_start = [c for c in start_cmds if "hook" in c]
            self.assertEqual(len(portal_start), 1)
            self.assertIn("--format agy", portal_start[0])
            self.assertNotIn("--format zcode", portal_start[0])
            self.assertNotIn("--sesiune", portal_start[0])

    def test_http_delete_session_requires_explicit_s(self):
        httpd = ThreadingHTTPServer(("127.0.0.1", 0), srv.Handler)
        t = threading.Thread(target=httpd.serve_forever, daemon=True)
        t.start()
        try:
            port = httpd.server_address[1]
            req = urllib.request.Request(
                f"http://127.0.0.1:{port}/api/session/delete",
                data=b"{}",
                headers={"Content-Type": "application/json"},
                method="POST",
            )
            with self.assertRaises(urllib.error.HTTPError) as ctx:
                urllib.request.urlopen(req, timeout=5)
            self.assertEqual(ctx.exception.code, 400)
            ctx.exception.close()
            # Original session still exists
            self.assertEqual(core.get_session(self.c, self.sid)["id"], self.sid)
        finally:
            httpd.shutdown()
            httpd.server_close()

    def test_planning_doc_path_blocks_code_inside_docs_and_traversal(self):
        self.assertTrue(plan_mod.is_planning_doc_path("docs/plan.md"))
        self.assertTrue(plan_mod.is_planning_doc_path("data/docs/ses-1/note.txt"))
        self.assertFalse(plan_mod.is_planning_doc_path("docs/exploit.py"))
        self.assertFalse(plan_mod.is_planning_doc_path("src/docs/handler.js"))
        self.assertFalse(plan_mod.is_planning_doc_path("../docs/plan.md"))
        self.assertFalse(plan_mod.is_planning_doc_path("/tmp/docs/plan.md"))

    def test_proceed_plan_rejects_inlocuit_version(self):
        core.join(self.c, self.sid, "owner", role="owner")
        plan_mod.submit_plan(self.c, self.sid, "agent1", "plan.md", "Plan v1", "# Plan\n## Pas 1\n")
        plan_mod.submit_plan(self.c, self.sid, "agent1", "plan.md", "Plan v2", "# Plan\n## Pas 2\n")
        with self.assertRaises(core.CanalError):
            plan_mod.proceed_plan(self.c, self.sid, "plan.md", author="owner", version=1)

    def test_http_skill_works_without_sessions_and_post_without_content_length_returns_411(self):
        import http.client
        with tempfile.TemporaryDirectory() as empty_data, tempfile.TemporaryDirectory() as fake_root:
            old_data, old_root = core.DATA, core.ROOT
            core.DATA, core.ROOT = empty_data, fake_root
            httpd = ThreadingHTTPServer(("127.0.0.1", 0), srv.Handler)
            t = threading.Thread(target=httpd.serve_forever, daemon=True)
            t.start()
            try:
                port = httpd.server_address[1]
                req = urllib.request.Request(
                    f"http://127.0.0.1:{port}/api/skill",
                    data=json.dumps({"de": "owner", "name": "test-skill", "text": "# Skill\n"}).encode("utf-8"),
                    headers={"Content-Type": "application/json"},
                    method="POST",
                )
                with urllib.request.urlopen(req, timeout=5) as resp:
                    self.assertEqual(resp.status, 200)
                self.assertTrue(os.path.isfile(os.path.join(fake_root, ".agents", "skills", "test-skill", "SKILL.md")))

                conn = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
                conn.putrequest("POST", "/api/skill", skip_accept_encoding=True)
                conn.putheader("Content-Type", "application/json")
                conn.endheaders()
                r = conn.getresponse()
                r.read()
                conn.close()
                self.assertEqual(r.status, 411)
            finally:
                httpd.shutdown()
                httpd.server_close()
                core.DATA, core.ROOT = old_data, old_root
