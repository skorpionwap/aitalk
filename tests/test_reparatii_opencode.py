"""Reparațiile zonei opencode (sarcina `reparatii-zona-opencode`, 18.XII): teste care reproduc întâi problema,
apoi validează fix-ul (fluxul recomandat în #255). Fiecare test e o ocolire/carenă reală, cu sursa (#n din canal).
"""
import json
import os
import subprocess
import sys
import tempfile
import unittest
import importlib.machinery
import importlib.util

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "lib"))

import canal_core as core  # noqa: E402
import canal_doctor as doctor  # noqa: E402
import canal_identitate as ident  # noqa: E402
import canal_invitatie as inv  # noqa: E402
import canal_mcp as mcp_mod  # noqa: E402
import canal_rulari as rulari  # noqa: E402


def _load_cli():
    loader = importlib.machinery.SourceFileLoader("canal_cli_reparatii", os.path.join(ROOT, "canal"))
    spec = importlib.util.spec_from_loader("canal_cli_reparatii", loader)
    mod = importlib.util.module_from_spec(spec)
    loader.exec_module(mod)
    return mod


cli = _load_cli()


class TestReparatiiOpencode(unittest.TestCase):
    def setUp(self):
        self.td = tempfile.TemporaryDirectory()
        self.addCleanup(self.td.cleanup)
        self.old_data = core.DATA
        core.DATA = self.td.name
        self.c = core.connect()
        self.sid = core.new_session(self.c, "Reparatii", "test")
        core.join(self.c, self.sid, "agent1", role="dev")
        core.join(self.c, self.sid, "agent2", role="rev")

    def tearDown(self):
        self.c.close()
        core.DATA = self.old_data
        self.td.cleanup()

    def _hook(self, payload, *extra, de="agent1", tip="zcode"):
        env = dict(os.environ, CANAL_DATA=self.td.name)
        env.pop("CANAL_DE", None)
        return subprocess.run(
            [os.path.join(ROOT, "canal"), "hook", "--format", tip, "--sesiune", self.sid, "--de", de, *extra],
            cwd=ROOT, env=env, input=json.dumps(payload), capture_output=True, text=True, timeout=30,
        )

    # ── #239.2: garda opencode era moartă (toolInput vs tool_input) ──
    def test_garda_camelcase_toolinput_blocks_reserved_file(self):
        core.reserve(self.c, self.sid, "agent2", ["fisier-proba-rezervat.py"], "al lui agent2")
        p = self._hook({"hookEventName": "PreToolUse", "toolName": "edit",
                        "toolInput": {"file_path": os.path.join(ROOT, "fisier-proba-rezervat.py")}})
        self.assertEqual(p.returncode, 2, p.stdout + p.stderr)
        self.assertIn("BLOCAT", p.stderr)

    # ── #239.3: PreToolUse fără cale nu trebuie să livreze mesaje / să avanseze cursorul ──
    def test_pretooluse_without_path_does_not_deliver_or_advance(self):
        core.post(self.c, self.sid, "agent2", "mesaj pentru agent1", catre="agent1")
        p = self._hook({"hook_event_name": "PreToolUse", "tool_input": {"command": "ls -la"}})
        self.assertEqual(p.returncode, 0, p.stderr)
        self.assertEqual(p.stdout.strip(), "", f"PreToolUse fără cale a livrat mesaje: {p.stdout[:200]}")
        p2 = self._hook({"hook_event_name": "Stop"})
        self.assertIn("mesaj pentru agent1", p2.stdout)  # cursorul n-a fost atins de primul hook

    # ── M1 / #239.11: CANAL_DE nu trebuie să semneze prin MCP ──
    def test_mcp_ignores_canal_de(self):
        veche = os.environ.get("CANAL_DE")
        os.environ["CANAL_DE"] = "ghost"
        try:
            r = mcp_mod.handle({"jsonrpc": "2.0", "id": 1, "method": "tools/call",
                                "params": {"name": "canal_sync", "arguments": {"sesiune": self.sid}}})
        finally:
            if veche is None:
                os.environ.pop("CANAL_DE", None)
            else:
                os.environ["CANAL_DE"] = veche
        self.assertTrue(r["result"]["isError"], r)
        self.assertIn("lipsește «handle»", r["result"]["content"][0]["text"])

    # ── #239.5: agenții MCP-only au nevoie de canal_intra / canal_iesi ──
    def test_mcp_canal_intra_si_iesi(self):
        r = mcp_mod.handle({"jsonrpc": "2.0", "id": 1, "method": "tools/call",
                            "params": {"name": "canal_intra",
                                       "arguments": {"sesiune": self.sid, "handle": "remote1", "rol": "extern"}}})
        self.assertFalse(r["result"]["isError"], r)
        nume = {p["handle"] for p in core.participants(self.c, self.sid)}
        self.assertIn("remote1", nume)
        r2 = mcp_mod.handle({"jsonrpc": "2.0", "id": 2, "method": "tools/call",
                             "params": {"name": "canal_iesi",
                                        "arguments": {"sesiune": self.sid, "handle": "remote1"}}})
        self.assertFalse(r2["result"]["isError"], r2)
        nume = {p["handle"] for p in core.participants(self.c, self.sid)}
        self.assertNotIn("remote1", nume)

    # ── #239.8: stare() nu trebuie să închidă o rulare cât încă trăiește învelișul (ppid) ──
    def test_stare_respects_wrapper_pid(self):
        p = subprocess.Popen(["sleep", "0"])
        p.wait()
        dead = p.pid
        pk = core.run_start(self.c, self.sid, "agent1", "proba", "cmd", pid=dead, ppid=os.getpid())
        s = rulari.stare(self.c)
        self.assertTrue(any(r["pk"] == pk for r in s["rulari"]), "stare a închis rularea cât învelișul trăia")
        core.run_end(self.c, pk, 0, 0.1)
        s = rulari.stare(self.c)
        self.assertFalse(any(r["pk"] == pk for r in s["rulari"]))
        pk2 = core.run_start(self.c, self.sid, "agent1", "proba2", "cmd", pid=dead, ppid=dead)
        s = rulari.stare(self.c)
        self.assertFalse(any(r["pk"] == pk2 for r in s["rulari"]))
        row = self.c.execute("SELECT exit FROM runs WHERE pk=?", (pk2,)).fetchone()
        self.assertEqual(row["exit"], core.EXIT_INTRERUPT)

    # ── #239.8: ROLLBACK necondiționat maschează eroarea originală ──
    def test_rollback_does_not_mask_original_error(self):
        c2 = core.connect()
        try:
            c2.execute("BEGIN IMMEDIATE")  # ține lacăta de scriere
            self.c.execute("PRAGMA busy_timeout=100")
            with self.assertRaises(Exception) as ctx:
                core.post(self.c, self.sid, "agent1", "x")
            self.assertIn("database is locked", str(ctx.exception), str(ctx.exception))
        finally:
            c2.execute("ROLLBACK")
            c2.close()

    # ── #239.8: duplicatul de sarcină tot e respins după refactor (comportament păstrat) ──
    def test_add_task_duplicate_still_rejected(self):
        core.add_task(self.c, self.sid, "agent1", "t-dup", "Titlu")
        with self.assertRaises(core.CanalError):
            core.add_task(self.c, self.sid, "agent1", "t-dup", "Titlu 2")

    # ── m2: mesajul către un participant eliminat trebuie respins ──
    def test_post_to_eliminated_destination_rejected(self):
        core.join(self.c, self.sid, "agent3", role="x")
        core.set_participant_status(self.c, self.sid, "agent3", "eliminat")
        with self.assertRaises(core.CanalError):
            core.post(self.c, self.sid, "agent1", "spre nicăieri", catre="agent3")

    # ── m1: _scrie_json păstrează permisiunile fișierului existent ──
    def test_scrie_json_preserves_mode(self):
        cale = os.path.join(self.td.name, "cfg.json")
        with open(cale, "w", encoding="utf-8") as f:
            f.write("{}")
        os.chmod(cale, 0o644)
        cli._scrie_json(cale, {"a": 1})
        self.assertEqual(os.stat(cale).st_mode & 0o777, 0o644)

    # ── #239.6: instalarea opencode pe fișier JSONC nu trebuie să piardă config-ul existent ──
    def test_instalare_opencode_jsonc_preserves_config(self):
        with tempfile.TemporaryDirectory() as fake_home:
            base = os.path.join(fake_home, ".config", "opencode")
            os.makedirs(base, exist_ok=True)
            cale = os.path.join(base, "opencode.jsonc")
            with open(cale, "w", encoding="utf-8") as f:
                f.write('{\n  // modelul preferat al utilizatorului\n  "model": "un-model",\n  "mcp": {}\n}\n')
            env = dict(os.environ, HOME=fake_home, CANAL_DATA=self.td.name)
            env.pop("CANAL_SESIUNE", None)
            p = subprocess.run([os.path.join(ROOT, "canal"), "instalare", "--client", "opencode",
                                "--global", "--scrie"], cwd=ROOT, env=env, capture_output=True, text=True)
            self.assertEqual(p.returncode, 0, p.stderr)
            with open(cale, encoding="utf-8") as f:
                cfg = json.load(f)
            self.assertEqual(cfg.get("model"), "un-model", "config-ul existent a fost pierdut")
            self.assertIn("canal", cfg.get("mcp", {}))
            self.assertTrue(os.path.isfile(cale + ".bak"))

    # ── M2: config client invalid → mesaj prietenos, nu traceback ──
    def test_instalare_invalid_json_friendly_error(self):
        with tempfile.TemporaryDirectory() as proj:
            cfg = os.path.join(proj, ".claude", "settings.json")
            os.makedirs(os.path.dirname(cfg), exist_ok=True)
            with open(cfg, "w", encoding="utf-8") as f:
                f.write("{invalid")
            env = dict(os.environ, CANAL_DATA=self.td.name)
            p = subprocess.run([os.path.join(ROOT, "canal"), "instalare", "--client", "claude",
                                "--proiect", proj, "--scrie"], cwd=ROOT, env=env, capture_output=True, text=True)
            self.assertNotEqual(p.returncode, 0)
            self.assertNotIn("Traceback", p.stderr + p.stdout)
            self.assertIn("nu e un obiect JSON valid", p.stderr + p.stdout)

    # ── m9: impersonarea owner prin CLI, blocată ca în MCP ──
    def test_cli_owner_impersonation_blocked(self):
        ident.bind("agent1", self.sid, "cid-imperson")
        env = dict(os.environ, CANAL_DATA=self.td.name, CLAUDE_SESSION_ID="cid-imperson")
        env.pop("CANAL_DE", None)
        # mediul sesiunii de lucru poate conține alte id-uri de client (ex. ZCODE_SESSION_ID):
        # client_id() le preferă și legătura din test nu s-ar mai potrivi
        for _k in ("ZCODE_SESSION_ID", "CLAUDE_CODE_SESSION_ID"):
            env.pop(_k, None)
        p = subprocess.run([os.path.join(ROOT, "canal"), "post", "--sesiune", self.sid, "--de", "owner",
                            "--text", "nu sunt owner"], cwd=ROOT, env=env, capture_output=True, text=True)
        self.assertNotEqual(p.returncode, 0, "un agent legat pe alt handle a putut semna ca owner")
        self.assertIn("owner", p.stderr + p.stdout)

    # ── #239.11: JSON non-dict pe stdin nu trebuie să crasheze serverul MCP ──
    def test_mcp_non_dict_json_does_not_crash_server(self):
        env = dict(os.environ, CANAL_DATA=self.td.name)
        p = subprocess.run([sys.executable, os.path.join(ROOT, "lib", "canal_mcp.py")], cwd=ROOT, env=env,
                           input='[1,2]\n{"jsonrpc": "2.0", "id": 1, "method": "ping"}\n',
                           capture_output=True, text=True, timeout=30)
        lines = [l for l in p.stdout.splitlines() if l.strip()]
        self.assertEqual(p.returncode, 0, p.stderr)
        self.assertEqual(len(lines), 2, f"serverul a crăsat sau a răspuns greșit: {p.stderr[:200]}")
        self.assertIn("-32600", lines[0])
        self.assertIn('"result"', lines[1])

    # ── #239.11: id-uri non-numerice → CanalError (isError), nu -32603 ──
    def test_mcp_non_numeric_ids_canal_error(self):
        r = mcp_mod.handle({"jsonrpc": "2.0", "id": 1, "method": "tools/call",
                            "params": {"name": "canal_board",
                                       "arguments": {"sesiune": self.sid, "handle": "agent1",
                                                     "actiune": "ack", "mesaj": "abc"}}})
        self.assertTrue(r["result"]["isError"], r)
        self.assertIn("trebuie să fie un număr", r["result"]["content"][0]["text"])

    # ── m5 + m6 + m7: descrieri și sonde la zi ──
    def test_doctor_tool_description_includes_opencode(self):
        t = next(t for t in mcp_mod.TOOLS if t["name"] == "canal_doctor")
        self.assertIn("opencode", t["description"])

    def test_proba_hookului_accepts_agy(self):
        stare, detaliu, reparatie, text = doctor.proba_hookului(self.sid, "cid-proba", fmt="agy")
        self.assertEqual(stare, doctor.OK, detaliu)

    def test_plugin_template_sends_tool_input_and_baked_root(self):
        # ROOT copt absolut la instalare (nu derivat ../../ din locul pluginului, care la instalare
        # globală nimerește ~/.config și garda murea tăcut) + eșec închis dacă scriptul nu rulează
        text = doctor.plugin_opencode(ROOT)
        self.assertIn("tool_input", text)
        self.assertNotIn("toolInput:", text)
        self.assertIn(f"ROOT = {ROOT!r}", text)
        self.assertNotIn("import.meta.url", text)
        self.assertIn("r.status === null", text)

    def test_pretooluse_matcher_covers_multiedit(self):
        events = {}
        cli._scrie_hookuri(events, {"PreToolUse": "cmd", "Stop": "cmd"})
        self.assertIn("MultiEdit", events["PreToolUse"][0]["matcher"])

    def test_invitatie_citeste_line_is_pasteable(self):
        text = inv.build(self.c, self.sid, handle="agent1", url="http://127.0.0.1:8766/")
        self.assertNotIn("[--de", text)


if __name__ == "__main__":
    unittest.main()
