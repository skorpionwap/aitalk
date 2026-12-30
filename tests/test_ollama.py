"""Asistentul local: adaptorul ACP pentru Ollama și regulile lui de trezire."""
import atexit
import json
import os
import shutil
import sys
import tempfile
import threading
import unittest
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
        self.assertFalse(o.PRETINDE.search("`git stash` pune deoparte modificările."))
        self.assertFalse(o.PRETINDE.search("Voi nota deciziile și voi face rezumate."))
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
        prompt, _ = sup._prompt_local(sup._livrari_in_asteptare())
        self.assertIn("mă apuc de teste", prompt)  # o vede în istoric
        sup._close_thread_db()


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
        core.post(c, sid, "local", "Notat: roșu.")
        core.post(c, sid, "alt", "x" * 3000)
        core.post(c, sid, "owner", "ce culoare?")
        sup = acp.Supervisor(sid, "local")
        self.addCleanup(sup._close_thread_db)
        randuri = sup._livrari_in_asteptare()
        ture = sup._conversatie_local([r for r in randuri if r["text"] == "ce culoare?"])
        self.assertEqual(ture, [{"rol": "user", "text": "vreau un buton roșu"},
                                {"rol": "assistant", "text": "Notat: roșu."}])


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
        self.assertEqual(nume("citire"), {"cine_ce_face", "cauta", "citeste_fisier", "cauta_in_proiect", "diff_git"})
        self.assertNotIn("trimite_agentului", nume("memorie"))


if __name__ == "__main__":
    unittest.main()
