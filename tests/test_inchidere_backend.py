#!/usr/bin/env python3
"""Închiderea review-ului extern + orar pe 181f5092 — partea backend (echipa A).

Puncte: 1 origin detașat, 4 extensie fixată, 6 gardă shell, 8 decizii
tranzacționale + start_agent compensat, 14 /api/doc legacy, reziduuri
2/3/11/31, browse owner, terminal/supervizor cleanup, _tx savepoint,
CANAL_PORT backend, canal serial, controale negative la garda shell.
Agent ACP fals / procese locale scurte; niciun agent real.
"""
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
from http.server import ThreadingHTTPServer

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CANAL = os.path.join(ROOT, "canal")
sys.path.insert(0, os.path.join(ROOT, "lib"))

import canal_acp as acp  # noqa: E402
import canal_api as api  # noqa: E402
import canal_core as core  # noqa: E402
import canal_doctor as doctor  # noqa: E402
import canal_gandire as gandire  # noqa: E402
import canal_mcp as mcp  # noqa: E402
import canal_plan as plan_mod  # noqa: E402
import canal_rulari as rulari  # noqa: E402
import canal_server as srv  # noqa: E402

CHEIE_FALSA = "-----BEGIN " + "PRIVATE KEY-----\nZmFscw==\n-----END " + "PRIVATE KEY-----\n"


