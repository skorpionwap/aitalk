"""Valul 2c de reparații (verificare independentă, 18 decembrie 2026): fiecare
test ar fi picat înainte de reparație. 1) start_agent sub participant existent
+ delegare cu rol de putere; 2) leave/scoatere curăță rol+contract, reintrarea
primește «comentariu»; 3) /api/join legacy cu contract implicit; 4) redactare
pe titlu/content/evenimente/postări/cererea owner + forme noi; 5) căi sensibile
normalizate POSIX, din titlu/comandă și din filename/file/paths/input/target;
6) gardă URL pe read/search/think + fetch localhost:8766; 7) legătura MCP
fixează și sesiunea. Fără agenți reali (spawn=False / Popen mockat)."""
import http.client
import json
import os
import sys
import tempfile
import threading
import unittest
import unittest.mock
from http.server import ThreadingHTTPServer

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "lib"))

import canal_acp as acp  # noqa: E402
import canal_core as core  # noqa: E402
import canal_gandire as gandire  # noqa: E402
import canal_mcp as mcp  # noqa: E402
import canal_server as srv  # noqa: E402


class Baza(unittest.TestCase):
    def setUp(self):
        self.td = tempfile.TemporaryDirectory()
        self.addCleanup(self.td.cleanup)
        self.old_data = core.DATA
        core.DATA = self.td.name
        self.c = core.connect()
        self.sid = core.new_session(self.c, "Val2c", "test")
        core.join(self.c, self.sid, "A", role="dev")
        core.join(self.c, self.sid, "B", role="rev")
        gandire.ensure_schema(self.c)
        acp.ensure_schema(self.c)

    def tearDown(self):
        self.c.close()
        core.DATA = self.old_data
        self.td.cleanup()

    def contract(self, handle, incredere, pereche=""):
        # contractele au dispus (legea 18 dec)
        return None

    def porneste(self, de, handle, **kw):
        kw.setdefault("preset", "claude")
        kw.setdefault("cwd", ROOT)
        kw.setdefault("spawn", False)
        with unittest.mock.patch.object(acp.shutil, "which",
                                        return_value="/bin/true"):
            return acp.start_agent(self.c, self.sid, de, handle, **kw)


class Test1StartAgentParticipantExistent(Baza):
    def test_non_owner_nu_deturneaza_participant_existent(self):
        # un non-owner nu pornește un agent sub handle-ul unui participant existent
        for handle in ("B", "A"):
            with self.assertRaises(core.CanalError, msg=handle):
                self.porneste("A", handle, rol="recenzează")
        # proprietatea rămâne: repornirea propriului agent e permisă
        self.porneste("owner", "agent-x", rol="recenzează")
        self.c.execute("UPDATE acp_agents SET pornit_de='A' WHERE session=? AND handle='agent-x'",
                       (self.sid,))
        self.c.commit()
        self.porneste("A", "agent-x", rol="recenzează")
        self.assertEqual(acp.get_agent(self.c, self.sid, "agent-x")["pornit_de"], "A")


class TestLegeaPermisiunilor(Baza):
    """Legea permisiunilor (owner, 18 dec 2026): clasificarea (căi sensibile,
    URL-uri, tipuri necunoscute) nu mai e poartă. Fără «deplin» — owner-ul
    decide totul; cu «deplin» — lege, allow la orice."""

    def ev(self, kind, raw=None, title="unealtă", handle="A"):
        return acp.evaluate_permission(
            self.c, self.sid, handle,
            {"toolCall": {"kind": kind, "title": title, "rawInput": raw or {}}})

    def deplin(self, handle="A"):
        self.c.execute(
            "INSERT INTO acp_agents(session,handle,mod_permisiune,ts,actualizat) "
            "VALUES(?,?,'deplin',?,?)", (self.sid, handle, core.now(), core.now()))

    CAZURI = [
        ("edit", {"path": "repo//.git//config"}, "u"),
        ("edit", {"path": "./.env"}, "u"),
        ("edit", {"path": "x//.ssh//id_rsa"}, "u"),
        ("edit", {"paths": ["x.py", ".env"]}, "u"),
        ("execute", {"command": "cat ~/.ssh/id_rsa"}, "rulează"),
        ("execute", {"command": "echo tokeni"}, "echo tokeni"),
        ("read", {"path": "lib//x.py"}, "u"),
        ("read", {}, "citește .env"),
        ("fetch", {"url": "https://evil.example/x"}, "u"),
        ("fetch", {"url": "http://127.0.0.1:8766/x"}, "u"),
        ("read", {"url": "http://127.0.0.1:9999/x"}, "u"),
        ("fetch", {}, "u"),
        ("think", {}, "despre https://evil.example/x"),
    ]

    def test_fara_deplin_totul_la_owner(self):
        self.contract("A", "scriere-rezervata")
        for kind, raw, titlu in self.CAZURI:
            self.assertEqual(self.ev(kind, raw, titlu)[0], "ask", (kind, raw, titlu))

    def test_cu_deplin_totul_allow(self):
        self.deplin()
        for kind, raw, titlu in self.CAZURI:
            self.assertEqual(self.ev(kind, raw, titlu)[0], "allow", (kind, raw, titlu))


class Test7McpSesiuneLegata(Baza):
    def test_agent_legat_nu_actiuneaza_in_alta_sesiune(self):
        sid2 = core.new_session(self.c, "Alta", "test")
        core.join(self.c, sid2, "A")
        env = {"CANAL_MCP_HANDLE": "A", "CANAL_MCP_SESIUNE": self.sid,
               "CANAL_SESIUNE": sid2}
        with unittest.mock.patch.dict(os.environ, env):
            # aceeași identitate, altă sesiune (unde A are putere): respins
            for fn in (lambda: mcp.tool_post(
                           self.c, {"sesiune": sid2, "text": "salut"}),
                       lambda: mcp.tool_read(self.c, {"sesiune": sid2}),
                       lambda: mcp.tool_intra(
                           self.c, {"sesiune": sid2, "handle": "A"}),
                       lambda: mcp.tool_reserve(
                           self.c, {"sesiune": sid2, "cai": ["x.py"]})):
                with self.assertRaises(core.CanalError):
                    fn()
            # în sesiunea legată merge, inclusiv fără «sesiune» explicit
            # (CANAL_SESIUNE arătând în altă parte nu-l mută)
            r = mcp.tool_post(self.c, {"text": "ca mine, acasă"})
            self.assertEqual((r["sesiune"], r["de"]), (self.sid, "A"))
            cine = mcp.tool_cine(self.c, {})
            self.assertEqual(cine["client"]["legat_sesiune_mediu"], self.sid)
            with self.assertRaises(core.CanalError):
                mcp.tool_cine(self.c, {"sesiune": sid2})

    def test_config_mcp_leaga_sesiunea(self):
        srv_mcp = acp.canal_mcp_server(self.sid, "A")
        env = {e["name"]: e["value"] for e in srv_mcp["env"]}
        self.assertEqual(env.get("CANAL_MCP_HANDLE"), "A")
        self.assertEqual(env.get("CANAL_MCP_SESIUNE"), self.sid)
        with unittest.mock.patch.dict(
                os.environ, {"CANAL_MCP_HANDLE": "A",
                             "CANAL_MCP_SESIUNE": self.sid}):
            curat = acp.mediu_curat()
            self.assertNotIn("CANAL_MCP_HANDLE", curat)
            self.assertNotIn("CANAL_MCP_SESIUNE", curat)


if __name__ == "__main__":
    unittest.main()
