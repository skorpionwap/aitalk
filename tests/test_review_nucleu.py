"""Reparații de review pe nucleu (core / server / api / gândire / mcp): fiecare test reproduce o constatare."""
import http.client
import json
import os
import socket
import sqlite3
import sys
import tempfile
import threading
import time
import unittest
from http.server import ThreadingHTTPServer
from unittest import mock

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "lib"))

import canal_acp as acp  # noqa: E402
import canal_api as api  # noqa: E402
import canal_core as core  # noqa: E402
import canal_gandire as g  # noqa: E402
import canal_mcp as mcp  # noqa: E402
import canal_plan as plan_mod  # noqa: E402
import canal_server as srv  # noqa: E402


class Baza(unittest.TestCase):
    def setUp(self):
        self.td = tempfile.TemporaryDirectory()
        self.addCleanup(self.td.cleanup)
        self.old_data = core.DATA
        core.DATA = self.td.name
        self.addCleanup(setattr, core, "DATA", self.old_data)
        self.c = core.connect()
        self.addCleanup(self.c.close)
        self.sid = core.new_session(self.c, "Review", "scop")
        for h in ("A", "B", "C"):
            core.join(self.c, self.sid, h, role=f"agent {h}")

    def bs_in(self, faza, nivel="complet", prag="mare"):
        bid = g.open_brainstorm(self.c, self.sid, "owner", "T", problema="p", nivel=nivel, prag=prag)["id"]
        pasi = ["generare", "cartografiere", "atac", "polenizare", "sinteza", "decizie"]
        for p in pasi:
            if g._bs(self.c, bid)["faza"] == faza:
                break
            g.set_brainstorm_phase(self.c, bid, "owner", p)
        return bid


class Gandire(Baza):
    def test_01_owner_exceptat_de_garzile_de_mesaj(self):  # 1
        self.assertEqual(g.agreement_guard("da", de="owner"), "")
        with self.assertRaises(core.CanalError):
            g.agreement_guard("da", de="A")
        self.bs_in("generare")
        self.assertEqual(g.phase_guard(self.c, self.sid, "owner", "asta e greșit"), "")
        with self.assertRaises(core.CanalError):
            g.phase_guard(self.c, self.sid, "A", "asta e greșit")

    def test_05_contraargument_si_sinteza_normalizeaza_handle(self):  # 5
        bid = self.bs_in("generare")
        iid = g.submit_proposal(self.c, bid, "A", "propunerea lui A")
        g.set_brainstorm_phase(self.c, bid, "owner", "cartografiere")
        with self.assertRaises(core.CanalError):
            g.add_counterargument(self.c, bid, " A ", iid, "mă contrazic singur")
        with self.assertRaises(core.CanalError):
            g.add_synthesis(self.c, bid, " A ", "sinteza mea", castigator=iid)

    def test_05b_sinteza_cere_propunere_sau_hibrid(self):  # 5
        bid = self.bs_in("generare")
        iid = g.submit_proposal(self.c, bid, "A", "propunerea lui A")
        g.set_brainstorm_phase(self.c, bid, "owner", "cartografiere")
        ca = g.add_counterargument(self.c, bid, "B", iid, "obiecție")
        with self.assertRaises(core.CanalError):
            g.add_synthesis(self.c, bid, "C", "sinteză pe un contraargument", castigator=ca)
        self.assertTrue(g.add_synthesis(self.c, bid, "C", "ok", castigator=iid))

    def test_06_avansarea_automata_nu_face_apelul_sa_para_esuat(self):  # 6
        bid = self.bs_in("generare")
        with mock.patch.object(g, "_avanseaza_automat", side_effect=RuntimeError("boom")):
            iid = g.submit_proposal(self.c, bid, "A", "o idee")
        self.assertIsInstance(iid, int)
        self.assertEqual(len(g._items(self.c, bid, tip="propunere")), 1)

    def test_07_verificarea_fazei_si_inserarea_in_aceeasi_tranzactie(self):  # 7
        bid = self.bs_in("generare")
        vazut = []
        original = g._add_item

        def spion(c, *a, **k):
            vazut.append(c.in_transaction)
            return original(c, *a, **k)
        with mock.patch.object(g, "_add_item", spion):
            g.submit_proposal(self.c, bid, "A", "o idee")
        self.assertEqual(vazut, [True])

    def test_08_merge_refuza_sursa_dezvaluita_in_tinta_oarba(self):  # 8
        sursa = self.bs_in("cartografiere")
        tinta = g.open_brainstorm(self.c, self.sid, "owner", "Ținta", problema="p")["id"]
        g.set_brainstorm_phase(self.c, tinta, "owner", "generare")
        with self.assertRaises(core.CanalError) as cm:
            g.merge_brainstorm(self.c, self.sid, "owner", sursa, tinta)
        self.assertIn("dezv", str(cm.exception))
        self.assertNotEqual(g._bs(self.c, sursa)["faza"], "inchis")

    def test_09_brainstorm_inchis_spune_ca_e_inchis(self):  # 9
        bid = self.bs_in("generare")
        g.abandon_brainstorm(self.c, bid, "owner", "gata")
        with self.assertRaises(core.CanalError) as cm:
            g.set_brainstorm_phase(self.c, bid, "owner", "generare")
        self.assertIn("închis", str(cm.exception))

    def test_17_consensus_prinde_plus_unu(self):  # 17
        for h in ("A", "B", "C"):
            core.post(self.c, self.sid, h, f"ok +1 de la {h}")
        r = g.consensus_check(self.c, self.sid)
        self.assertEqual(r["acorduri"], 3)

    def test_19_plan_ipoteza_nu_se_potriveste_pe_orice_cuvant(self):  # 19
        r = g.validate_plan_hypothesis("Facem ceva riscant la un punct slab al codului.")
        self.assertFalse(r["verificari"]["riscuri"])
        self.assertFalse(r["verificari"]["puncte_decizie"])
        r = g.validate_plan_hypothesis("# Plan\n## Riscuri\n- migrarea\n## Puncte de decizie\n- schema")
        self.assertTrue(r["verificari"]["riscuri"])
        self.assertTrue(r["verificari"]["puncte_decizie"])


