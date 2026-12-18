"""Teste pentru reparațiile constatărilor majore din review-ul pe 5a1acfb9.

Acoperă exact cazurile lipsă numite în review: `deplin` prin MCP de agent slab,
control MCP asupra agentului altuia, symlink fs, citire fs fără drept pe fișiere
sensibile, `allow_always` singur, pornire dublă/eșec de spawn/rol-mod invalid,
identitate API (declarație explicită, origini restrânse, runda oarbă sigilată),
împachetarea Tauri (resurse) + bonusurile medii ieftine (terminal, prompt, SSE).
Agentul ACP e fals; nu se pornesc agenți reali.
"""
import atexit
import http.client
import json
import os
import shutil
import subprocess
import sys
import tempfile
import threading
import time
import unittest
import unittest.mock as mock
from http.server import ThreadingHTTPServer

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "lib"))
TMP = tempfile.mkdtemp(prefix="canal-reparatii-")
atexit.register(shutil.rmtree, TMP, True)
os.environ["CANAL_DATA"] = TMP
import canal_core as core  # noqa: E402
core.DATA = TMP
import canal_acp as acp  # noqa: E402
import canal_api as api  # noqa: E402
import canal_gandire as g  # noqa: E402
import canal_mcp as mcp  # noqa: E402
import canal_server as server  # noqa: E402

FAKE = r'''
import json, os, sys
def send(obj):
    sys.stdout.write(json.dumps(obj) + "\n"); sys.stdout.flush()
for line in sys.stdin:
    if not line.strip():
        continue
    msg = json.loads(line)
    method, mid = msg.get("method"), msg.get("id")
    if method == "initialize":
        send({"jsonrpc": "2.0", "id": mid, "result": {
            "protocolVersion": 1, "agentCapabilities": {},
            "agentInfo": {"name": "fake", "version": "0.1"}, "authMethods": []}})
    elif method == "session/new":
        send({"jsonrpc": "2.0", "id": mid, "result": {"sessionId": "fake-1"}})
    elif method == "session/prompt":
        # așteaptă session/cancel (pentru testele de timeout/suprapunere)
        for line2 in sys.stdin:
            m2 = json.loads(line2)
            if m2.get("method") == "session/cancel":
                cale = os.environ.get("FAKE_CANCEL_FILE")
                if cale:
                    with open(cale, "a", encoding="utf-8") as f:
                        f.write("cancel\n")
                break
        send({"jsonrpc": "2.0", "id": mid, "result": {"stopReason": "cancelled"}})
'''


