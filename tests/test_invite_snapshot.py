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
import canal_next as next_mod  # noqa: E402
import canal_server as srv  # noqa: E402


class TestInviteSnapshot(unittest.TestCase):
    def setUp(self):
        self.td = tempfile.TemporaryDirectory()
        self.addCleanup(self.td.cleanup)
        self.old_data = core.DATA
        core.DATA = self.td.name
        c = core.connect()
        try:
            self.sid = core.new_session(c, "Onboarding Test", "scop")
            core.join(c, self.sid, "glm", role="dev")
            core.add_task(c, self.sid, "glm", "T1", "Task 1")
            core.add_note(c, self.sid, "glm", "T1", "schema făcută", pas="p1")
            core.reserve(c, self.sid, "glm", ["lib/a.py"], "lucru")
            pk = core.run_start(c, self.sid, "glm", "test", "unittest")
            core.run_end(c, pk, 0, 0.5)
            core.post(c, self.sid, "glm", "mesaj recent de test")
            next_mod.add_memory(c, "decizie", "Decizie X", "motiv", author="owner", source_session=self.sid)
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

    def _get(self, path):
        conn = http.client.HTTPConnection("127.0.0.1", self.port, timeout=5)
        conn.request("GET", path)
        resp = conn.getresponse()
        data = json.loads(resp.read().decode())
        conn.close()
        return resp.status, data

    def test_invite_with_state_and_handover(self):
        st, d = self._get(f"/api/invitatie?s={self.sid}&handle=nou&role=dev&cu_stare=1&preia_de=glm")
        self.assertEqual(st, 200)
        txt = d["text"]
        self.assertIn("Statusul actual al sesiunii", txt)
        self.assertIn("Preluare / Cache cald de la `glm`", txt)
        self.assertIn("schema făcută", txt)
        self.assertIn("lib/a.py", txt)
        self.assertIn("Decizie X", txt)
        self.assertIn("mesaj recent de test", txt)

        st0, d0 = self._get(f"/api/invitatie?s={self.sid}&handle=nou&cu_stare=0")
        self.assertEqual(st0, 200)
        self.assertNotIn("Statusul actual al sesiunii", d0["text"])

    def test_ui_has_topbar_invite_and_handover_select(self):
        with open(os.path.join(ROOT, "lib", "ui", "index.html"), encoding="utf-8") as f:
            html = f.read()
        self.assertIn("topInvBtn", html)
        self.assertIn("ipreia", html)
        self.assertIn("icustare", html)


if __name__ == "__main__":
    unittest.main()
