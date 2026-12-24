"""Asistentul local, a doua rundă: model/context (A), gândire (B), unelte de citire în siguranță (C),
bucla multi-pas (D) și rezumatul la cerere (E). Ollama e fals, scriptat."""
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
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from unittest import mock

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "lib"))
TMP = tempfile.mkdtemp(prefix="canal-asist-")
atexit.register(shutil.rmtree, TMP, True)
os.environ["CANAL_DATA"] = TMP
import canal_core as core  # noqa: E402
import canal_acp as acp  # noqa: E402
import canal_api as api  # noqa: E402
import canal_next  # noqa: E402
import canal_ollama as o  # noqa: E402
import canal_rezumat as rezumat  # noqa: E402
import canal_unelte_local as unelte  # noqa: E402

CERERI, SCRIPT = [], []


class Fals(BaseHTTPRequestHandler):
    """/api/tags: două modele. /api/chat: următorul răspuns din SCRIPT (listă de linii sau codul HTTP)."""
    def log_message(self, *a):
        pass

    def _raspunde(self, linii, cod=200):
        self.send_response(cod)
        self.end_headers()
        self.wfile.write("".join(json.dumps(x) + "\n" for x in linii).encode())

    def do_GET(self):
        self._raspunde([{"models": [{"name": "mare:9b", "size": 9e9}, {"name": "mic:4b", "size": 3e9},
                                    {"name": "x/qwen3-14b:latest", "size": 8e9}]}])

    def do_POST(self):
        d = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        CERERI.append((self.path, d))
        if self.path != "/api/chat":
            return self._raspunde([{}])
        r = SCRIPT.pop(0) if SCRIPT else [{"message": {"content": "Salut"}}, {"done": True}]
        if isinstance(r, int):
            return self._raspunde([{"error": "refuz"}], r)
        self._raspunde(r)


def pas(content="", gandire="", apeluri=(), prompt=5, ev=5):
    mesaj = {"content": content, "thinking": gandire,
             "tool_calls": [{"function": {"name": n, "arguments": a}} for n, a in apeluri]}
    return [{"message": mesaj}, {"done": True, "prompt_eval_count": prompt, "eval_count": ev}]


class FalsMixin:
    def porneste_fals(self):
        self.server = ThreadingHTTPServer(("127.0.0.1", 0), Fals)
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        self.addCleanup(self.server.server_close)
        self.addCleanup(self.server.shutdown)
        CERERI.clear()
        SCRIPT.clear()
        p = mock.patch.object(o, "URL", f"http://127.0.0.1:{self.server.server_port}")
        p.start()
        self.addCleanup(p.stop)

    def client(self, **env_extra):
        env = {k: v for k, v in os.environ.items() if not k.startswith("CANAL_OLLAMA")}
        env.update(CANAL_OLLAMA_URL=f"http://127.0.0.1:{self.server.server_port}", **env_extra)
        bucati = []
        cl = acp.AcpClient(acp.preset_command("ollama"), ROOT, env=env, timeout=20,
                           on_update=lambda p: bucati.append(p["update"]))
        cl.start()
        self.addCleanup(cl.close)
        cl.initialize()
        cl.new_session([], cwd=ROOT)
        return cl, bucati


