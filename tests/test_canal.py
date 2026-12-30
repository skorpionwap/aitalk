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
import urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "lib"))
TMP = tempfile.mkdtemp(prefix="canal-test-")
atexit.register(shutil.rmtree, TMP, True)
os.environ["CANAL_DATA"] = TMP
import canal_core as core  # noqa: E402
core.DATA = TMP
import canal_invitatie as inv  # noqa: E402


class Core(unittest.TestCase):
    def setUp(self):
        self.c = core.connect(os.path.join(TMP, f"t{time.time_ns()}.db"))
        self.sid = core.new_session(self.c, "Test sesiune", "scop de test")
        self.joinA = core.join(self.c, self.sid, "A", role="agent A")   # post/tablou cer participanți reali
        self.joinB = core.join(self.c, self.sid, "B", role="agent B")

    def tearDown(self):
        self.c.close()

    def test_sesiune_are_owner_si_reguli_implicite(self):
        s2 = core.new_session(self.c, "Altă sesiune curată")
        self.assertEqual([p["handle"] for p in core.participants(self.c, s2)], ["owner"])
        self.assertIn("Regulile canalului", core.get_session(self.c, s2)["rules"])

    def test_id_sesiune_unic(self):
        self.assertEqual(core.new_session(self.c, "Test sesiune"), "test-sesiune-2")

    def test_mesaje_numerotate_per_sesiune_si_raspuns_validat(self):
        s2 = core.new_session(self.c, "Alta")
        core.join(self.c, s2, "A")
        self.assertEqual(core.post(self.c, self.sid, "A", "salut")["n"], 1)
        self.assertEqual(core.post(self.c, s2, "A", "alt canal")["n"], 1)
        self.assertEqual(core.post(self.c, self.sid, "B", "re", raspuns_la=1)["n"], 2)
        with self.assertRaises(core.CanalError):
            core.post(self.c, self.sid, "B", "re", raspuns_la=99)

    def test_validari(self):
        for bad in ({"de": "a b", "text": "x"}, {"de": "A", "text": "  "}, {"de": "A", "text": "x", "tip": "nu"}):
            with self.assertRaises(core.CanalError):
                core.post(self.c, self.sid, **bad)

    def test_asteapta_ignora_mesajele_proprie_si_se_trezeste(self):
        core.post(self.c, self.sid, "A", "al meu")
        self.assertEqual(core.wait_new(self.c, self.sid, 0, me="A", timeout=0.2, poll=0.05), [])
        path = self.c.execute("PRAGMA database_list").fetchone()[2]
        def _bg_post():
            conn = core.connect(path)
            try:
                core.post(conn, self.sid, "B", "salut de la B")
            finally:
                conn.close()
        threading.Timer(0.3, _bg_post).start()
        got = core.wait_new(self.c, self.sid, 1, me="A", timeout=5, poll=0.1)
        self.assertEqual([m["de"] for m in got], ["B"])

    def test_fara_fantome_si_aliasuri_ascii(self):
        # un handle necunoscut nu se mai înregistrează tăcut prin post (E6)
        with self.assertRaises(core.CanalError):
            core.post(self.c, self.sid, "gemnii", "typo")
        # nici --pista nu creează participant (E6, finding-ul #3 din sesiunea reală)
        with self.assertRaises(core.CanalError):
            core.add_task(self.c, self.sid, "A", "T9", "x", pista="canal-agenti")
        self.assertNotIn("gemnii", [p["handle"] for p in core.participants(self.c, self.sid)])
        self.assertNotIn("canal-agenti", [p["handle"] for p in core.participants(self.c, self.sid)])
        # alias ASCII pentru tip (E4)
        m = core.post(self.c, self.sid, "A", "q", tip="intrebare")
        self.assertEqual(core.messages(self.c, self.sid)[m["n"] - 1]["tip"], "întrebare")
        # destinatar validat pe participanți (E7), cu alias fără diacritice
        self.assertEqual(core.post(self.c, self.sid, "A", "x", catre="toti")["n"], m["n"] + 1)
        with self.assertRaises(core.CanalError):
            core.post(self.c, self.sid, "A", "x", catre="nimeni")

    def test_rezervari_normalizate_si_eliberare_forzata_de_owner(self):
        core.reserve(self.c, self.sid, "A", ["lib/x.py"], "t")
        # ./lib/x.py e același fișier (E2): conflict, nu o rezervare paralelă
        with self.assertRaises(core.CanalError) as e:
            core.reserve(self.c, self.sid, "B", ["./lib/x.py"])
        self.assertIn("lib/x.py (A)", str(e.exception))
        # B nu poate elibera rezervarea lui A, owner-ul da (E3)
        self.assertEqual(core.release(self.c, self.sid, "B", ["lib/x.py"]), 0)
        self.assertEqual(core.release(self.c, self.sid, "owner", ["lib/x.py"]), 1)
        self.assertEqual(core.reservations(self.c, self.sid), [])

    def test_cursor_de_citire_si_hook(self):
        core.post(self.c, self.sid, "A", "unul")
        core.post(self.c, self.sid, "B", "pentru toți")
        # hook-ul nu arată mesajele proprii; îl vede doar pe al lui B, apoi avansează cursorul
        out, total = core.hook_data(self.c, self.sid, "A")
        self.assertEqual(total, 1)
        self.assertEqual([m["de"] for m in out], ["B"])
        # după mark_read, cursorul a avansat: nimic nou
        lr, _ = core.read_cursor(self.c, self.sid, "A")
        self.assertGreaterEqual(lr, 2)
        out2, total2 = core.hook_data(self.c, self.sid, "A")
        self.assertEqual((out2, total2), ([], 0))
        core.post(self.c, self.sid, "B", "încă unul")
        out3, _ = core.hook_data(self.c, self.sid, "A")
        self.assertEqual([m["text"] for m in out3], ["încă unul"])

    def test_wait_new_prioritate_si_grupare(self):
        # mesajul adresat mie e prioritar: se livrează pe loc, fără fereastra de liniște
        core.post(self.c, self.sid, "B", "pentru tine", catre="A")
        t0 = time.time()
        got = core.wait_new(self.c, self.sid, 0, me="A", timeout=5, poll=0.05, quiet=15)
        self.assertLess(time.time() - t0, 3)
        self.assertEqual([m["text"] for m in got], ["pentru tine"])
        # mesajul neprioritar așteaptă fereastra de grupare, apoi vine
        core.post(self.c, self.sid, "B", "fond", tip="info")
        t0 = time.time()
        got = core.wait_new(self.c, self.sid, 1, me="A", timeout=5, poll=0.05, quiet=0.8)
        self.assertGreaterEqual(time.time() - t0, 0.7)
        self.assertEqual([m["text"] for m in got], ["fond"])

    def test_version_monotonic_pe_orice_scriere(self):
        v0 = core.version(self.c)
        core.post(self.c, self.sid, "A", "x")
        self.assertGreater(core.version(self.c), v0)
        v1 = core.version(self.c)
        core.reserve(self.c, self.sid, "A", ["f.py"])
        self.assertGreater(core.version(self.c), v1)
        v2 = core.version(self.c)
        core.set_rules(self.c, self.sid, "altele")
        self.assertGreater(core.version(self.c), v2)

    def test_facut_cere_dovada(self):
        core.add_task(self.c, self.sid, "A", "T5", "cu dovada")
        with self.assertRaises(core.CanalError):
            core.set_state(self.c, self.sid, "A", "T5", "facut")          # fără text: refuzat
        core.set_state(self.c, self.sid, "A", "T5", "facut", "12/12 teste trecute")
        tasks, _ = core.derive(core.board_events(self.c, self.sid))
        self.assertEqual(tasks[0]["stare"], "facut")
        core.add_task(self.c, self.sid, "A", "T6", "explicit fără dovada")
        core.set_state(self.c, self.sid, "A", "T6", "facut", fara_dovada=True)

    def test_nota_si_predare(self):
        core.add_task(self.c, self.sid, "A", "T7", "se predă")
        core.add_note(self.c, self.sid, "A", "T7", "jumate gata, mai lipsește UI")
        core.handover(self.c, self.sid, "A", "T7", "B", "iau-o de aici")
        with self.assertRaises(core.CanalError):
            core.handover(self.c, self.sid, "A", "T7", "fantomă")
        tasks, _ = core.derive(core.board_events(self.c, self.sid))
        self.assertEqual(tasks[0]["pista"], "B")
        self.assertEqual([h["stare"] for h in tasks[0]["istoric"]], ["preluata", "nota", "→ B"])

    def test_predare_de_catre_owner_ia_fisele_responsabilului(self):
        core.add_task(self.c, self.sid, "A", "T7", "owner-ul o mută")
        core.reserve(self.c, self.sid, "A", ["lib/al_lui_a.py"])
        core.reserve(self.c, self.sid, "B", ["lib/al_lui_b.py"])
        core.run_end(self.c, core.run_start(self.c, self.sid, "A", "teste-a", "true"), 0, 1.0)
        core.run_end(self.c, core.run_start(self.c, self.sid, "B", "teste-b", "false"), 1, 1.0)
        r = core.handover(self.c, self.sid, "owner", "T7", "B")
        self.assertEqual(r["cache"]["fisiere_rezervate"], ["lib/al_lui_a.py"])
        self.assertEqual(r["cache"]["ultima_rulare"]["nume"], "teste-a")
        tasks, _ = core.derive(core.board_events(self.c, self.sid))
        self.assertEqual(tasks[0]["pista"], "B")

    def test_predare_de_catre_owner_nu_imprumuta_rularea_altcuiva(self):
        core.add_task(self.c, self.sid, "A", "T7", "fără nicio rulare a lui A")
        core.run_end(self.c, core.run_start(self.c, self.sid, "B", "teste-b", "true"), 0, 1.0)
        r = core.handover(self.c, self.sid, "owner", "T7", "B")
        self.assertIsNone(r["cache"]["ultima_rulare"])
        self.assertIsNone(r["schema"]["stare_teste"])

    def test_ack_structurat(self):
        m = core.post(self.c, self.sid, "A", "propun X")
        core.ack(self.c, self.sid, "B", m["n"], "de acord")
        with self.assertRaises(core.CanalError):
            core.ack(self.c, self.sid, "B", 99)
        acks = core.acks(self.c, self.sid)
        self.assertEqual((len(acks), acks[0]["mesaj"]), (1, m["n"]))

    def test_digest_si_datorii(self):
        core.add_task(self.c, self.sid, "A", "T8", "a lui A")
        core.post(self.c, self.sid, "B", "întrebare?", catre="A", tip="întrebare")
        d = core.digest(self.c, self.sid, "A")
        self.assertEqual([t["task"] for t in d["sarcini"]], ["T8"])
        self.assertEqual(len(d["intrebari"]), 1)
        self.assertEqual(len(d["nou"]), 1)
        # datorii: întrebare fără răspuns; o rezervare abia după vechime (o oră fără notă mai nouă)
        core.reserve(self.c, self.sid, "A", ["x.py"])
        self.assertEqual(len(core.dues(self.c, self.sid, "A")), 1)
        self.assertEqual(len(core.dues(self.c, self.sid, "A", rez_min=0)), 2)
        self.assertEqual(core.dues(self.c, self.sid, "B"), [])
        # după răspuns, întrebarea nu mai e datorie
        core.post(self.c, self.sid, "A", "răspuns", raspuns_la=d["intrebari"][0]["n"])
        self.assertEqual(core.dues(self.c, self.sid, "A"), [])
        self.assertEqual(len(core.dues(self.c, self.sid, "A", rez_min=0)), 1)

    def test_tablou_derivat(self):
        core.add_task(self.c, self.sid, "A", "T1", "Prima")
        with self.assertRaises(core.CanalError):
            core.add_task(self.c, self.sid, "A", "T1", "dublu")
        core.set_state(self.c, self.sid, "A", "T1", "in_lucru")
        core.set_state(self.c, self.sid, "A", "T1", "facut", "gata")
        core.add_review(self.c, self.sid, "B", "A", "ok", "bun", task="T1")
        tasks, reviews = core.derive(core.board_events(self.c, self.sid))
        self.assertEqual((tasks[0]["stare"], len(tasks[0]["istoric"]), len(reviews), tasks[0]["recenzii"]), ("facut", 3, 1, [4]))
        with self.assertRaises(core.CanalError):
            core.set_state(self.c, self.sid, "A", "NU", "facut")
        with self.assertRaises(core.CanalError):
            core.add_review(self.c, self.sid, "B", "A", "poate", "x")

    def test_rezervari_conflict_si_eliberare(self):
        core.reserve(self.c, self.sid, "A", ["a.kt", "b.kt"], "lot 1")
        with self.assertRaises(core.CanalError) as e:
            core.reserve(self.c, self.sid, "B", ["b.kt", "c.kt"])
        self.assertIn("b.kt (A)", str(e.exception))
        self.assertEqual([r["path"] for r in core.reservations(self.c, self.sid)], ["a.kt", "b.kt"])  # c.kt NU s-a rezervat parțial
        self.assertEqual(core.release(self.c, self.sid, "A"), 2)
        self.assertEqual(core.reserve(self.c, self.sid, "B", ["b.kt"]), 1)

    def test_import_din_formatul_vechi(self):
        cj, tj = os.path.join(TMP, "c.jsonl"), os.path.join(TMP, "t.jsonl")
        with open(cj, "w", encoding="utf-8") as f:
            f.write(json.dumps({"id": 1, "ts": "2026-01-01T10:00:00+02:00", "de": "X", "catre": "toți", "tip": "info", "raspuns_la": None, "text": "vechi"}) + "\n")
        with open(tj, "w", encoding="utf-8") as f:
            f.write(json.dumps({"id": 1, "ts": "2026-01-01T10:01:00+02:00", "de": "X", "tip": "sarcina", "task": "F1", "titlu": "T"}) + "\n")
        self.assertEqual(core.import_jsonl(self.c, self.sid, cj, tj), (1, 1))
        # idempotent și onest: a doua oară nu se importă nimic nou, deci (0, 0)
        self.assertEqual(core.import_jsonl(self.c, self.sid, cj, tj), (0, 0))
        self.assertEqual(len(core.messages(self.c, self.sid)), 1)

    def test_invitatia_contine_comenzi_reguli_si_trigger(self):
        t = inv.build(self.c, self.sid, "A-test", "recenzent", "http://127.0.0.1:8766/", completa=True)
        for s in ("A-test", "asteapta", "Regulile canalului", "scop de test", "CANAL_SESIUNE=" + self.sid, "run_in_background"):
            self.assertIn(s, t)


