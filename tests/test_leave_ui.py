import http.client
import json
import os
import sys
import tempfile
import threading
import unittest
from http.server import ThreadingHTTPServer

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "lib"))

import canal_core as core  # noqa: E402
import canal_server as srv  # noqa: E402


class TestLeaveApiAndUi(unittest.TestCase):
    def setUp(self):
        self.td = tempfile.TemporaryDirectory()
        self.addCleanup(self.td.cleanup)
        self.old_data = core.DATA
        core.DATA = self.td.name
        c = core.connect()
        try:
            self.sid = core.new_session(c, "Sesiune Test", "scop")
            core.join(c, self.sid, "agent1", role="dev")
            core.join(c, self.sid, "agent2", role="rev")
            core.post(c, self.sid, "agent1", "salut din agent1")
            core.reserve(c, self.sid, "agent1", ["a.py"], "edit")
            core.add_task(c, self.sid, "agent1", "T1", "Sarcina 1")
        finally:
            c.close()
        self.httpd = ThreadingHTTPServer(("127.0.0.1", 0), srv.Handler)
        self.port = self.httpd.server_address[1]
        self.th = threading.Thread(target=self.httpd.serve_forever, daemon=True)
        self.th.start()

    def tearDown(self):
        self.httpd.shutdown()
        self.httpd.server_close()
        core.DATA = self.old_data
        self.td.cleanup()

    def _post(self, path, body):
        conn = http.client.HTTPConnection("127.0.0.1", self.port, timeout=5)
        conn.request("POST", path, json.dumps(body).encode(), {"Content-Type": "application/json"})
        resp = conn.getresponse()
        data = json.loads(resp.read().decode())
        conn.close()
        return resp.status, data

    def test_owner_removes_participant_keeps_history(self):
        st, res = self._post("/api/leave", {"s": self.sid, "de": "owner", "handle": "agent1"})
        self.assertEqual(st, 200)
        self.assertEqual(res["de"], "agent1")
        self.assertEqual(res["rezervari_eliberate"], 1)
        self.assertEqual(res["sarcini_deschise"], ["T1"])

        c = core.connect()
        try:
            handles = [p["handle"] for p in core.participants(c, self.sid)]
            self.assertNotIn("agent1", handles)
            self.assertIn("agent2", handles)
            self.assertEqual(core.reservations(c, self.sid), [])
            msgs = [m["text"] for m in core.messages(c, self.sid)]
            self.assertIn("salut din agent1", msgs)
            self.assertTrue(any("eliminat din sesiune" in m for m in msgs))
        finally:
            c.close()

    def test_non_owner_cannot_remove_other(self):
        st, res = self._post("/api/leave", {"s": self.sid, "de": "agent2", "handle": "agent1"})
        self.assertEqual(st, 400)
        self.assertIn("owner", res.get("error", "").lower())

    def test_ui_has_leave_button(self):
        with open(os.path.join(ROOT, "lib", "ui", "index.html"), encoding="utf-8") as f:
            html = f.read()
        self.assertIn("data-pleave", html)
        self.assertIn("/api/leave", html)
        self.assertIn("_allKeys", html)

    def test_hook_ignores_removed_or_eliminat_participant(self):
        import subprocess
        c = core.connect()
        try:
            core.set_participant_status(c, self.sid, "agent2", "eliminat")
        finally:
            c.close()
        env = {**os.environ, "CANAL_DATA": self.td.name}
        for h in ("agent2", "inexistent"):
            p = subprocess.run(
                [os.path.join(ROOT, "canal"), "hook", "--sesiune", self.sid, "--de", h, "--format", "agy"],
                input="{}", env=env, capture_output=True, text=True, check=True,
            )
            self.assertEqual(p.stdout.strip(), "{}")


if __name__ == "__main__":
    unittest.main()
