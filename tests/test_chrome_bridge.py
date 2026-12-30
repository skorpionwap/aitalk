#!/usr/bin/env python3
"""Teste automate pentru extensia Chrome Consilier Web + CORS din canal_server."""
import json
import os
import shutil
import subprocess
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
        self._old_db_env = os.environ.get("CANAL_DB")
        self.db_path = os.path.join(self._tmp.name, "canal.db")
        os.environ["CANAL_DB"] = self.db_path
        c = core.connect(self.db_path)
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
        if self._old_db_env is None:
            os.environ.pop("CANAL_DB", None)
        else:
            os.environ["CANAL_DB"] = self._old_db_env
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
        with open(os.path.join(EXT, "background.js"), encoding="utf-8") as f:
            background = f.read()
        self.assertIn("capabilitati: { depune: false, fisiere: false, shell: false, tip: 'web' }", background)

    def test_api_join_persists_declared_capabilities(self):
        req = urllib.request.Request(
            f"{self.base}/api/join",
            data=json.dumps({"s": self.sid, "handle": "consilier-web", "role": "Consilier extern",
                             "capabilitati": {"depune": False, "fisiere": False, "shell": False,
                                              "tip": "web"}}).encode("utf-8"),
            headers={"Content-Type": "application/json"}, method="POST")
        with urllib.request.urlopen(req, timeout=5) as resp:
            self.assertEqual(resp.status, 200)
        c = core.connect(os.path.join(self._tmp.name, "canal.db"))
        try:
            self.assertEqual(core.capabilitati(c, self.sid, "consilier-web"),
                             {"depune": False, "fisiere": False, "shell": False, "tip": "web"})
        finally:
            c.close()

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

    def test_p5_consultant_ping_si_ultim_contact_in_stare(self):
        ext_origin = "chrome-extension://abcdefghijklmnop"
        req = urllib.request.Request(
            f"{self.base}/api/v1/consultant/ping",
            data=json.dumps({"s": self.sid, "handle": "consilier-web"}).encode("utf-8"),
            headers={"Content-Type": "application/json", "Origin": ext_origin},
            method="POST",
        )
        with urllib.request.urlopen(req, timeout=5) as resp:
            self.assertEqual(resp.status, 200)
            body = json.loads(resp.read().decode("utf-8"))
            self.assertTrue(body["ok"])
            ts = body["consultant_ultim_contact"]
            self.assertTrue(ts)

        with urllib.request.urlopen(f"{self.base}/api/v1/sesiuni/{self.sid}/stare", timeout=5) as resp:
            st = json.loads(resp.read().decode("utf-8"))
            self.assertEqual(st.get("consultant_ultim_contact"), ts)

        # Altă sesiune fără ping nu moștenește «ultimul contact» din prima sesiune
        c2 = core.connect(self.db_path)
        try:
            sid2 = core.new_session(c2, "Alta sesiune", "fara consultant")
        finally:
            c2.close()
        with urllib.request.urlopen(f"{self.base}/api/v1/sesiuni/{sid2}/stare", timeout=5) as resp:
            st2 = json.loads(resp.read().decode("utf-8"))
            self.assertIsNone(st2.get("consultant_ultim_contact"))

        with open(os.path.join(EXT, "background.js"), encoding="utf-8") as f:
            bg = f.read()
        self.assertIn("/api/v1/consultant/ping", bg)
        self.assertIn("Firul mesajului", bg)
        self.assertIn("Sarcini deschise", bg)

        # Verifică real funcția buildAdvisorPrompt prin node: primește firul și sarcinile deschise (nu pe cele făcute)
        if shutil.which("node"):
            script = (
                "const fs=require('fs'), vm=require('vm');"
                "const noop=()=>({addListener(){}});"
                "const ctx={console,URL,AbortController,setTimeout,clearTimeout,fetch:async()=>({ok:true,json:async()=>({})}),"
                "chrome:{runtime:{onMessage:noop(),onInstalled:noop(),onStartup:noop(),id:'ext'},"
                "alarms:{create(){},get(){},onAlarm:noop()},storage:{local:{get:async()=>({}),set:async()=>{}}},"
                "tabs:{query:async()=>[]}}};"
                "vm.runInNewContext(fs.readFileSync(process.argv[1],'utf8'), ctx);"
                "const st={session:{name:'S',goal:'G'},memory:[],"
                "tasks:[{task:'T1',stare:'in_lucru',pista:'ana',titlu:'Sarcina deschisa'},"
                "{task:'T2',stare:'facut',pista:'ion',titlu:'Sarcina inchisa'}],"
                "messages:[{n:1,de:'owner',catre:'toti',tip:'info',text:'Parinte initial'},"
                "{n:2,de:'ana',catre:'consilier-web',tip:'intrebare',raspuns_la:1,text:'@consilier-web parere?'}]};"
                "process.stdout.write(ctx.buildAdvisorPrompt(st, st.messages[1], 'consilier-web'));"
            )
            proc = subprocess.run(
                ["node", "-e", script, os.path.join(EXT, "background.js")],
                capture_output=True, text=True, check=True, timeout=10,
            )
            self.assertIn("## Sarcini deschise", proc.stdout)
            self.assertIn("Sarcina deschisa", proc.stdout)
            self.assertNotIn("Sarcina inchisa", proc.stdout)
            self.assertIn("## Firul mesajului", proc.stdout)
            self.assertIn("Parinte initial", proc.stdout)


if __name__ == "__main__":
    unittest.main(verbosity=2)