class Cli(unittest.TestCase):
    def run_cli(self, *args, inp=None, ok=True):
        env = dict(os.environ, CANAL_DATA=os.path.join(TMP, "cli"))
        for _k in ("ZCODE_SESSION_ID", "CLAUDE_SESSION_ID", "CLAUDE_CODE_SESSION_ID", "CANAL_DE"):
            env.pop(_k, None)
        # input="" implicit: cu input=None subprocesul moștenește stdin-ul testului, iar `canal hook`
        # (care citește payload-ul de pe stdin) atârnă până la timeout când stdin-ul e deschis
        r = subprocess.run([sys.executable, os.path.join(ROOT, "canal"), *args], input=inp or "", capture_output=True, text=True, env=env, timeout=60)
        if ok:
            self.assertEqual(r.returncode, 0, r.stderr + r.stdout)
        return r

    def test_flux_complet(self):
        self.run_cli("sesiune", "nou", "Flux", "--scop", "test")
        self.run_cli("intra", "--sesiune", "flux", "--de", "A", "--rol", "test")
        self.run_cli("intra", "--sesiune", "flux", "--de", "B")
        self.run_cli("post", "--sesiune", "flux", "--de", "A", "--text", "-", inp="text cu `backticks`, \"ghilimele\" și $VAR\n")
        out = self.run_cli("citeste", "--sesiune", "flux", "--ultimele", "5").stdout
        self.assertIn("`backticks`", out)
        self.assertIn("$VAR", self.run_cli("citeste", "--sesiune", "flux", "--ultimele", "5").stdout)
        self.assertEqual(self.run_cli("asteapta", "--sesiune", "flux", "--de", "A", "--timeout", "0.3", ok=False).returncode, 3)
        # fără participant înregistrat, post refuză (fără fantome)
        self.assertIn("eroare", self.run_cli("post", "--sesiune", "flux", "--de", "fantoma", "--text", "x", ok=False).stderr)
        self.assertIn("eroare", self.run_cli("post", "--sesiune", "nu-exista", "--de", "A", "--text", "x", ok=False).stderr)
        self.run_cli("tablou", "sarcina", "--sesiune", "flux", "--de", "A", "--task", "T1", "--titlu", "x")
        self.assertIn("[preluata", self.run_cli("tablou", "lista", "--sesiune", "flux").stdout)
        self.assertIn("poarta", self.run_cli("serial", "g", "--", "true").stderr)
        self.assertEqual(self.run_cli("serial", "g", "--", "false", ok=False).returncode, 1)
        # cursorul persistent: după mark_read prin citeste --de, asteapta nu mai vede nimic vechi
        self.run_cli("citeste", "--sesiune", "flux", "--de", "B", "--ultimele", "5")
        out2 = self.run_cli("asteapta", "--sesiune", "flux", "--de", "B", "--timeout", "0.3", ok=False).stdout
        self.assertIn("niciun mesaj nou", out2)
        # B scrie; A primește pe loc prin hook (mesaj compact + cursor avansat)
        self.run_cli("post", "--sesiune", "flux", "--de", "B", "--text", "trigger A")
        h = self.run_cli("hook", "--sesiune", "flux", "--de", "A").stdout
        self.assertIn("trigger A", h)
        self.assertEqual(self.run_cli("hook", "--sesiune", "flux", "--de", "A").stdout, "")  # tăcere după livrare
        # prinde / verifica / raport
        self.run_cli("tablou", "sarcina", "--sesiune", "flux", "--de", "B", "--task", "TB", "--titlu", "a lui B")
        out3 = self.run_cli("prinde", "--sesiune", "flux", "--de", "B").stdout
        self.assertIn("sarcinile tale", out3)
        self.assertIn("TB", out3)
        self.run_cli("tablou", "sarcina", "--sesiune", "flux", "--de", "A", "--task", "T2", "--titlu", "t2")
        self.run_cli("post", "--sesiune", "flux", "--de", "B", "--catre", "A", "--tip", "intrebare", "--text", "ajutor?")
        self.assertIn("întrebare", self.run_cli("verifica", "--sesiune", "flux", "--de", "A", ok=False).stdout)
        self.assertEqual(self.run_cli("verifica", "--sesiune", "flux", "--de", "B").stdout.strip(), "fără datorii de protocol")
        # «facut» fără dovada e refuzat; cu dovada merge
        self.assertIn("dovada", self.run_cli("tablou", "stare", "--sesiune", "flux", "--de", "A", "--task", "T2",
                                             "--stare", "facut", ok=False).stderr)
        # poarta W3: ultima rulare proprie trebuie să fie verde — închidem seria `g` cu una care iese 0
        self.run_cli("serial", "g", "--", "true")
        self.run_cli("tablou", "stare", "--sesiune", "flux", "--de", "A", "--task", "T2", "--stare", "facut",
                     "--text", "teste trecute")
        rep = self.run_cli("raport", "--sesiune", "flux", "--de", "A").stdout
        self.assertIn("T2", rep)
        self.assertIn("teste trecute", rep)
        # ack structurat
        self.run_cli("ack", "--sesiune", "flux", "--de", "B", "--mesaj", "1")
        self.assertIn("ok ack", self.run_cli("ack", "--sesiune", "flux", "--de", "B", "--mesaj", "1").stdout)
        # serial se jurnalizează în bază
        self.run_cli("serial", "--sesiune", "flux", "--de", "B", "ok", "--", "true")
        import sqlite3
        db = sqlite3.connect(os.path.join(TMP, "cli", "canal.db"))
        n_runs = db.execute("SELECT COUNT(*) FROM runs WHERE de='B'").fetchone()[0]
        db.close()
        self.assertGreaterEqual(n_runs, 1)


