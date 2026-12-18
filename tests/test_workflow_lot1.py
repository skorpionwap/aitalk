import json
import os
import subprocess
import sys
import tempfile
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "lib"))

import canal_core as core  # noqa: E402


class TestWorkflowLot1(unittest.TestCase):
    def setUp(self):
        self.td = tempfile.TemporaryDirectory()
        self.addCleanup(self.td.cleanup)
        self.old_data = core.DATA
        core.DATA = self.td.name
        self.c = core.connect()
        self.sid = core.new_session(self.c, "Workflow Test", "scop")
        core.join(self.c, self.sid, "dev1", role="dev")
        core.join(self.c, self.sid, "dev2", role="rev")
        core.add_task(self.c, self.sid, "dev1", "T1", "Sarcina 1")

    def tearDown(self):
        self.c.close()
        core.DATA = self.old_data
        self.td.cleanup()

    def test_w2_incremental_notes_with_pas(self):
        core.add_note(self.c, self.sid, "dev1", "T1", "creat schema DB", pas="pas-1")
        core.add_note(self.c, self.sid, "dev1", "T1", "adăugat endpoint", pas="pas-2")
        tasks, _ = core.derive(core.board_events(self.c, self.sid))
        self.assertEqual(len(tasks[0]["pasi"]), 2)
        self.assertEqual(tasks[0]["pasi"][0]["pas"], "pas-1")
        self.assertEqual(tasks[0]["pasi"][1]["text"], "adăugat endpoint")

    def test_w3_deterministic_runs_gate_on_facut_and_review(self):
        pk_fail = core.run_start(self.c, self.sid, "dev1", "test", "pytest")
        core.run_end(self.c, pk_fail, 1, 1.2)
        with self.assertRaises(core.CanalError) as ctx:
            core.set_state(self.c, self.sid, "dev1", "T1", "facut", "totul ok")
        self.assertIn("exit 1", str(ctx.exception))

        pk_ok = core.run_start(self.c, self.sid, "dev1", "test", "pytest")
        core.run_end(self.c, pk_ok, 0, 2.5)
        core.set_state(self.c, self.sid, "dev1", "T1", "facut", "pytest 10/10")
        core.add_review(self.c, self.sid, "dev2", "dev1", "ok", "verificat", task="T1")
        tasks, reviews = core.derive(core.board_events(self.c, self.sid))
        self.assertEqual(tasks[0]["istoric"][-1]["run"]["pk"], pk_ok)
        self.assertEqual(reviews[0]["run"]["exit"], 0)

    def test_w4_handover_warm_cache_and_cli_preda(self):
        core.add_note(self.c, self.sid, "dev1", "T1", "API scris", pas="api")
        core.reserve(self.c, self.sid, "dev1", ["lib/a.py"], "lucru")
        pk = core.run_start(self.c, self.sid, "dev1", "test", "unittest")
        core.run_end(self.c, pk, 0, 0.8)

        with self.assertRaises(core.CanalError):
            core.handover(self.c, self.sid, "dev1", "T1", "dev2", strict=True)

        env = {**os.environ, "CANAL_DATA": self.td.name}
        p = subprocess.run(
            [os.path.join(ROOT, "canal"), "preda", "--sesiune", self.sid, "--de", "dev1",
             "--task", "T1", "--catre", "dev2", "--functii", "core.handover", "--json"],
            env=env, capture_output=True, text=True, check=True,
        )
        out = json.loads(p.stdout)
        self.assertEqual(out["catre"], "dev2")
        self.assertEqual(out["cache"]["fisiere_rezervate"], ["lib/a.py"])
        self.assertEqual(len(out["cache"]["pasi_terminati"]), 1)
        self.assertEqual(out["cache"]["ultima_rulare"]["exit"], 0)
        self.assertIn("run #", out["schema"]["stare_teste"])


if __name__ == "__main__":
    unittest.main()
