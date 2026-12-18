"""Teste pentru clientul ACP (lib/canal_acp.py) și permisiunile aplicate.

Agentul ACP e fals, scriptat (subproces Python care vorbește protocolul v1 pe stdio):
nu se rulează agenți reali și nu se consumă abonamentele owner-ului.
"""
import atexit
import json
import os
import shutil
import subprocess
import sys
import tempfile
import threading
import time
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "lib"))
TMP = tempfile.mkdtemp(prefix="canal-acp-")
atexit.register(shutil.rmtree, TMP, True)
os.environ["CANAL_DATA"] = TMP
import canal_core as core  # noqa: E402
core.DATA = TMP
import canal_acp as acp  # noqa: E402
import canal_gandire as g  # noqa: E402
import canal_mcp as mcp  # noqa: E402

FAKE_AGENT = r'''
import json, os, sys
MODE = os.environ.get("FAKE_ACP_MODE", "normal")
def send(obj):
    sys.stdout.write(json.dumps(obj) + "\n"); sys.stdout.flush()
def update(upd):
    send({"jsonrpc": "2.0", "method": "session/update",
          "params": {"sessionId": "fake-1", "update": upd}})
for line in sys.stdin:
    line = line.strip()
    if not line:
        continue
    msg = json.loads(line)
    method, mid, params = msg.get("method"), msg.get("id"), msg.get("params") or {}
    if method == "initialize":
        assert params["protocolVersion"] == 1, params
        # clientul declară ce implementează: terminal gestionat + elicitation form/url
        assert params["clientCapabilities"]["terminal"] is True
        assert params["clientCapabilities"]["elicitation"] == {"form": {}, "url": {}}
        send({"jsonrpc": "2.0", "id": mid, "result": {
            "protocolVersion": 1, "agentCapabilities": {"loadSession": False},
            "agentInfo": {"name": "fake-acp", "version": "0.1"}, "authMethods": []}})
    elif method == "session/new":
        assert os.path.isabs(params["cwd"])
        names = [s["name"] for s in params.get("mcpServers") or []]
        assert "canal" in names, names  # serverul MCP al canalului e injectat
        send({"jsonrpc": "2.0", "id": mid, "result": {"sessionId": "fake-1"}})
    elif method == "session/prompt":
        text = "".join(b.get("text", "") for b in params["prompt"])
        if MODE == "cancel":
            update({"sessionUpdate": "agent_message_chunk",
                    "content": {"type": "text", "text": "lucrez…"}})
            for line2 in sys.stdin:  # așteaptă session/cancel
                m2 = json.loads(line2)
                if m2.get("method") == "session/cancel":
                    break
            send({"jsonrpc": "2.0", "id": mid, "result": {"stopReason": "cancelled"}})
            continue
        update({"sessionUpdate": "plan", "entries": [
            {"content": "pasul 1", "status": "in_progress", "priority": "high"}]})
        update({"sessionUpdate": "agent_message_chunk",
                "content": {"type": "text", "text": "Am primit: " + text[:40]}})
        if MODE in ("normal", "ask", "refuz"):
            titlu = "git push origin master" if MODE == "ask" else "editează lib/x.py"
            kind = "execute" if MODE == "ask" else "edit"
            update({"sessionUpdate": "tool_call", "toolCallId": "t1", "title": titlu,
                    "kind": kind, "status": "pending",
                    "locations": [{"path": os.path.join(params.get("cwd") or os.getcwd(), "lib/x.py")}]})
            send({"jsonrpc": "2.0", "id": "perm-1", "method": "session/request_permission",
                  "params": {"sessionId": "fake-1",
                             "toolCall": {"toolCallId": "t1", "title": titlu, "kind": kind,
                                          "locations": [{"path": os.path.join(os.getcwd(), "lib/x.py")}]},
                             "options": [
                                 {"optionId": "allow", "name": "Allow once", "kind": "allow_once"},
                                 {"optionId": "allow-always", "name": "Always", "kind": "allow_always"},
                                 {"optionId": "reject", "name": "Reject", "kind": "reject_once"}]}})
            resp = json.loads(sys.stdin.readline())
            outcome = (resp.get("result") or {}).get("outcome") or {}
            update({"sessionUpdate": "agent_message_chunk",
                    "content": {"type": "text", "text": f" [permisiune: {outcome.get('optionId')}]"}})
        if MODE == "fs":
            send({"jsonrpc": "2.0", "id": "fs-1", "method": "fs/read_text_file",
                  "params": {"sessionId": "fake-1", "path": os.path.join(os.getcwd(), "citit.txt")}})
            resp = json.loads(sys.stdin.readline())
            continut = (resp.get("result") or {}).get("content", "")
            send({"jsonrpc": "2.0", "id": "fs-2", "method": "fs/write_text_file",
                  "params": {"sessionId": "fake-1", "path": os.path.join(os.getcwd(), "scris.txt"),
                             "content": "copie: " + continut}})
            resp = json.loads(sys.stdin.readline())
            update({"sessionUpdate": "agent_message_chunk",
                    "content": {"type": "text", "text": "fs ok: " + continut.strip()}})
        send({"jsonrpc": "2.0", "id": mid, "result": {"stopReason": "end_turn"}})
'''


