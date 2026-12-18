#!/usr/bin/env python3
"""Teste automate pentru fluxul Planificare -> Review pe sectiuni -> Proceed Gate."""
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
LIB = os.path.join(ROOT, "lib")
sys.path.insert(0, LIB)

import canal_core as core  # noqa: E402
import canal_plan as plan  # noqa: E402
import canal_server as srv  # noqa: E402

PLAN_V1 = """# Plan: Sistem notificari v1

## 1. Obiectiv & Limite
Construim fluxul de planificare cu comentarii pe sectiuni.

## 2. Arhitectura & Fișiere
Folosim `lib/canal_plan.py` si `lib/canal_server.py`.

## 3. Pași executabili
- [ ] **[F3-db]** Adaugă tabelele SQLite (@gemini)
- [ ] **[F3-ui]** Adaugă review inline în Documente (@claude)

## 4. Riscuri
Conflict la rezervare pe CLI cât timp alt lot e activ.
"""

PLAN_V2 = """# Plan: Sistem notificari v2

## 1. Obiectiv & Limite
Construim fluxul de planificare cu comentarii pe sectiuni și diff.

## 1b. Limite extra
Fără dependențe externe Python sau npm.

## 2. Arhitectura & Fișiere
Folosim `lib/canal_plan.py`, `lib/canal_server.py` si `lib/ui/index.html`.

## 3. Pași executabili
- [ ] **[F3-db]** Adaugă tabelele SQLite și migrare idempotentă (@gemini)
- [ ] **[F3-ui]** Adaugă review inline și Proceed în Documente (@claude)

## 4. Riscuri
Separăm în Lot 1 și Lot 2 ca să evităm conflictele.
"""


