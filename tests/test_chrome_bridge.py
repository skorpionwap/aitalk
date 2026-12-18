#!/usr/bin/env python3
"""Teste automate pentru extensia Chrome Consilier Web + CORS din canal_server."""
import json
import os
import sys
import tempfile
import threading
import unittest
import urllib.error
import urllib.request
from http.server import ThreadingHTTPServer

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
LIB = os.path.join(ROOT, "lib")
EXT = os.path.join(ROOT, "extensions", "canal-consilier-chrome")
sys.path.insert(0, LIB)

import canal_core as core  # noqa: E402
import canal_server as srv  # noqa: E402


class ChromeBridgeTestCase(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self._tmp.cleanup)
        self._old_data = core.DATA
        core.DATA = self._tmp.name
        c = core.connect()
        self.sid = core.new_session(c, "Test Chrome", "Verificare extensie")
        core.join(c, self.sid, "consilier-web", role="Consilier extern")
        c.close()

        self.httpd = ThreadingHTTPServer(("127.0.0.1", 0), srv.Handler)
        self.port = self.httpd.server_address[1]
        self.th = threading.Thread(target=self.httpd.serve_forever, daemon=True)
        self.th.start()
        self.base = f"http://127.0.0.1:{self.port}"

    def tearDown(self):
        self.httpd.shutdown()
        self.httpd.server_close()
        core.DATA = self._old_data
        self._tmp.cleanup()

    def test_manifest_and_extension_files_valid(self):
        mp = os.path.join(EXT, "manifest.json")
        self.assertTrue(os.path.isfile(mp))
        with open(mp, encoding="utf-8") as f:
            m = json.load(f)
        self.assertEqual(m["manifest_version"], 3)
        self.assertTrue(os.path.isfile(os.path.join(EXT, m["background"]["service_worker"])))
        self.assertTrue(os.path.isfile(os.path.join(EXT, m["action"]["default_popup"])))
        for cs in m["content_scripts"]:
            for js in cs["js"]:
                self.assertTrue(os.path.isfile(os.path.join(EXT, js)))

    def test_chrome_extension_origin_and_cors(self):
        ext_origin = "chrome-extension://abcdefghijklmnop"

        # 1. Preflight OPTIONS acceptat pentru chrome-extension:// pe 127.0.0.1
        req_opt = urllib.request.Request(
            f"{self.base}/api/post",
            method="OPTIONS",
            headers={"Origin": ext_origin}
        )
        with urllib.request.urlopen(req_opt, timeout=5) as resp:
            self.assertEqual(resp.status, 204)
            self.assertEqual(resp.headers.get("Access-Control-Allow-Origin"), ext_origin)

        # 2. POST /api/post cu Origin chrome-extension:// trece si intoarce header CORS
        req_post = urllib.request.Request(
            f"{self.base}/api/post",
            data=json.dumps({"s": self.sid, "de": "consilier-web", "tip": "propunere", "text": "Idee din Chrome"}).encode("utf-8"),
            headers={"Content-Type": "application/json", "Origin": ext_origin}
        )
        with urllib.request.urlopen(req_post, timeout=5) as resp:
            self.assertEqual(resp.status, 200)
            self.assertEqual(resp.headers.get("Access-Control-Allow-Origin"), ext_origin)
            body = json.loads(resp.read().decode("utf-8"))
            self.assertEqual(body["n"], 1)

        # 3. Origin strain https://evil.com ramane refuzat cu 403
        req_bad = urllib.request.Request(
            f"{self.base}/api/sessions",
            headers={"Origin": "https://evil.com"}
        )
        with self.assertRaises(urllib.error.HTTPError) as ctx:
            urllib.request.urlopen(req_bad, timeout=5)
        ctx.exception.close()
        self.assertEqual(ctx.exception.code, 403)

        # 4. /api/settings expune extension_path
        with urllib.request.urlopen(f"{self.base}/api/settings?s={self.sid}", timeout=5) as resp:
            st = json.loads(resp.read().decode("utf-8"))
            self.assertTrue(st["extension_path"].endswith("extensions/canal-consilier-chrome"))


if __name__ == "__main__":
    unittest.main(verbosity=2)