class ModelSiContext(FalsMixin, unittest.TestCase):  # A
    def test_model_din_env_doar_daca_e_instalat(self):
        nume = ["mic:4b", "mare:9b", "x/qwen3-14b:latest"]
        with mock.patch.dict(os.environ, {"CANAL_OLLAMA_MODEL": "mare:9b"}):
            self.assertEqual(o.alege_implicit(nume), "mare:9b")
        with mock.patch.dict(os.environ, {"CANAL_OLLAMA_MODEL": "x/qwen3-14b"}):  # fără :latest
            self.assertEqual(o.alege_implicit(nume), "x/qwen3-14b:latest")
        with mock.patch.dict(os.environ, {"CANAL_OLLAMA_MODEL": "nu-exista:1b"}):
            self.assertEqual(o.alege_implicit(nume), "mic:4b")
        with mock.patch.dict(os.environ, {"CANAL_OLLAMA_MODEL": ""}):
            self.assertEqual(o.alege_implicit(["gemma4:e4b", "mic:4b"]), "gemma4:e4b")  # implicitul generic
        self.assertEqual(o.PREFERAT, "gemma4:e4b")

    def test_session_new_ia_modelul_din_env(self):
        self.porneste_fals()
        cl, _ = self.client(CANAL_OLLAMA_MODEL="mare:9b")
        self.assertEqual(next(x for x in cl.config_options if x["id"] == "model")["currentValue"], "mare:9b")

    def test_contextul_implicit_si_cu_gandire(self):
        with mock.patch.dict(os.environ, {}, clear=False):
            os.environ.pop("CANAL_OLLAMA_CONTEXT", None)
            with mock.patch.object(o, "CONTEXT", 16384):
                self.assertEqual(o.context(False), 16384)
                self.assertEqual(o.context(True), 32768)
            self.assertEqual(o.CONTEXT_IMPLICIT, 16384)
        with mock.patch.dict(os.environ, {"CANAL_OLLAMA_CONTEXT": "4096"}), mock.patch.object(o, "CONTEXT", 4096):
            self.assertEqual(o.context(True), 4096)  # alegerea owner-ului câștigă

    def test_usage_update_raporteaza_contextul_real(self):
        self.porneste_fals()
        cl, _ = self.client()
        cl.prompt("salut")
        self.assertEqual(cl.usage["size"], 16384)
        self.assertEqual(CERERI[-1][1]["options"]["num_ctx"], 16384)
        cl.set_config_option("gandire", "pornita")
        cl.prompt("salut")
        self.assertEqual(cl.usage["size"], 32768)
        self.assertEqual(CERERI[-1][1]["options"]["num_ctx"], 32768)

    def test_schimbarea_modelului_descarca_pe_cel_vechi(self):
        self.porneste_fals()
        cl, _ = self.client()
        cl.set_config_option("model", "mare:9b")
        self.assertIn(("/api/generate", {"model": "mic:4b", "keep_alive": 0}), CERERI)


class Gandire(FalsMixin, unittest.TestCase):  # B
    def test_optiunea_gandire_e_anuntata_si_ramane_oprita_implicit(self):
        self.porneste_fals()
        cl, _ = self.client()
        opt = next(x for x in cl.config_options if x["id"] == "gandire")
        self.assertEqual((opt["category"], opt["currentValue"]), ("thought_level", "oprita"))
        self.assertEqual([v["value"] for v in opt["options"]], ["oprita", "pornita"])
        cl.prompt("salut")
        self.assertIs(CERERI[-1][1]["think"], False)

    def test_pornita_trimite_think_si_gandirea_nu_ajunge_in_chat(self):
        self.porneste_fals()
        cl, bucati = self.client()
        cl.set_config_option("gandire", "pornita")
        self.assertEqual(next(x for x in cl.config_options if x["id"] == "gandire")["currentValue"], "pornita")
        SCRIPT.append(pas(gandire="mă gândesc") + [])
        SCRIPT[-1][0:1] = [{"message": {"thinking": "mă gândesc"}}, {"message": {"content": "Răspuns."}}]
        cl.prompt("salut")
        self.assertIs(CERERI[-1][1]["think"], True)
        gand = "".join(b["content"]["text"] for b in bucati if b["sessionUpdate"] == "agent_thought_chunk")
        chat = "".join(b["content"]["text"] for b in bucati if b["sessionUpdate"] == "agent_message_chunk")
        self.assertEqual((gand, chat), ("mă gândesc", "Răspuns."))

    def test_valoare_necunoscuta_e_respinsa(self):
        self.porneste_fals()
        cl, _ = self.client()
        with self.assertRaises(acp.AcpError):
            cl.set_config_option("gandire", "poate")

    def test_modelul_care_refuza_think_cade_pe_fallback(self):
        self.porneste_fals()
        cl, bucati = self.client()
        cl.set_config_option("gandire", "pornita")
        SCRIPT.append(400)
        SCRIPT.append([{"message": {"content": "Fără gândire."}}, {"done": True}])
        cl.prompt("salut")
        chat_cereri = [d for p, d in CERERI if p == "/api/chat"]
        self.assertIn("think", chat_cereri[-2])
        self.assertNotIn("think", chat_cereri[-1])
        self.assertIn("Fără gândire.", "".join(b["content"]["text"] for b in bucati
                                               if b["sessionUpdate"] == "agent_message_chunk"))

    def test_fara_continut_gandirea_nu_devine_raspuns(self):
        self.porneste_fals()
        a, trimise = self.adaptor_local()
        a.gandire = True
        SCRIPT.append([{"message": {"thinking": "doar gânduri"}}, {"done": True}])
        a.genereaza("s", "x", self.canal)
        self.assertEqual([t for t in trimise if t.get("sessionUpdate") == "agent_message_chunk"], [])
        self.assertTrue([t for t in trimise if t.get("sessionUpdate") == "agent_thought_chunk"])

    def test_alegerea_supravietuieste_repornirii(self):
        c = core.connect()
        self.addCleanup(c.close)
        sid = core.new_session(c, "g", "scop", sid="gandire-test")
        acp.start_agent(c, sid, "owner", "local", preset="ollama", spawn=False)
        sup = acp.Supervisor(sid, "local")
        self.addCleanup(sup._close_thread_db)
        sup.client = mock.Mock(config_options=[
            {"id": "model", "category": "model", "type": "select", "options": []},
            {"id": "gandire", "category": "thought_level", "type": "select", "options": []}])
        sup._pastreaza_config_dorita("gandire", "pornita")
        sup._pastreaza_config_dorita("model", "mare:9b")
        dorita = json.loads(c.execute("SELECT config_dorita_json FROM acp_agents WHERE session=?",
                                      (sid,)).fetchone()[0])
        self.assertEqual(dorita["config"]["gandire"], "pornita")
        self.assertEqual(dorita["model"], "mare:9b")

    # adaptor în același proces, cu canalul real și Ollama fals
    def adaptor_local(self, project_dir=""):
        c = core.connect()
        self.addCleanup(c.close)
        sid = core.new_session(c, "al", "scop", sid=f"al-{self._testMethodName[:40]}", project_dir=project_dir)
        acp.start_agent(c, sid, "owner", "local", preset="ollama", spawn=False)
        a = o.Adaptor()
        a.model = "mic:4b"
        a.aproba = lambda *_: True
        trimise = []
        a.trimite = lambda ob: trimise.append((ob.get("params") or {}).get("update") or ob)
        self.canal = {"sid": sid, "handle": "local", "nivel": "tot", "cerere": "x", "data": core.DATA,
                      "db": acp._db_path(c), "text_liber": False}
        self.sid = sid
        return a, trimise