class Nucleu(Baza):
    def test_02_owner_nu_poate_fi_eliminat_nici_iesit(self):  # 2
        with self.assertRaises(core.CanalError):
            core.set_participant_status(self.c, self.sid, "owner", "eliminat")
        with self.assertRaises(core.CanalError):
            core.leave(self.c, self.sid, "owner", by="owner")
        with self.assertRaises(core.CanalError):
            api.handle(self.c, "POST", f"/api/v1/sesiuni/{self.sid}/participanti/owner/stare", {},
                       {"de": "owner", "status": "eliminat"})
        with self.assertRaises(core.CanalError):
            api.handle(self.c, "POST", f"/api/v1/sesiuni/{self.sid}/participanti/owner/iesire", {},
                       {"de": "owner"})
        self.assertIn("owner", [p["handle"] for p in core.participants(self.c, self.sid)])

    def test_03_delete_session_sterge_atasamente_si_git(self):  # 3
        from canal_atasamente import ensure_schema as _  # noqa: F401  (modulul există)
        import canal_atasamente as at
        import canal_git as gm
        try:
            at.ensure_schema(self.c)
        except Exception:
            pass
        self.c.execute("CREATE TABLE IF NOT EXISTS message_attachments(id INTEGER PRIMARY KEY AUTOINCREMENT, "
                       "session TEXT, name TEXT, mime TEXT, kind TEXT, size INTEGER, data BLOB, de TEXT, ts TEXT)")
        self.c.execute("CREATE TABLE IF NOT EXISTS git_commit_agent(session TEXT NOT NULL, sha TEXT NOT NULL, "
                       "agent TEXT NOT NULL, PRIMARY KEY(session, sha))")
        self.c.execute("INSERT INTO message_attachments(session,name,mime,kind,size,data,de,ts) "
                       "VALUES(?,?,?,?,?,?,?,?)", (self.sid, "a.png", "image/png", "imagine", 1, b"x", "owner", "t"))
        self.c.execute("INSERT INTO git_commit_agent(session,sha,agent) VALUES(?,?,?)", (self.sid, "abc", "A"))
        core.delete_session(self.c, self.sid)
        self.assertEqual(self.c.execute("SELECT COUNT(*) FROM message_attachments WHERE session=?",
                                        (self.sid,)).fetchone()[0], 0)
        self.assertEqual(self.c.execute("SELECT COUNT(*) FROM git_commit_agent WHERE session=?",
                                        (self.sid,)).fetchone()[0], 0)

    def test_10_ack_nu_divulga_mesaje_private(self):  # 10
        r = core.post(self.c, self.sid, "A", "secret", catre="B", privat=True)
        n = r["n"]
        with self.assertRaises(core.CanalError) as cm:
            core.ack(self.c, self.sid, "C", n)
        self.assertIn("nu există", str(cm.exception))
        self.assertTrue(core.ack(self.c, self.sid, "B", n))

    def test_11_raspuns_la_bool_exclus(self):  # 11
        core.post(self.c, self.sid, "A", "primul")
        code, r = api.handle(self.c, "POST", f"/api/v1/sesiuni/{self.sid}/mesaje", {},
                             {"de": "A", "text": "răspuns", "raspuns_la": True})
        self.assertEqual(code, 201)
        m = [x for x in core.messages(self.c, self.sid, pentru="owner") if x["text"] == "răspuns"][0]
        self.assertIsNone(m["raspuns_la"])

    def test_13_new_session_atomic(self):  # 13
        with mock.patch.object(core, "join", side_effect=core.CanalError("cădere")):
            with self.assertRaises(core.CanalError):
                core.new_session(self.c, "Fantomă", "scop", sid="fantoma")
        self.assertIsNone(self.c.execute("SELECT 1 FROM sessions WHERE id='fantoma'").fetchone())

    def test_14_actualizeaza_valideaza_tot_inainte(self):  # 14
        with mock.patch.object(acp, "inchide_agenti") as inch:
            with self.assertRaises(core.CanalError):
                api.handle(self.c, "POST", f"/api/v1/sesiuni/{self.sid}/actualizeaza", {},
                           {"de": "owner", "closed": True, "goal": "nou",
                            "project_dir": "/nu/exista/deloc"})
            inch.assert_not_called()
        self.assertEqual(core.get_session(self.c, self.sid)["goal"], "scop")
        with mock.patch.object(acp, "inchide_agenti") as inch:
            with self.assertRaises(core.CanalError):
                api.handle(self.c, "POST", f"/api/v1/sesiuni/{self.sid}/actualizeaza", {},
                           {"de": "owner", "closed": True, "phase": "nu-e-faza"})
            inch.assert_not_called()

    def test_16_save_doc_refuza_symlink_si_nume_rezervate(self):  # 16
        d = core.docs_dir(self.sid)
        tinta = os.path.join(self.td.name, "in-afara.md")
        with open(tinta, "w") as f:
            f.write("original")
        os.symlink(tinta, os.path.join(d, "legatura.md"))
        with self.assertRaises(core.CanalError):
            core.save_doc(self.c, self.sid, "legatura.md", "suprascris")
        with open(tinta) as f:
            self.assertEqual(f.read(), "original")
        with self.assertRaises(core.CanalError):
            core.save_doc(self.c, self.sid, ".tmp.x.md", "ascuns")

    def test_12_tipuri_gresite_dau_eroare_de_validare(self):  # 12
        with self.assertRaises(core.CanalError):
            core.save_doc(self.c, self.sid, "a.md", 123)
        with self.assertRaises(core.CanalError):
            core.new_session(self.c, "x", 5)
        with self.assertRaises(core.CanalError):
            core.reserve(self.c, self.sid, "A", [1, 2], "scop")


