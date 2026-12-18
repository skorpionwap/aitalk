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
        return gandire.set_contract(self.c, self.sid, "owner", handle, "executor",
                                    incredere=incredere, pereche=pereche,
                                    _intern=True)

    def porneste(self, de, handle, **kw):
        kw.setdefault("preset", "claude")
        kw.setdefault("cwd", ROOT)
        kw.setdefault("spawn", False)
        with unittest.mock.patch.object(acp.shutil, "which",
                                        return_value="/bin/true"):
            return acp.start_agent(self.c, self.sid, de, handle, **kw)


class Test1StartAgentParticipantExistent(Baza):
    def test_non_owner_nu_deturneaza_participant_existent(self):
        self.contract("A", "scriere-rezervata")
        self.contract("B", "rulari")
        gandire.assign_role(self.c, self.sid, "owner", "B", "moderator")
        # nici sub handle-ul altuia, nici sub al lui însuși (participant existent)
        for handle in ("B", "A"):
            with self.assertRaises(core.CanalError, msg=handle):
                self.porneste("A", handle, rol="reviewer")
        # rolul/contractul lui B neatinse, niciun agent creat sub handle-urile lor
        self.assertEqual(gandire.role_of(self.c, self.sid, "B"), "moderator")
        self.assertEqual(gandire.get_contract(self.c, self.sid, "B")["incredere"],
                         "rulari")
        self.assertIsNone(acp.get_agent(self.c, self.sid, "B"))
        self.assertIsNone(acp.get_agent(self.c, self.sid, "A"))

    def test_restart_propriu_da_preluare_nu(self):
        self.contract("A", "scriere-rezervata")
        self.contract("B", "scriere-rezervata")
        self.porneste("A", "agent-x", rol="reviewer")
        # proprietarul își repornește agentul oprit
        r = self.porneste("A", "agent-x", rol="reviewer")
        self.assertEqual(r["pornit_de"], "A")
        # altcineva nu-l preia și nu-i rescrie pornit_de/contractul
        with self.assertRaises(core.CanalError):
            self.porneste("B", "agent-x", rol="executor")
        agent = acp.get_agent(self.c, self.sid, "agent-x")
        self.assertEqual(agent["pornit_de"], "A")
        self.assertEqual(gandire.role_of(self.c, self.sid, "agent-x"), "reviewer")

    def test_owner_porneste_sub_participant_existent(self):
        acp.start_agent(self.c, self.sid, "owner", "B",
                        comanda=[sys.executable, "-c", "pass"], cwd=self.td.name,
                        spawn=False)
        self.assertEqual(acp.get_agent(self.c, self.sid, "B")["pornit_de"],
                         "owner")

    def deleaga(self, de, tip_sarcina, handle=None):
        # fără procese reale: supervizorul e mockat, pornirea e doar în bază
        with unittest.mock.patch.object(acp.shutil, "which",
                                        return_value="/bin/true"), \
                unittest.mock.patch.object(
                    acp.subprocess, "Popen",
                    return_value=unittest.mock.Mock(pid=424242)):
            return acp.delegate_task(self.c, self.sid, de, tip_sarcina,
                                     "sarcina", handle=handle)

    def test_delegare_rol_putere_fara_comanda(self):
        # regula owner-ului cu rol de putere, FĂRĂ comandă custom: autorizarea
        # owner-ului e recunoscută consistent (înainte mergea doar cu comandă)
        self.contract("A", "scriere-rezervata")
        acp.set_routing(self.c, "owner", "moderare", preset="claude",
                        rol="moderator", incredere="comentariu")
        r = self.deleaga("A", "moderare")
        self.assertEqual(r["mod"], "invitare")
        handle = r["handle"]
        self.assertEqual(gandire.role_of(self.c, self.sid, handle), "moderator")
        rand = [x for x in gandire.active_roles(self.c, self.sid)
                if x["handle"] == handle][0]
        self.assertEqual(rand["atribuit_de"], "owner")  # regula e a owner-ului
        agent = acp.get_agent(self.c, self.sid, handle)
        self.assertEqual(agent["pornit_de"], "A")  # apelantul real, pentru control
        self.assertEqual(gandire.get_contract(self.c, self.sid, handle)["incredere"],
                         "comentariu")

    def test_delegare_rol_putere_cu_comanda(self):
        self.contract("A", "scriere-rezervata")
        acp.set_routing(self.c, "owner", "arbitraj",
                        comanda=f"{sys.executable} -c pass",
                        rol="arbitru", incredere="comentariu")
        r = self.deleaga("A", "arbitraj")
        self.assertEqual(gandire.role_of(self.c, self.sid, r["handle"]), "arbitru")
        self.assertEqual(acp.get_agent(self.c, self.sid, r["handle"])["pornit_de"],
                         "A")

    def test_delegare_nu_deturneaza_participant_existent(self):
        self.contract("A", "scriere-rezervata")
        self.contract("B", "rulari")
        gandire.assign_role(self.c, self.sid, "owner", "B", "moderator")
        acp.set_routing(self.c, "owner", "moderare", preset="claude",
                        rol="moderator", incredere="comentariu")
        with self.assertRaises(core.CanalError):
            self.deleaga("A", "moderare", handle="B")
        self.assertEqual(gandire.role_of(self.c, self.sid, "B"), "moderator")
        self.assertEqual(gandire.get_contract(self.c, self.sid, "B")["incredere"],
                         "rulari")
        self.assertIsNone(acp.get_agent(self.c, self.sid, "B"))