def _arbore(radacina):
    """Un proiect mic, cu capcane: secrete, directoare ocolite, binare, symlink-uri."""
    def scrie(cale, text, mod="w"):
        p = os.path.join(radacina, cale)
        os.makedirs(os.path.dirname(p), exist_ok=True)
        with open(p, mod) as f:
            f.write(text)
    scrie("a.txt", "".join(f"linia {i}\n" for i in range(1, 301)))
    scrie("src/ok.py", "def potrivire():\n    return 'ac_cautat'\n")
    scrie(".env", "TOKEN=SUPERSECRET123\nac_cautat=1\n")
    scrie(".env.local", "X=SUPERSECRET123\n")
    scrie("chei/server.pem", "SUPERSECRET123\n")
    scrie("chei/server.key", "SUPERSECRET123\n")
    scrie("id_rsa", "SUPERSECRET123\n")
    scrie("id_rsa.pub", "SUPERSECRET123\n")
    scrie("cert.p12", "SUPERSECRET123\n")
    scrie(".netrc", "SUPERSECRET123\n")
    scrie("credentials.json", "SUPERSECRET123\n")
    scrie("secrets.yml", "SUPERSECRET123\n")
    scrie("secrets/x.txt", "SUPERSECRET123\n")
    scrie("node_modules/p/i.js", "SUPERSECRET123 ac_cautat\n")
    scrie("target/d.txt", "SUPERSECRET123 ac_cautat\n")
    scrie("bin.dat", b"ac_cautat\0\1\2".decode("latin1"), "w")
    with open(os.path.join(radacina, "bin.dat"), "wb") as f:
        f.write(b"ac_cautat\0\1\2")
    return radacina


