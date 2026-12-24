"""Teste pentru constatările de review ACP (lib/canal_acp.py, canal_ollama.py).
Fiecare test a fost scris întâi și pică pe codul dinaintea reparației."""
import atexit
import os
import shutil
import sys
import tempfile
import threading
import time
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "lib"))
TMP = tempfile.mkdtemp(prefix="canal-review-acp-")
atexit.register(shutil.rmtree, TMP, True)
os.environ["CANAL_DATA"] = TMP
import canal_core as core  # noqa: E402
core.DATA = TMP
import canal_acp as acp  # noqa: E402


def _ignora(fn, *a, **k):
    try:
        fn(*a, **k)
    except Exception:
        pass


class CititorRezistent(unittest.TestCase):
    """#1: mesaj cu id listă/dict nu omoară firul cititor."""

    def test_id_lista_nu_omoara_cititorul(self):
        script = ("import sys,time\n"
                  "sys.stdin.readline()\n"  # așteaptă o cerere: _pending nu mai e gol
                  "print('{\"jsonrpc\":\"2.0\",\"id\":[1],\"result\":{}}',flush=True)\n"
                  "print('{\"jsonrpc\":\"2.0\",\"id\":{\"a\":1},\"error\":{}}',flush=True)\n"
                  "print('{\"jsonrpc\":\"2.0\",\"id\":[2],\"method\":\"x\"}',flush=True)\n"
                  "time.sleep(30)\n")
        cl = acp.AcpClient([sys.executable, "-c", script], TMP, env=dict(os.environ))
        cl.start()
        self.addCleanup(cl.close)
        t = threading.Thread(target=lambda: _ignora(cl.request, "ping", timeout=4), daemon=True)
        t.start()
        time.sleep(1.5)
        self.assertTrue(cl._reader.is_alive(), "cititorul a murit din cauza id-ului listă")
        self.assertTrue(cl.alive())

    def test_alive_cere_cititor_viu(self):
        cl = acp.AcpClient([sys.executable, "-c", "import time; time.sleep(30)"], TMP,
                           env=dict(os.environ))
        cl.start()
        self.addCleanup(cl.close)
        self.assertTrue(cl.alive())
        cl._inchis.set()  # cititorul s-a încheiat, procesul încă trăiește
        self.assertFalse(cl.alive())


