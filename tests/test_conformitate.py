#!/usr/bin/env python3
"""P6: suita de conformitate pe căi — același contract de participare, transporturi diferite.
Scenariul: intrare → mesaj către echipă → citire de către altul → rezervare → eliberare → sarcină.

Fișa căilor (verificat / acoperit în altă suită):
  CLI (subprocess)         → verificat AICI
  MCP (in-process)         → verificat AICI
  ACP (agenți falși)       → tests.test_acp_complet / tests.test_acp
  HTTP/extensie (join/ping)→ tests.test_canal (Server) / tests.test_chrome_bridge
"""
import json
import os
import subprocess
import sys
import tempfile
import threading
import unittest
import urllib.error
import urllib.request
from unittest import mock

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "lib"))
os.environ.pop("CANAL_DB", None)  # garda din memoria #19/#44: testele nu scriu în baza live

import canal_core as core  # noqa: E402
import canal_mcp  # noqa: E402

CANAL = os.path.join(ROOT, "canal")


class ConformitateCli(unittest.TestCase):
    """Scenariul de contract rulat prin CLI (subprocess), pe bază izolată."""

    def setUp(self):
        td = tempfile.TemporaryDirectory()
        self.addCleanup(td.cleanup)
        self.tmp = td.name
        self.env = dict(os.environ, CANAL_DATA=self.tmp)
        self.env.pop("CANAL_DB", None)
        self.sid = "conf-cli"

    def _canal(self, *args, de=None, sesiune=True):
        base = ["--sesiune", self.sid] if sesiune else []
        if de:
            base += ["--de", de]
        return subprocess.run([sys.executable, CANAL, *args, *base],
                              capture_output=True, text=True, env=self.env, cwd=ROOT, timeout=60)

    def test_scenariul_complet_pe_cli(self):
        r = self._canal("sesiune", "nou", "conf-cli", "--scop", "conformitate CLI", sesiune=False)
        self.assertEqual(r.returncode, 0, r.stderr + r.stdout)
        for h in ("agent-a", "agent-b"):
            r = self._canal("intra", "--de", h, "--rol", "dev",
                            "--client", f"conf-cli-{h}", sesiune=False)  # fiecare cu propriul client
            self.assertEqual(r.returncode, 0, r.stderr + r.stdout)
        r = self._canal("post", "--de", "agent-a", "--text", "sarcină comună, vedeți amândoi")
        self.assertEqual(r.returncode, 0, r.stderr + r.stdout)
        r = self._canal("citeste", "--de", "agent-b", "--ultimele", "5")
        self.assertEqual(r.returncode, 0, r.stderr + r.stdout)
        self.assertIn("sarcină comună", r.stdout)
        r = self._canal("rezerva", "--de", "agent-a", "f.py", "--scop", "edit")
        self.assertEqual(r.returncode, 0, r.stderr + r.stdout)
        r = self._canal("rezervari")
        self.assertIn("f.py", r.stdout)
        r = self._canal("elibereaza", "--de", "agent-a")
        self.assertEqual(r.returncode, 0, r.stderr + r.stdout)
        r = self._canal("tablou", "sarcina", "--task", "K1", "--titlu", "Ceva", "--de", "agent-a")
        self.assertEqual(r.returncode, 0, r.stderr + r.stdout)
        r = self._canal("tablou", "lista")
        self.assertIn("K1", r.stdout)


class ConformitateMcp(unittest.TestCase):
    """Același scenariu prin uneltele MCP (in-process), pe bază izolată."""

    def setUp(self):
        td = tempfile.TemporaryDirectory()
        self.addCleanup(td.cleanup)
        self._old_data = core.DATA
        core.DATA = td.name
        self.c = core.connect(os.path.join(core.DATA, "canal.db"))
        self.addCleanup(self.c.close)
        self.sid = core.new_session(self.c, "conf-mcp", "conformitate MCP")
        import canal_identitate as ident
        for h in ("agent-a", "agent-b"):
            # intrarea pe unealtă, fără id de client în mediu: garda de identitate a MCP-ului
            # e corectă (leagă primul handle la client), deci în test intrăm «fără client»
            with mock.patch.dict(os.environ, {k: "" for k in ident.ENV_KEYS}):
                r = self._mcp("intra", handle=h, rol="dev")
            self.assertTrue(r["ok"], r)

    def _mcp(self, nume, **args):
        fn = getattr(canal_mcp, f"tool_{nume}")
        args.setdefault("sesiune", self.sid)
        return fn(self.c, args)

    def tearDown(self):
        self.c.close()
        core.DATA = self._old_data

    def test_scenariul_complet_pe_mcp(self):
        r = self._mcp("post", handle="agent-a", text="sarcină comună, vedeți amândoi")
        self.assertTrue(r["ok"])
        n = r["n"]
        r = self._mcp("read", handle="agent-b", ultimele=5)
        self.assertTrue(any(m["n"] == n for m in r["mesaje"]))
        r = self._mcp("reserve", handle="agent-a", cai=["f.py"], scop="edit")
        self.assertTrue(r["ok"])
        r = self._mcp("rezervari", handle="agent-b")  # b VEDE rezervarea altuia (P3)
        self.assertTrue(any(x["handle"] == "agent-a" and x["path"] == "f.py" for x in r["rezervari"]))
        r = self._mcp("release", handle="agent-a", cai=["f.py"])
        self.assertTrue(r["ok"])
        self._mcp("board", handle="agent-a", actiune="sarcina", task="K1", titlu="Ceva")
        r = self._mcp("board", handle="agent-b", actiune="lista")
        self.assertTrue(any(t["task"] == "K1" for t in r["sarcini"]))

    def test_eroare_si_relulare_conflict_de_rezervare(self):
        self._mcp("reserve", handle="agent-a", cai=["f.py"], scop="edit")
        with self.assertRaises(core.CanalError):  # eroare: același fișier, alt agent
            self._mcp("reserve", handle="agent-b", cai=["f.py"], scop="vreau și eu")
        r = self._mcp("reserve", handle="agent-b", cai=["g.py"], scop="continui pe altă parte")  # reluare: nu se blochează
        self.assertTrue(r["ok"])
        self._mcp("release", handle="agent-a", cai=["f.py"])  # conflict rezolvat → acum trece
        r = self._mcp("reserve", handle="agent-b", cai=["f.py"], scop="reluat")
        self.assertTrue(r["ok"])