class Mcp(unittest.TestCase):
    def test_18_schema_nu_ofera_actiuni_doar_pentru_owner(self):  # 18
        tools = {t["name"]: t for t in mcp.TOOLS}
        enum_acord = tools["canal_acord"]["inputSchema"]["properties"]["actiune"]["enum"]
        enum_plan = tools["canal_plan"]["inputSchema"]["properties"]["actiune"]["enum"]
        self.assertNotIn("aproba", enum_acord)
        self.assertNotIn("refuza", enum_acord)
        self.assertNotIn("proceed", enum_plan)


class Server(unittest.TestCase):
    def setUp(self):
        self.td = tempfile.TemporaryDirectory()
        self.addCleanup(self.td.cleanup)
        self.old_data = core.DATA
        core.DATA = self.td.name
        self.addCleanup(setattr, core, "DATA", self.old_data)
        c = core.connect()
        try:
            self.sid = core.new_session(c, "Srv", "scop")
            core.join(c, self.sid, "A", role="dev")
        finally:
            c.close()
        self.httpd = ThreadingHTTPServer(("127.0.0.1", 0), srv.Handler)
        self.httpd.daemon_threads = True
        self.port = self.httpd.server_address[1]
        srv.Handler.port = self.port
        threading.Thread(target=self.httpd.serve_forever, daemon=True).start()
        self.addCleanup(self.httpd.server_close)
        self.addCleanup(self.httpd.shutdown)

    def req(self, method, path, body=None):
        conn = http.client.HTTPConnection("127.0.0.1", self.port, timeout=10)
        h = {"Content-Type": "application/json"} if body is not None else {}
        conn.request(method, path, json.dumps(body).encode() if body is not None else None, h)
        r = conn.getresponse()
        raw = r.read().decode()
        conn.close()
        try:
            return r.status, json.loads(raw)
        except ValueError:
            return r.status, raw

    def test_04_sse_dupa_stergerea_sesiunii_nu_scrie_al_doilea_raspuns(self):  # 4
        s = socket.create_connection(("127.0.0.1", self.port), timeout=10)
        s.sendall(f"GET /api/v1/evenimente?s={self.sid} HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n".encode())
        date = b""
        end = time.time() + 5
        while b"event: state" not in date and time.time() < end:
            date += s.recv(65536)
        self.assertIn(b"event: state", date)
        c = core.connect()
        try:
            core.delete_session(c, self.sid)
        finally:
            c.close()
        srv._notify()
        s.settimeout(5)
        end = time.time() + 6
        try:
            while time.time() < end:
                chunk = s.recv(65536)
                if not chunk:
                    break
                date += chunk
        except (socket.timeout, OSError):
            pass
        s.close()
        self.assertNotIn(b"HTTP/1.", date.split(b"\r\n\r\n", 1)[1])
        self.assertIn(b"event: error", date)

    def test_12_tipuri_gresite_dau_400_nu_500(self):  # 12
        self.assertEqual(self.req("POST", "/api/session", {"nume": "x", "scop": 5})[0], 400)
        self.assertEqual(self.req("POST", "/api/doc", {"s": self.sid, "de": "A", "name": "a.md", "text": 7})[0], 400)
        self.assertEqual(self.req("POST", "/api/rezervare", {"s": self.sid, "de": "A", "actiune": "rezerva",
                                                              "cai": [1, 2]})[0], 400)

    def test_12b_eroarea_500_nu_scurge_detalii(self):  # 12
        with mock.patch.object(core, "list_sessions", side_effect=RuntimeError("/home/secret/cale SELECT x")):
            st, r = self.req("GET", "/api/sessions")
        self.assertEqual(st, 500)
        self.assertNotIn("secret", json.dumps(r))

    def test_15_calea_se_decodeaza_o_singura_data(self):  # 15
        vazute = []

        def spion(c, sid, doc):
            vazute.append(doc)
            return {"comentarii": []}
        with mock.patch.object(plan_mod, "list_doc_comments", spion):
            self.req("GET", f"/api/v1/sesiuni/{self.sid}/documente/x%252Ey.md/comentarii")
            self.req("GET", f"/api/v1/sesiuni/{self.sid}/documente/a%2Fb.md/comentarii")
        self.assertEqual(vazute, ["x%2Ey.md", "a/b.md"])


if __name__ == "__main__":
    unittest.main()