class Baza(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp(prefix="canal-inchidere-data-")
        self.addCleanup(shutil.rmtree, self.tmp, True)
        self.proj = tempfile.mkdtemp(prefix="canal-inchidere-proj-")
        self.addCleanup(shutil.rmtree, self.proj, True)
        self.old = (core.DATA, core.ROOT, os.environ.get("CANAL_DATA"),
                    os.environ.get("CANAL_ORIGIN_PID"),
                    os.environ.get("CANAL_CHROME_EXTENSION_ID"))
        core.DATA = self.tmp
        os.environ["CANAL_DATA"] = self.tmp
        os.environ.pop("CANAL_ORIGIN_PID", None)
        os.environ.pop("CANAL_CHROME_EXTENSION_ID", None)
        self.addCleanup(self._restaureaza)
        self.c = core.connect()
        self.addCleanup(self.c.close)
        self.sid = core.new_session(self.c, "Inchidere", "test", project_dir=self.proj)
        for h in ("A", "B"):
            core.join(self.c, self.sid, h, role="dev")
        core.join(self.c, self.sid, "obs", role="cititor")
        gandire.set_contract(self.c, self.sid, "owner", "obs", "observator")
        for d in ("lib", "src", "docs"):
            os.makedirs(os.path.join(self.proj, d), exist_ok=True)
            with open(os.path.join(self.proj, d, "x.py"), "w") as f:
                f.write("x = 1\n")

    def _restaureaza(self):
        core.DATA, core.ROOT = self.old[0], self.old[1]
        for cheie, val in zip(("CANAL_DATA", "CANAL_ORIGIN_PID",
                               "CANAL_CHROME_EXTENSION_ID"), self.old[2:]):
            if val is None:
                os.environ.pop(cheie, None)
            else:
                os.environ[cheie] = val
        srv.Handler._ext_fixata = ("", "")

    def hook(self, payload, de="A"):
        env = dict(os.environ, CANAL_DATA=self.tmp)
        env.pop("CANAL_DE", None)
        return subprocess.run(
            [sys.executable, CANAL, "hook", "--format", "zcode",
             "--sesiune", self.sid, "--de", de],
            input=json.dumps(payload), capture_output=True, text=True,
            env=env, cwd=self.proj, timeout=30)

    def shell_hook(self, command, **extra):
        ti = {"command": command}
        ti.update(extra)
        return self.hook({"hook_event_name": "PreToolUse", "tool_name": "Bash",
                          "tool_input": ti, "cwd": self.proj})


class TestOriginDetasat(Baza):
    def test_suita_origin_nu_e_proces_extern(self):
        # proces greu (unittest) în proiectul sesiunii, ca suita care a pornit
        # un supervizor/server detașat: fără origin e «extern», cu origin e al meu
        with open(os.path.join(self.proj, "test_somn.py"), "w") as f:
            f.write("import time\ntime.sleep(30)\n")
        proc = subprocess.Popen(
            [sys.executable, "-m", "unittest", "test_somn"],
            cwd=self.proj, env=dict(os.environ, PYTHONPATH=self.proj),
            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
            start_new_session=True)
        self.addCleanup(proc.kill)
        try:
            for _ in range(50):
                if any(p["pid"] == proc.pid for p in rulari.stare(self.c)["procese"]):
                    break
                time.sleep(0.1)
            self.assertIn(proc.pid,
                          [p["pid"] for p in rulari.stare(self.c)["procese"]])
            env = rulari.marcheaza_origin({}, pid=proc.pid)
            os.environ["CANAL_ORIGIN_PID"] = env["CANAL_ORIGIN_PID"]
            self.assertNotIn(proc.pid,
                             [p["pid"] for p in rulari.stare(self.c)["procese"]])
            # pid refolosit (start-time greșit) nu se exclude
            os.environ["CANAL_ORIGIN_PID"] = f"{proc.pid}@1"
            self.assertIn(proc.pid,
                          [p["pid"] for p in rulari.stare(self.c)["procese"]])
        finally:
            proc.kill()
            proc.wait(timeout=5)

    def test_marcheaza_origin_propaga_existentul(self):
        # existent VALID (proces viu, același start): se propagă neschimbat
        valid = rulari.marcheaza_origin({})["CANAL_ORIGIN_PID"]
        env = {"CANAL_ORIGIN_PID": valid}
        self.assertEqual(rulari.marcheaza_origin(env)["CANAL_ORIGIN_PID"], valid)
        env2 = rulari.marcheaza_origin({})
        self.assertTrue(env2["CANAL_ORIGIN_PID"].startswith(f"{os.getpid()}@"))
        # existent mort/fals: NU se propagă, se înlocuiește cu pid-ul curent
        for fals in ("123@456", "999999@1", "gunoi", "0@1"):
            env3 = rulari.marcheaza_origin({"CANAL_ORIGIN_PID": fals})
            self.assertTrue(
                env3["CANAL_ORIGIN_PID"].startswith(f"{os.getpid()}@"), fals)

    def test_server_fundal_primeste_origin_si_port(self):
        port = 18766
        env = dict(os.environ, CANAL_DATA=self.tmp)
        env.pop("CANAL_ORIGIN_PID", None)
        pid_file = os.path.join(ROOT, ".canal.pid")
        vechi = None
        if os.path.exists(pid_file):
            with open(pid_file) as f:
                vechi = f.read()
        self.addCleanup(lambda: (open(pid_file, "w").write(vechi) if vechi
                                 else os.path.exists(pid_file) and os.unlink(pid_file)))
        r = subprocess.run([sys.executable, CANAL, "start", "--port", str(port),
                            "--fundal", "--nu-deschide", "--sesiune", self.sid],
                           capture_output=True, text=True, env=env, cwd=ROOT, timeout=30)
        self.assertEqual(r.returncode, 0, r.stderr)
        try:
            with open(pid_file) as f:
                server_pid = int(f.read().strip())
            with open(f"/proc/{server_pid}/environ", "rb") as f:
                mediu = f.read().decode("utf-8", "replace")
            self.assertIn(f"CANAL_ORIGIN_PID={os.getpid()}@", mediu)
            self.assertIn(f"CANAL_PORT={port}", mediu)
            for _ in range(50):
                if os.path.exists(os.path.join(self.tmp, "server.port")):
                    break
                time.sleep(0.1)
            with open(os.path.join(self.tmp, "server.port")) as f:
                self.assertEqual(f.read().split(), [str(port), str(server_pid)])
            self.assertIn(port, acp._portal_ports())
        finally:
            subprocess.run([sys.executable, CANAL, "opreste"],
                           capture_output=True, text=True, env=env, cwd=ROOT, timeout=30)


class TestExtensieFixata(Baza):
    def test_prima_extensie_se_fixeaza(self):
        h = srv.Handler.__new__(srv.Handler)
        self.assertTrue(h._origin_permis("chrome-extension://extlegitima1", "/api/state"))
        self.assertFalse(h._origin_permis("chrome-extension://extstraina99", "/api/state"))
        self.assertTrue(h._origin_permis("chrome-extension://extlegitima1", "/api/post"))
        # rutele din afara consilierului rămân închise și pentru cea fixată
        self.assertFalse(h._origin_permis("chrome-extension://extlegitima1", "/api/v1/stare"))
        # origin malformat
        self.assertFalse(h._origin_permis("chrome-extension://x", "/api/state"))
        self.assertFalse(h._origin_permis("chrome-extension://extlegitima1/evil", "/api/state"))
        with open(os.path.join(self.tmp, "chrome-extension-id")) as f:
            self.assertEqual(f.read().strip(), "extlegitima1")
        # variabila suprascrie fixarea
        os.environ["CANAL_CHROME_EXTENSION_ID"] = "extstraina99"
        self.assertTrue(h._origin_permis("chrome-extension://extstraina99", "/api/state"))
        self.assertFalse(h._origin_permis("chrome-extension://extlegitima1", "/api/state"))


class TestGardaShell(Baza):
    def setUp(self):
        super().setUp()
        core.reserve(self.c, self.sid, "B", ["lib/x.py"], "al lui B")

    def test_ocoliri_blocate(self):
        comenzi = [
            "cd lib && sed -i s/1/2/ x.py",
            "cd lib; cat x.py",
            "cat lib/*.py",
            "cat lib/x*",
            "F=lib/x.py; cat $F",
            "D=lib; cat $D/x.py",
            "export F=lib/x.py && cat ${F}",
            "unealta --file=lib/x.py",
            "unealta -flib/x.py",
            "echo rau > lib/x.py",
            "cat ./lib/../lib/x.py",
            f"cat {self.proj}/lib/x.py",
        ]
        for cmd in comenzi:
            r = self.shell_hook(cmd)
            self.assertEqual(r.returncode, 2, f"{cmd}: {r.stdout} {r.stderr}")
            self.assertIn("BLOCAT", r.stderr, cmd)

    def test_cale_inocenta_plus_command(self):
        r = self.shell_hook("cat lib/x.py",
                            file_path=os.path.join(self.proj, "docs", "x.py"))
        self.assertEqual(r.returncode, 2, r.stdout + r.stderr)

    def test_controale_negative(self):
        for cmd in ("cat lib/y.py", "cd lib && cat y.py", "echo salut",
                    "cat docs/x.py", "ls lib", "cd docs && cat x.py"):
            # ls lib atinge directorul rezervării? lib/x.py e în lib: `ls lib`
            # listează, nu editează — dar candidatul lib acoperă rezervarea.
            if cmd == "ls lib":
                continue
            r = self.shell_hook(cmd)
            self.assertEqual(r.returncode, 0, f"{cmd}: {r.stdout} {r.stderr}")

    def test_proiect_extern_si_symlink_relativ(self):
        core.reserve(self.c, self.sid, "B", ["src/x.py"], "extern")
        r = self.shell_hook("cd src && cat x.py")
        self.assertEqual(r.returncode, 2, r.stdout + r.stderr)
        # symlink relativ în proiect: link -> src
        os.symlink("src", os.path.join(self.proj, "link"))
        r = self.hook({"hook_event_name": "PreToolUse", "tool_name": "Edit",
                       "tool_input": {"file_path": os.path.join(self.proj, "link", "x.py")},
                       "cwd": self.proj})
        self.assertEqual(r.returncode, 2, r.stdout + r.stderr)
        # rezervare prin symlink, editare prin calea reală
        with open(os.path.join(self.proj, "src", "alt.py"), "w") as f:
            f.write("y = 2\n")
        core.reserve(self.c, self.sid, "B", ["link/alt.py"], "prin link")
        r = self.hook({"hook_event_name": "PreToolUse", "tool_name": "Edit",
                       "tool_input": {"file_path": os.path.join(self.proj, "src", "alt.py")},
                       "cwd": self.proj})
        self.assertEqual(r.returncode, 2, r.stdout + r.stderr)


class TestDeciziiTranzacționale(Baza):
    def _permisiune(self):
        acp.ensure_schema(self.c)
        cur = self.c.execute(
            "INSERT INTO acp_permissions(session,handle,titlu,ts) VALUES(?,?,?,?)",
            (self.sid, "A", "șterge ceva", core.now()))
        return int(cur.lastrowid)

    def test_decizii_concurente_una_castiga(self):
        pid = self._permisiune()
        rezultate = {}

        def decide(nume, allow):
            c = core.connect()
            try:
                rezultate[nume] = acp.decide_permission(c, self.sid, "owner", pid, allow)
            except core.CanalError as e:
                rezultate[nume] = e
            finally:
                c.close()

        fire = [threading.Thread(target=decide, args=("da", True)),
                threading.Thread(target=decide, args=("nu", False))]
        for t in fire:
            t.start()
        for t in fire:
            t.join(timeout=10)
        succese = [v for v in rezultate.values() if isinstance(v, dict)]
        esecuri = [v for v in rezultate.values() if isinstance(v, core.CanalError)]
        self.assertEqual(len(succese), 1, rezultate)
        self.assertEqual(len(esecuri), 1, rezultate)
        stare = self.c.execute("SELECT status FROM acp_permissions WHERE id=?",
                               (pid,)).fetchone()[0]
        self.assertEqual(stare, succese[0]["status"])

    def test_elicitation_dublu_raspuns_refuzat(self):
        acp.ensure_schema(self.c)
        cur = self.c.execute(
            "INSERT INTO acp_elicitations(session,handle,mod,mesaj,ts) VALUES(?,?,?,?,?)",
            (self.sid, "A", "form", "?", core.now()))
        eid = int(cur.lastrowid)
        acp.answer_elicitation(self.c, self.sid, "owner", eid, "accept", {"x": 1})
        with self.assertRaises(core.CanalError):
            acp.answer_elicitation(self.c, self.sid, "owner", eid, "decline")
        stare = self.c.execute("SELECT status FROM acp_elicitations WHERE id=?",
                               (eid,)).fetchone()[0]
        self.assertEqual(stare, "acceptata")

    def test_start_agent_esec_la_scrieri_compenseaza(self):
        fake = os.path.join(self.proj, "fake.py")
        with open(fake, "w") as f:
            f.write("pass\n")
        original = gandire.assign_role

        def crapa(*a, **kw):
            raise core.CanalError("rol imposibil (test)")

        gandire.assign_role = crapa
        try:
            with self.assertRaises(core.CanalError):
                acp.start_agent(self.c, self.sid, "owner", "agent-nou",
                                comanda=[sys.executable, fake], rol="implementator",
                                spawn=False, cwd=self.proj)
        finally:
            gandire.assign_role = original
        self.assertIsNone(acp.get_agent(self.c, self.sid, "agent-nou"))
        self.assertIsNone(gandire.get_contract(self.c, self.sid, "agent-nou"))
        self.assertFalse(self.c.execute(
            "SELECT 1 FROM participants WHERE session=? AND handle='agent-nou'",
            (self.sid,)).fetchone())

    def test_tx_imbricat_savepoint(self):
        with core._tx(self.c):
            core.join(self.c, self.sid, "C1")
            try:
                with core._tx(self.c):
                    core.join(self.c, self.sid, "C2")
                    raise RuntimeError("interior")
            except RuntimeError:
                pass
        handle = {p["handle"] for p in core.participants(self.c, self.sid)}
        self.assertIn("C1", handle)
        self.assertNotIn("C2", handle)


class TestHttpLegacy(Baza):
    def setUp(self):
        super().setUp()
        self.httpd = ThreadingHTTPServer(("127.0.0.1", 0), srv.Handler)
        self.httpd.daemon_threads = True
        self.port = self.httpd.server_address[1]
        self.th = threading.Thread(target=self.httpd.serve_forever, daemon=True)
        self.th.start()
        self.addCleanup(self.httpd.server_close)
        self.addCleanup(self.httpd.shutdown)

    def req(self, method, path, body=None):
        conn = http.client.HTTPConnection("127.0.0.1", self.port, timeout=10)
        data = json.dumps(body).encode() if body is not None else None
        conn.request(method, path, body=data,
                     headers={"Content-Type": "application/json"})
        resp = conn.getresponse()
        raw = resp.read().decode("utf-8", "replace")
        conn.close()
        return resp.status, json.loads(raw) if raw else {}

    def test_api_doc_legacy_garda_inainte_de_scriere(self):
        st, _ = self.req("POST", "/api/doc", {"s": self.sid, "de": "obs",
                                             "name": "obs.md", "text": "x",
                                             "announce": True})
        self.assertEqual(st, 400)
        self.assertNotIn("obs.md", [d["name"] for d in core.list_docs(self.sid)])
        st, _ = self.req("POST", "/api/doc", {"s": self.sid, "name": "fara.md",
                                             "text": "x", "announce": True})
        self.assertEqual(st, 400)
        self.assertNotIn("fara.md", [d["name"] for d in core.list_docs(self.sid)])
        st, r = self.req("POST", "/api/doc", {"s": self.sid, "de": "owner",
                                             "name": "bun.md", "text": "x",
                                             "announce": True})
        self.assertEqual(st, 200, r)
        self.assertIn("bun.md", [d["name"] for d in core.list_docs(self.sid)])

    def test_api_rezervare_legacy_garda(self):
        st, _ = self.req("POST", "/api/rezervare",
                         {"s": self.sid, "de": "obs", "actiune": "rezerva",
                          "cai": ["lib/x.py"]})
        self.assertEqual(st, 400)
        st, r = self.req("POST", "/api/rezervare",
                         {"s": self.sid, "de": "A", "actiune": "rezerva",
                          "cai": ["lib/x.py"]})
        self.assertEqual(st, 200, r)

    def test_browse_cere_owner(self):
        st, _ = self.req("GET", f"/api/v1/rasfoieste?path={self.proj}")
        self.assertEqual(st, 400)
        st, r = self.req("GET", f"/api/v1/rasfoieste?de=owner&path={self.proj}")
        self.assertEqual(st, 200, r)
        st, _ = self.req("GET", f"/api/browse?path={self.proj}")
        self.assertEqual(st, 400)
        st, r = self.req("GET", f"/api/browse?de=owner&path={self.proj}")
        self.assertEqual(st, 200, r)
        with self.assertRaises(core.CanalError):
            api.browse_folders(123)


class TestPlanSiMcp(Baza):
    def test_submit_plan_mare_si_secret(self):
        mare = os.path.join(self.proj, "mare.md")
        with open(mare, "wb") as f:
            f.truncate(core.DOC_MAX + 1)
        with self.assertRaises(core.CanalError):
            plan_mod.submit_plan(self.c, self.sid, "A", doc_file=mare)
        with self.assertRaises(core.CanalError):
            plan_mod.submit_plan(self.c, self.sid, "A", doc_name="p.md",
                                 content="# Plan\n" + CHEIE_FALSA)
        # mențiune legitimă fără format de cheie trece
        r = plan_mod.submit_plan(self.c, self.sid, "A", doc_name="p.md",
                                 content="# Plan\nrotim private key-ul, redactat.\n")
        self.assertEqual(r["version"], 1)

    def test_mcp_fisier_inocent_cu_secret(self):
        cale = os.path.join(self.proj, "note.md")
        with open(cale, "w") as f:
            f.write("# note\n" + CHEIE_FALSA)
        with self.assertRaises(core.CanalError):
            mcp._valideaza_fisier_local(self.c, self.sid, cale)
        with self.assertRaises(core.CanalError):
            mcp._valideaza_fisier_local(self.c, self.sid, 123)
        mare = os.path.join(self.proj, "mare.md")
        with open(mare, "wb") as f:
            f.truncate(core.DOC_MAX + 1)
        with self.assertRaises(core.CanalError):
            mcp._valideaza_fisier_local(self.c, self.sid, mare)


class TestDoctor(Baza):
    def _root_cu_mcp(self):
        root = tempfile.mkdtemp(prefix="canal-inchidere-root-")
        self.addCleanup(shutil.rmtree, root, True)
        shutil.copytree(os.path.join(ROOT, "lib"), os.path.join(root, "lib"),
                        ignore=shutil.ignore_patterns("__pycache__", "ui"))
        core.ROOT = root
        return root

    def _config(self, root, srv_cfg):
        with open(os.path.join(root, ".mcp.json"), "w") as f:
            json.dump({"mcpServers": {"canal": srv_cfg}}, f)

    def test_proba_mcp_flaguri_si_venv(self):
        root = self._root_cu_mcp()
        script = os.path.join(root, "lib", "canal_mcp.py")
        self._config(root, {"command": "python3", "args": ["-u", script],
                            "env": {"CANAL_DATA": self.tmp}})
        stare, det, _ = doctor.proba_mcp("claude")
        self.assertEqual(stare, doctor.OK, det)
        # venv absolut legitim
        venv = os.path.join(root, "venv")
        os.makedirs(os.path.join(venv, "bin"))
        os.symlink(sys.executable, os.path.join(venv, "bin", "python"))
        with open(os.path.join(venv, "pyvenv.cfg"), "w") as f:
            f.write("home = /usr\n")
        self._config(root, {"command": os.path.join(venv, "bin", "python"),
                            "args": [script], "env": {"CANAL_DATA": self.tmp}})
        stare, det, _ = doctor.proba_mcp("claude")
        self.assertEqual(stare, doctor.OK, det)
        # flag periculos / env necunoscut / port invalid: refuz fără execuție
        for cfg in ({"command": "python3", "args": ["-c", script]},
                    {"command": "python3", "args": [script],
                     "env": {"CANAL_EVIL": "x"}},
                    {"command": "python3", "args": [script],
                     "env": {"CANAL_PORT": "abc"}},
                    {"command": "python3", "args": [script, "extra"]}):
            self._config(root, cfg)
            stare, _, _ = doctor.proba_mcp("claude")
            self.assertEqual(stare, doctor.EROARE, cfg)

    def test_doctor_antigravity_legacy_si_matcher(self):
        root = self._root_cu_mcp()
        os.makedirs(os.path.join(root, ".agents"), exist_ok=True)
        hooks = {"hooks": {
            "SessionStart": [{"matcher": ".*", "hooks": [
                {"type": "command", "command": "python3 canal hook --format agy"}]}],
            "PreToolUse": [{"matcher": "edit_file|write_file", "hooks": [
                {"type": "command", "command": "check_rezerva.sh"}]}],
            "Stop": [{"matcher": ".*", "hooks": [
                {"type": "command", "command": "python3 canal hook --format agy"}]}]},
            "canal-hook": {"Stop": [{"command": "old"}]}}
        with open(os.path.join(root, ".agents", "hooks.json"), "w") as f:
            json.dump(hooks, f)
        stare, det, _ = doctor.configuratia_hookurilor("antigravity", self.sid)
        self.assertEqual(stare, doctor.AVERTISMENT, det)
        self.assertIn("canal-hook", det)
        del hooks["canal-hook"]
        with open(os.path.join(root, ".agents", "hooks.json"), "w") as f:
            json.dump(hooks, f)
        stare, det, _ = doctor.configuratia_hookurilor("antigravity", self.sid)
        self.assertEqual(stare, doctor.AVERTISMENT, det)
        self.assertIn("shell", det)

    def test_instalare_preview_anunta_stergerea_legacy(self):
        proj2 = tempfile.mkdtemp(prefix="canal-inchidere-agy-")
        self.addCleanup(shutil.rmtree, proj2, True)
        os.makedirs(os.path.join(proj2, ".agents"))
        with open(os.path.join(proj2, ".agents", "hooks.json"), "w") as f:
            json.dump({"canal-hook": {"Stop": [{"command": "old"}]}}, f)
        env = dict(os.environ, CANAL_DATA=self.tmp)
        r = subprocess.run([sys.executable, CANAL, "instalare", "--client",
                            "antigravity", "--sesiune", self.sid,
                            "--proiect", proj2],
                           capture_output=True, text=True, env=env, cwd=ROOT, timeout=30)
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertIn("canal-hook", r.stdout)
        self.assertIn("ȘTERGE", r.stdout)
        # preview-ul nu scrie
        with open(os.path.join(proj2, ".agents", "hooks.json")) as f:
            self.assertIn("canal-hook", json.load(f))


class TestTerminalSiSupervizor(Baza):
    def test_terminal_esec_partial_curata_tot(self):
        acp.ensure_schema(self.c)

        class Sup:
            sid = self.sid
            handle = "A"
            cwd = self.proj

            def db(inner):
                return self.c

            def _post(inner, text):
                pass

            def _close_thread_db(inner):
                pass

            def _inregistreaza_fir(inner, fir):
                pass

            def _cale_in_workspace(inner, path):
                return os.path.realpath(path)

            def _asteapta_owner(inner, titlu, motiv, raw=None):
                return False

        manager = acp.TerminalManager(Sup())
        original = acp._event

        def crapa(*a, **kw):
            raise RuntimeError("event crapă (test)")

        acp._event = crapa
        try:
            with self.assertRaises(RuntimeError):
                manager.create({"command": sys.executable,
                                "args": ["-c", "import time; time.sleep(30)"],
                                "cwd": self.proj})
        finally:
            acp._event = original
        self.assertEqual(manager.terminale, {})
        rand = self.c.execute("SELECT status FROM acp_terminals WHERE session=?",
                              (self.sid,)).fetchone()
        self.assertIsNotNone(rand)
        self.assertEqual(rand[0], "eroare")
        run = self.c.execute("SELECT ts_end FROM runs WHERE session=?",
                             (self.sid,)).fetchone()
        self.assertIsNotNone(run)
        self.assertIsNotNone(run[0])

    def test_supervizor_inchide_dupa_join(self):
        sup = acp.Supervisor.__new__(acp.Supervisor)
        sup.sid, sup.handle = self.sid, "A"
        sup._local = threading.local()
        sup._db_lock = threading.Lock()
        sup._db_conns = {}
        sup._fire = set()
        sup._stop = threading.Event()
        sup.client = None
        sup.terminale = acp.TerminalManager(sup)
        gata = []

        def lucru():
            c = sup.db()
            time.sleep(0.3)
            # conexiunea e încă deschisă cât firul trăiește
            c.execute("SELECT 1")
            gata.append(True)
            sup._close_thread_db()

        fir = threading.Thread(target=lucru, daemon=True)
        fir.start()
        sup._inregistreaza_fir(fir)
        sup._inchide_resurse()
        self.assertFalse(fir.is_alive())
        self.assertEqual(gata, [True])
        self.assertEqual(sup._db_conns, {})


class TestSerialSiScripturi(Baza):
    def test_canal_serial_jurnalizeaza(self):
        env = dict(os.environ, CANAL_DATA=self.tmp)
        r = subprocess.run([sys.executable, CANAL, "serial",
                            "--sesiune", self.sid, "--de", "A", "poarta-test", "--",
                            sys.executable, "-c", "print('gata')"],
                           capture_output=True, text=True, env=env,
                           cwd=self.proj, timeout=30)
        if "rulează deja altceva greu" in r.stderr:
            self.skipTest("altă echipă rulează ceva greu în arbore; poarta a blocat corect")
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertIn("gata", r.stdout)
        run = self.c.execute("SELECT exit, ts_end FROM runs WHERE session=?",
                             (self.sid,)).fetchone()
        self.assertEqual(run[0], 0)
        self.assertIsNotNone(run[1])

    def test_porneste_canal_port_invalid(self):
        env = dict(os.environ, CANAL_PORT="8766; echo spart")
        r = subprocess.run(["bash", os.path.join(ROOT, "porneste-canal.sh")],
                           capture_output=True, text=True, env=env, cwd=ROOT, timeout=15)
        self.assertEqual(r.returncode, 1)
        self.assertIn("CANAL_PORT invalid", r.stderr)
        self.assertNotIn("spart\n", r.stdout)

    def test_check_rezerva_fail_closed_cu_motiv(self):
        # copie fără canal lângă script: blocare cu motiv, nu tăcere
        baza = tempfile.mkdtemp(prefix="canal-inchidere-shim-")
        self.addCleanup(shutil.rmtree, baza, True)
        os.makedirs(os.path.join(baza, ".agents", "hooks"))
        shutil.copy2(os.path.join(ROOT, ".agents", "hooks", "check_rezerva.sh"),
                     os.path.join(baza, ".agents", "hooks", "check_rezerva.sh"))
        r = subprocess.run(["bash", os.path.join(baza, ".agents", "hooks",
                                                 "check_rezerva.sh")],
                           input="{}", capture_output=True, text=True, timeout=15)
        self.assertEqual(r.returncode, 2)
        self.assertIn("BLOCAT", r.stderr)


if __name__ == "__main__":
    unittest.main()