class ConformitateHook(unittest.TestCase):
    """Transportul CLI+hook: garda rezervărilor pe PreToolUse blochează editarea fișierului
    rezervat de altcineva, iar după eliberare aceeași acțiune trece (reluare)."""

    def setUp(self):
        td = tempfile.TemporaryDirectory()
        self.addCleanup(td.cleanup)
        self.env = {k: v for k, v in os.environ.items()
                    if not k.startswith("CANAL_") and not k.endswith("SESSION_ID")}
        self.env.update(CANAL_DATA=td.name, HOME=td.name)
        self.sid = "conf-hook"
        self._canal("sesiune", "nou", self.sid, "--scop", "conformitate hook", sesiune=False)
        self._canal("intra", "--de", "agent-a", "--client", "client-a")
        self._canal("intra", "--de", "agent-b", "--client", "client-b")
        r = self._canal("rezerva", "lib/canal_core.py", "--de", "agent-a", "--scop", "R1")
        self.assertEqual(r.returncode, 0, r.stderr + r.stdout)

    def _canal(self, *args, cid="", intrare=None, sesiune=True):
        env = dict(self.env, CLAUDE_SESSION_ID=cid) if cid else self.env
        base = ["--sesiune", self.sid] if sesiune else []
        return subprocess.run([sys.executable, CANAL, *args, *base], cwd=ROOT, env=env,
                              input=intrare, capture_output=True, text=True, timeout=60)

    def _hook(self, cid, fisier):
        corp = {"hook_event_name": "PreToolUse", "session_id": cid,
                "tool_input": {"file_path": os.path.join(ROOT, fisier)}}
        return self._canal("hook", "--format", "zcode", "--sesiune", self.sid,
                           cid=cid, intrare=json.dumps(corp))

    def test_garda_blockeaza_si_relureaza(self):
        p = self._hook("client-b", "lib/canal_core.py")  # eroare: rezervat de agent-a
        self.assertEqual(p.returncode, 2, p.stdout + p.stderr)
        r = self._canal("elibereaza", "--de", "agent-a", "lib/canal_core.py", cid="client-a")
        self.assertEqual(r.returncode, 0, r.stderr + r.stdout)
        p = self._hook("client-b", "lib/canal_core.py")  # reluare: aceeași acțiune, acum trece
        self.assertEqual(p.returncode, 0, p.stdout + p.stderr)


class ConformitateExtensie(unittest.TestCase):
    """Transportul extensiei/HTTP: /api/session → /api/join → /api/post → /api/state."""

    @classmethod
    def setUpClass(cls):
        td = tempfile.TemporaryDirectory()
        cls._td = td
        cls._old_data = core.DATA
        cls._old_canal_data = os.environ.get("CANAL_DATA")
        core.DATA = td.name
        os.environ["CANAL_DATA"] = td.name
        import canal_server as srv
        from http.server import ThreadingHTTPServer
        cls.httpd = ThreadingHTTPServer(("127.0.0.1", 0), srv.Handler)
        cls.httpd.daemon_threads = True
        cls.port = cls.httpd.server_address[1]
        srv.Handler.port = cls.port
        threading.Thread(target=cls.httpd.serve_forever, daemon=True).start()

    @classmethod
    def tearDownClass(cls):
        cls.httpd.shutdown()
        cls.httpd.server_close()
        if cls._old_canal_data is None:
            os.environ.pop("CANAL_DATA", None)  # rulare standard `discover` fără CANAL_DATA în mediu
        else:
            os.environ["CANAL_DATA"] = cls._old_canal_data
        core.DATA = cls._old_data
        cls._td.cleanup()

    def _call(self, path, body=None):
        req = urllib.request.Request(
            f"http://127.0.0.1:{self.port}{path}",
            data=json.dumps(body).encode() if body is not None else None,
            headers={"Content-Type": "application/json"})
        try:
            with urllib.request.urlopen(req, timeout=10) as r:
                return r.status, json.loads(r.read().decode())
        except urllib.error.HTTPError as e:
            return e.code, json.loads(e.read().decode())

    def test_join_post_state_pe_http(self):
        st, r = self._call("/api/session", {"nume": "conf-http", "scop": "conformitate extensie"})
        self.assertEqual(st, 201 if st == 201 else 200, r)
        sid = r.get("id") or "conf-http"
        st, r = self._call("/api/join", {"session": sid, "handle": "agent-a"})
        self.assertEqual(st, 200, r)
        st, r = self._call("/api/post", {"session": sid, "de": "agent-a",
                                         "text": "salut de pe transportul HTTP"})
        self.assertIn(st, (200, 201), r)
        st, r = self._call("/api/state", None)
        self.assertEqual(st, 200)
        text = json.dumps(r, ensure_ascii=False)
        self.assertIn("salut de pe transportul HTTP", text)


if __name__ == "__main__":
    unittest.main()
