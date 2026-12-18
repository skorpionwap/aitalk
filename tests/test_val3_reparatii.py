"""Valul 3 de corecții (verificare independentă, 18 decembrie 2026): fiecare
test ar fi picat înainte de reparație. D1 (owner prin MCP + identitatea
agentului ACP), C-M7 (roluri cu putere), B-M4/B-M8/B-M1 parțiale (căi
sensibile, redactare, fetch), B-C2 parțial (contract pentru participant
existent + contract implicit la self-join). Fără agenți reali."""
import json
import os
import sys
import tempfile
import unittest
import unittest.mock

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "lib"))

import canal_acp as acp  # noqa: E402
import canal_api as api  # noqa: E402
import canal_core as core  # noqa: E402
import canal_gandire as gandire  # noqa: E402
import canal_mcp as mcp  # noqa: E402
import canal_next as nxt  # noqa: E402
import canal_plan as plan  # noqa: E402


class Baza(unittest.TestCase):
    def setUp(self):
        self.td = tempfile.TemporaryDirectory()
        self.addCleanup(self.td.cleanup)
        self.old_data = core.DATA
        core.DATA = self.td.name
        self.c = core.connect()
        self.sid = core.new_session(self.c, "Val3", "test")
        core.join(self.c, self.sid, "A", role="dev")
        core.join(self.c, self.sid, "B", role="rev")
        gandire.ensure_schema(self.c)
        acp.ensure_schema(self.c)
        nxt.ensure_schema(self.c)
        plan.ensure_schema(self.c)

    def tearDown(self):
        self.c.close()
        core.DATA = self.old_data
        self.td.cleanup()

    def contract(self, handle, incredere, pereche=""):
        return gandire.set_contract(self.c, self.sid, "owner", handle, "executor",
                                    incredere=incredere, pereche=pereche,
                                    _intern=True)


class TestD1OwnerPrinMcp(Baza):
    """Client MCP nelegat cu handle="owner" nu mai obține privilegiile owner-ului."""

    def test_owner_respins_pe_uneltele_privilegiate(self):
        # pregătiri reale: acord în așteptare, plan în revizie, brainstorming
        acord = nxt.request_approval(self.c, self.sid, "A", "commit", "x.py", "motiv")
        plan.submit_plan(self.c, self.sid, "A", doc_name="plan-val3.md",
                         title="Plan", content="# Plan\n\n- [ ] [T1] Fă ceva\n")
        bs = gandire.open_brainstorm(self.c, self.sid, "A", "Tema")
        cazuri = [
            ("decizie", lambda: mcp.tool_post(
                self.c, {"sesiune": self.sid, "handle": "owner",
                         "text": "decid", "tip": "decizie"})),
            ("acord", lambda: mcp.tool_acord(
                self.c, {"sesiune": self.sid, "handle": "owner",
                         "actiune": "aproba", "id": acord["id"]})),
            ("proceed", lambda: mcp.tool_plan(
                self.c, {"sesiune": self.sid, "handle": "owner",
                         "actiune": "proceed", "doc": "plan-val3.md"})),
            ("contract rulari", lambda: mcp.tool_agent(
                self.c, {"sesiune": self.sid, "handle": "owner",
                         "actiune": "adauga", "pe": "C", "tip": "executor",
                         "incredere": "rulari"})),
            ("mod", lambda: mcp.tool_mod(
                self.c, {"sesiune": self.sid, "handle": "owner",
                         "actiune": "seteaza", "mod": "implementare"})),
            ("scoate participant", lambda: mcp.tool_iesi(
                self.c, {"sesiune": self.sid, "handle": "owner", "pe": "B"})),
            ("decide brainstorm", lambda: mcp.tool_brainstorm(
                self.c, {"sesiune": self.sid, "handle": "owner",
                         "actiune": "decide", "id": bs["id"], "text": "gata"})),
            ("citire", lambda: mcp.tool_read(
                self.c, {"sesiune": self.sid, "handle": "owner"})),
        ]
        for nume, fn in cazuri:
            with self.assertRaises(core.CanalError, msg=nume):
                fn()
        # nimic nu s-a mișcat: B e încă participant, acordul încă așteaptă
        self.assertIn("B", {p["handle"] for p in core.participants(self.c, self.sid)})
        self.assertEqual(nxt.list_approvals(self.c, self.sid)[0]["status"],
                         "in_asteptare")

    def test_identitate_legata_agent_acp(self):
        # configul MCP injectat agentului poartă legătura de identitate
        srv = acp.canal_mcp_server(self.sid, "A")
        env = {e["name"]: e["value"] for e in srv["env"]}
        self.assertEqual(env.get("CANAL_MCP_HANDLE"), "A")
        with unittest.mock.patch.dict(os.environ, {"CANAL_MCP_HANDLE": "A"}):
            # nu poate declara alt handle, nici owner, nici prin canal_intra
            for h in ("B", "owner"):
                with self.assertRaises(core.CanalError, msg=h):
                    mcp.tool_post(self.c, {"sesiune": self.sid, "handle": h,
                                           "text": "salut"})
                with self.assertRaises(core.CanalError, msg=h):
                    mcp.tool_intra(self.c, {"sesiune": self.sid, "handle": h})
            # fără handle explicit vorbește ca el însuși (legat la pornire)
            r = mcp.tool_post(self.c, {"sesiune": self.sid, "text": "ca mine"})
            self.assertEqual(r["de"], "A")
            cine = mcp.tool_cine(self.c, {"sesiune": self.sid})
            self.assertEqual(cine["client"]["legat_mediu"], "A")
        # legătura nu se moștenește prin mediul agentului/supervizorului
        with unittest.mock.patch.dict(os.environ, {"CANAL_MCP_HANDLE": "A"}):
            self.assertNotIn("CANAL_MCP_HANDLE", acp.mediu_curat())