class Baza(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.mkdtemp(prefix="canal-acp-ws-")
        self.addCleanup(shutil.rmtree, self.dir, True)
        os.makedirs(os.path.join(self.dir, "lib"), exist_ok=True)
        self.fake = os.path.join(self.dir, "fake_acp.py")
        with open(self.fake, "w", encoding="utf-8") as f:
            f.write(FAKE_AGENT)
        self.db_path = os.path.join(TMP, f"t{time.time_ns()}.db")
        os.environ["CANAL_DB"] = self.db_path
        self.addCleanup(os.environ.pop, "CANAL_DB", None)
        self.c = core.connect(self.db_path)
        self.sid = core.new_session(self.c, "ACP", "scop", project_dir=self.dir)
        for h in ("A", "B"):
            core.join(self.c, self.sid, h)

    def tearDown(self):
        self.c.close()

    def client(self, mode="normal", **kw):
        env = dict(os.environ, FAKE_ACP_MODE=mode)
        updates = []
        kw.setdefault("on_elicitation", lambda p, rid: {"action": "cancel"})
        kw.setdefault("on_terminal", lambda m, p: {})
        cl = acp.AcpClient([sys.executable, self.fake], self.dir, env=env,
                           on_update=lambda p: updates.append(p.get("update") or {}), **kw)
        cl.start()
        self.addCleanup(cl.close)
        return cl, updates


class Protocol(Baza):
    def test_handshake_sesiune_prompt_update(self):
        cl, updates = self.client(on_permission=lambda p: acp.choose_option(p["options"], True))
        init = cl.initialize()
        self.assertEqual(init["protocolVersion"], 1)
        self.assertEqual(cl.agent_info["name"], "fake-acp")
        self.assertEqual(cl.new_session([acp.canal_mcp_server(self.sid, "A")]), "fake-1")
        stop = cl.prompt("salut agent")
        self.assertEqual(stop, "end_turn")
        feluri = [u["sessionUpdate"] for u in updates]
        self.assertIn("plan", feluri)
        self.assertIn("tool_call", feluri)
        text = "".join((u.get("content") or {}).get("text", "") for u in updates
                       if u["sessionUpdate"] == "agent_message_chunk")
        self.assertIn("Am primit: salut agent", text)
        self.assertIn("[permisiune: allow]", text)  # allow_once, niciodată allow_always

    def test_permisiune_refuzata(self):
        cl, updates = self.client(on_permission=lambda p: acp.choose_option(p["options"], False))
        cl.initialize()
        cl.new_session([acp.canal_mcp_server(self.sid, "A")])
        cl.prompt("x")
        text = "".join((u.get("content") or {}).get("text", "") for u in updates
                       if u["sessionUpdate"] == "agent_message_chunk")
        self.assertIn("[permisiune: reject]", text)

    def test_cancel(self):
        cl, _ = self.client(mode="cancel")
        cl.initialize()
        cl.new_session([acp.canal_mcp_server(self.sid, "A")])
        rezultat = {}
        t = threading.Thread(target=lambda: rezultat.update(stop=cl.prompt("lung", timeout=10)))
        t.start()
        time.sleep(0.5)
        cl.cancel()
        t.join(timeout=10)
        self.assertEqual(rezultat.get("stop"), "cancelled")

    def test_binar_lipsa_eroare_clara(self):
        cl = acp.AcpClient(["binar-care-nu-exista-acp"], self.dir)
        with self.assertRaises(acp.AcpError) as ctx:
            cl.start()
        self.assertIn("nu e în PATH", str(ctx.exception))

    def test_fs_citire_scriere(self):
        with open(os.path.join(self.dir, "citit.txt"), "w", encoding="utf-8") as f:
            f.write("continut de proba\n")
        sup = acp.Supervisor.__new__(acp.Supervisor)
        sup.sid, sup.handle, sup.cwd = self.sid, "A", self.dir
        sup._local = threading.local()
        cl, updates = self.client(mode="fs", on_fs_read=sup._fs_read, on_fs_write=sup._fs_write)
        cl.initialize()
        cl.new_session([acp.canal_mcp_server(self.sid, "A")])
        cl.prompt("citeste si scrie")
        with open(os.path.join(self.dir, "scris.txt"), encoding="utf-8") as f:
            self.assertEqual(f.read(), "copie: continut de proba\n")

    def test_fs_in_afara_workspace_refuzat(self):
        sup = acp.Supervisor.__new__(acp.Supervisor)
        sup.sid, sup.handle, sup.cwd, sup.c = self.sid, "A", self.dir, self.c
        with self.assertRaises(acp.AcpError):
            sup._fs_read({"path": "/etc/passwd"})


class Presetari(Baza):
    def test_presetari_cunoscute(self):
        self.assertEqual(acp.preset_command("gemini"), ["gemini", "--acp"])
        self.assertEqual(acp.preset_command("opencode"), ["opencode", "acp"])
        self.assertIn("@agentclientprotocol/claude-agent-acp", acp.preset_command("claude"))
        self.assertIn("@agentclientprotocol/codex-acp", acp.preset_command("codex"))
        self.assertEqual(acp.preset_command("custom", "python3 agent.py --acp"),
                         ["python3", "agent.py", "--acp"])
        # Antigravity: ACP nativ oficial (agy acp, din v1.5.0), alias agy
        self.assertEqual(acp.preset_command("antigravity"),
                         ["agy", "acp", "--process-per-session"])
        self.assertEqual(acp.preset_command("agy"), acp.preset_command("antigravity"))
        self.assertEqual(acp.canonical_preset("AGY"), "antigravity")
        # ZCode: punte terță neoficială implicit, alternativa prin --comanda
        self.assertEqual(acp.preset_command("zcode"), ["zcode-agent", "acp"])
        self.assertIn("neoficială", acp.PRESETS["zcode"]["descriere"])
        self.assertEqual(acp.preset_command("zcode", "zcode-acp-server"),
                         ["zcode-acp-server"])
        with self.assertRaises(core.CanalError):
            acp.preset_command("necunoscut")

    def test_presetari_binar_lipsa_eroare_clara(self):
        # binar absent din PATH -> eroare clară înainte de contract, pentru ambele presetări noi
        import unittest.mock as mock
        for preset, binar in (("antigravity", "agy"), ("agy", "agy"),
                              ("zcode", "zcode-agent")):
            with mock.patch.object(acp.shutil, "which", return_value=None):
                with self.assertRaises(acp.AcpError) as ctx:
                    acp.start_agent(self.c, self.sid, "owner", f"lipsa-{preset}",
                                    preset=preset, spawn=False)
            self.assertIn(binar, str(ctx.exception))
            self.assertIn("nu e în PATH", str(ctx.exception))


class Politici(Baza):
    def perm(self, kind, titlu, cai=None):
        return {"toolCall": {"kind": kind, "title": titlu,
                             "locations": [{"path": p} for p in (cai or [])]}}

    def test_ireversibil_la_owner(self):
        decizie, _ = acp.evaluate_permission(self.c, self.sid, "A",
                                             self.perm("execute", "git push origin master"))
        self.assertEqual(decizie, "ask")

    def test_contract_citire_nu_scrie(self):
        g.set_contract(self.c, self.sid, "owner", "A", "observator")  # încredere citire
        decizie, motiv = acp.evaluate_permission(self.c, self.sid, "A",
                                                 self.perm("edit", "editează x.py"))
        self.assertEqual(decizie, "reject")
        self.assertIn("citire", motiv)

    def test_mod_brainstorming_nu_scrie_cod(self):
        g.set_mode(self.c, self.sid, "owner", "brainstorming")
        decizie, _ = acp.evaluate_permission(
            self.c, self.sid, "A", self.perm("edit", "editează", [os.path.join(self.dir, "lib/x.py")]))
        self.assertEqual(decizie, "reject")
        decizie, _ = acp.evaluate_permission(
            self.c, self.sid, "A", self.perm("edit", "note", [os.path.join(self.dir, "docs/plan.md")]))
        self.assertEqual(decizie, "allow")

    def test_rezervarea_altuia_blocheaza(self):
        core.reserve(self.c, self.sid, "B", ["lib/x.py"])
        decizie, motiv = acp.evaluate_permission(
            self.c, self.sid, "A", self.perm("edit", "editează", [os.path.join(self.dir, "lib/x.py")]))
        self.assertEqual(decizie, "reject")
        self.assertIn("rezervat de «B»", motiv)

    def test_fara_contract_participant_deplin(self):
        decizie, _ = acp.evaluate_permission(self.c, self.sid, "A", self.perm("edit", "editează x.py"))
        self.assertEqual(decizie, "allow")


class GarziAplicat(Baza):
    """Mediile din review-ul orar: trust/mode impuse în post/rezervări/hook; brainstorming
    restrâns la sesiunea proprie."""

    def test_citire_nu_posteaza_decizie_doar_owner(self):
        g.set_contract(self.c, self.sid, "owner", "A", "observator")
        with self.assertRaises(core.CanalError):
            g.guard_post(self.c, self.sid, "A")
        g.set_contract(self.c, self.sid, "owner", "B", "executor")
        with self.assertRaises(core.CanalError):
            g.guard_post(self.c, self.sid, "B", tip="decizie")
        g.guard_post(self.c, self.sid, "B", tip="propunere")  # nu ridică
        g.guard_post(self.c, self.sid, "owner", tip="decizie")

    def test_rezerva_cere_contract_si_mod(self):
        g.set_contract(self.c, self.sid, "owner", "A", "consilier")  # comentariu
        with self.assertRaises(core.CanalError):
            g.guard_reserve(self.c, self.sid, "A", ["lib/x.py"])
        g.set_mode(self.c, self.sid, "owner", "planificare")
        with self.assertRaises(core.CanalError):
            g.guard_reserve(self.c, self.sid, "B", ["lib/x.py"])
        g.guard_reserve(self.c, self.sid, "B", ["docs/plan.md"])  # document de planificare: ok

    def test_guard_edit_hook(self):
        g.set_contract(self.c, self.sid, "owner", "A", "reviewer")  # comentariu
        self.assertIn("scriere-rezervata", g.guard_edit(self.c, self.sid, "A", "lib/x.py"))
        g.set_mode(self.c, self.sid, "owner", "brainstorming")
        self.assertIn("brainstorming", g.guard_edit(self.c, self.sid, "B", "lib/x.py"))
        self.assertEqual(g.guard_edit(self.c, self.sid, "B", "docs/note.md"), "")

    def test_brainstorming_nu_e_cross_sesiune(self):
        bs = g.open_brainstorm(self.c, self.sid, "owner", "Decizie")
        alta = core.new_session(self.c, "Alta", "scop")
        with self.assertRaises(core.CanalError):
            g.brainstorm_state(self.c, bs["id"], sid=alta)
        with self.assertRaises(core.CanalError):
            g.thinking_hooks(self.c, alta, bid=bs["id"])
        core.join(self.c, alta, "A")
        with self.assertRaises(core.CanalError):
            mcp.tool_brainstorm(self.c, {"sesiune": alta, "handle": "A",
                                         "actiune": "stare", "id": bs["id"]})


class Supervizor(Baza):
    def porneste(self, mode="normal", handle="agent-acp", **kw):
        os.environ["FAKE_ACP_MODE"] = mode
        self.addCleanup(os.environ.pop, "FAKE_ACP_MODE", None)
        r = acp.start_agent(self.c, self.sid, "owner", handle,
                            comanda=[sys.executable, self.fake], cwd=self.dir, **kw)
        self.addCleanup(self._opreste, handle)
        return r

    def _opreste(self, handle):
        c = core.connect(self.db_path)
        try:
            agent = acp.get_agent(c, self.sid, handle) or {}
            pid = agent.get("pid")
            try:
                acp.stop_agent(c, self.sid, "owner", handle)
            except Exception:
                pass
            termen = time.time() + 8
            while pid and acp._pid_alive(pid) and time.time() < termen:
                time.sleep(0.2)
            if pid and acp._pid_alive(pid):
                import signal as _signal
                try:
                    os.killpg(os.getpgid(pid), _signal.SIGKILL)
                except OSError:
                    pass
        finally:
            c.close()

    def asteapta_status(self, handle, statusuri, timeout=15):
        termen = time.time() + timeout
        while time.time() < termen:
            r = acp.get_agent(self.c, self.sid, handle)
            if r and r["status"] in statusuri:
                return r
            time.sleep(0.2)
        self.fail(f"agentul {handle} n-a ajuns la {statusuri}: {acp.get_agent(self.c, self.sid, handle)}")

    def asteapta_mesaj(self, fragment, timeout=15):
        termen = time.time() + timeout
        while time.time() < termen:
            if any(fragment in m["text"] for m in core.messages(self.c, self.sid)):
                return
            time.sleep(0.2)
        self.fail(f"mesajul «{fragment}» n-a apărut: {[m['text'][:80] for m in core.messages(self.c, self.sid)]}")

    def test_flux_complet_contract_rol_mod_invitatie(self):
        r = self.porneste(tip="reviewer", rol="reviewer", mod="verificare", sarcina="recenzie PR")
        self.assertEqual(r["status"], "pornire")
        self.asteapta_status("agent-acp", ("activ",))
        self.asteapta_mesaj("tur încheiat")
        contract = g.get_contract(self.c, self.sid, "agent-acp")
        self.assertEqual(contract["tip_invitatie"], "reviewer")
        self.assertEqual(g.role_of(self.c, self.sid, "agent-acp"), "reviewer")
        self.assertEqual(g.get_mode(self.c, self.sid), "verificare")
        mesaje = "\n".join(m["text"] for m in core.messages(self.c, self.sid))
        self.assertIn("Agent ACP `agent-acp` pornit", mesaje)
        self.assertIn("Am primit:", mesaje)  # invitația a ajuns ca prim prompt
        # prompt nou prin coada de comenzi
        acp.prompt_agent(self.c, self.sid, "owner", "agent-acp", "încă un tur")
        self.asteapta_mesaj("prompt nou de la `owner`")
        # oprire curată
        acp.stop_agent(self.c, self.sid, "owner", "agent-acp")
        self.asteapta_status("agent-acp", ("oprit",))

    def test_permisiune_ireversibila_asteapta_ownerul(self):
        self.porneste(mode="ask", tip="executor")
        self.asteapta_mesaj("cere permisiune #")
        perm = acp.list_permissions(self.c, self.sid)
        self.assertEqual(len(perm), 1)
        with self.assertRaises(core.CanalError):
            acp.decide_permission(self.c, self.sid, "A", perm[0]["id"], allow=True)  # doar owner
        acp.decide_permission(self.c, self.sid, "owner", perm[0]["id"], allow=False)
        self.asteapta_mesaj("[permisiune: reject]")

    def test_permisiune_expirata_refuz_implicit(self):
        self.porneste(mode="ask", tip="executor", timeout_permisiune=1)
        self.asteapta_mesaj("refuz implicit", timeout=20)
        self.asteapta_mesaj("[permisiune: reject]")

    def test_owner_si_eliminat_nu_pornesc(self):
        with self.assertRaises(core.CanalError):
            acp.start_agent(self.c, self.sid, "owner", "owner", comanda=[sys.executable, self.fake])
        core.set_participant_status(self.c, self.sid, "B", "eliminat")
        with self.assertRaises(core.CanalError):
            acp.start_agent(self.c, self.sid, "owner", "B", comanda=[sys.executable, self.fake])


class McpAcp(Baza):
    def test_lista_si_garzi(self):
        r = mcp.tool_acp(self.c, {"sesiune": self.sid, "handle": "A", "actiune": "lista"})
        self.assertIn("claude", [p["nume"] for p in r["presetari"]])
        with self.assertRaises(core.CanalError):
            mcp.tool_acp(self.c, {"sesiune": self.sid, "handle": "A", "actiune": "porneste",
                                  "pe": "owner", "preset": "gemini"})

    def test_nu_ti_ridici_permisiunile(self):
        g.set_contract(self.c, self.sid, "owner", "A", "consilier")  # comentariu
        with self.assertRaises(core.CanalError) as ctx:
            mcp.tool_acp(self.c, {"sesiune": self.sid, "handle": "A", "actiune": "porneste",
                                  "pe": "nou", "tip": "executor",  # cere scriere-rezervata
                                  "comanda": f"{sys.executable} {self.fake}"})
        self.assertIn("nu poți porni", str(ctx.exception))

    def test_porneste_prin_mcp(self):
        os.environ["FAKE_ACP_MODE"] = "normal"
        self.addCleanup(os.environ.pop, "FAKE_ACP_MODE", None)
        # comandă custom prin MCP: doar owner-ul (B-C1) — agentul cu încredere
        # minimă nu mai pornește execuție arbitrară
        with self.assertRaises(core.CanalError):
            mcp.tool_acp(self.c, {"sesiune": self.sid, "handle": "A", "actiune": "porneste",
                                  "pe": "mcp-agent", "tip": "reviewer",
                                  "comanda": f"{sys.executable} {self.fake}"})
        # nici owner-ul nu pornește prin MCP (identitate declarativă): comanda
        # custom rămâne pe CLI/UI/API, unde owner-ul e omul local
        with self.assertRaises(core.CanalError):
            mcp.tool_acp(self.c, {"sesiune": self.sid, "handle": "owner", "actiune": "porneste",
                                  "pe": "mcp-agent", "tip": "reviewer",
                                  "comanda": f"{sys.executable} {self.fake}"})
        r = acp.start_agent(self.c, self.sid, "owner", "mcp-agent", tip="reviewer",
                            rol="reviewer", comanda=[sys.executable, self.fake], cwd=self.dir)
        self.assertEqual(r["handle"], "mcp-agent")
        self.addCleanup(lambda: acp.stop_agent(core.connect(self.db_path), self.sid, "owner", "mcp-agent"))
        termen = time.time() + 15
        while time.time() < termen:
            if acp.get_agent(self.c, self.sid, "mcp-agent")["status"] == "activ":
                break
            time.sleep(0.2)
        self.assertEqual(acp.get_agent(self.c, self.sid, "mcp-agent")["status"], "activ")


class CliAcp(Baza):
    def canal(self, *args, env=None):
        e = dict(os.environ, CANAL_DATA=TMP, **(env or {}))
        e.pop("CANAL_DB", None)
        return subprocess.run([sys.executable, os.path.join(ROOT, "canal"), *args],
                              capture_output=True, text=True, env=e, timeout=30)

    def test_cli_presetari_si_flux(self):
        r = self.canal("acp", "presetari")
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertIn("claude", r.stdout)
        self.assertIn("gemini", r.stdout)
        self.assertIn("antigravity", r.stdout)
        self.assertIn("agy acp --process-per-session", r.stdout)
        self.assertIn("zcode-agent acp", r.stdout)
        # baza CLI-ului e TMP/canal.db, alta decât baza de test: creăm sesiunea acolo prin CLI
        r = self.canal("sesiune", "nou", "acp-cli", "--scop", "test")
        self.assertEqual(r.returncode, 0, r.stderr)
        r = self.canal("agent", "adauga", "--sesiune", "acp-cli", "--de", "owner",
                       "--pe", "cli-agent", "--via", "acp", "--tip", "reviewer",
                       "--rol", "reviewer", "--mod", "verificare", "--cwd", self.dir,
                       "--comanda", f"{sys.executable} {self.fake}",
                       env={"FAKE_ACP_MODE": "normal"})
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertIn("agent ACP cli-agent pornit", r.stdout)
        termen = time.time() + 15
        lista = ""
        while time.time() < termen:
            lista = self.canal("acp", "lista", "--sesiune", "acp-cli").stdout
            if "cli-agent" in lista and "activ" in lista:
                break
            time.sleep(0.3)
        self.assertIn("activ", lista)
        r = self.canal("acp", "opreste", "--sesiune", "acp-cli", "--de", "owner", "--pe", "cli-agent")
        self.assertEqual(r.returncode, 0, r.stderr)


if __name__ == "__main__":
    unittest.main()