class Server(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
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

    def call(self, path, body=None, host=None, origin=None):
        h = {"Content-Type": "application/json"}
        if host:
            h["Host"] = host
        if origin:
            h["Origin"] = origin
        req = urllib.request.Request(f"http://127.0.0.1:{self.port}{path}", data=json.dumps(body).encode() if body is not None else None, headers=h)
        try:
            with urllib.request.urlopen(req, timeout=10) as r:
                return r.status, json.loads(r.read().decode()) if r.headers["Content-Type"].startswith("application/json") else r.read()
        except urllib.error.HTTPError as e:
            with e:
                return e.code, json.loads(e.read().decode())

    def test_api(self):
        st, r = self.call("/api/session", {"nume": "Web", "scop": "s"})
        sid = r["id"]
        self.assertEqual(self.call("/api/post", {"s": sid, "de": "owner", "text": "bună"})[0], 200)
        st, r = self.call(f"/api/state?s={sid}&c=0&b=0&r=-1&t=0")
        self.assertEqual((st, len(r["messages"]), r["counts"]["c"]), (200, 1, 1))
        self.assertEqual(self.call("/api/board", {"s": sid, "tip": "sarcina", "de": "owner", "task": "W1", "titlu": "t"})[0], 200)
        self.assertEqual(self.call("/api/post", {"s": sid, "de": "owner", "text": ""})[0], 400)
        st, r = self.call(f"/api/invitatie?s={sid}&handle=Z")
        self.assertIn("Z", r["text"])
        # /api/rezervare (rezerva + elibereaza forțat de owner)
        self.assertEqual(self.call("/api/rezervare", {"s": sid, "actiune": "rezerva", "de": "owner", "cai": ["a.py"], "scop": "fix"})[0], 200)
        st, rz = self.call("/api/rezervare", {"s": sid, "actiune": "elibereaza", "de": "owner", "cai": ["a.py"]})
        self.assertEqual((st, rz["eliberate"]), (200, 1))
        # /api/state cu v= (version) detectează schimbări chiar fără mesaje noi
        st, s0 = self.call(f"/api/state?s={sid}&c=1&b=1&r=0&t=0")
        v0 = s0["version"]
        self.call("/api/board", {"s": sid, "tip": "ack", "de": "owner", "mesaj": 1})
        st, s1 = self.call(f"/api/state?s={sid}&c=1&b=1&r=0&v={v0}&t=0")
        self.assertTrue(s1["changed"])
        self.assertEqual(len(s1["acks"]), 1)
        st, page = self.call("/")
        self.assertEqual(st, 200)
        self.assertIn(b"desktop", page)

    def test_join_api_primeste_capabilitati(self):
        st, r = self.call("/api/session", {"nume": "Caps", "scop": "s"})
        sid = r["id"]
        st, r = self.call("/api/join", {"s": sid, "handle": "consilier-web",
                                         "role": "Consilier extern din browser (fără acces la fișiere)",
                                         "capabilitati": {"depune": False, "fisiere": False, "shell": False}})
        self.assertEqual((st, r["handle"]), (200, "consilier-web"))
        st, s_now = self.call(f"/api/state?s={sid}&c=0&b=0&r=-1&t=0")
        self.assertEqual(st, 200)
        p = next(x for x in s_now["participants"] if x["handle"] == "consilier-web")
        caps = json.loads(p["capabilitati"] or "{}")
        self.assertEqual((caps["depune"], caps["fisiere"], caps["shell"]), (False, False, False))
        # capabilități invalide: refuz explicit, nu ignorare tăcută
        st2, _r2 = self.call("/api/join", {"s": sid, "handle": "rau", "capabilitati": {"zboara": True}})
        self.assertEqual(st2, 400)

    def test_command_center_apis_si_sse(self):
        st, r = self.call("/api/session", {"nume": "CC", "scop": "scop inițial"})
        sid = r["id"]
        # /api/rules GET + /api/session/update + /api/freeze + /api/doc + /api/participant
        st, rl = self.call(f"/api/rules?s={sid}")
        self.assertEqual(st, 200)
        self.assertIn("Regulile", rl["rules"])
        self.assertEqual(self.call("/api/session/update", {"s": sid, "de": "owner", "goal": "scop nou", "phase": "verificare"})[0], 200)
        st, fz = self.call("/api/freeze", {"s": sid, "de": "owner", "reason": "test freeze"})
        self.assertEqual((st, fz["freeze"]), (200, "test freeze"))
        self.assertEqual(self.call("/api/freeze", {"s": sid, "de": "owner", "reason": ""})[1]["freeze"], "")
        st, dc = self.call("/api/doc", {"s": sid, "name": "plan.md", "text": "# Titlu\nbody", "announce": True, "de": "owner"})
        self.assertEqual((st, dc["name"]), (200, "plan.md"))
        self.assertEqual(self.call("/api/join", {"s": sid, "handle": "A", "role": "dev"})[0], 200)
        # rezervările sunt deschise participanților (gărzile de contract au dispus, 18 dec)
        self.assertEqual(self.call("/api/rezervare", {"s": sid, "actiune": "rezerva", "de": "A", "cai": ["x.py"]})[0], 200)
        self.assertEqual(self.call("/api/rezervare", {"s": sid, "actiune": "elibereaza", "de": "A", "cai": ["x.py"]})[0], 200)
        self.assertEqual(self.call("/api/participant", {"s": sid, "de": "owner", "handle": "A", "status": "eliminat"})[0], 200)
        st_s, s_now = self.call(f"/api/state?s={sid}&c=0&b=0&r=-1&t=0")
        self.assertEqual((st_s, s_now["session"]["goal"], s_now["session"]["phase"], s_now["reservations"]),
                         (200, "scop nou", "verificare", []))
        self.assertEqual([d["name"] for d in s_now["docs"]], ["plan.md"])
        # SSE stream /api/events emite imediat event: state
        req = urllib.request.Request(f"http://127.0.0.1:{self.port}/api/events?s={sid}&c=0&b=0&r=-1")
        with urllib.request.urlopen(req, timeout=5) as resp:
            self.assertIn("text/event-stream", resp.headers["Content-Type"])
            line1 = resp.readline().decode()
            line2 = resp.readline().decode()
            self.assertEqual(line1.strip(), "event: state")
            self.assertTrue(line2.startswith("data: "))
            ev = json.loads(line2[6:])
            self.assertEqual(ev["session"]["goal"], "scop nou")

    def test_hook_limit_si_mcp_sync(self):
        import canal_mcp as mcp
        c = core.connect()
        sid = core.new_session(c, "McpTest", "s")
        core.join(c, sid, "A")
        core.join(c, sid, "B")
        core.add_task(c, sid, "A", "T-old", "Veche")
        core.mark_read(c, sid, "A")
        core.set_state(c, sid, "A", "T-old", "in_lucru")
        for i in range(25):
            core.post(c, sid, "B", f"msg {i}")
        out1, tot1 = core.hook_data(c, sid, "A", limit=20)
        out2, tot2 = core.hook_data(c, sid, "A", limit=20)
        self.assertEqual((len(out1), tot1, len(out2), tot2), (20, 25, 5, 5))
        resp = mcp.handle({"jsonrpc": "2.0", "id": 1, "method": "tools/call",
                           "params": {"name": "canal_sync", "arguments": {"sesiune": sid, "handle": "A"}}})
        data = json.loads(resp["result"]["content"][0]["text"])
        self.assertEqual([t["task"] for t in data["sarcinile_mele"]], ["T-old"])
        self.assertEqual(data["sarcinile_mele"][0]["stare"], "in_lucru")
        c.close()

    def test_refuza_origin_strain_si_host_strain(self):
        self.assertEqual(self.call("/api/sessions", host="evil.example")[0], 403)
        self.assertEqual(self.call("/api/post", {"s": "x", "de": "a", "text": "b"}, origin="http://evil.example")[0], 403)


if __name__ == "__main__":
    unittest.main(verbosity=2)