class TestCM7RoluriPutere(Baza):
    def test_auto_atribuire_putere_blocata(self):
        self.contract("A", "scriere-rezervata")
        for rol in gandire.ROLURI_PUTERE:
            with self.assertRaises(core.CanalError, msg=rol):
                gandire.assign_role(self.c, self.sid, "A", "A", rol)
            with self.assertRaises(core.CanalError, msg=rol):
                gandire.assign_role(self.c, self.sid, "A", "B", rol)
        # rol fără putere: auto-atribuirea rămâne liberă
        gandire.assign_role(self.c, self.sid, "A", "A", "avocatul-diavolului")
        self.assertEqual(gandire.role_of(self.c, self.sid, "A"),
                         "avocatul-diavolului")

    def test_moderator_existent_poate_atribui_putere(self):
        gandire.assign_role(self.c, self.sid, "owner", "A", "moderator")
        gandire.assign_role(self.c, self.sid, "A", "B", "sintetizator")
        self.assertEqual(gandire.role_of(self.c, self.sid, "B"), "sintetizator")

    def test_moderator_auto_atribuit_nu_dezvaluie_runda_oarba(self):
        bs = gandire.open_brainstorm(self.c, self.sid, "owner", "Tema")
        gandire.set_brainstorm_phase(self.c, bs["id"], "owner", "generare")
        gandire.submit_proposal(self.c, bs["id"], "B", "idee sigilată")
        with self.assertRaises(core.CanalError):
            gandire.assign_role(self.c, self.sid, "A", "A", "moderator")
        with self.assertRaises(core.CanalError):
            gandire.set_brainstorm_phase(self.c, bs["id"], "A", "cartografiere")
        stare = gandire.brainstorm_state(self.c, bs["id"], pentru="A")
        self.assertNotIn("idee sigilată", json.dumps(stare["itemi"]))

    def test_rotatie_cu_putere_blocata_fara_partiale(self):
        self.contract("A", "scriere-rezervata")
        with self.assertRaises(core.CanalError):
            gandire.rotate_roles(self.c, self.sid, "A", ["A", "B"],
                                 roluri=["moderator", "steelman"], seed=1)
        self.assertEqual(gandire.active_roles(self.c, self.sid), [])

    def test_pornire_agent_rol_putere_doar_owner(self):
        self.contract("A", "scriere-rezervata")
        cmd = [sys.executable, "-c", "pass"]
        with self.assertRaises(core.CanalError):
            acp.start_agent(self.c, self.sid, "A", "agent-mod", comanda=cmd,
                            cwd=self.td.name, rol="moderator", spawn=False)
        self.assertIsNone(acp.get_agent(self.c, self.sid, "agent-mod"))
        # rol fără putere pornit de ne-owner (presetare, cwd în workspace):
        # atribuirea e semnată de el, nu deghizată ca owner
        with unittest.mock.patch.object(acp.shutil, "which",
                                        return_value="/bin/true"):
            acp.start_agent(self.c, self.sid, "A", "agent-rev", preset="claude",
                            cwd=ROOT, rol="reviewer", spawn=False)
        rand = [r for r in gandire.active_roles(self.c, self.sid)
                if r["handle"] == "agent-rev"][0]
        self.assertEqual(rand["atribuit_de"], "A")
        # owner-ul poate porni agent cu rol de putere
        acp.start_agent(self.c, self.sid, "owner", "agent-mod", comanda=cmd,
                        cwd=self.td.name, rol="moderator", spawn=False)
        self.assertEqual(gandire.role_of(self.c, self.sid, "agent-mod"),
                         "moderator")


