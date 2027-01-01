"""Brainstormingul are fir propriu, separat de chat: cererile pe faze îi trezesc pe toți participanții,
oricum ar fi setați, iar răspunsurile lor rămân în fir. Agentul e fals (subproces ACP scriptat)."""
import os
import shutil
import sys
import tempfile
import time
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "lib"))
import canal_core as core  # noqa: E402
import canal_acp as acp  # noqa: E402
import canal_gandire as g  # noqa: E402

AGENT = r'''
import json, sys
def send(o): sys.stdout.write(json.dumps(o) + "\n"); sys.stdout.flush()
for line in sys.stdin:
    m = json.loads(line); meth, mid = m.get("method"), m.get("id")
    if meth == "initialize":
        send({"jsonrpc": "2.0", "id": mid, "result": {"protocolVersion": 1, "agentCapabilities": {}, "authMethods": []}})
    elif meth == "session/new":
        send({"jsonrpc": "2.0", "id": mid, "result": {"sessionId": "f"}})
    elif meth == "session/prompt":
        text = "".join(b.get("text", "") for b in m["params"]["prompt"])
        open(sys.argv[1], "a", encoding="utf-8").write(text + "\n=====\n")
        if "brainstormingului #" in text:
            send({"jsonrpc": "2.0", "method": "session/update", "params": {"sessionId": "f", "update": {
                "sessionUpdate": "agent_message_chunk", "content": {"type": "text", "text": "am o întrebare"}}}})
        send({"jsonrpc": "2.0", "id": mid, "result": {"stopReason": "end_turn"}})
    elif mid is not None and meth:
        send({"jsonrpc": "2.0", "id": mid, "error": {"code": -32601, "message": "nu"}})
'''


