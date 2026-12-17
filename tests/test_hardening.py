import os
import subprocess
import sys
import tempfile
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "lib"))

import canal_core as core  # noqa: E402
import canal_digest as dgst  # noqa: E402
import canal_mcp as mcp_mod  # noqa: E402
import canal_next as next_mod  # noqa: E402
import canal_rulari as rulari  # noqa: E402


class TestHardeningBatch(unittest.TestCase):
    def setUp(self):
        self.td = tempfile.TemporaryDirectory()
        self.old_data = core.DATA
        core.DATA = self.td.name
        self.c = core.connect()
        self.sid = core.new_session(self.c, "Hardening", "test")
        core.join(self.c, self.sid, "agent1", role="dev")
        core.join(self.c, self.sid, "agent2", role="rev")

    def tearDown(self):
        self.c.close()
        core.DATA = self.old_data
        self.td.cleanup()

    def test_reserve_conflict_does_not_overwrite(self):
        core.reserve(self.c, self.sid, "agent1", ["a.py"], "edit")
        with self.assertRaises(core.CanalError):
            core.reserve(self.c, self.sid, "agent2", ["a.py"], "steal")
        res = {r["path"]: r["handle"] for r in core.reservations(self.c, self.sid)}
        self.assertEqual(res.get("a.py"), "agent1")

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
        core.delete_session(self.c, sid2)
        self.assertFalse(os.path.isdir(doc_dir))
        with self.assertRaises(core.CanalError):
            core.get_session(self.c, sid2)
        self.assertEqual(self.c.execute("SELECT COUNT(*) FROM messages WHERE session=?", (sid2,)).fetchone()[0], 0)
        self.assertEqual(self.c.execute("SELECT COUNT(*) FROM reservations WHERE session=?", (sid2,)).fetchone()[0], 0)

    def test_join_reactivates_eliminated_participant(self):
        core.set_participant_status(self.c, self.sid, "agent2", "eliminat")
        with self.assertRaises(core.CanalError):
            core.post(self.c, self.sid, "agent2", "blocat")
        core.join(self.c, self.sid, "agent2", role="rev")
        r = core.post(self.c, self.sid, "agent2", "revenit")
        self.assertGreater(r["n"], 0)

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