class Baza(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.mkdtemp(prefix="canal-rep-ws-")
        self.addCleanup(shutil.rmtree, self.dir, True)
        self.fake = os.path.join(self.dir, "fake_acp.py")
        with open(self.fake, "w", encoding="utf-8") as f:
            f.write(FAKE)
        self.db_path = os.path.join(TMP, f"t{time.time_ns()}.db")
        os.environ["CANAL_DB"] = self.db_path
        self.addCleanup(os.environ.pop, "CANAL_DB", None)
        self.c = core.connect(self.db_path)
        self.sid = core.new_session(self.c, "Reparații", "scop", project_dir=self.dir)
        for h in ("A", "B"):
            core.join(self.c, self.sid, h)

    def tearDown(self):
        self.c.close()

    def agent(self, handle, de="owner", **kw):
        kw.setdefault("spawn", False)
        kw.setdefault("cwd", self.dir)
        # comandă custom = doar owner (B-C1); proprietatea se simulează după,
        # ca la o pornire legitimă din presetare de către `de`
        r = acp.start_agent(self.c, self.sid, "owner", handle,
                            comanda=[sys.executable, self.fake], **kw)
        if de != "owner":
            self.c.execute("UPDATE acp_agents SET pornit_de=? WHERE session=? AND handle=?",
                           (de, self.sid, handle))
            self.c.commit()
        return r

    def sup(self, handle):
        sup = acp.Supervisor.__new__(acp.Supervisor)
        sup.sid, sup.handle, sup.cwd = self.sid, handle, self.dir
        sup._local = threading.local()
        sup._local.c = self.c
        sup.c = self.c
        sup._prompt_activ = threading.Event()
        sup._prompt_lock = threading.Lock()
        sup._stop = threading.Event()
        return sup


class McpEscaladare(Baza):
    def test_agent_slab_nu_porneste_deplin_prin_mcp(self):
        g.set_contract(self.c, self.sid, "owner", "A", "observator")  # citire
        for actiune, extra in (
                ("porneste", {"pe": "nou", "tip": "observator", "incredere": "citire"}),
                ("transfera", {"pe": "sursa", "la": "nou", "tip": "observator",
                               "incredere": "citire"})):
            with self.assertRaises(core.CanalError) as ctx:
                mcp.tool_acp(self.c, {"sesiune": self.sid, "handle": "A",
                                      "actiune": actiune, "mod_permisiune": "deplin",
                                      "comanda": f"{sys.executable} {self.fake}", **extra})
            self.assertIn("deplin", str(ctx.exception))
        self.assertIsNone(acp.get_agent(self.c, self.sid, "nou"))

    def test_deleaga_foloseste_increderea_si_modul_din_regula(self):
        g.set_contract(self.c, self.sid, "owner", "A", "consilier")  # comentariu
        acp.set_routing(self.c, "owner", "greu", comanda=f"{sys.executable} {self.fake}",
                        incredere="rulari", mod_permisiune="auto")
        # apelantul cere «citire», dar regula cere «rulari»: blocat pe regula, nu pe cerere
        with self.assertRaises(core.CanalError) as ctx:
            mcp.tool_acp(self.c, {"sesiune": self.sid, "handle": "A", "actiune": "deleaga",
                                  "tip_sarcina": "greu", "sarcina": "x",
                                  "incredere": "citire"})
        self.assertIn("rulari", str(ctx.exception))
        # regula cu deplin: nici agentul cu rulari nu deleagă deplin prin MCP
        g.set_contract(self.c, self.sid, "owner", "B", "executor", incredere="rulari")
        acp.set_routing(self.c, "owner", "deplin-tip",
                        comanda=f"{sys.executable} {self.fake}",
                        incredere="citire", mod_permisiune="deplin")
        with self.assertRaises(core.CanalError) as ctx:
            mcp.tool_acp(self.c, {"sesiune": self.sid, "handle": "B", "actiune": "deleaga",
                                  "tip_sarcina": "deplin-tip", "sarcina": "x"})
        self.assertIn("deplin", str(ctx.exception))

    def test_control_mcp_doar_pe_agentii_proprii(self):
        self.agent("al-lui-a", de="A", tip="executor")
        inainte = self.c.execute("SELECT COUNT(*) FROM acp_commands").fetchone()[0]
        for actiune, extra in (
                ("prompt", {"text": "x"}), ("slash", {"nume": "compact"}),
                ("config", {"config_id": "model", "valoare": "x"}),
                ("mod_acp", {"mod_id": "plan"}),
                ("sesiune", {"operatie": "sterge", "acp_sesiune": "s1"}),
                ("anuleaza", {}), ("opreste", {})):
            with self.assertRaises(core.CanalError) as ctx:
                mcp.tool_acp(self.c, {"sesiune": self.sid, "handle": "B",
                                      "actiune": actiune, "pe": "al-lui-a", **extra})
            self.assertIn("pornit de", str(ctx.exception), actiune)
        dupa = self.c.execute("SELECT COUNT(*) FROM acp_commands").fetchone()[0]
        self.assertEqual(inainte, dupa)  # nicio comandă nu a ajuns în coadă
        # proprietarul poate; owner-ul prin MCP nu (CLI/UI/API)
        r = mcp.tool_acp(self.c, {"sesiune": self.sid, "handle": "A",
                                  "actiune": "prompt", "pe": "al-lui-a", "text": "salut"})
        self.assertEqual(r["status"], "in_coada")
        with self.assertRaises(core.CanalError) as ctx:
            mcp.tool_acp(self.c, {"sesiune": self.sid, "handle": "owner",
                                  "actiune": "opreste", "pe": "al-lui-a"})
        self.assertIn("CLI/UI/API", str(ctx.exception))

    def test_control_mcp_pereche_din_contract(self):
        self.agent("cu-pereche", de="A", tip="executor")
        contract = g.get_contract(self.c, self.sid, "cu-pereche")
        g.set_contract(self.c, self.sid, "owner", "cu-pereche", "executor",
                       incredere=contract["incredere"], pereche="B")
        r = mcp.tool_acp(self.c, {"sesiune": self.sid, "handle": "B",
                                  "actiune": "prompt", "pe": "cu-pereche", "text": "verifică"})
        self.assertEqual(r["status"], "in_coada")


class FsGardat(Baza):
    def test_symlink_spre_exterior_respins_citire_scriere_terminal(self):
        afara = tempfile.mkdtemp(prefix="canal-afara-")
        self.addCleanup(shutil.rmtree, afara, True)
        secret = os.path.join(afara, "secret.txt")
        with open(secret, "w", encoding="utf-8") as f:
            f.write("afara")
        os.symlink(secret, os.path.join(self.dir, "link.txt"))
        os.symlink(afara, os.path.join(self.dir, "linkdir"))
        self.agent("cititor", tip="executor", incredere="rulari")
        sup = self.sup("cititor")
        with self.assertRaises(acp.AcpError):
            sup._fs_read({"path": "link.txt"})
        with self.assertRaises(acp.AcpError):
            sup._fs_read({"path": "linkdir/secret.txt"})
        with self.assertRaises(acp.AcpError):
            sup._fs_write({"path": "linkdir/nou.txt", "content": "x"})
        self.assertFalse(os.path.exists(os.path.join(afara, "nou.txt")))
        with self.assertRaises(acp.AcpError):
            acp.TerminalManager(sup).create(
                {"command": "echo", "args": ["x"], "cwd": os.path.join(self.dir, "linkdir")})

    def test_citire_sensibila_si_limita(self):
        with open(os.path.join(self.dir, ".env"), "w", encoding="utf-8") as f:
            f.write("CHEIE=valoare\n")
        with open(os.path.join(self.dir, "normal.txt"), "w", encoding="utf-8") as f:
            f.write("text normal\n")
        self.agent("plan-agent", tip="consilier", mod_permisiune="plan")
        sup = self.sup("plan-agent")
        self.assertEqual(sup._fs_read({"path": "normal.txt"}), "text normal\n")
        with self.assertRaises(acp.AcpError) as ctx:
            sup._fs_read({"path": ".env"})
        self.assertIn("sensibil", str(ctx.exception))
        self.agent("citire-agent", tip="observator")  # încredere citire, mod auto
        with self.assertRaises(acp.AcpError):
            self.sup("citire-agent")._fs_read({"path": ".env"})
        self.agent("deplin-agent", tip="consilier", mod_permisiune="deplin")
        self.assertIn("CHEIE", self.sup("deplin-agent")._fs_read({"path": ".env"}))
        # limită de mărime: fișier mare fără felie -> eroare; cu limit -> felie
        with open(os.path.join(self.dir, "mare.txt"), "w", encoding="utf-8") as f:
            for _ in range(20):
                f.write("x" * 100_000 + "\n")
        with self.assertRaises(acp.AcpError) as ctx:
            sup._fs_read({"path": "mare.txt"})
        self.assertIn("limita de citire", str(ctx.exception))
        felie = sup._fs_read({"path": "mare.txt", "line": 2, "limit": 2})
        self.assertEqual(len(felie), 2 * 100_001)


class AllowAlways(Baza):
    def test_doar_allow_always_nu_se_aproba(self):
        doar_always = [{"optionId": "aa", "kind": "allow_always"},
                       {"optionId": "r", "kind": "reject_once"}]
        self.assertEqual(acp.choose_option(doar_always, True), {"outcome": "cancelled"})
        ambele = [{"optionId": "aa", "kind": "allow_always"},
                  {"optionId": "ao", "kind": "allow_once"}]
        self.assertEqual(acp.choose_option(ambele, True)["optionId"], "ao")

    def test_supervizorul_spune_clar(self):
        self.agent("exec", tip="executor")
        sup = self.sup("exec")
        outcome = sup._on_permission({
            "toolCall": {"kind": "edit", "title": "editează x.py",
                         "locations": [{"path": os.path.join(self.dir, "x.py")}]},
            "options": [{"optionId": "aa", "kind": "allow_always"}]})
        self.assertEqual(outcome, {"outcome": "cancelled"})
        mesaje = "\n".join(m["text"] for m in core.messages(self.c, self.sid))
        self.assertIn("doar `allow_always`", mesaje)
        self.assertIn("allow_once", mesaje)


class StartAtomic(Baza):
    def test_rol_mod_tip_incredere_invalide_fara_scrieri(self):
        for kw in ({"rol": "rol-inexistent"}, {"mod": "mod-inexistent"},
                   {"tip": "tip-inexistent"}, {"incredere": "totul"},
                   {"mod_permisiune": "totul"}):
            handle = "invalid-" + list(kw)[0]
            with self.assertRaises(core.CanalError, msg=str(kw)):
                self.agent(handle, **kw)
            self.assertIsNone(acp.get_agent(self.c, self.sid, handle))
            self.assertIsNone(g.get_contract(self.c, self.sid, handle))
            self.assertIsNone(self.c.execute(
                "SELECT 1 FROM participants WHERE session=? AND handle=?",
                (self.sid, handle)).fetchone())

    def test_esec_spawn_compensare_completa(self):
        mod_vechi = g.get_mode(self.c, self.sid)
        mesaje_vechi = len(core.messages(self.c, self.sid))
        with mock.patch.object(acp.subprocess, "Popen",
                               side_effect=OSError("nu pot porni")):
            with self.assertRaises(acp.AcpError) as ctx:
                acp.start_agent(self.c, self.sid, "owner", "esuat",
                                comanda=[sys.executable, self.fake], cwd=self.dir,
                                tip="executor", rol="executor", mod="verificare")
        self.assertIn("anulat", str(ctx.exception))
        self.assertIsNone(acp.get_agent(self.c, self.sid, "esuat"))  # fără rând pornire orfan
        self.assertIsNone(g.get_contract(self.c, self.sid, "esuat"))
        self.assertIsNone(self.c.execute(
            "SELECT 1 FROM participants WHERE session=? AND handle='esuat'",
            (self.sid,)).fetchone())
        self.assertEqual(g.get_mode(self.c, self.sid), mod_vechi)
        self.assertEqual(len(core.messages(self.c, self.sid)), mesaje_vechi)

    def test_autentificare_necesara_e_ruleaza_deja(self):
        self.agent("auth-agent", tip="executor")
        acp._set_status(self.c, self.sid, "auth-agent", "autentificare_necesara",
                        pid=os.getpid())
        with self.assertRaises(core.CanalError) as ctx:
            self.agent("auth-agent", tip="executor")
        self.assertIn("rulează deja", str(ctx.exception))
        # delegarea spre el = prompt, nu al doilea supervizor
        acp.set_routing(self.c, "owner", "auth-tip",
                        comanda=f"{sys.executable} {self.fake}", incredere="comentariu")
        r = acp.delegate_task(self.c, self.sid, "owner", "auth-tip", "continuă",
                              handle="auth-agent")
        self.assertEqual(r["mod"], "prompt")

    def test_pornire_dubla_concurenta_un_singur_supervizor(self):
        rezultate = {}

        def porneste(nume):
            c = core.connect(self.db_path)
            try:
                acp.start_agent(c, self.sid, "owner", "dublu",
                                comanda=[sys.executable, self.fake], cwd=self.dir,
                                tip="executor")
                rezultate[nume] = "ok"
            except Exception as e:  # noqa: BLE001
                rezultate[nume] = str(e)
            finally:
                c.close()

        fire = [threading.Thread(target=porneste, args=(f"t{i}",)) for i in range(2)]
        for t in fire:
            t.start()
        for t in fire:
            t.join(timeout=20)
        def _opreste_dublu():
            c = core.connect(self.db_path)
            try:
                pid = (acp.get_agent(c, self.sid, "dublu") or {}).get("pid")
                acp.stop_agent(c, self.sid, "owner", "dublu")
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
        self.addCleanup(_opreste_dublu)
        self.assertEqual(sorted(1 for v in rezultate.values() if v == "ok"), [1])
        self.assertTrue(any("rulează deja" in v for v in rezultate.values()))


class ApiIdentitate(Baza):
    def cere(self, method, path, body=None, query=None):
        return api.handle(self.c, method, path, query or {}, body or {})

    def test_rute_sensibile_cer_de_owner_explicit(self):
        s = f"/api/v1/sesiuni/{self.sid}"
        for path, body in (
                ("/api/v1/inghetare", {"motiv": "x"}),
                (s + "/sterge", {}),
                (s + "/reguli", {"text": "reguli noi"}),
                (s + "/actualizeaza", {"goal": "alt scop"}),
                (s + "/inchide", {}),
                (s + "/participanti/A/stare", {"status": "eliminat"}),
                (s + "/acorduri/1/decide", {"aproba": True}),
                (s + "/memorie/1/sterge", {}),
                (s + "/acp/agenti", {"pe": "x", "comanda": [sys.executable, self.fake]}),
                (s + "/acp/delegare", {"tip_sarcina": "x", "sarcina": "y"})):
            with self.assertRaises(core.CanalError, msg=path) as ctx:
                self.cere("POST", path, body)
            self.assertIn("explicit", str(ctx.exception), path)
        # cu declarația explicită trec (reguli + înghețare ca probă)
        cod, _ = self.cere("POST", s + "/reguli", {"de": "owner", "text": "reguli noi"})
        self.assertEqual(cod, 200)
        cod, r = self.cere("POST", "/api/v1/inghetare", {"de": "owner", "motiv": "test"})
        self.assertEqual(r["freeze"], "test")
        self.cere("POST", "/api/v1/inghetare", {"de": "owner", "motiv": ""})

    def test_control_acp_api_proprietate(self):
        self.agent("api-agent", de="A", tip="executor")
        s = f"/api/v1/sesiuni/{self.sid}/acp/agenti/api-agent"
        with self.assertRaises(core.CanalError):  # fără de
            self.cere("POST", s + "/prompt", {"text": "x"})
        with self.assertRaises(core.CanalError) as ctx:  # agentul altuia
            self.cere("POST", s + "/prompt", {"de": "B", "text": "x"})
        self.assertIn("pornit de", str(ctx.exception))
        cod, _ = self.cere("POST", s + "/prompt", {"de": "A", "text": "x"})
        self.assertEqual(cod, 202)
        cod, _ = self.cere("POST", s + "/opreste", {"de": "owner"})
        self.assertIn(cod, (200, 202))

    def test_runda_oarba_sigilata_in_snapshot_si_api(self):
        bs = g.open_brainstorm(self.c, self.sid, "owner", "Decizie", prag="mare")
        g.set_brainstorm_phase(self.c, bs["id"], "owner", "generare")
        g.submit_proposal(self.c, bs["id"], "A", "propunere secretă a lui A")
        snap = api.snapshot(self.c, self.sid)
        texte = [i["text"] for i in snap["brainstorming_activ"]["itemi"]]
        self.assertNotIn("propunere secretă a lui A", texte)
        cod, stare = self.cere("GET", f"/api/v1/sesiuni/{self.sid}/brainstorming/{bs['id']}")
        self.assertNotIn("propunere secretă a lui A",
                         [i["text"] for i in stare["itemi"]])
        with self.assertRaises(core.CanalError):
            self.cere("GET", f"/api/v1/sesiuni/{self.sid}/brainstorming/{bs['id']}",
                      query={"pentru": "A"})

    def test_originuri_restrans_pe_rute(self):
        def permis(origin, cale, host="127.0.0.1:8766"):
            h = server.Handler.__new__(server.Handler)
            h.path = cale
            h.headers = {"Host": host, **({"Origin": origin} if origin else {})}
            return h._trusted()

        ext = "chrome-extension://abcdefghijklmnop"
        self.assertTrue(permis(ext, "/api/post"))
        self.assertTrue(permis(ext, "/api/state?s=x"))
        self.assertFalse(permis(ext, "/api/v1/sesiuni/x/sterge"))
        self.assertFalse(permis(ext, "/api/freeze"))
        self.assertTrue(permis("tauri://localhost", "/api/v1/sanatate"))
        self.assertTrue(permis("tauri://localhost", "/api/v1/opreste"))
        self.assertFalse(permis("tauri://localhost", "/api/post"))
        self.assertFalse(permis("https://rau.example", "/api/v1/sanatate"))
        self.assertTrue(permis(None, "/api/v1/sesiuni/x/sterge"))  # proces local
        self.assertTrue(permis("http://127.0.0.1:8766", "/"))  # panoul web

    def test_http_sse_int_invalid_si_opreste_cu_query(self):
        httpd = ThreadingHTTPServer(("127.0.0.1", 0), server.Handler)
        port = httpd.server_address[1]
        server.Handler.port = port
        fir = threading.Thread(target=httpd.serve_forever, daemon=True)
        fir.start()
        self.addCleanup(httpd.server_close)

        def cere(method, path, body=None):
            conn = http.client.HTTPConnection("127.0.0.1", port, timeout=10)
            conn.request(method, path,
                         body=json.dumps(body) if body is not None else None,
                         headers={"Content-Type": "application/json"})
            resp = conn.getresponse()
            date = resp.read()
            conn.close()
            return resp.status, date

        cod, _ = cere("GET", f"/api/v1/evenimente?s={self.sid}&c=abc")
        self.assertEqual(cod, 400)  # nu mai crapă după header-e SSE
        cod, _ = cere("POST", "/api/v1/opreste?x=1", {})
        self.assertEqual(cod, 403)  # fără de: owner, nu oprește
        cod, _ = cere("POST", "/api/v1/opreste?x=1", {"de": "owner"})
        self.assertEqual(cod, 200)  # query-ul nu mai face ruta necunoscută


class TauriImpachetat(unittest.TestCase):
    def test_resurse_si_main_rs(self):
        with open(os.path.join(ROOT, "desktop-tauri", "tauri.conf.json"),
                  encoding="utf-8") as f:
            conf = json.load(f)
        resurse = conf["bundle"]["resources"]
        text = json.dumps(resurse)
        self.assertIn("lib", text)  # nucleul Python e în pachet
        with open(os.path.join(ROOT, "desktop-tauri", "src", "main.rs"),
                  encoding="utf-8") as f:
            main_rs = f.read()
        self.assertIn("canal_server", text + main_rs)
        self.assertIn("resource_dir", main_rs)
        # CANAL_MOCK ajunge prin comanda IPC startup_flags, fără win.eval
        # care scria sessionStorage din Rust (închidere review extern).
        self.assertIn("startup_flags", main_rs)
        self.assertNotIn(".eval(", main_rs)
        self.assertNotIn("localStorage.setItem('canal-mock'", main_rs)


class BonusMedii(Baza):
    def test_terminal_env_si_freeze_inainte_de_aprobare(self):
        self.agent("term", tip="executor", incredere="rulari",
                   mod_permisiune="intreaba")
        sup = self.sup("term")
        tm = acp.TerminalManager(sup)
        with self.assertRaises(acp.AcpError) as ctx:
            tm.create({"command": "echo", "args": ["x"],
                       "env": [{"name": "LD_PRELOAD", "value": "/tmp/x.so"}]})
        self.assertIn("LD_PRELOAD", str(ctx.exception))
        self.assertEqual(acp.list_permissions(self.c, self.sid), [])  # owner neîntrebat
        core.set_freeze(self.c, "test freeze")
        with self.assertRaises(acp.AcpError) as ctx:
            tm.create({"command": "echo", "args": ["x"]})
        self.assertIn("înghețate", str(ctx.exception))
        self.assertEqual(acp.list_permissions(self.c, self.sid), [])

    def test_terminal_flock_timeout_si_output(self):
        self.agent("term2", tip="executor", incredere="rulari")
        sup = self.sup("term2")
        tm = acp.TerminalManager(sup)
        # ținem poarta serială ocupată: create trebuie să expire clar, nu să atârne
        os.makedirs(os.path.join(core.DATA, "locks"), exist_ok=True)
        lock_f = open(os.path.join(core.DATA, "locks", "acp-terminal.lock"), "w")
        import fcntl
        fcntl.flock(lock_f, fcntl.LOCK_EX)
        os.environ["CANAL_TERMINAL_LOCK_TIMEOUT"] = "0.2"
        try:
            with self.assertRaises(acp.AcpError) as ctx:
                tm.create({"command": "echo", "args": ["x"]})
            self.assertIn("poarta serială", str(ctx.exception))
        finally:
            os.environ.pop("CANAL_TERMINAL_LOCK_TIMEOUT", None)
            lock_f.close()
        r = tm.create({"command": "echo", "args": ["salut-terminal"]})
        tid = r["terminalId"]
        tm.handle("terminal/wait_for_exit", {"terminalId": tid})
        # reader-ul poate întârzia o clipă după exit
        termen = time.time() + 5
        out = ""
        while time.time() < termen and "salut-terminal" not in out:
            out = tm.handle("terminal/output", {"terminalId": tid})["output"]
            time.sleep(0.1)
        self.assertIn("salut-terminal", out)
        tm.handle("terminal/release", {"terminalId": tid})

    def test_kill_timeout_expirat_prins(self):
        class ProcFals:
            pid = 99999999

            def poll(self):
                return None

            def wait(self, timeout=None):
                raise subprocess.TimeoutExpired("x", timeout)

            def terminate(self):
                pass

            def kill(self):
                pass

        acp.TerminalManager(self.sup("A"))._kill({"proc": ProcFals()})  # nu ridică

    def test_prompt_timeout_anuleaza_si_fara_suprapunere(self):
        cancel_file = os.path.join(self.dir, "cancel.txt")
        env = dict(os.environ, FAKE_CANCEL_FILE=cancel_file)
        cl = acp.AcpClient([sys.executable, self.fake], self.dir, env=env,
                           on_elicitation=lambda p, rid: {"action": "cancel"},
                           on_terminal=lambda m, p: {})
        cl.start()
        self.addCleanup(cl.close)
        cl.initialize()
        cl.new_session([])
        with self.assertRaises(acp.AcpError) as ctx:
            cl.prompt("lung", timeout=0.5)
        self.assertIn("session/cancel", str(ctx.exception))
        termen = time.time() + 5
        while time.time() < termen and not os.path.exists(cancel_file):
            time.sleep(0.1)
        self.assertTrue(os.path.exists(cancel_file))  # anulare reală, primită de agent
        # suprapunere: al doilea prompt e refuzat cât primul e activ
        rezultat = {}
        t = threading.Thread(
            target=lambda: rezultat.update(stop=cl.prompt("altul", timeout=10)))
        t.start()
        time.sleep(0.5)
        with self.assertRaises(acp.AcpError) as ctx:
            cl.prompt("suprapus", timeout=5)
        self.assertIn("deja activ", str(ctx.exception))
        cl.cancel()
        t.join(timeout=10)
        self.assertEqual(rezultat.get("stop"), "cancelled")


if __name__ == "__main__":
    unittest.main()
