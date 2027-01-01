"""Asistentul local: adaptorul ACP pentru Ollama și regulile lui de trezire."""
import atexit
import json
import os
import shutil
import sys
import tempfile
import threading
import unittest
from unittest import mock
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "lib"))
TMP = tempfile.mkdtemp(prefix="canal-ollama-")
atexit.register(shutil.rmtree, TMP, True)
os.environ.pop("CANAL_DB", None)
os.environ["CANAL_DATA"] = TMP
import canal_core as core  # noqa: E402
import canal_acp as acp  # noqa: E402
import canal_next  # noqa: E402
import canal_unelte_local as unelte  # noqa: E402

CERERI = []


class Fals(BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def _raspunde(self, linii):
        self.send_response(200)
        self.end_headers()
        self.wfile.write("".join(json.dumps(x) + "\n" for x in linii).encode())

    def do_GET(self):
        self._raspunde([{"models": [{"name": "mare:9b", "size": 9e9}, {"name": "mic:4b", "size": 3e9}]}])

    def do_POST(self):
        d = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        CERERI.append((self.path, d))
        self._raspunde([{"message": {"content": "Salut"}}, {"message": {"content": " de aici."}},
                        {"done": True, "prompt_eval_count": 7, "eval_count": 3}])


class Adaptor(unittest.TestCase):
    def setUp(self):
        self.server = ThreadingHTTPServer(("127.0.0.1", 0), Fals)
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        self.addCleanup(self.server.server_close)
        self.addCleanup(self.server.shutdown)
        CERERI.clear()

    def test_modele_prompt_schimbare_si_eliberare(self):
        bucati = []
        env = dict(os.environ, CANAL_OLLAMA_URL=f"http://127.0.0.1:{self.server.server_port}")
        cl = acp.AcpClient(acp.preset_command("ollama"), ROOT, env=env, timeout=20,
                           on_update=lambda p: bucati.append(p["update"]))
        cl.start()
        self.addCleanup(cl.close)
        cl.initialize()
        cl.new_session([], cwd=ROOT)
        modele = acp.models_from_config(cl.config_options)
        self.assertEqual([m["id"] for m in modele], ["mic:4b", "mare:9b"])  # cel mic întâi
        self.assertEqual(cl.prompt("salut"), "end_turn")
        self.assertEqual("".join(b["content"]["text"] for b in bucati
                                 if b["sessionUpdate"] == "agent_message_chunk"), "Salut de aici.")
        self.assertEqual(cl.usage["used"], 10)
        cl.set_config_option("model", "mare:9b")
        self.assertIn(("/api/generate", {"model": "mic:4b", "keep_alive": 0}), CERERI)
        cl.prompt("/elibereaza")
        self.assertIn(("/api/generate", {"model": "mare:9b", "keep_alive": 0}), CERERI)

    def test_imagine_neprimita(self):
        bucati = []
        env = dict(os.environ, CANAL_OLLAMA_URL=f"http://127.0.0.1:{self.server.server_port}")
        cl = acp.AcpClient(acp.preset_command("ollama"), ROOT, env=env, timeout=20,
                           on_update=lambda p: bucati.append(p["update"]))
        cl.start()
        self.addCleanup(cl.close)
        cl.initialize()
        cl.new_session([], cwd=ROOT)
        rez = cl.request("session/prompt", {"sessionId": cl.session_id, "prompt": [
            {"type": "text", "text": "vezi captura"},
            {"type": "image", "mimeType": "image/png", "data": "AAAA"},
        ]}, timeout=20)
        self.assertEqual(rez["stopReason"], "end_turn")
        text_iesire = "".join(b["content"]["text"] for b in bucati
                              if b["sessionUpdate"] == "agent_message_chunk")
        self.assertIn("imagine neprimită", text_iesire.lower())
        cerere_chat = [d for path, d in CERERI if path == "/api/chat"][-1]
        continut_user = " ".join(m.get("content", "") for m in cerere_chat["messages"] if m.get("role") == "user")
        self.assertIn("imagine neprimită", continut_user.lower())


class ImplicitFaraEmbedding(unittest.TestCase):
    def test_implicitul_sare_peste_embedding(self):  # review #15
        import canal_ollama as o
        self.assertEqual(o.alege_implicit(["nomic-embed-text:latest", "mic:4b", "mare:9b"]), "mic:4b")
        self.assertEqual(o.alege_implicit(["nomic-embed-text:latest", "gemma4:e4b"]), "gemma4:e4b")
        self.assertEqual(o.alege_implicit(["bge-embed:1b"]), "bge-embed:1b")  # nu avem altceva
        self.assertEqual(o.alege_implicit([]), "")


class FaraUnealtaFaraPretentii(unittest.TestCase):
    def test_confirmarea_inventata_nu_trece(self):
        import canal_ollama as o
        self.assertTrue(o.PRETINDE.search("Decizie notată: ștergem tot."))
        self.assertTrue(o.PRETINDE.search("Am notat că nu facem push."))
        self.assertTrue(o.PRETINDE.search("Notat. Voi valida tot."))
        self.assertFalse(o.PRETINDE.search("Nu am trimis nimic."))
        self.assertFalse(o.PRETINDE.search("`git stash` pune deoparte modificările."))
        self.assertFalse(o.PRETINDE.search("Voi nota deciziile și voi face rezumate."))
        self.assertEqual(o.curata_raspuns("x</think>Salut"), "Salut")
        self.assertEqual(o.curata_raspuns("Text util.</think>[[tac]]"), "Text util.")
        self.assertEqual(o.curata_raspuns("<think>gând</think>\nRăspuns."), "Răspuns.")
        self.assertEqual(o.curata_tac_rezidual("Bună! [[tac]]"), "Bună!")
        self.assertEqual(o.curata_tac_rezidual("[[tac]]"), "[[tac]]")
        self.assertEqual(o.curata_tac_rezidual(" [[tac]]\n[[tac]] "), "[[tac]]\n[[tac]]")
        unelte_ = [{"function": {"name": "noteaza_in_memorie"}}]
        self.assertEqual(o.apel_scris('noteaza_in_memorie(titlu="a", text="b, c")', unelte_)["arguments"],
                         {"titlu": "a", "text": "b, c"})
        self.assertIsNone(o.apel_scris('cauta(cuvinte="x")', unelte_))


class Trezire(unittest.TestCase):
    def test_se_trezeste_doar_la_ce_e_al_lui(self):
        c = core.connect()
        self.addCleanup(c.close)
        sid = core.new_session(c, "s", "scop", sid="local-test")
        acp.start_agent(c, sid, "owner", "local", preset="ollama", spawn=False)
        core.join(c, sid, "alt")
        core.post(c, sid, "owner", "bună tuturor")
        core.post(c, sid, "owner", "@alt fă ceva")
        core.post(c, sid, "alt", "gata")
        core.post(c, sid, "owner", "@local cât e ceasul?")
        sup = acp.Supervisor(sid, "local")
        al_lui = lambda: [r["message_n"] for r in sup._pentru_local(sup._livrari_in_asteptare())]
        numere = {m["text"]: m["n"] for m in core.messages(c, sid)}
        self.assertEqual(al_lui(), [numere["@local cât e ceasul?"]])
        core.set_secretar(c, sid, "local")
        core.post(c, sid, "owner", "care e scopul?")
        core.post(c, sid, "alt", "mă apuc de teste")
        texte = [r["text"] for r in sup._pentru_local(sup._livrari_in_asteptare())]
        self.assertIn("care e scopul?", texte)
        self.assertNotIn("mă apuc de teste", texte)
        randuri = sup._livrari_in_asteptare()
        prompt, _ = sup._prompt_local(randuri)
        context = sup._context_local(randuri)
        self.assertIn("mă apuc de teste", context)  # contextul echipei stă separat, în system
        self.assertNotIn("mă apuc de teste", prompt)  # nu sufocă mesajul curent al owner-ului
        self.assertNotIn("[[tac]]", prompt)  # întrebare/conversație: fără comandă de tăcere
        sup._close_thread_db()

    def test_backlog_pornire_omite_difuzari_dar_pastreaza_directe(self):
        c = core.connect()
        self.addCleanup(c.close)
        sid = core.new_session(c, "bg", "scop", sid="backlog-local-test")
        acp.start_agent(c, sid, "owner", "local", preset="ollama", spawn=False)
        core.set_secretar(c, sid, "local")
        m_dif = core.post(c, sid, "owner", "anunț vechi pentru toți")["n"]
        m_dir = core.post(c, sid, "owner", "@local salut direct", catre="local")["n"]
        m_priv = core.post(c, sid, "owner", "privat pentru local", catre="local", privat=True)["n"]
        sup = acp.Supervisor(sid, "local")
        self.addCleanup(sup._close_thread_db)
        omise = sup._curata_backlog_pornire_local()
        self.assertEqual(omise, 1)
        stari = {r["message_n"]: r["status"] for r in c.execute(
            "SELECT message_n, status FROM message_deliveries WHERE session=? AND handle='local'", (sid,))}
        self.assertEqual(stari[m_dif], "livrat")
        self.assertEqual(stari[m_dir], "agent_oprit")
        self.assertEqual(stari[m_priv], "agent_oprit")

    def test_prompt_local_conversa_natural_si_secretar_fara_colegi(self):
        c = core.connect()
        self.addCleanup(c.close)
        sid = core.new_session(c, "pr", "scop", sid="prompt-local-test")
        acp.start_agent(c, sid, "owner", "local", preset="ollama", spawn=False)
        core.set_secretar(c, sid, "local")
        sup = acp.Supervisor(sid, "local")
        self.addCleanup(sup._close_thread_db)
        rand = lambda txt: [{"message_n": 999, "de": "owner", "catre": "toți", "tip": "info",
                             "text": txt, "privat": 0, "raspuns_la": None}]
        for txt in ("buna", "am inteles", "cred ca esti virusat :))))"):
            p, _ = sup._prompt_local(rand(txt))
            self.assertNotIn("[[tac]]", p, txt)
            self.assertEqual(p, txt)
        p_cod, _ = sup._prompt_local(rand("adaugă un buton roșu"))
        self.assertNotIn("[[tac]]", p_cod)
        self.assertIn("nu există colegi disponibili", p_cod)


class Conversatie(unittest.TestCase):
    def test_ture_de_chat_de_la_ultima_pornire_si_fara_mesajele_celorlalti(self):
        c = core.connect()
        self.addCleanup(c.close)
        sid = core.new_session(c, "conv", "scop", sid="conv-test")
        acp.start_agent(c, sid, "owner", "local", preset="ollama", spawn=False)
        core.join(c, sid, "alt")
        core.post(c, sid, "owner", "vechi")
        core.post(c, sid, "local", "răspuns stricat de demult")
        core.post(c, sid, "local", "🖥 Asistentul local `local` e gata.", sistem=True)
        core.post(c, sid, "owner", "vreau un buton roșu")
        core.post(c, sid, "local", "gând intern</think>Notat: roșu. [[tac]]")
        core.post(c, sid, "owner", "⚠️ anunț intern", sistem=True)
        core.post(c, sid, "alt", "x" * 3000)
        core.post(c, sid, "owner", "primul rând")
        core.post(c, sid, "owner", "al doilea rând")
        core.post(c, sid, "owner", "ce culoare?")
        sup = acp.Supervisor(sid, "local")
        self.addCleanup(sup._close_thread_db)
        randuri = sup._livrari_in_asteptare()
        ture = sup._conversatie_local([r for r in randuri if r["text"] == "ce culoare?"])
        self.assertEqual(ture, [{"rol": "user", "text": "vreau un buton roșu"},
                                {"rol": "assistant", "text": "Notat: roșu."},
                                {"rol": "user", "text": "primul rând\nal doilea rând"}])


class Unelte(unittest.TestCase):
    def setUp(self):
        self.c = core.connect()
        self.addCleanup(self.c.close)
        self.sid = core.new_session(self.c, "u", "scop", sid=f"u-{self._testMethodName[:40]}")
        for h in ("local", "claude", "codex"):
            acp.start_agent(self.c, self.sid, "owner", h, preset="ollama", spawn=False)
        self.c.execute("UPDATE acp_agents SET status='activ', pid=? WHERE session=?", (os.getpid(), self.sid))

    def fa(self, nume, args, da=True):
        return unelte.executa(self.c, self.sid, "local", nume, args, lambda *_: da)

    def test_memoria_cere_acord(self):
        args = {"titlu": "ramuri", "text": "doar pe master"}
        numar = lambda: len(canal_next.list_memory(self.c, sid=self.sid))
        inainte = numar()
        self.assertIn("Nu am notat", self.fa("noteaza_in_memorie", args, da=False))
        self.assertEqual(numar(), inainte)
        self.assertIn("Notat", self.fa("noteaza_in_memorie", args))
        self.assertEqual(numar(), inainte + 1)

    def test_trimiterea_trezeste_un_singur_agent(self):
        self.fa("trimite_agentului", {"agent": "codex", "mesaj": "verifică testele"})
        treziti = [r[0] for r in self.c.execute(
            "SELECT handle FROM message_deliveries WHERE session=?", (self.sid,))]
        self.assertEqual(treziti, ["codex"])

    def test_sarcina_si_starea_echipei(self):
        self.assertIn("local-1", self.fa("creeaza_sarcina", {"titlu": "repară panoul", "agent": "claude"}))
        self.assertIn("local-1", self.fa("cine_ce_face", {}))
        self.fa("schimba_sarcina", {"id": "local-1", "stare": "in_lucru"})
        self.assertIn("in_lucru", self.fa("cine_ce_face", {}))

    def test_trecere_in_facut_cere_aprobare(self):
        self.fa("creeaza_sarcina", {"titlu": "verifică build", "agent": "claude"})
        cereri = []
        r_refuz = unelte.executa(
            self.c, self.sid, "local", "schimba_sarcina",
            {"id": "local-1", "stare": "facut"},
            lambda titlu, date: (cereri.append((titlu, date)), False)[1],
        )
        self.assertEqual(len(cereri), 1)
        self.assertIn("Nu am marcat", r_refuz)
        tasks, _ = core.derive(core.board_events(self.c, self.sid))
        self.assertNotEqual(tasks[0]["stare"], "facut")
        r_ok = unelte.executa(
            self.c, self.sid, "local", "schimba_sarcina",
            {"id": "local-1", "stare": "facut"},
            lambda titlu, date: (cereri.append((titlu, date)), True)[1],
        )
        self.assertEqual(len(cereri), 2)
        self.assertIn("facut", r_ok)
        tasks, _ = core.derive(core.board_events(self.c, self.sid))
        self.assertEqual(tasks[0]["stare"], "facut")

    def test_sarcina_nu_primeste_un_agent_nenumit(self):
        r = unelte.executa(self.c, self.sid, "local", "creeaza_sarcina", {"titlu": "x", "agent": "codex"},
                           None, cerere="pune pe tablou: x")
        self.assertIn("(owner)", r)

    def test_doar_cererea_owner_ului_scrie(self):
        sup = acp.Supervisor(self.sid, "local")
        self.addCleanup(sup._close_thread_db)
        rand = lambda de, text, catre="toți": {"de": de, "text": text, "catre": catre}
        self.assertEqual(sup._drepturi_local(rand("claude", "@local notează"))["nivel"], "citire")
        self.assertEqual(sup._drepturi_local(rand("owner", "de acum încolo doar pe master"))["nivel"], "memorie")
        self.assertEqual(sup._drepturi_local(rand("owner", "cu ce mă poți ajuta?"))["nivel"], "citire")
        self.assertTrue(acp.e_intrebare("ce culoare am spus?"))
        self.assertTrue(acp.e_intrebare("Unde trebuie pus"))
        self.assertFalse(acp.e_intrebare("vreau să adaug un buton roșu"))
        self.assertTrue(acp.e_decizie("Reține: nu facem commit fără mine"))
        self.assertFalse(acp.e_decizie("Nu mai facem commit fără mine, doar test"))
        self.assertFalse(acp.e_decizie("cine să răspundă?"))
        self.assertEqual(sup._drepturi_local(rand("owner", "@local pune pe tablou"))["nivel"], "tot")
        nume = lambda nivel: {u["function"]["name"] for u in unelte.schemele(self.c, self.sid, "local", nivel)}
        self.assertEqual(nume("citire"), {
            "cine_ce_face", "cauta", "citeste_fisier", "cauta_in_proiect", "diff_git",
            "git_log", "citeste_document", "listeaza_memorie", "listeaza_planuri", "citeste_plan",
        })
        self.assertNotIn("trimite_agentului", nume("memorie"))


class UnelteSecretarNoi(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.mkdtemp(prefix="canal-sec-proj-")
        self.addCleanup(shutil.rmtree, self.dir, True)
        self.c = core.connect()
        self.addCleanup(self.c.close)
        self.sid = core.new_session(self.c, "sec", "scop",
                                    sid=f"sec-{self._testMethodName[:35]}", project_dir=self.dir)
        acp.start_agent(self.c, self.sid, "owner", "local", preset="ollama", spawn=False)
        acp.start_agent(self.c, self.sid, "owner", "dev1", preset="claude", model="sonnet-x",
                        rol="developer", spawn=False)
        self.c.execute("UPDATE acp_agents SET status='activ', pid=? WHERE session=?", (os.getpid(), self.sid))

    def fa(self, nume, args=None):
        return unelte.executa(self.c, self.sid, "local", nume, args or {}, lambda *_: True)

    def test_cine_ce_face_arata_model_real_rol_cota_si_facute(self):
        from unittest import mock
        core.add_task(self.c, self.sid, "dev1", "t-1", "Fix radio", pista="dev1")
        core.set_state(self.c, self.sid, "dev1", "t-1", "facut", text="ok")
        m_n = core.post(self.c, self.sid, "owner", "test")["n"]
        self.c.execute("INSERT OR REPLACE INTO message_deliveries(session,message_n,handle,status,motiv,ts,actualizat) "
                       "VALUES(?,?,?,'esuat','cota',?,?)", (self.sid, m_n, "dev1", core.now(), core.now()))
        with mock.patch.object(acp, "_pid_alive", lambda *a: True):
            r = self.fa("cine_ce_face")
        self.assertIn("model: sonnet-x", r)
        self.assertIn("fără cotă", r)
        self.assertIn("rol: developer", r)
        self.assertIn("t-1 (facut, dev1)", r)
        import canal_mcp as mcp
        part = mcp.tool_participanti(self.c, {"sesiune": self.sid, "handle": "local"})["participanti"]
        dev1 = next(x for x in part if x["handle"] == "dev1")
        self.assertTrue(dev1["fara_cota"])

    def test_cauta_in_proiect_exclude_build_si_avertizeaza_la_plafon(self):
        from unittest import mock
        os.makedirs(os.path.join(self.dir, "build"), exist_ok=True)
        os.makedirs(os.path.join(self.dir, ".gradle"), exist_ok=True)
        os.makedirs(os.path.join(self.dir, "src"), exist_ok=True)
        with open(os.path.join(self.dir, "build", "gen.kt"), "w") as f:
            f.write("tinta_cautata\n")
        with open(os.path.join(self.dir, ".gradle", "cache.txt"), "w") as f:
            f.write("tinta_cautata\n")
        with open(os.path.join(self.dir, "src", "real.kt"), "w") as f:
            f.write("tinta_cautata\n")
        r = self.fa("cauta_in_proiect", {"text": "tinta_cautata"})
        self.assertIn("src/real.kt:1", r)
        self.assertNotIn("build/", r)
        self.assertNotIn(".gradle/", r)
        with open(os.path.join(self.dir, "src", "alt.kt"), "w") as f:
            f.write("nimic\n")
        with mock.patch.object(unelte, "MAX_FISIERE_CAUTARE", 1):
            r_lim = self.fa("cauta_in_proiect", {"text": "inexistent_xyz"})
        self.assertIn("Căutare incompletă", r_lim)
        self.assertIn("glob", r_lim)

    def test_documente_memorie_planuri_si_git_log(self):
        import canal_plan
        import subprocess
        core.save_doc(self.c, self.sid, "raport.md", "linia 1\nlinia 2\n")
        self.assertIn("linia 2", self.fa("citeste_document", {"nume": "raport.md"}))
        with self.assertRaises(core.CanalError):
            self.fa("citeste_document", {"nume": "../secret.txt"})
        canal_next.add_memory(self.c, "decizie", "Push", "Nu facem push fără acord.", source_session=self.sid)
        self.assertIn("Nu facem push", self.fa("listeaza_memorie", {"cuvinte": "push"}))
        canal_plan.submit_plan(self.c, self.sid, "dev1", doc_name="plan-a.md",
                               title="Plan A", content="# Plan A\n- [P-1] Pas 1\n")
        self.assertIn("plan-a.md", self.fa("listeaza_planuri"))
        self.assertIn("Pas 1", self.fa("citeste_plan", {"doc": "plan-a.md"}))
        subprocess.run(["git", "-C", self.dir, "init", "-q"], check=True)
        with open(os.path.join(self.dir, "README.md"), "w") as f:
            f.write("salut\n")
        subprocess.run(["git", "-C", self.dir, "-c", "user.email=t@t", "-c", "user.name=t", "add", "."], check=True)
        subprocess.run(["git", "-C", self.dir, "-c", "user.email=t@t", "-c", "user.name=t", "commit", "-qm", "init test"], check=True)
        self.assertIn("init test", self.fa("git_log", {"linii": "5"}))
        # Regresie: noile unelte de citire trebuie permise și la nivelurile «citire» și «memorie»
        for nivel in ("citire", "memorie"):
            r_pl = unelte.executa(self.c, self.sid, "local", "listeaza_planuri", {}, lambda *_: False, nivel=nivel)
            self.assertIn("plan-a.md", r_pl, nivel)
            r_log = unelte.executa(self.c, self.sid, "local", "git_log", {"linii": "5"}, lambda *_: False, nivel=nivel)
            self.assertIn("init test", r_log, nivel)

    def test_trimite_agentului_pastreaza_motivul_delegarii(self):
        r = self.fa("trimite_agentului", {"agent": "dev1", "mesaj": "verifică fix-ul", "motiv": "a doua părere"})
        self.assertIn("dev1", r)
        ultim = core.messages(self.c, self.sid, last=1)[0]["text"]
        self.assertIn("(a doua părere)", ultim)
        self.assertNotIn("(cerut de owner)", ultim)

    def test_trimite_agentului_refuza_recenzia_catre_autor(self):
        core.add_task(self.c, self.sid, "dev1", "BOOT-3", "Fix radio", pista="dev1")
        # testul nu cere unealta instalată: verificarea din PATH e simulată (spawn=False, nu pornește nimic)
        with mock.patch.object(acp.shutil, "which", return_value="/usr/bin/true"):
            acp.start_agent(self.c, self.sid, "owner", "rev2", preset="zcode", model="glm-x", spawn=False)
        r = self.fa("trimite_agentului", {"agent": "dev1", "mesaj": "Recenzie încrucișată pe BOOT-3",
                                          "motiv": "delegare secretar"})
        self.assertIn("autorul sarcinii BOOT-3", r)
        self.assertIn("rev2", r)

    def test_adaptor_ollama_pune_context_in_system_si_curata_raspuns(self):
        import canal_ollama as o
        from unittest import mock
        a = o.Adaptor()
        a.model = "qwen3-coder:30b"
        trimise = []
        a.trimite = lambda ob: trimise.append((ob.get("params") or {}).get("update") or ob)
        canal = {"sid": self.sid, "handle": "local", "nivel": "citire", "cerere": "buna",
                 "secretar": True, "context": "Stare: implementare · echipa: ok",
                 "conversatie": [{"rol": "user", "text": "salut"},
                                 {"rol": "assistant", "text": "x</think>Bună [[tac]]"}],
                 "data": core.DATA, "db": acp._db_path(self.c), "text_liber": False}
        capturat = {}
        class FakeResp:
            def __init__(self):
                self._linii = [
                    json.dumps({"message": {"content": "răspuns</think>Salut! [[tac]]"}}).encode() + b"\n",
                    json.dumps({"done": True, "prompt_eval_count": 10, "eval_count": 4}).encode() + b"\n",
                ]
            def __enter__(self): return self
            def __exit__(self, *args): pass
            def __iter__(self): return iter(self._linii)
        def fake_http(cale, date=None, timeout=10):
            capturat["date"] = date
            return FakeResp()
        with mock.patch.object(o, "_http", fake_http):
            a.genereaza("s", "buna", canal)
        msgs = capturat["date"]["messages"]
        self.assertEqual(msgs[0]["role"], "system")
        self.assertIn("secretarul", msgs[0]["content"])
        self.assertIn("Stare: implementare", msgs[0]["content"])
        self.assertEqual(msgs[1], {"role": "user", "content": "salut"})
        self.assertEqual(msgs[2], {"role": "assistant", "content": "Bună"})
        self.assertEqual(msgs[3], {"role": "user", "content": "buna"})
        iesire = "".join(u["content"]["text"] for u in trimise if u.get("sessionUpdate") == "agent_message_chunk")
        self.assertEqual(iesire, "Salut!")


if __name__ == "__main__":
    unittest.main()