class Baza(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.mkdtemp(prefix="canal-review-ws-")
        self.addCleanup(shutil.rmtree, self.dir, True)
        self.db_path = os.path.join(TMP, f"r{time.time_ns()}.db")
        os.environ["CANAL_DB"] = self.db_path
        self.addCleanup(os.environ.pop, "CANAL_DB", None)
        self.c = core.connect(self.db_path)
        self.addCleanup(self.c.close)
        self.sid = core.new_session(self.c, "Review ACP", "scop", project_dir=self.dir)
        core.join(self.c, self.sid, "A")
        acp.ensure_schema(self.c)

    def proc(self, *args, **kw):
        import subprocess
        p = subprocess.Popen(list(args), start_new_session=True, **kw)
        self.addCleanup(self._omoara, p)
        return p

    @staticmethod
    def _omoara(p):
        import signal
        try:
            os.killpg(p.pid, signal.SIGKILL)
        except OSError:
            pass
        p.wait()


class Redactare(unittest.TestCase):
    """#10: secrete care nu stau după numele unei chei."""

    def test_forme_noi(self):
        cazuri = [
            "git clone https://ghp_abcdefghijklmnopqrstuvwxyz0123456789@github.com/x/y",
            "psql postgres://admin:hunter2@db.local:5432/app",
            "curl -u admin:hunter2 https://x.example/api",
            "curl --user admin:hunter2 https://x.example/api",
            "mysql -u root -psecretpw mydb",
            "docker login -u me -p s3cr3tpw registry.local",
            "export K=sk-ant-api03-abcdefghijklmnopqrstuvwx",
            "token ghp_abcdefghijklmnopqrstuvwxyz0123456789 ok",
            "gho_abcdefghijklmnopqrstuvwxyz0123456789",
            "github_pat_11ABCDEFG0abcdefghijklmnop_qrstuvwxyz",
            "slack xoxb-1234567890-abcdefghij",
            "aws AKIAABCDEFGHIJKLMNOP",
            "glpat-abcdefghijklmnopqrst",
            "amqp://user:pw0rd@broker/vhost",
        ]
        secrete = ["ghp_abcdef", "hunter2", "secretpw", "s3cr3tpw", "sk-ant-api03-abcdef",
                   "gho_abcdef", "github_pat_11ABC", "xoxb-1234", "AKIAABCDEF",
                   "glpat-abcdef", "pw0rd"]
        for text in cazuri:
            out = acp.redacteaza(text)
            for sec in secrete:
                self.assertNotIn(sec, out, f"{text!r} -> {out!r}")

    def test_nu_strica_continut_inofensiv(self):
        for text in ("docker run -u 1000:1000 img", "ssh://git@host/repo.git",
                     "https://example.com/a/b?x=1", "ls -la /tmp", "skip-this-word sk-"):
            self.assertEqual(acp.redacteaza(text), text)


class VizibilitateAgent(Baza):
    """#11: agent_view redactează comanda și configul dorit; #12 pid refolosit."""

    def test_agent_view_redacteaza_comanda_si_config(self):
        acp.start_agent(self.c, self.sid, "owner", "ag1",
                        comanda=[sys.executable, "--api-key", "SUPERSECRET123"],
                        cwd=self.dir, spawn=False, config={"token": "ALTSECRET456"})
        v = acp.get_agent(self.c, self.sid, "ag1")
        self.assertNotIn("SUPERSECRET123", v["comanda"])
        self.assertNotIn("ALTSECRET456", v["config_dorita_json"])
        brut = acp.get_agent(self.c, self.sid, "ag1", brut=True)
        self.assertIn("SUPERSECRET123", brut["comanda"])  # repornirea are nevoie de valorile reale

    def test_pid_refolosit_nu_e_supervizor(self):
        # pid-ul testului (unittest) nu e un supervizor canal_acp.py
        self.assertTrue(acp._pid_alive(os.getpid()))
        self.assertFalse(acp._pid_alive(os.getpid(), "ag1"))
        p = self.proc(sys.executable, "-c", "import time; time.sleep(30)",
                      "/x/canal_acp.py", "serve", "--sesiune", "s", "--handle", "ag1")
        time.sleep(0.5)
        self.assertTrue(acp._pid_alive(p.pid, "ag1"))
        self.assertFalse(acp._pid_alive(p.pid, "alt-handle"))


class EvenimenteSiComenzi(Baza):
    def test_list_events_cu_cursor_ia_urmatoarele(self):  # #13
        for i in range(1, 11):
            acp._event(self.c, self.sid, "ag1", "x", f"ev{i}")
        ids = [r["id"] for r in acp.list_events(self.c, self.sid, "ag1", limit=100)]
        ids.sort()
        din = acp.list_events(self.c, self.sid, "ag1", limit=3, dupa=ids[1])
        self.assertEqual([e["id"] for e in din], ids[2:5])
        # fără cursor: ultimele (comportamentul vechi)
        ult = acp.list_events(self.c, self.sid, "ag1", limit=3)
        self.assertEqual(sorted(e["id"] for e in ult), ids[-3:])

    def test_e_comanda_script_cu_shebang(self):  # #9
        script = os.path.join(self.dir, "script.sh")
        with open(script, "w") as f:
            f.write("#!/usr/bin/env python3\nimport time\ntime.sleep(30)\n")
        os.chmod(script, 0o755)
        p = self.proc(script)
        time.sleep(0.7)
        self.assertTrue(acp._e_comanda(p.pid, script + " arg"))
        self.assertFalse(acp._e_comanda(p.pid, "altceva arg"))

    def test_compensare_pastreaza_mesajul_owner_si_curata_livrari(self):  # #14
        core.join(self.c, self.sid, "ag1")
        max_pk = self.c.execute("SELECT COALESCE(MAX(pk),0) FROM messages").fetchone()[0]
        mo = core.post(self.c, self.sid, "owner", "mesaj de la owner în fereastră")["n"]
        ma = core.post(self.c, self.sid, "ag1", "mesaj al agentului")["n"]
        ts = core.now()
        for n in (mo, ma):
            self.c.execute("INSERT INTO message_deliveries(session,message_n,handle,status,detalii,ts,actualizat) "
                           "VALUES(?,?,?,?,?,?,?)", (self.sid, n, "A", "in_asteptare", "", ts, ts))
        snap = {"agent": None, "participant": None}
        acp._compenseaza_pornire(self.c, self.sid, "owner", "ag1", snap, max_pk)
        ramase = {r["n"] for r in self.c.execute("SELECT n FROM messages WHERE session=?", (self.sid,))}
        self.assertIn(mo, ramase)
        self.assertNotIn(ma, ramase)
        liv = {r["message_n"] for r in self.c.execute(
            "SELECT message_n FROM message_deliveries WHERE session=?", (self.sid,))}
        self.assertIn(mo, liv)
        self.assertNotIn(ma, liv)


class SupStub:
    """Supervizor minimal pentru TerminalManager: DB pe fir, aprobare înregistrată."""

    def __init__(self, db_path, sid, handle, cwd):
        self.db_path, self.sid, self.handle, self.cwd = db_path, sid, handle, cwd
        self._tl = threading.local()
        self.aprobari = []

    def db(self):
        c = getattr(self._tl, "c", None)
        if c is None:
            c = self._tl.c = core.connect(self.db_path)
        return c

    def _cale_in_workspace(self, cale):
        return cale

    def _asteapta_owner(self, titlu, motiv, raw=None):
        self.aprobari.append((titlu, raw))
        return True


class Terminal(Baza):
    def setUp(self):
        super().setUp()
        core.join(self.c, self.sid, "ag1")
        self.sup = SupStub(self.db_path, self.sid, "ag1", self.dir)
        self.tm = acp.TerminalManager(self.sup)
        self.addCleanup(self.tm.close_all)
        os.environ["CANAL_TERMINAL_LOCK_TIMEOUT"] = "1"
        self.addCleanup(os.environ.pop, "CANAL_TERMINAL_LOCK_TIMEOUT", None)

    def test_terminal_lung_nu_blocheaza_alt_terminal(self):  # #3
        t1 = self.tm.create({"command": "sleep", "args": ["30"], "cwd": self.dir})
        t0 = time.time()
        t2 = self.tm.create({"command": "true", "cwd": self.dir})
        self.assertLess(time.time() - t0, 0.9, "al doilea terminal a așteptat poarta serială")
        self.assertTrue(t1["terminalId"] and t2["terminalId"])

    def test_wait_for_exit_are_exit_code(self):  # #7
        # _monitor întârzie: exitCode nu trebuie să depindă de el
        orig = acp.TerminalManager._monitor
        acp.TerminalManager._monitor = lambda self, t: None
        self.addCleanup(setattr, acp.TerminalManager, "_monitor", orig)
        tid = self.tm.create({"command": "sh", "args": ["-c", "exit 3"], "cwd": self.dir})["terminalId"]
        r = self.tm.handle("terminal/wait_for_exit", {"terminalId": tid})
        self.assertEqual(r["exitCode"], 3)
        tid = self.tm.create({"command": "sh", "args": ["-c", "kill -9 $$"], "cwd": self.dir})["terminalId"]
        r = self.tm.handle("terminal/wait_for_exit", {"terminalId": tid})
        self.assertEqual((r["exitCode"], r["signal"]), (None, "SIGKILL"))

    def test_env_interzis_extins(self):  # #8
        for nume in ("GIT_SSH_COMMAND", "GIT_PAGER", "GIT_EXTERNAL_DIFF", "PYTHONSTARTUP", "SHELLOPTS",
                     "PS4", "BASH_ENV", "ENV", "LD_PRELOAD", "LD_LIBRARY_PATH", "BASH_FUNC_x%%"):
            with self.assertRaises(acp.AcpError, msg=nume):
                self.tm.create({"command": "true", "cwd": self.dir,
                                "env": [{"name": nume, "value": "x"}]})

    def test_aprobarea_arata_env(self):  # #8
        self.tm.create({"command": "true", "cwd": self.dir,
                        "env": [{"name": "FOO_VAR", "value": "valoare-vizibila"}]})
        self.assertTrue(self.sup.aprobari, "aprobarea nu a fost cerută")
        titlu, raw = self.sup.aprobari[0]
        self.assertIn("FOO_VAR", titlu)
        self.assertIn("valoare-vizibila", titlu)
        self.assertEqual(raw["env"]["FOO_VAR"], "valoare-vizibila")


class ClientStub:
    def __init__(self, resume_eroare=None, prompt_eroare=None, text=""):
        self.auth_methods = []
        self.resume_eroare, self.prompt_eroare, self.text = resume_eroare, prompt_eroare, text
        self.sup = None
        self.session_id = "acp-1"

    def supports(self, cale):
        return cale == "sessionCapabilities.resume"

    def resume_session(self, tinta, mcp):
        raise acp.AcpError(self.resume_eroare)

    def prompt_blocks(self, blocuri, timeout=None):
        if self.text:
            self.sup._text_curent.append(self.text)
        raise acp.AcpError(self.prompt_eroare)

    def alive(self):
        return False


class SupervizorUnit(Baza):
    def setUp(self):
        super().setUp()
        acp.start_agent(self.c, self.sid, "owner", "ag1", comanda=[sys.executable, "-c", "pass"],
                        cwd=self.dir, spawn=False)
        self.sup = acp.Supervisor(self.sid, "ag1")
        self.addCleanup(self.sup._close_thread_db)

    def evenimente(self, tip):
        return [e for e in acp.list_events(self.c, self.sid, "ag1", limit=100) if e["tip"] == tip]

    def test_eroare_autentificare_explicita(self):  # #2
        f = acp.e_eroare_autentificare
        self.assertTrue(f("session/new: eroare ACP -32000: auth_required"))
        self.assertTrue(f("eroare ACP -32000: Authentication required"))
        self.assertTrue(f("eroare ACP -32000: please login first", [{"id": "x"}]))
        self.assertFalse(f("eroare ACP -32000: Internal error"))
        self.assertFalse(f("eroare ACP -32000: author not found", [{"id": "x"}]))
        self.assertFalse(f("eroare ACP -32603: unauthorized path"))
        self.assertFalse(f("eroare ACP -32000: please login first"))  # fără metode anunțate

    def test_reluare_cu_eroare_oarecare_porneste_conversatie_noua(self):  # #2
        self.sup.client = ClientStub(resume_eroare="session/resume: eroare ACP -32000: Internal error")
        self.assertIsNone(self.sup._reia_sesiunea("acp-vechi", []))
        self.assertTrue(self.evenimente("reluare_esuata"))
        msgs = [m for m in core.messages(self.c, self.sid, pentru="owner") if m["de"] == "ag1"]
        self.assertTrue(any("nu s-a putut relua" in m["text"] for m in msgs))
        self.sup.client = ClientStub(resume_eroare="eroare ACP -32000: author lookup failed")
        self.assertIsNone(self.sup._reia_sesiunea("acp-vechi", []))
        self.sup.client = ClientStub(resume_eroare="eroare ACP -32000: auth_required")
        with self.assertRaises(acp.AcpError):
            self.sup._reia_sesiunea("acp-vechi", [])

    def test_text_pierdut_si_livrari_la_agent_mort(self):  # #4
        self.sup.client = ClientStub(prompt_eroare="eroare ACP -32000: procesul agentului s-a închis",
                                     text="jumătate de răspuns")
        self.sup.client.sup = self.sup
        os.environ["CANAL_ACP_GRUPARE_SEC"] = "0"
        self.addCleanup(os.environ.pop, "CANAL_ACP_GRUPARE_SEC", None)
        n = core.post(self.c, self.sid, "owner", "@ag1 fă ceva", catre="ag1")["n"]
        self.sup._livreaza_mesaje()
        interm = self.evenimente("text_intermediar")
        self.assertTrue(interm and "jumătate de răspuns" in interm[0]["text"])
        d = self.c.execute("SELECT status, detalii FROM message_deliveries WHERE session=? AND message_n=? "
                           "AND handle='ag1'", (self.sid, n)).fetchone()
        self.assertEqual(d["status"], "esuat")
        self.sup._readu_livrari_in_asteptare()
        d = self.c.execute("SELECT status FROM message_deliveries WHERE session=? AND message_n=? "
                           "AND handle='ag1'", (self.sid, n)).fetchone()
        self.assertEqual(d["status"], "in_asteptare")

    def test_tur_de_si_terminale_pierdute(self):  # #5
        self.c.execute("UPDATE acp_agents SET tur_de='2026-01-01' WHERE session=? AND handle='ag1'", (self.sid,))
        acp.start_agent(self.c, self.sid, "owner", "ag1", comanda=[sys.executable, "-c", "pass"],
                        cwd=self.dir, spawn=False)
        self.assertEqual(acp.get_agent(self.c, self.sid, "ag1")["tur_de"], "")
        ts = core.now()
        self.c.execute("INSERT INTO acp_terminals(session,handle,terminal_id,comanda,cwd,pid,status,ts,actualizat) "
                       "VALUES(?,?,?,?,?,?,'ruleaza',?,?)",
                       (self.sid, "ag1", "term-x", "sleep 99", self.dir, 2 ** 22 - 3, ts, ts))
        self.assertEqual(acp._motiv_ocupat(self.c, acp.get_agent(self.c, self.sid, "ag1")), "comandă în terminal")
        self.sup._elibereaza_terminale_pierdute()
        self.assertEqual(acp._motiv_ocupat(self.c, acp.get_agent(self.c, self.sid, "ag1")), "")

    def test_replay_nu_produce_evenimente_noi(self):  # #6
        self.sup._replay = True
        for upd in ({"sessionUpdate": "tool_call", "toolCallId": "t1", "title": "x", "kind": "read"},
                    {"sessionUpdate": "tool_call_update", "toolCallId": "t1", "status": "completed"},
                    {"sessionUpdate": "plan", "entries": [{"content": "a", "status": "pending"}]},
                    {"sessionUpdate": "usage_update", "used": 10, "size": 100},
                    {"sessionUpdate": "session_info_update", "title": "vechi"}):
            self.sup._on_update({"update": upd})
        self.sup._replay = False
        self.assertEqual(acp.list_events(self.c, self.sid, "ag1", limit=50), [])
        self.assertEqual(acp.list_tool_calls(self.c, self.sid, "ag1"), [])
        # în afara reluării, aceleași update-uri se înregistrează
        self.sup._on_update({"update": {"sessionUpdate": "plan", "entries": []}})
        self.assertTrue(acp.list_events(self.c, self.sid, "ag1", limit=50))


if __name__ == "__main__":
    unittest.main()
