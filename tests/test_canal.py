import json
import os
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
os.environ["CANAL_DATA"] = TMP
import canal_core as core  # noqa: E402
import canal_invitatie as inv  # noqa: E402


class Core(unittest.TestCase):
    def setUp(self):
        self.c = core.connect(os.path.join(TMP, f"t{time.time_ns()}.db"))
        self.sid = core.new_session(self.c, "Test sesiune", "scop de test")

    def test_sesiune_are_owner_si_reguli_implicite(self):
        self.assertEqual([p["handle"] for p in core.participants(self.c, self.sid)], ["owner"])
        self.assertIn("Regulile canalului", core.get_session(self.c, self.sid)["rules"])

    def test_id_sesiune_unic(self):
        self.assertEqual(core.new_session(self.c, "Test sesiune"), "test-sesiune-2")

    def test_mesaje_numerotate_per_sesiune_si_raspuns_validat(self):
        s2 = core.new_session(self.c, "Alta")
        self.assertEqual(core.post(self.c, self.sid, "A", "salut")["n"], 1)
        self.assertEqual(core.post(self.c, s2, "A", "alt canal")["n"], 1)
        self.assertEqual(core.post(self.c, self.sid, "B", "re", raspuns_la=1)["n"], 2)
        with self.assertRaises(core.CanalError):
            core.post(self.c, self.sid, "B", "re", raspuns_la=99)

    def test_validari(self):
        for bad in ({"de": "a b", "text": "x"}, {"de": "A", "text": "  "}, {"de": "A", "text": "x", "tip": "nu"}):
            with self.assertRaises(core.CanalError):
                core.post(self.c, self.sid, **bad)

    def test_asteapta_ignora_mesajele_proprii_si_se_trezeste(self):
        core.post(self.c, self.sid, "A", "al meu")
        self.assertEqual(core.wait_new(self.c, self.sid, 0, me="A", timeout=0.2, poll=0.05), [])
        threading.Timer(0.3, lambda: core.post(core.connect(os.path.join(TMP, "x.db")), self.sid, "B", "x")).start()
        # alt fișier de bază => nu vede; verificăm trezirea pe aceeași bază în thread cu conexiune proprie
        path = self.c.execute("PRAGMA database_list").fetchone()[2]
        threading.Timer(0.3, lambda: core.post(core.connect(path), self.sid, "B", "salut de la B")).start()
        got = core.wait_new(self.c, self.sid, 1, me="A", timeout=5, poll=0.1)
        self.assertEqual([m["de"] for m in got], ["B"])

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
        open(cj, "w").write(json.dumps({"id": 1, "ts": "2026-01-01T10:00:00+02:00", "de": "X", "catre": "toți", "tip": "info", "raspuns_la": None, "text": "vechi"}) + "\n")
        open(tj, "w").write(json.dumps({"id": 1, "ts": "2026-01-01T10:01:00+02:00", "de": "X", "tip": "sarcina", "task": "F1", "titlu": "T"}) + "\n")
        self.assertEqual(core.import_jsonl(self.c, self.sid, cj, tj), (1, 1))
        self.assertEqual(core.import_jsonl(self.c, self.sid, cj, tj), (1, 1))  # idempotent: INSERT OR IGNORE
        self.assertEqual(len(core.messages(self.c, self.sid)), 1)

    def test_invitatia_contine_comenzi_reguli_si_trigger(self):
        t = inv.build(self.c, self.sid, "A-test", "recenzent", "http://127.0.0.1:8766/")
        for s in ("A-test", "asteapta", "Regulile canalului", "scop de test", "CANAL_SESIUNE=" + self.sid, "run_in_background"):
            self.assertIn(s, t)


class Cli(unittest.TestCase):
    def run_cli(self, *args, inp=None, ok=True):
        env = dict(os.environ, CANAL_DATA=os.path.join(TMP, "cli"))
        r = subprocess.run([sys.executable, os.path.join(ROOT, "canal"), *args], input=inp, capture_output=True, text=True, env=env, timeout=60)
        if ok:
            self.assertEqual(r.returncode, 0, r.stderr + r.stdout)
        return r

    def test_flux_complet(self):
        self.run_cli("sesiune", "nou", "Flux", "--scop", "test")
        self.run_cli("post", "--sesiune", "flux", "--de", "A", "--text", "-", inp="text cu `backticks`, \"ghilimele\" și $VAR\n")
        out = self.run_cli("citeste", "--sesiune", "flux", "--ultimele", "5").stdout
        self.assertIn("`backticks`", out)
        self.assertIn("$VAR", out)
        self.assertEqual(self.run_cli("asteapta", "--sesiune", "flux", "--de", "A", "--timeout", "0.3", ok=False).returncode, 3)
        self.assertIn("eroare", self.run_cli("post", "--sesiune", "nu-exista", "--de", "A", "--text", "x", ok=False).stderr)
        self.run_cli("tablou", "sarcina", "--sesiune", "flux", "--de", "A", "--task", "T1", "--titlu", "x")
        self.assertIn("[preluata", self.run_cli("tablou", "lista", "--sesiune", "flux").stdout)
        self.assertIn("poarta", self.run_cli("serial", "g", "--", "true").stderr)
        self.assertEqual(self.run_cli("serial", "g", "--", "false", ok=False).returncode, 1)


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
        st, page = self.call("/")
        self.assertEqual(st, 200)
        self.assertIn(b"Canal agen", page)

    def test_refuza_origin_strain_si_host_strain(self):
        self.assertEqual(self.call("/api/sessions", host="evil.example")[0], 403)
        self.assertEqual(self.call("/api/post", {"s": "x", "de": "a", "text": "b"}, origin="http://evil.example")[0], 403)


if __name__ == "__main__":
    unittest.main(verbosity=2)
