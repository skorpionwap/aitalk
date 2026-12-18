import os
import sys
import tempfile
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "lib"))

import canal_core as core  # noqa: E402
import canal_next as next_mod  # noqa: E402


class TestWorkflowLot2(unittest.TestCase):
    def setUp(self):
        self.td = tempfile.TemporaryDirectory()
        self.addCleanup(self.td.cleanup)
        self.old_data = core.DATA
        core.DATA = self.td.name
        self.c = core.connect()
        self.sid = core.new_session(self.c, "Lot 2 Test", "scop")
        core.join(self.c, self.sid, "dev1", role="dev")

    def tearDown(self):
        self.c.close()
        core.DATA = self.old_data
        self.td.cleanup()

    def test_w5_subagents_dependencies_and_hole_state(self):
        core.add_task(self.c, self.sid, "dev1", "BE-1", "Endpoint")
        core.add_task(self.c, self.sid, "dev1", "FE-1", "UI", depinde_de="BE-1")
        core.set_state(self.c, self.sid, "dev1", "BE-1", "asteapta_descoperire", "așteaptă schema")

        tasks, _ = core.derive(core.board_events(self.c, self.sid))
        fe = next(t for t in tasks if t["task"] == "FE-1")
        self.assertEqual(fe["blocat_de"], ["BE-1"])

        core.set_state(self.c, self.sid, "dev1", "BE-1", "facut", "endpoint gata")
        tasks2, _ = core.derive(core.board_events(self.c, self.sid))
        fe2 = next(t for t in tasks2 if t["task"] == "FE-1")
        self.assertEqual(fe2["blocat_de"], [])

        core.subagent_event(self.c, self.sid, "dev1", "sub-css", "pornit", fisiere=["lib/ui/index.html"], task="FE-1")
        self.assertEqual(len(core.active_subagents(self.c, self.sid)), 1)
        core.subagent_event(self.c, self.sid, "dev1", "sub-css", "terminat")
        self.assertEqual(core.active_subagents(self.c, self.sid), [])

    def test_w6_approval_with_options(self):
        ap = next_mod.request_approval(
            self.c, self.sid, "dev1", "extern", "build",
            reason="alegem varianta", options=["(Recomandat) A", "B"],
        )
        self.assertIn("(Recomandat) A", ap["reason"])
        msgs = core.messages(self.c, self.sid)
        self.assertIn("(Recomandat) A", msgs[-1]["text"])

    def test_w7_w8_ui_and_batch_skill(self):
        with open(os.path.join(ROOT, "lib", "ui", "index.html"), encoding="utf-8") as f:
            html = f.read()
        self.assertIn("phase-graph", html)
        self.assertIn("asteapta_descoperire", html)
        self.assertIn("subagents", html)
        self.assertTrue(os.path.isfile(os.path.join(ROOT, ".agents", "skills", "canal-batch", "SKILL.md")))


if __name__ == "__main__":
    unittest.main()