class Test2LeaveCurataPuterea(Baza):
    def test_leave_curata_rol_si_contract_reintrare_comentariu(self):
        self.contract("B", "rulari")
        gandire.assign_role(self.c, self.sid, "owner", "B", "moderator")
        core.leave(self.c, self.sid, "B", by="owner")
        self.assertEqual(gandire.role_of(self.c, self.sid, "B"), "")
        self.assertIsNone(gandire.get_contract(self.c, self.sid, "B"))
        # reintrarea pe cont propriu: contract implicit «comentariu», fără putere
        r = mcp.tool_intra(self.c, {"sesiune": self.sid, "handle": "B"})
        self.assertEqual(r["contract_implicit"]["incredere"], "comentariu")
        self.assertEqual(gandire.role_of(self.c, self.sid, "B"), "")
        with self.assertRaises(core.CanalError):
            mcp.tool_reserve(self.c, {"sesiune": self.sid, "handle": "B",
                                      "cai": ["x.py"]})

    def test_eliminat_curata_reactivare_comentariu(self):
        core.join(self.c, self.sid, "C")
        self.contract("C", "rulari")
        gandire.assign_role(self.c, self.sid, "owner", "C", "moderator")
        core.set_participant_status(self.c, self.sid, "C", "eliminat")
        self.assertEqual(gandire.role_of(self.c, self.sid, "C"), "")
        self.assertIsNone(gandire.get_contract(self.c, self.sid, "C"))
        core.set_participant_status(self.c, self.sid, "C", "activ")
        self.assertEqual(gandire.get_contract(self.c, self.sid, "C")["incredere"],
                         "comentariu")
        self.assertEqual(gandire.role_of(self.c, self.sid, "C"), "")

    def test_reintrare_cu_ramasite_vechi_nu_recapata(self):
        # rânduri rămase dinainte de curățarea la leave (participant șters
        # manual, rol+contract rămase): reintrarea le suprascrie/încheie
        core.join(self.c, self.sid, "D")
        self.contract("D", "rulari")
        gandire.assign_role(self.c, self.sid, "owner", "D", "moderator")
        self.c.execute("DELETE FROM participants WHERE session=? AND handle='D'",
                       (self.sid,))
        r = mcp.tool_intra(self.c, {"sesiune": self.sid, "handle": "D"})
        self.assertEqual(r["contract_implicit"]["incredere"], "comentariu")
        self.assertEqual(gandire.get_contract(self.c, self.sid, "D")["pereche"], "")
        self.assertEqual(gandire.role_of(self.c, self.sid, "D"), "")