class CitireInSiguranta(unittest.TestCase):  # C
    def setUp(self):
        self.dir = tempfile.mkdtemp(prefix="proiect-")
        self.afara = tempfile.mkdtemp(prefix="afara-")
        self.addCleanup(shutil.rmtree, self.dir, True)
        self.addCleanup(shutil.rmtree, self.afara, True)
        _arbore(self.dir)
        with open(os.path.join(self.afara, "scump.txt"), "w") as f:
            f.write("SUPERSECRET123 din afara proiectului\n")
        os.symlink(os.path.join(self.afara, "scump.txt"), os.path.join(self.dir, "leg_afara"))
        os.symlink(os.path.join(self.dir, ".env"), os.path.join(self.dir, "leg_env"))
        os.symlink(self.afara, os.path.join(self.dir, "dir_afara"))
        self.c = core.connect()
        self.addCleanup(self.c.close)
        nume = f"c-{self._testMethodName[:40]}"
        self.sid = core.new_session(self.c, "c", "scop", sid=nume, project_dir=self.dir)
        self.fara = core.new_session(self.c, "f", "scop", sid=nume + "-f")

    def fa(self, nume, args, sid=None):
        return unelte.executa(self.c, sid or self.sid, "local", nume, args, None)

    def citeste(self, cale, **kw):
        try:
            return self.fa("citeste_fisier", {"cale": cale, **kw})
        except core.CanalError as e:
            return str(e)

    def test_schemele_au_cele_trei_unelte_de_citire_la_orice_nivel(self):
        for nivel in ("citire", "memorie", "tot"):
            nume = {u["function"]["name"] for u in unelte.schemele(self.c, self.sid, "local", nivel)}
            self.assertTrue({"citeste_fisier", "cauta_in_proiect", "diff_git"} <= nume, nivel)
        self.assertTrue({"citeste_fisier", "cauta_in_proiect", "diff_git", "cauta", "cine_ce_face"} <= unelte.CITIRE)
        self.assertFalse({"noteaza_in_memorie", "creeaza_sarcina", "schimba_sarcina",
                          "trimite_agentului"} & unelte.CITIRE)

    def test_citire_normala_cu_interval(self):
        r = self.citeste("src/ok.py")
        self.assertIn("def potrivire", r)
        r = self.citeste("a.txt", de_la_linia=10, linii=3)
        self.assertIn("linia 10\nlinia 11\nlinia 12", r)
        self.assertNotIn("linia 13", r)

    def test_plafon_de_200_linii_si_trunchierea_e_spusa(self):
        r = self.citeste("a.txt")
        self.assertIn("linia 200", r)
        self.assertNotIn("linia 201\n", r)
        self.assertIn("trunchiat", r)
        self.assertIn("de_la_linia=201", r)
        self.assertIn("linia 200", self.citeste("a.txt", linii=5000))  # cererea nu ridică plafonul
        self.assertNotIn("linia 201\n", self.citeste("a.txt", linii=5000))

    def test_plafon_de_20kb(self):
        with open(os.path.join(self.dir, "lung.txt"), "w") as f:
            f.write("".join("x" * 990 + "\n" for _ in range(100)))
        r = self.citeste("lung.txt")
        self.assertLessEqual(len(r.encode()), 21_500)
        self.assertIn("trunchiat", r)

    def test_nu_iese_din_radacina(self):
        for cale in ("../" + os.path.basename(self.afara) + "/scump.txt", "src/../../x", "/etc/passwd",
                     os.path.join(self.afara, "scump.txt"), "leg_afara", "dir_afara/scump.txt"):
            r = self.citeste(cale)
            self.assertNotIn("SUPERSECRET123", r, cale)
            self.assertNotIn("root:", r, cale)
            self.assertIn("Nu pot citi", r, cale)

    def test_cale_absoluta_in_radacina_e_ok(self):
        self.assertIn("def potrivire", self.citeste(os.path.join(self.dir, "src/ok.py")))

    def test_fisierele_excluse_nu_se_citesc_nici_prin_symlink(self):
        for cale in (".env", ".env.local", "chei/server.pem", "chei/server.key", "id_rsa", "id_rsa.pub", "cert.p12",
                     ".netrc", "credentials.json", "secrets.yml", "secrets/x.txt", "node_modules/p/i.js",
                     "target/d.txt", "leg_env", "bin.dat", "src/../.env"):
            r = self.citeste(cale)
            self.assertNotIn("SUPERSECRET123", r, cale)
            self.assertNotIn("ac_cautat", r, cale)
            self.assertIn("Nu pot citi", r, cale)

    def test_git_intern_nu_se_citeste_si_inexistentul_arata_la_fel(self):
        subprocess.run(["git", "-C", self.dir, "init", "-q"], check=True)
        self.assertEqual(self.citeste(".git/config").split("«")[0], self.citeste("nu_exista.txt").split("«")[0])
        self.assertNotIn("[core]", self.citeste(".git/config"))
        # existent-exclus și inexistent: același mesaj, ca să nu confirme secretele
        self.assertEqual(self.citeste(".env").replace(".env", "X"), self.citeste("nu_exista.txt").replace("nu_exista.txt", "X"))

    def test_fara_proiect_uneltele_o_spun_clar(self):
        for nume, args in (("citeste_fisier", {"cale": "a"}), ("cauta_in_proiect", {"text": "a"}), ("diff_git", {})):
            with self.assertRaisesRegex(core.CanalError, "nu are proiect"):
                self.fa(nume, args, sid=self.fara)

    def test_cautarea_e_plafonata_si_sare_peste_secrete(self):
        with open(os.path.join(self.dir, "multe.txt"), "w") as f:
            f.write("".join(f"cuvant_comun {i}\n" for i in range(100)))
        r = self.fa("cauta_in_proiect", {"text": "cuvant_comun"})
        self.assertEqual(sum(1 for x in r.splitlines() if x.startswith("multe.txt:")), 30)
        self.assertIn("primele 30", r)
        r = self.fa("cauta_in_proiect", {"text": "ac_cautat"})
        self.assertIn("src/ok.py:2", r)
        for interzis in (".env", "node_modules", "target", "bin.dat", "SUPERSECRET123", "leg_env", "leg_afara"):
            self.assertNotIn(interzis, r)
        self.assertIn("N-am găsit", self.fa("cauta_in_proiect", {"text": "SUPERSECRET123"}))

    def test_cautarea_cu_glob_si_text_literal(self):
        self.assertIn("src/ok.py", self.fa("cauta_in_proiect", {"text": "potrivire", "glob": "*.py"}))
        self.assertIn("N-am găsit", self.fa("cauta_in_proiect", {"text": "potrivire", "glob": "*.md"}))
        self.assertIn("N-am găsit", self.fa("cauta_in_proiect", {"text": ".*"}))  # nu e regex
        self.assertIn("N-am găsit", self.fa("cauta_in_proiect", {"text": "x; touch /tmp/pwn"}))
        self.assertFalse(os.path.exists("/tmp/pwn"))

    def git(self, *a):
        subprocess.run(["git", "-C", self.dir, "-c", "user.email=t@t", "-c", "user.name=t", *a],
                       check=True, capture_output=True)

    def test_diff_git_doar_citire_fara_secrete_si_cu_plafon(self):
        self.assertIn("nu e un depozit git", self.fa("diff_git", {}))
        self.git("init", "-q")
        self.git("add", "-f", ".")
        self.git("commit", "-qm", "init")
        self.assertIn("Nicio modificare", self.fa("diff_git", {}))
        with open(os.path.join(self.dir, "src/ok.py"), "a") as f:
            f.write("def nou(): pass\n")
        with open(os.path.join(self.dir, ".env"), "a") as f:
            f.write("MAI_SECRET=SUPERSECRET123\n")
        with open(os.path.join(self.dir, "bin.dat"), "ab") as f:
            f.write(b"\0\0\0nou")
        r = self.fa("diff_git", {})
        self.assertIn("+def nou(): pass", r)
        self.assertNotIn("SUPERSECRET123", r)
        self.assertNotIn(".env", r)
        self.assertNotIn("bin.dat", r)
        self.assertIn("def nou", self.fa("diff_git", {"cale": "src/ok.py"}))
        for cale in (".env", "../x", "/etc/passwd", "leg_env", ".git/config"):
            with self.assertRaises(core.CanalError):
                self.fa("diff_git", {"cale": cale})
        with open(os.path.join(self.dir, "a.txt"), "w") as f:
            f.write("".join(f"altceva {i}\n" + "y" * 80 + "\n" for i in range(1000)))
        r = self.fa("diff_git", {})
        self.assertLessEqual(len(r.encode()), 21_500)
        self.assertIn("trunchiat", r)
        self.git("status", "-s")
        # nu a scris nimic: indexul și commitul au rămas ca înainte
        self.assertEqual(subprocess.run(["git", "-C", self.dir, "diff", "--cached", "--name-only"],
                                        capture_output=True, text=True).stdout, "")

    def test_diff_git_nu_executa_driver_extern_din_config(self):
        self.git("init", "-q")
        self.git("add", ".")
        self.git("commit", "-qm", "init")
        marca = os.path.join(self.afara, "rulat")
        self.git("config", "diff.external", f"touch {marca}; true")
        with open(os.path.join(self.dir, "src/ok.py"), "a") as f:
            f.write("# modificat\n")
        self.assertIn("modificat", self.fa("diff_git", {}))
        self.assertFalse(os.path.exists(marca))