class TestPermisiuniPartiale(Baza):
    def ev(self, kind, raw=None, title="unealtă", handle="A"):
        return acp.evaluate_permission(
            self.c, self.sid, handle,
            {"toolCall": {"kind": kind, "title": title, "rawInput": raw or {}}})

    def test_bm4_cai_sensibile_noi(self):
        self.contract("A", "scriere-rezervata")
        for cale in (".git/config", "repo/.git/config", ".agents/hooks.json",
                     ".codex/config.toml", "config/api-token.txt",
                     "secrete/token.json", "my_secret_notes.md"):
            self.assertEqual(self.ev("edit", {"path": cale})[0], "ask", cale)
            self.assertEqual(self.ev("read", {"path": cale})[0], "ask", cale)

    def test_bm4_fs_write_si_read_sensibil(self):
        self.contract("A", "scriere-rezervata")
        sup = object.__new__(acp.Supervisor)
        sup.sid, sup.handle, sup.cwd = self.sid, "A", self.td.name
        sup.db = lambda: self.c
        for rel in (".git/config", ".agents/hooks.json", ".codex/config.toml",
                    "api-token.txt"):
            with self.assertRaises(Exception, msg=rel):
                sup._fs_write({"path": os.path.join(self.td.name, rel),
                               "content": "x"})
        cale = os.path.join(self.td.name, "api-token.txt")
        with open(cale, "w", encoding="utf-8") as f:
            f.write("secret")
        with self.assertRaises(Exception):
            sup._fs_read({"path": cale})

    def test_bm8_redactare(self):
        cazuri = [
            ('{"Authorization": "Bearer SECRET123"}', "SECRET123"),
            ("Authorization: Bearer SECRET123", "SECRET123"),
            ("curl -H 'Authorization: Bearer SECRET123' https://x", "SECRET123"),
            ("Bearer SECRET123", "SECRET123"),
            ('{"x-api-key": "SECRET123"}', "SECRET123"),
            ("api-key: SECRET123", "SECRET123"),
            ('{"api_key": "SECRET123"}', "SECRET123"),
            ('{"token": "SECRET123"}', "SECRET123"),
            ("--token=SECRET123", "SECRET123"),
            ('{"password": "parola cu spatii"}', "parola cu spatii"),
            ("https://user:SECRET123@example.com/x", "SECRET123"),
        ]
        for text, secret in cazuri:
            out = acp.redacteaza(text)
            self.assertNotIn(secret, out, text)
            self.assertIn("***", out, text)
        # textul obișnuit nu e mutilat
        self.assertEqual(acp.redacteaza("buget 50000 tokeni, fără secrete"),
                         "buget 50000 tokeni, fără secrete")

    def test_bm8_raw_input_stocat_redactat(self):
        sup = object.__new__(acp.Supervisor)
        sup.sid, sup.handle, sup.cwd = self.sid, "A", self.td.name
        sup.db = lambda: self.c
        sup._tool_vazute = set()
        sup._replay = False
        sup._post = lambda *a, **k: None
        sup._tool_call({"toolCallId": "t1", "status": "pending",
                        "title": "fetch", "kind": "fetch",
                        "rawInput": {"headers": {"Authorization":
                                                 "Bearer SECRET123"}}},
                       "tool_call")
        rand = self.c.execute(
            "SELECT raw_input FROM acp_tool_calls WHERE session=? AND handle='A'",
            (self.sid,)).fetchone()
        self.assertNotIn("SECRET123", rand[0])
        self.assertIn("***", rand[0])

    def test_bm1_fetch_fara_url_sau_file(self):
        self.contract("A", "citire")
        for raw in ({}, {"url": ""}, {"url": "file:///etc/passwd"},
                    {"url": "ftp://example.com/x"},
                    {"url": "https://evil.example/x"}):
            self.assertEqual(self.ev("fetch", raw)[0], "ask", raw)
        self.assertEqual(
            self.ev("fetch", {"url": "http://127.0.0.1:8766/x"})[0], "ask")  # val 2c: API-ul canalului
        # nici încrederea mare nu face fetch-ul necunoscut automat
        self.contract("B", "rulari")
        self.assertEqual(self.ev("fetch", {}, handle="B")[0], "ask")
        self.assertEqual(
            self.ev("fetch", {"url": "file:///etc/passwd"}, handle="B")[0],
            "ask")