class Baza(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp(prefix="canal-bsfir-")
        self.addCleanup(shutil.rmtree, self.tmp, True)
        vechi_data, vechi_env = core.DATA, {k: os.environ.get(k) for k in ("CANAL_DATA", "CANAL_DB")}
        core.DATA = os.environ["CANAL_DATA"] = os.path.join(self.tmp, "data")
        os.environ["CANAL_DB"] = os.path.join(self.tmp, "data", "canal.db")
        os.makedirs(core.DATA)

        def refa():
            core.DATA = vechi_data
            for k, v in vechi_env.items():
                if v is None:
                    os.environ.pop(k, None)
                else:
                    os.environ[k] = v
        self.addCleanup(refa)
        self.c = core.connect(os.environ["CANAL_DB"])
        self.addCleanup(self.c.close)
        self.sid = core.new_session(self.c, "BS", "scop", project_dir=self.tmp)
        acp.ensure_schema(self.c)
        self.fake = os.path.join(self.tmp, "agent.py")
        with open(self.fake, "w", encoding="utf-8") as f:
            f.write(AGENT)

    def mesaje(self, fel):
        return self.c.execute("SELECT * FROM messages WHERE session=? AND bs_fel=? ORDER BY n", (self.sid, fel)).fetchall()


class Fir(Baza):
    def agenti(self, *handles):
        for h in handles:
            acp.start_agent(self.c, self.sid, "owner", h, comanda=[sys.executable, "-c", "pass"], spawn=False)

    def livrati(self, n):
        return sorted(r[0] for r in self.c.execute(
            "SELECT handle FROM message_deliveries WHERE session=? AND message_n=?", (self.sid, n)))

    def test_cererea_pe_faza_e_in_fir_si_raspunsul_ramane_in_fir(self):
        self.agenti("a", "b")
        bid = g.open_brainstorm(self.c, self.sid, "owner", "Tema")["id"]
        self.assertEqual([self.livrati(m["n"]) for m in self.mesaje("anunt")], [["a", "b"]])
        g.set_brainstorm_phase(self.c, bid, "owner", "generare")
        [cerere] = self.mesaje("cerere")
        self.assertIn("propune", cerere["text"])
        self.assertEqual(self.livrati(cerere["n"]), ["a", "b"])
        # propunerea sigilată se notează în fir și nu trezește pe nimeni
        g.submit_proposal(self.c, bid, "a", "ideea mea")
        self.assertEqual(self.livrati(self.mesaje("fir")[-1]["n"]), [])
        # un răspuns la o cerere rămâne în fir
        r = core.post(self.c, self.sid, "a", "o întrebare", raspuns_la=cerere["n"])
        self.assertEqual([m["n"] for m in self.mesaje("fir")][-1], r["n"])
        self.assertEqual([m["text"] for m in g.brainstorm_state(self.c, bid)["fir"]][-1], "o întrebare")

    def test_owner_scrie_in_fir_si_ii_trezeste_pe_toti(self):
        self.agenti("a", "b")
        bid = g.open_brainstorm(self.c, self.sid, "owner", "Tema")["id"]
        r = acp.post_in_canal(self.c, self.sid, "owner", "gândiți-vă la cost", bs=bid)
        self.assertEqual(self.livrati(r["n"]), ["a", "b"])
        r = acp.post_in_canal(self.c, self.sid, "a", "eu zic @b să înceapă", bs=bid)
        self.assertEqual(self.livrati(r["n"]), ["b"])

    def test_cine_lipseste_se_vede_pe_faza_si_e_chemat_din_nou(self):
        self.agenti("a", "b")
        bid = g.open_brainstorm(self.c, self.sid, "owner", "Tema")["id"]
        g.set_brainstorm_phase(self.c, bid, "owner", "generare")
        ideea = g.submit_proposal(self.c, bid, "a", "ideea a")
        self.assertEqual(g.depuneri(self.c, bid)["lipsesc"], ["b"])
        g.set_brainstorm_phase(self.c, bid, "owner", "cartografiere")
        g.set_brainstorm_phase(self.c, bid, "owner", "atac")
        self.assertEqual(g.depuneri(self.c, bid)["lipsesc"], ["a", "b"])
        g.add_counterargument(self.c, bid, "b", ideea, "costă mult")
        self.assertEqual(g.depuneri(self.c, bid)["lipsesc"], ["a"])
        self.assertEqual(g.recheama(self.c, bid, "owner")["chemati"], 1)
        self.assertEqual(self.livrati(self.mesaje("cerere")[-1]["n"]), ["a"])
        with self.assertRaises(core.CanalError):
            g.recheama(self.c, bid, "a")


class CapLaCap(Baza):
    def test_agentii_pe_chemat_si_dirijat_primesc_cererea_si_raspund_in_fir(self):
        jurnale = {}
        for h, trezire in (("a", "chemat"), ("b", "dirijat"), ("s", "chemat")):
            jurnale[h] = os.path.join(self.tmp, h + ".log")
            acp.start_agent(self.c, self.sid, "owner", h, comanda=[sys.executable, self.fake, jurnale[h]],
                            cwd=self.tmp, trezire=trezire)
            self.addCleanup(lambda h=h: acp.stop_agent(self.c, self.sid, "owner", h))
        core.set_secretar(self.c, self.sid, "s")

        def astept(conditie):
            for _ in range(300):
                if conditie():
                    return True
                time.sleep(0.1)
            return False

        def citit(h):
            if not os.path.exists(jurnale[h]):
                return ""
            with open(jurnale[h], encoding="utf-8") as f:
                return f.read()

        self.assertTrue(astept(lambda: all(citit(h) for h in jurnale)), "agenții n-au primit invitația")
        # un mesaj obișnuit nu trezește un agent pe «chemat»
        acp.post_in_canal(self.c, self.sid, "owner", "salut tuturor")
        bid = g.open_brainstorm(self.c, self.sid, "owner", "Tema")["id"]
        g.set_brainstorm_phase(self.c, bid, "owner", "generare")
        self.assertTrue(astept(lambda: all("faza `incadrare` → `generare`" in citit(h) for h in jurnale)),
                        {h: citit(h)[-300:] for h in jurnale})
        self.assertTrue(astept(lambda: len([m for m in self.mesaje("fir") if m["text"] == "am o întrebare"]) >= 3))
        time.sleep(3)  # răspunsurile din fir nu trebuie să-i cheme în lanț
        self.assertLessEqual(max(citit(h).count("brainstormingului #") for h in jurnale), 2)
        in_chat = self.c.execute("SELECT COUNT(*) FROM messages WHERE session=? AND bs_fel='' AND text='am o întrebare'",
                                 (self.sid,)).fetchone()[0]
        self.assertEqual(in_chat, 0)


if __name__ == "__main__":
    unittest.main()