class BuclaMultiPas(FalsMixin, unittest.TestCase):  # D
    def setUp(self):
        self.porneste_fals()
        self.dir = tempfile.mkdtemp(prefix="proiect-")
        self.addCleanup(shutil.rmtree, self.dir, True)
        with open(os.path.join(self.dir, "f.txt"), "w") as f:
            f.write("continut de fisier\n")
        self.t = Gandire.adaptor_local  # refolosim fabrica de adaptor
        self.a, self.trimise = self.t(self, project_dir=self.dir)

    def chat(self):
        return "".join(t["content"]["text"] for t in self.trimise if t.get("sessionUpdate") == "agent_message_chunk")

    def test_citirile_se_inlantuie_iar_chatul_primeste_doar_raspunsul_final(self):
        SCRIPT[len(SCRIPT):] = [pas(apeluri=[("citeste_fisier", {"cale": "f.txt"})]),
                   pas(apeluri=[("cauta_in_proiect", {"text": "fisier"})]),
                   pas(apeluri=[("diff_git", {})]),
                   pas(content="Am citit totul.")]
        self.assertEqual(self.a.genereaza("s", "ce e în f.txt?", self.canal), "end_turn")
        self.assertEqual(self.chat(), "Am citit totul.")
        cereri = [d for p, d in CERERI if p == "/api/chat"]
        self.assertEqual(len(cereri), 4)
        ultima = cereri[-1]["messages"]
        roluri = [m["role"] for m in ultima]
        self.assertEqual(roluri[-6:], ["assistant", "tool", "assistant", "tool", "assistant", "tool"])
        self.assertIn("continut de fisier", ultima[-6 + 1]["content"])
        self.assertEqual(ultima[-6]["tool_calls"][0]["function"]["name"], "citeste_fisier")
        activitate = [t for t in self.trimise if t.get("sessionUpdate") in ("tool_call", "tool_call_update")]
        self.assertEqual([t["sessionUpdate"] for t in activitate], ["tool_call", "tool_call_update"] * 3)
        self.assertEqual(len({t["toolCallId"] for t in activitate}), 3)

    def test_limita_de_cinci_pasi_e_spusa_clar(self):
        SCRIPT[len(SCRIPT):] = [pas(apeluri=[("citeste_fisier", {"cale": "f.txt"})]) for _ in range(8)]
        self.a.genereaza("s", "x", self.canal)
        self.assertEqual(len([1 for p, _ in CERERI if p == "/api/chat"]), o.MAX_PASI + 1)
        self.assertIn("M-am oprit", self.chat())
        self.assertIn(f"{o.MAX_PASI} pași", self.chat())

    def test_plafonul_de_tokeni_opreste_bucla(self):
        SCRIPT[len(SCRIPT):] = [pas(apeluri=[("citeste_fisier", {"cale": "f.txt"})], prompt=30000, ev=0) for _ in range(5)]
        with mock.patch.object(o, "PLAFON_TOKENI", 50000):
            self.a.genereaza("s", "x", self.canal)
        self.assertIn("plafonul", self.chat())
        self.assertLess(len([1 for p, _ in CERERI if p == "/api/chat"]), o.MAX_PASI)

    def test_prima_scriere_opreste_bucla_si_trece_prin_aprobare(self):
        cerute = []
        self.canal["cerere"] = "ține minte: decizie nouă"
        self.a.aproba = lambda ses, titlu, date: cerute.append(titlu) or True
        SCRIPT[len(SCRIPT):] = [pas(apeluri=[("citeste_fisier", {"cale": "f.txt"})]),
                   pas(apeluri=[("noteaza_in_memorie", {"titlu": "t", "text": "decizie nouă"}),
                                ("creeaza_sarcina", {"titlu": "alta"})]),
                   pas(content="n-ar trebui cerut")]
        self.a.genereaza("s", "x", self.canal)
        self.assertEqual(len(cerute), 1)
        self.assertEqual(len([1 for p, _ in CERERI if p == "/api/chat"]), 2)  # al treilea n-a mai fost cerut
        self.assertIn("Notat în memoria proiectului", self.chat())
        self.assertIn("o singură acțiune", self.chat())

    def test_scrierea_refuzata_nu_scrie(self):
        self.a.aproba = lambda *_: False
        SCRIPT.append(pas(apeluri=[("noteaza_in_memorie", {"titlu": "t", "text": "nu"})]))
        self.a.genereaza("s", "x", self.canal)
        self.assertIn("Nu am notat", self.chat())

    def test_o_citire_fara_text_final_arata_ce_a_aflat(self):
        SCRIPT[len(SCRIPT):] = [pas(apeluri=[("citeste_fisier", {"cale": "f.txt"})]), pas(content="")]
        self.a.genereaza("s", "x", self.canal)
        self.assertIn("continut de fisier", self.chat())

    def test_unealta_necunoscuta_nu_e_executata(self):
        SCRIPT[len(SCRIPT):] = [pas(apeluri=[("sterge_tot", {})]), pas(content="ok")]
        self.a.genereaza("s", "x", self.canal)
        self.assertIn("Nu am unealta", self.chat())