class Test3JoinLegacy(Baza):
    def setUp(self):
        super().setUp()
        self.httpd = ThreadingHTTPServer(("127.0.0.1", 0), srv.Handler)
        self.port = self.httpd.server_address[1]
        self.th = threading.Thread(target=self.httpd.serve_forever, daemon=True)
        self.th.start()

    def tearDown(self):
        self.httpd.shutdown()
        self.httpd.server_close()
        super().tearDown()

    def post(self, path, body):
        conn = http.client.HTTPConnection("127.0.0.1", self.port, timeout=5)
        conn.request("POST", path, json.dumps(body).encode(),
                     {"Content-Type": "application/json"})
        resp = conn.getresponse()
        data = json.loads(resp.read().decode())
        conn.close()
        return resp.status, data

    def test_join_legacy_contract_implicit(self):
        st, r = self.post("/api/join", {"s": self.sid, "handle": "consilier-x",
                                        "role": "consilier"})
        self.assertEqual(st, 200)
        self.assertEqual(r["contract_implicit"]["incredere"], "comentariu")
        self.assertEqual(
            gandire.get_contract(self.c, self.sid, "consilier-x")["incredere"],
            "comentariu")
        # participant existent: starea lui nu se schimbă tăcut la re-join
        st, r = self.post("/api/join", {"s": self.sid, "handle": "A"})
        self.assertEqual(st, 200)
        self.assertNotIn("contract_implicit", r)
        self.assertIsNone(gandire.get_contract(self.c, self.sid, "A"))


class Test4Redactare(Baza):
    def test_forme_noi(self):
        cazuri = [
            "--api-key SECRET123", "--token SECRET123", "--api-key=SECRET123",
            "--password SECRET123", "api key: SECRET123", "api-key: SECRET123",
            "Cookie: session=SECRET123; tema=dark",
            '{"Cookie": "session=SECRET123"}',
            "Set-Cookie: id=SECRET123; Path=/",
            "https://x.test/a?key=SECRET123&b=1",
            "https://x.test/a?auth=SECRET123",
            "https://x.test/a?b=1&token=SECRET123",
            "Bearer: SECRET123", "Bearer:SECRET123",
        ]
        for text in cazuri:
            out = acp.redacteaza(text)
            self.assertNotIn("SECRET123", out, text)
            self.assertIn("***", out, text)
        self.assertEqual(acp.redacteaza("buget 50000 tokeni, fără secrete"),
                         "buget 50000 tokeni, fără secrete")
        self.assertIn("&b=1", acp.redacteaza("https://x.test/a?key=S&b=1"))

    def sup(self):
        sup = object.__new__(acp.Supervisor)
        sup.sid, sup.handle, sup.cwd = self.sid, "A", self.td.name
        sup.db = lambda: self.c
        sup._tool_vazute = set()
        sup._replay = False
        return sup

    def mesaje(self):
        return "\n".join(m["text"] for m in core.messages(self.c, self.sid))

    def test_titlu_content_eveniment_postare_redactate(self):
        sup = self.sup()
        sup._tool_call(
            {"toolCallId": "t1", "status": "pending", "kind": "execute",
             "title": "curl --api-key SECRET1 --token SECRET2",
             "locations": [{"path": "https://x.test/?auth=SECRET3"}],
             "content": [{"type": "text",
                          "text": "api key: SECRET4 Cookie: s=SECRET5 "
                                  "https://x.test/?key=SECRET6 Bearer: SECRET7"}],
             "rawInput": {"command": "curl --token SECRET8"}},
            "tool_call")
        rand = self.c.execute(
            "SELECT titlu, locations_json, content_json FROM acp_tool_calls "
            "WHERE session=? AND handle='A'", (self.sid,)).fetchone()
        stocat = " ".join(rand) + json.dumps(
            acp.list_tool_calls(self.c, self.sid, "A"), ensure_ascii=False)
        evenimente = json.dumps(acp.list_events(self.c, self.sid, "A"),
                                ensure_ascii=False)
        for secret in ("SECRET1", "SECRET2", "SECRET3", "SECRET4", "SECRET5",
                       "SECRET6", "SECRET7", "SECRET8"):
            self.assertNotIn(secret, stocat, secret)
            self.assertNotIn(secret, evenimente, secret)
            self.assertNotIn(secret, self.mesaje(), secret)
        self.assertIn("***", rand[0])

    def test_cererea_owner_redactata(self):
        sup = self.sup()
        sup.agent = {"timeout_permisiune": 1}
        sup._stop = threading.Event()
        aprobat = sup._asteapta_owner(
            "rulează --token SECRET1", "api key: SECRET2",
            raw={"url": "https://x.test/?auth=SECRET3",
                 "headers": {"Cookie": "s=SECRET4"}})
        self.assertFalse(aprobat)  # expiră fără decizie (1s)
        perm = acp.list_permissions(self.c, self.sid, doar_asteapta=False)[0]
        tot = json.dumps(perm, ensure_ascii=False) + self.mesaje()
        for secret in ("SECRET1", "SECRET2", "SECRET3", "SECRET4"):
            self.assertNotIn(secret, tot, secret)

    def test_eveniment_direct_redactat(self):
        acp._event(self.c, self.sid, "A", "tool", "Cookie: s=SECRET1",
                   date={"x": "--api-key SECRET2"})
        ev = acp.list_events(self.c, self.sid, "A")[0]
        self.assertNotIn("SECRET1", ev["text"])
        self.assertNotIn("SECRET2", json.dumps(ev["date"]))


