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
os.environ["CANAL_DATA"] = TMP
import canal_core as core  # noqa: E402
import canal_acp as acp  # noqa: E402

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


if __name__ == "__main__":
    unittest.main()