class RezumatLaCerere(unittest.TestCase):  # E
    def setUp(self):
        self.c = core.connect()
        self.addCleanup(self.c.close)
        self.sid = core.new_session(self.c, "r", "scop", sid=f"r-{self._testMethodName[:40]}")
        acp.start_agent(self.c, self.sid, "owner", "local", preset="ollama", spawn=False)
        acp.start_agent(self.c, self.sid, "owner", "altul", preset="claude", spawn=False)
        self.c.execute("UPDATE acp_agents SET status='activ', pid=? WHERE session=?", (os.getpid(), self.sid))
        p = mock.patch.object(acp, "_pid_alive", lambda *a: True)
        p.start()
        self.addCleanup(p.stop)
        for i in range(30):
            core.post(self.c, self.sid, "owner" if i % 2 else "altul", f"mesaj numărul {i}")
        core.post(self.c, self.sid, "owner", "doar pentru local", catre="local", privat=True)

    def raspunde(self, text, intarziere=0.3):
        def lucru():
            c = core.connect()
            try:
                time.sleep(intarziere)
                cerere = next(m for m in core.messages(c, self.sid, pentru="owner")
                              if m["privat"] and "Fă un rezumat" in m["text"])
                self.cerere = cerere
                core.post(c, self.sid, "local", text, catre="owner", privat=True)
            finally:
                c.close()
        t = threading.Thread(target=lucru)
        t.start()
        self.addCleanup(t.join)

    def test_rezumatul_se_posteaza_marcat_catre_toti(self):
        self.raspunde("Decizii: nimic. Ce s-a făcut: #5 s-a discutat.")
        r = rezumat.rezuma_sesiunea(self.c, self.sid, "local", ultimele=20, asteapta=10)
        m = next(x for x in core.messages(self.c, self.sid) if x["n"] == r["n"])
        self.assertTrue(m["text"].startswith(f"📝 Rezumat automat (mesajele #{r['de_la']}–#{r['pana_la']})"))
        self.assertIn("Ce s-a făcut", m["text"])
        self.assertEqual((m["tip"], m["catre"], m["privat"], m["de"]), ("info", "toți", 0, "local"))
        self.assertEqual(r["mesaje"], 20)
        self.assertNotIn("doar pentru local", self.cerere["text"])  # doar mesaje publice
        self.assertIn("mesaj numărul 29", self.cerere["text"])
        self.assertNotIn("mesaj numărul 5\n", self.cerere["text"])  # doar ultimele 20 (de la 10 încoace)
        # nu a trezit pe nimeni: livrările către agenți nu cresc din rezumat
        self.assertEqual(self.c.execute("SELECT COUNT(*) FROM message_deliveries WHERE session=? AND message_n=?",
                                        (self.sid, r["n"])).fetchone()[0], 0)

    def test_doar_owner_si_doar_asistentul_local_pornit(self):
        with self.assertRaisesRegex(core.CanalError, "owner"):
            rezumat.rezuma_sesiunea(self.c, self.sid, "local", de="altul", asteapta=1)
        with self.assertRaisesRegex(core.CanalError, "nu e asistentul local"):
            rezumat.rezuma_sesiunea(self.c, self.sid, "altul", asteapta=1)
        with self.assertRaisesRegex(core.CanalError, "nu e asistentul local"):
            rezumat.rezuma_sesiunea(self.c, self.sid, "inexistent", asteapta=1)
        self.c.execute("UPDATE acp_agents SET status='oprit' WHERE session=? AND handle='local'", (self.sid,))
        with self.assertRaisesRegex(core.CanalError, "nu e pornit"):
            rezumat.rezuma_sesiunea(self.c, self.sid, "local", asteapta=1)

    def test_fara_raspuns_la_timp_e_eroare_clara(self):
        with self.assertRaisesRegex(core.CanalError, "nu a răspuns în"):
            rezumat.rezuma_sesiunea(self.c, self.sid, "local", asteapta=0.5)

    def test_limitele_lui_ultimele(self):
        self.assertEqual([rezumat._limita(x) for x in (1, 20, 200, 500, 9999, "abc", None)],
                         [20, 20, 200, 500, 500, 200, 200])

    def test_ruta_api_cere_owner_explicit(self):
        cale = f"/api/v1/sesiuni/{self.sid}/acp/agenti/local/rezuma"
        with self.assertRaises(core.CanalError):
            api.handle(self.c, "POST", cale, {}, {"ultimele": 20})
        with self.assertRaises(core.CanalError):
            api.handle(self.c, "POST", cale, {}, {"de": "altul"})
        self.raspunde("Rezumat scurt.")
        with mock.patch.object(rezumat, "ASTEAPTA_IMPLICIT", 10):
            cod, r = api.handle(self.c, "POST", cale, {}, {"de": "owner", "ultimele": 20})
        self.assertEqual(cod, 200)
        self.assertEqual(r["text"], "Rezumat scurt.")

    def test_cli_are_subcomanda(self):
        r = subprocess.run([sys.executable, os.path.join(ROOT, "canal"), "acp", "--help"],
                           capture_output=True, text=True, env=dict(os.environ, CANAL_DATA=TMP))
        self.assertIn("rezuma", r.stdout)
        self.assertIn("--ultimele", r.stdout)


