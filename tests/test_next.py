#!/usr/bin/env python3
"""Teste pentru modulele Next Level (`lib/canal_next.py`):
- Memorie persistenta de proiect (`Decizii & Capcane`)
- Acorduri explicite (`REGULI §7`)
- Watchdog `git status`
- Semafor `Definition of Done`
"""
import os
import subprocess
import sys
import tempfile
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
LIB = os.path.join(ROOT, "lib")
sys.path.insert(0, LIB)

import canal_core as core  # noqa: E402
import canal_next as nxt  # noqa: E402


class NextLevelTestCase(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self._tmp.cleanup)
        self._old_data = core.DATA
        core.DATA = self._tmp.name
        self.c = core.connect()
        nxt.ensure_schema(self.c)
        self.sid = core.new_session(self.c, "Next Level", "Testare memorie, acorduri, watchdog, DoD")
        core.join(self.c, self.sid, "gemini", role="dev")

    def tearDown(self):
        self.c.close()
        core.DATA = self._old_data
        self._tmp.cleanup()

    def test_project_memory_persists_across_sessions(self):
        proj_a = os.path.join(self._tmp.name, "proiect-a")
        proj_b = os.path.join(self._tmp.name, "proiect-b")
        os.makedirs(proj_a)
        os.makedirs(proj_b)
        sid_a1 = core.new_session(self.c, "Lot A1", "Primul lot A", project_dir=proj_a)
        sid_a2 = core.new_session(self.c, "Lot A2", "Al doilea lot A", project_dir=proj_a)
        sid_b1 = core.new_session(self.c, "Lot B1", "Alt proiect", project_dir=proj_b)

        core.join(self.c, sid_a1, "gemini", role="dev")
        m = core.post(self.c, sid_a1, "owner", "Folosim mereu SQLite WAL fără dependențe.", tip="decizie")
        mem = nxt.promote_message_to_memory(self.c, sid_a1, m["n"], kind="decizie", title="Fără dependențe externe")
        self.assertEqual(mem["kind"], "decizie")
        self.assertEqual(mem["project_dir"], os.path.abspath(proj_a))

        cap = nxt.add_memory(self.c, "capcana", "Restart server", "După editări în canal_server.py.", author="gemini", source_session=sid_a1)
        self.assertEqual(cap["kind"], "capcana")

        # Alta sesiune pe ACELASI proiect A vede memoria lui A; proiectul B NU o vede
        self.assertEqual(len(nxt.list_memory(self.c, sid=sid_a2)), 2)
        self.assertEqual(len(nxt.list_memory(self.c, sid=sid_b1)), 0)
        self.assertEqual(len(nxt.list_memory(self.c, all_projects=True)), 2)

        # `prinde` include titlurile memoriei de proiect sub antet, chiar si cand nu e nimic nou
        import canal_digest as dgst
        core.join(self.c, sid_a2, "gemini", role="dev")
        pr_out = dgst.prinde(self.c, sid_a2, "gemini")
        self.assertIn("memorie proiect", pr_out)
        self.assertIn("Restart server", pr_out)
        self.assertIn("canal memorie lista", pr_out)
        self.assertIn("nimic nou pentru tine", pr_out)

        with self.assertRaises(core.CanalError):
            nxt.delete_memory(self.c, mem["id"], author="gemini")
        self.assertTrue(nxt.delete_memory(self.c, mem["id"], author="owner"))
        self.assertEqual(len(nxt.list_memory(self.c, sid=sid_a2)), 1)

    def test_playbooks_skills_and_integrations(self):
        res = nxt.apply_playbook(self.c, self.sid, "brainstorming")
        self.assertEqual(res["phase"], "analiza")
        s = core.get_session(self.c, self.sid)
        self.assertIn("Brainstorming fără cod", s["rules"])

        skills = nxt.list_skills(ROOT)
        ids = {sk["id"] for sk in skills}
        self.assertTrue({"canal-agenti", "canal-plan", "canal-review", "canal-handoff", "canal-triage"}.issubset(ids))

        integs = nxt.client_integrations_status(ROOT)
        self.assertTrue(any(i["path"] == ".agents/hooks.json" and i["configured"] for i in integs))

        # Test save_skill intr-un director izolat
        tmp_repo = os.path.join(self._tmp.name, "skrepo")
        saved = nxt.save_skill("custom-skill", "---\nname: custom-skill\ndescription: Test\n---\n# Body", root=tmp_repo)
        self.assertEqual(saved["id"], "custom-skill")
        loaded = nxt.list_skills(tmp_repo)
        self.assertEqual(len(loaded), 1)
        self.assertEqual(loaded[0]["description"], "Test")

    def test_approvals_owner_only_and_dod(self):
        ap = nxt.request_approval(self.c, self.sid, "gemini", "commit", "lib/canal_next.py", "Lot complet testat")
        self.assertEqual(ap["status"], "in_asteptare")

        dod = nxt.definition_of_done(self.c, self.sid, root=self._tmp.name)
        self.assertFalse(dod["ready"])
        ap_chk = next(ch for ch in dod["checks"] if ch["key"] == "pending_approvals")
        self.assertFalse(ap_chk["ok"])

        with self.assertRaises(core.CanalError):
            nxt.decide_approval(self.c, self.sid, ap["id"], author="gemini", approve=True)

        dec = nxt.decide_approval(self.c, self.sid, ap["id"], author="owner", approve=True, note="Aprobat doar pe scopul cerut")
        self.assertEqual(dec["status"], "aprobat")

        dod2 = nxt.definition_of_done(self.c, self.sid, root=self._tmp.name)
        self.assertTrue(dod2["ready"])

    def test_watchdog_detects_unreserved_dirty_file(self):
        repo = os.path.join(self._tmp.name, "repo")
        os.makedirs(repo)
        subprocess.run(["git", "-C", repo, "init", "-q"], check=True)
        with open(os.path.join(repo, "app.py"), "w") as f:
            f.write("print('hi')\n")
        wd1 = nxt.watchdog_dirty_files(self.c, self.sid, root=repo)
        self.assertTrue(wd1["git"])
        self.assertEqual([x["path"] for x in wd1["unreserved_dirty"]], ["app.py"])

        core.reserve(self.c, self.sid, "gemini", ["app.py"], "edit")
        wd2 = nxt.watchdog_dirty_files(self.c, self.sid, root=repo)
        self.assertEqual(wd2["unreserved_dirty"], [])


if __name__ == "__main__":
    unittest.main(verbosity=2)