class Test5CaiSensibile(Baza):
    def ev(self, kind, raw=None, title="unealtă", handle="A"):
        return acp.evaluate_permission(
            self.c, self.sid, handle,
            {"toolCall": {"kind": kind, "title": title, "rawInput": raw or {}}})

    def test_normalizare_posix(self):
        self.contract("A", "scriere-rezervata")
        for cale in ("repo//.git//config", "x/.git/./config", "./.env",
                     "a/../.env", "//.env", "x//.ssh//id_rsa",
                     "./config/./credentials.json", "a/b/../../.env"):
            self.assertEqual(self.ev("edit", {"path": cale})[0], "ask", cale)
            self.assertEqual(self.ev("read", {"path": cale})[0], "ask", cale)
        self.assertEqual(self.ev("read", {"path": "lib//x.py"})[0], "allow")

    def test_chei_de_cale(self):
        self.contract("A", "scriere-rezervata")
        for raw in ({"filename": ".env"}, {"file": "repo/.git/config"},
                    {"paths": ["x.py", ".env"]},
                    {"input": {"path": ".ssh/id_rsa"}},
                    {"target": "config/credentials.json"},
                    {"input": {"filename": "api-token.txt"}}):
            self.assertEqual(self.ev("edit", raw)[0], "ask", raw)

    def test_titlu_si_comanda_execute(self):
        self.contract("A", "rulari")
        self.assertEqual(self.ev("read", {}, title="citește .env")[0], "ask")
        self.assertEqual(
            self.ev("execute", {}, title="cat repo//.git//config")[0], "ask")
        self.assertEqual(
            self.ev("execute", {"command": "cat ~/.ssh/id_rsa"},
                    title="rulează")[0], "ask")
        self.assertEqual(
            self.ev("execute", {"command": "cat", "args": ["./.env"]},
                    title="rulează")[0], "ask")
        # menționarea cuvântului nu blochează: nu e cale
        self.assertEqual(
            self.ev("execute", {"command": "echo tokeni"},
                    title="echo tokeni")[0], "allow")


class Test6GardaUrl(Baza):
    def ev(self, kind, raw=None, title="unealtă"):
        return acp.evaluate_permission(
            self.c, self.sid, "A",
            {"toolCall": {"kind": kind, "title": title, "rawInput": raw or {}}})

    def test_read_search_think_url(self):
        self.contract("A", "citire")
        for kind in ("read", "search", "think", "fetch"):
            for url in ("https://evil.example/x", "file:///etc/passwd",
                        "http://127.0.0.1:8766/api/state",
                        "http://localhost:8766/x", "http://[::1]:8766/x"):
                self.assertEqual(self.ev(kind, {"url": url})[0], "ask",
                                 (kind, url))
            self.assertEqual(
                self.ev(kind, {"url": "http://127.0.0.1:9999/x"})[0], "allow",
                kind)
        # fără URL: read/search/think sunt citire obișnuită, fetch nu
        for kind in ("read", "search", "think"):
            self.assertEqual(self.ev(kind, {})[0], "allow", kind)
        self.assertEqual(self.ev("fetch", {})[0], "ask")
        # URL imbricat și URL în titlu
        self.assertEqual(
            self.ev("search", {"input": {"url": "https://evil.example/"}})[0],
            "ask")
        self.assertEqual(
            self.ev("think", {}, title="despre https://evil.example/x")[0],
            "ask")


class Test7McpSesiuneLegata(Baza):
    def test_agent_legat_nu_actiuneaza_in_alta_sesiune(self):
        sid2 = core.new_session(self.c, "Alta", "test")
        core.join(self.c, sid2, "A")
        gandire.set_contract(self.c, sid2, "owner", "A", "executor",
                             incredere="rulari", _intern=True)
        gandire.assign_role(self.c, sid2, "owner", "A", "moderator")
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