class MemoriePrudenta(unittest.TestCase):  # G
    def setUp(self):
        self.c = core.connect()
        self.addCleanup(self.c.close)
        self.sid = core.new_session(self.c, "m", "scop", sid=f"m-{self._testMethodName[:40]}")
        acp.start_agent(self.c, self.sid, "owner", "local", preset="ollama", spawn=False)
        self.sup = acp.Supervisor(self.sid, "local")
        self.addCleanup(self.sup._close_thread_db)

    def unelte_oferite(self, text, catre="toți"):
        d = self.sup._drepturi_local({"de": "owner", "text": text, "catre": catre})
        return {u["function"]["name"] for u in unelte.schemele(
            self.c, self.sid, "local", d["nivel"], d["memorie"])}, d["nivel"]

    def test_rapoartele_de_stare_nu_ofera_memoria(self):
        for text in ("am testat funcția și a mers", "@local am testat funcția și a mers", "am testat doar o funcție",
                     "gata, funcționează", "mereu merge asta", "decid eu mai târziu", "nu mai e nevoie, doar vezi"):
            for catre in ("toți", "local"):
                nume, nivel = self.unelte_oferite(text, catre)
                self.assertNotIn("noteaza_in_memorie", nume, (text, catre))
                self.assertFalse(acp.cere_memorie(text), text)
            self.assertEqual(self.unelte_oferite("@local " + text, "local")[1] in ("tot", "citire"), True)

    def test_cererea_explicita_ofera_memoria(self):
        for text, catre in (("ține minte: de acum folosim X", "toți"), ("@local am decis că folosim Y", "local"),
                            ("reține că folosim Z", "local"), ("Regula e: fără push pe master", "toți"),
                            ("@local notează în memorie că folosim Q", "local"), ("notează că regula e A", "toți"),
                            ("de acum înainte testăm întâi", "toți")):
            nume, nivel = self.unelte_oferite(text, catre)
            self.assertIn("noteaza_in_memorie", nume, text)
        # direct: celelalte unelte rămân (nivel «tot»)
        nume, nivel = self.unelte_oferite("@local am decis că folosim Y", "local")
        self.assertEqual(nivel, "tot")
        self.assertIn("creeaza_sarcina", nume)
        self.assertNotIn("noteaza_in_memorie", self.unelte_oferite("@local pune pe tablou: x", "local")[0])
        self.assertIn("creeaza_sarcina", self.unelte_oferite("@local pune pe tablou: x", "local")[0])

    def test_descrierea_uneltei_spune_cand_nu(self):
        u = next(x for x in unelte.schemele(self.c, self.sid, "local", "memorie")
                 if x["function"]["name"] == "noteaza_in_memorie")
        self.assertIn("NU pentru rezultate de teste", u["function"]["description"])
        self.assertIn("memoria proiectului doar", o.SISTEM.replace("În memoria proiectului notezi doar", "memoria proiectului doar"))

    def test_executa_nu_scrie_fara_cerere_explicita(self):
        inainte = len(canal_next.list_memory(self.c, sid=self.sid))
        r = unelte.executa(self.c, self.sid, "local", "noteaza_in_memorie", {"titlu": "t", "text": "a mers"},
                           lambda *_: True, cerere="am testat funcția și a mers")
        self.assertIn("Nu am notat nimic: nu mi-ai cerut să rețin", r)
        self.assertEqual(len(canal_next.list_memory(self.c, sid=self.sid)), inainte)
        r = unelte.executa(self.c, self.sid, "local", "noteaza_in_memorie", {"titlu": "t", "text": "folosim X"},
                           lambda *_: True, cerere="ține minte: folosim X")
        self.assertIn("Notat", r)
        self.assertEqual(len(canal_next.list_memory(self.c, sid=self.sid)), inainte + 1)


if __name__ == "__main__":
    unittest.main()