class TestBC2Contracte(Baza):
    def test_contract_participant_existent_doar_owner(self):
        self.contract("A", "scriere-rezervata")
        # B e participant existent fără contract: nici cu pereche=self
        for pereche in ("A", ""):
            with self.assertRaises(core.CanalError, msg=pereche):
                gandire.set_contract(self.c, self.sid, "A", "B", "executor",
                                     incredere="citire", pereche=pereche)
        self.assertIsNone(gandire.get_contract(self.c, self.sid, "B"))
        # invitat NOU de A, cu pereche=A: rămâne permis (delegarea lui)
        gandire.set_contract(self.c, self.sid, "A", "C", "executor",
                             incredere="citire", pereche="A")
        self.assertEqual(gandire.get_contract(self.c, self.sid, "C")["pereche"],
                         "A")
        # owner-ul creează contractul participantului existent
        gandire.set_contract(self.c, self.sid, "owner", "B", "executor",
                             incredere="citire")
        self.assertIsNotNone(gandire.get_contract(self.c, self.sid, "B"))

    def test_contract_implicit_self_join_mcp(self):
        r = mcp.tool_intra(self.c, {"sesiune": self.sid, "handle": "D"})
        self.assertEqual(r["contract_implicit"]["incredere"], "comentariu")
        # poate vorbi, nu poate rezerva (nu mai e participant deplin)
        mcp.tool_post(self.c, {"sesiune": self.sid, "handle": "D",
                               "text": "salut"})
        with self.assertRaises(core.CanalError):
            mcp.tool_reserve(self.c, {"sesiune": self.sid, "handle": "D",
                                      "cai": ["x.py"]})
        # participant existent fără contract care reintră prin MCP: starea lui
        # (invitat de owner/CLI) nu se schimbă tăcut
        r2 = mcp.tool_intra(self.c, {"sesiune": self.sid, "handle": "A"})
        self.assertNotIn("contract_implicit", r2)
        self.assertIsNone(gandire.get_contract(self.c, self.sid, "A"))

    def test_contract_implicit_self_join_api(self):
        status, rasp = api.handle(
            self.c, "POST", f"/api/v1/sesiuni/{self.sid}/participanti", {},
            {"de": "E", "handle": "E"})
        self.assertEqual(status, 201)
        self.assertEqual(rasp["contract_implicit"]["incredere"], "comentariu")
        # adăugat DE owner: fără contract implicit (decizia owner-ului)
        status, rasp = api.handle(
            self.c, "POST", f"/api/v1/sesiuni/{self.sid}/participanti", {},
            {"de": "owner", "handle": "F"})
        self.assertEqual(status, 201)
        self.assertNotIn("contract_implicit", rasp)
        self.assertIsNone(gandire.get_contract(self.c, self.sid, "F"))


if __name__ == "__main__":
    unittest.main()