class PlanTestCase(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self._tmp.cleanup)
        self._old_data = core.DATA
        self._old_env = os.environ.get("CANAL_DATA")
        core.DATA = self._tmp.name
        os.environ["CANAL_DATA"] = self._tmp.name
        self.c = core.connect()
        plan.ensure_schema(self.c)
        self.sid = core.new_session(self.c, "Test Planuri", "Verificare workflow plan -> proceed")
        core.join(self.c, self.sid, "gemini", role="backend")
        core.join(self.c, self.sid, "claude", role="ui")

    def tearDown(self):
        self.c.close()
        core.DATA = self._old_data
        if self._old_env is None:
            os.environ.pop("CANAL_DATA", None)
        else:
            os.environ["CANAL_DATA"] = self._old_env
        self._tmp.cleanup()

    def test_submit_and_list_plan(self):
        res = plan.submit_plan(self.c, self.sid, "gemini", doc_name="plan-test.md", content=PLAN_V1)
        self.assertEqual(res["version"], 1)
        self.assertEqual(res["phase"], "planificare")
        self.assertEqual([t["task"] for t in res["parsed_tasks"]], ["F3-db", "F3-ui"])

        docs = core.list_docs(self.sid)
        self.assertTrue(any(d["name"] == "plan-test.md" for d in docs))
        pls = plan.list_plans(self.c, self.sid)
        self.assertEqual(len(pls), 1)
        self.assertEqual(pls[0]["status"], "in_revizie")

        msgs = core.messages(self.c, self.sid)
        self.assertEqual(msgs[-1]["tip"], "propunere")
        self.assertIn("plan-test.md", msgs[-1]["text"])

    def test_inline_comments_request_changes_and_v2_diff(self):
        plan.submit_plan(self.c, self.sid, "gemini", doc_name="plan-rev.md", content=PLAN_V1)
        secs = plan.extract_sections(PLAN_V1)
        arch = next(s for s in secs if "Arhitectura" in s["title"])

        cm = plan.add_comment(
            self.c, self.sid, "plan-rev.md",
            section_anchor=arch["anchor"], section_title=arch["title"],
            author="owner", text="Separați și UI în lista de fișiere.",
            quote="Folosim `lib/canal_plan.py` si `lib/canal_server.py`."
        )
        self.assertEqual(cm["status"], "deschis")
        self.assertEqual(cm["section_anchor"], "sec-2-arhitectura-fisiere")
        self.assertEqual(cm["quote"], "Folosim `lib/canal_plan.py` si `lib/canal_server.py`.")

        rq = plan.request_changes(self.c, self.sid, "plan-rev.md", author="owner", summary="Actualizați și riscurile.")
        self.assertEqual(rq["status"], "modificari_cerute")
        self.assertEqual(rq["comments_sent"], 1)

        msgs = core.messages(self.c, self.sid)
        self.assertEqual(msgs[-1]["catre"], "gemini")
        self.assertEqual(msgs[-1]["tip"], "întrebare")
        self.assertIn("#" + str(cm["id"]), msgs[-1]["text"])
        self.assertIn("Folosim `lib/canal_plan.py`", msgs[-1]["text"])

        rz = plan.resolve_comment(self.c, self.sid, cm["id"], "gemini", note="Adăugat lib/ui/index.html în v2")
        self.assertEqual(rz["status"], "rezolvat")

        res2 = plan.submit_plan(self.c, self.sid, "gemini", doc_name="plan-rev.md", content=PLAN_V2)
        self.assertEqual(res2["version"], 2)

        info2 = plan.get_plan(self.c, self.sid, "plan-rev.md", version=2)
        self.assertEqual([v["status"] for v in info2["versions"]], ["inlocuit", "in_revizie"])
        self.assertIsNotNone(info2["diff"])
        self.assertTrue(info2["diff"]["has_changes"])
        self.assertGreater(info2["diff"]["added"], 0)
        # Ancora pe slug ramane identica chiar daca s-a inserat o sectiune 1b inainte!
        secs2 = info2["sections"]
        arch2 = next(s for s in secs2 if "Arhitectura" in s["title"])
        self.assertEqual(arch2["anchor"], arch["anchor"])

    def test_proceed_gate_owner_only_phase_and_auto_tasks(self):
        plan.submit_plan(self.c, self.sid, "gemini", doc_name="plan-go.md", content=PLAN_V1)
        with self.assertRaises(core.CanalError):
            plan.proceed_plan(self.c, self.sid, "plan-go.md", author="gemini")

        out = plan.proceed_plan(
            self.c, self.sid, "plan-go.md", author="owner",
            note="Arată bine, start Lot 1", create_tasks=True
        )
        self.assertEqual(out["status"], "aprobat")
        self.assertEqual(out["phase"], "implementare")
        self.assertEqual(out["created_tasks"], ["F3-db", "F3-ui"])

        # Faza sesiunii s-a schimbat efectiv si sarcinile apar in derive()
        self.assertEqual(plan.get_phase(self.c, self.sid), "implementare")
        tasks, _ = core.derive(core.board_events(self.c, self.sid))
        by_id = {t["task"]: t for t in tasks}
        self.assertIn("F3-db", by_id)
        self.assertIn("F3-ui", by_id)
        self.assertEqual(by_id["F3-db"]["pista"], "gemini")
        self.assertEqual(by_id["F3-ui"]["pista"], "claude")

        msgs = core.messages(self.c, self.sid)
        self.assertEqual(msgs[-1]["tip"], "decizie")
        self.assertIn("PROCEED", msgs[-1]["text"])

        with self.assertRaises(core.CanalError):
            plan.proceed_plan(self.c, self.sid, "plan-go.md", author="owner")

    def test_planning_path_policy(self):
        self.assertTrue(plan.is_planning_doc_path("plan-v1.md"))
        self.assertTrue(plan.is_planning_doc_path("docs/arhitectura.txt"))
        self.assertTrue(plan.is_planning_doc_path(".agents/skills/canal-plan/SKILL.md"))
        self.assertFalse(plan.is_planning_doc_path("lib/canal_server.py"))
        self.assertFalse(plan.is_planning_doc_path("lib/ui/index.html"))
        self.assertFalse(plan.is_planning_doc_path("tests/test_plan.py"))

    def test_http_endpoints_and_cli(self):
        httpd = ThreadingHTTPServer(("127.0.0.1", 0), srv.Handler)
        port = httpd.server_address[1]
        th = threading.Thread(target=httpd.serve_forever, daemon=True)
        th.start()
        base = f"http://127.0.0.1:{port}"

        def req(path, payload=None):
            data = json.dumps(payload).encode("utf-8") if payload is not None else None
            hdr = {"Content-Type": "application/json"} if payload is not None else {}
            r = urllib.request.Request(base + path, data=data, headers=hdr)
            try:
                with urllib.request.urlopen(r, timeout=5) as resp:
                    return resp.status, resp.read().decode("utf-8")
            except urllib.error.HTTPError as e:
                code, msg = e.code, e.read().decode("utf-8")
                e.close()
                return code, msg

        try:
            st, html = req("/")
            self.assertEqual(st, 200)
            self.assertIn("showProceedDialog", html)
            self.assertIn("plan-banner", html)

            st, body = req("/api/plan/submit", {"s": self.sid, "de": "gemini", "doc": "http-plan.md", "text": PLAN_V1})
            self.assertEqual(st, 200, body)
            sub = json.loads(body)
            self.assertEqual(sub["version"], 1)

            st, body = req("/api/plan/comment", {
                "s": self.sid, "doc": "http-plan.md", "de": "owner",
                "section_anchor": "sec-1-obiectiv-limite", "section_title": "1. Obiectiv & Limite",
                "text": "Clarifică criteriul de acceptare.",
                "quote": "Construim fluxul de planificare cu comentarii pe sectiuni."
            })
            self.assertEqual(st, 200, body)
            cm = json.loads(body)
            self.assertEqual(cm["quote"], "Construim fluxul de planificare cu comentarii pe sectiuni.")

            st, body = req("/api/plan/request_changes", {"s": self.sid, "doc": "http-plan.md", "de": "owner"})
            self.assertEqual(st, 200, body)

            # Non-owner nu poate da Proceed prin API
            st_bad, _ = req("/api/plan/proceed", {"s": self.sid, "doc": "http-plan.md", "de": "gemini"})
            self.assertEqual(st_bad, 400)

            st, body = req("/api/plan/resolve", {"s": self.sid, "id": cm["id"], "de": "gemini", "nota": "Rezolvat"})
            self.assertEqual(st, 200, body)

            st, body = req("/api/plan/proceed", {"s": self.sid, "doc": "http-plan.md", "de": "owner", "create_tasks": True})
            self.assertEqual(st, 200, body)
            pr = json.loads(body)
            self.assertEqual(pr["phase"], "implementare")

            st, body = req(f"/api/state?s={self.sid}&c=0&b=0&r=-1&t=0")
            self.assertEqual(st, 200, body)
            state_obj = json.loads(body)
            self.assertEqual(len(state_obj["plans"]), 1)
            self.assertEqual(state_obj["plans"][0]["status"], "aprobat")

            # Faza planificare acceptata explicit prin /api/session/update
            st, body = req("/api/session/update", {"s": self.sid, "de": "owner", "phase": "planificare"})
            self.assertEqual(st, 200, body)
        finally:
            httpd.shutdown()
            httpd.server_close()

        # CLI `canal_plan.py stare` pe sesiunea izolata
        env = dict(os.environ, CANAL_DATA=self._tmp.name)
        proc = subprocess.run(
            [sys.executable, os.path.join(LIB, "canal_plan.py"), "--sesiune", self.sid, "stare", "--json"],
            capture_output=True, text=True, env=env, check=False
        )
        self.assertEqual(proc.returncode, 0, proc.stderr)
        cli_data = json.loads(proc.stdout)
        self.assertEqual(cli_data["phase"], "planificare")
        self.assertEqual(len(cli_data["plans"]), 1)

    def test_lot2_planning_gate_cli_and_mcp(self):
        import canal_mcp as mcp_mod
        # 1. MCP canal_plan depune -> sesiunea intra in planificare
        r1 = mcp_mod.handle({
            "jsonrpc": "2.0", "id": 1, "method": "tools/call",
            "params": {"name": "canal_plan", "arguments": {
                "sesiune": self.sid, "handle": "gemini", "actiune": "depune",
                "doc": "mcp-plan.md", "text": PLAN_V1
            }}
        })
        self.assertFalse(r1["result"]["isError"], r1)
        payload1 = json.loads(r1["result"]["content"][0]["text"])
        self.assertEqual(payload1["phase"], "planificare")

        # 2. In planificare, rezervarea de cod e blocata; rezervarea de .md e permisa
        with self.assertRaises(core.CanalError):
            core.reserve(self.c, self.sid, "gemini", ["lib/canal_server.py"], "cod")
        self.assertEqual(core.reserve(self.c, self.sid, "gemini", ["docs/note.md"], "doc"), 1)
        core.release(self.c, self.sid, "gemini")

        # 3. Hook PreToolUse blocheaza editarea unui fisier de cod in faza planificare
        env = dict(os.environ, CANAL_DATA=self._tmp.name)
        hook_proc = subprocess.run(
            [sys.executable, os.path.join(ROOT, "canal"), "hook", "--sesiune", self.sid, "--de", "gemini", "--format", "zcode"],
            input=json.dumps({"hook_event_name": "PreToolUse", "tool_input": {"path": "lib/canal_server.py"}}),
            capture_output=True, text=True, env=env, check=False
        )
        self.assertEqual(hook_proc.returncode, 2)
        self.assertIn("planificare", hook_proc.stderr)

        # 4. Proceed prin CLI deblocheaza rezervarea de cod
        pr_proc = subprocess.run(
            [sys.executable, os.path.join(ROOT, "canal"), "plan", "--sesiune", self.sid, "proceed", "--de", "owner", "--doc", "mcp-plan.md"],
            capture_output=True, text=True, env=env, check=False
        )
        self.assertEqual(pr_proc.returncode, 0, pr_proc.stderr)
        self.assertEqual(core.reserve(self.c, self.sid, "gemini", ["lib/canal_server.py"], "cod dupa proceed"), 1)
        core.release(self.c, self.sid, "gemini")

        # 5. MCP canal_acord & canal_memorie
        r_mem = mcp_mod.handle({
            "jsonrpc": "2.0", "id": 2, "method": "tools/call",
            "params": {"name": "canal_memorie", "arguments": {
                "sesiune": self.sid, "handle": "gemini", "actiune": "adauga",
                "tip": "capcana", "titlu": "Test MCP", "text": "Merge din MCP"
            }}
        })
        self.assertFalse(r_mem["result"]["isError"], r_mem)


if __name__ == "__main__":
    unittest.main(verbosity=2)
