"""Lot 13: pagina pentru telefon — fără parolă, doar rețea locală, doar câteva acțiuni."""
import http.client
import json
import os
import socket
import sys
import tempfile
import threading
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "lib"))
import canal_core as core  # noqa: E402
import canal_mobil as mobil  # noqa: E402
import canal_api as api  # noqa: E402


class Adrese(unittest.TestCase):
    def test_doar_reteaua_locala(self):
        for ip in ("127.0.0.1", "192.168.1.20", "10.0.0.5", "172.16.3.4"):
            self.assertTrue(mobil.adresa_locala(ip), ip)
        for ip in ("8.8.8.8", "93.184.216.34", "nu-e-ip"):
            self.assertFalse(mobil.adresa_locala(ip), ip)

    def test_host(self):
        for h in ("192.168.1.20:8767", "localhost:8767", "pc.local:8767", "calculator:8767", "[::1]:8767"):
            self.assertTrue(mobil.host_local(h), h)
        for h in ("evil.example.com:8767", "8.8.8.8", "", None):
            self.assertFalse(mobil.host_local(h), h)


class Pagina(unittest.TestCase):
    def setUp(self):
        d = tempfile.mkdtemp()
        self.db = os.path.join(d, "canal.db")
        c = core.connect(self.db)
        self.sid = core.new_session(c, "Probă", "scop")
        core.join(c, self.sid, "a1")
        c.close()
        self.srv = mobil.Server(("127.0.0.1", 0), db=self.db)
        threading.Thread(target=self.srv.serve_forever, daemon=True).start()
        self.addCleanup(self.srv.server_close)
        self.addCleanup(self.srv.shutdown)

    def cere(self, cale, corp=None, antete=None):
        h = http.client.HTTPConnection("127.0.0.1", self.srv.server_address[1], timeout=10)
        cap = dict(antete or {})
        if corp is not None:
            cap.setdefault("Content-Type", "application/json")
        h.request("GET" if corp is None else "POST", cale,
                  body=None if corp is None else json.dumps(corp), headers=cap)
        r = h.getresponse()
        raw = r.read()
        h.close()
        tip = r.getheader("Content-Type") or ""
        return r.status, json.loads(raw) if tip.startswith("application/json") else raw.decode()

    def test_se_deschide_fara_parola(self):
        cod, html = self.cere("/")
        self.assertEqual(cod, 200)
        self.assertIn("<title>Canal</title>", html)
        self.assertNotIn("password", html)
        cod, s = self.cere("/stare?s=" + self.sid)
        self.assertEqual(cod, 200)
        self.assertEqual([a["handle"] for a in s["echipa"]], ["a1"])
        self.assertIn("a1", s["culori"])

    def test_markdown_nu_foloseste_html_din_mesaje(self):
        for interzis in ("innerHTML", "insertAdjacentHTML", "document.write"):
            self.assertNotIn(interzis, mobil.PAGINA)

    def test_scrie_ca_owner_si_privat(self):
        cod, r = self.cere("/mesaj", {"s": self.sid, "text": "**salut**", "catre": "a1", "privat": True})
        self.assertEqual(cod, 200, r)
        _, s = self.cere("/stare?s=" + self.sid)
        m = [m for m in s["mesaje"] if m["n"] == r["n"]][0]
        self.assertEqual((m["de"], m["catre"], m["text"], bool(m["privat"])), ("owner", "a1", "**salut**", True))

    def test_alte_actiuni_nu_exista(self):
        for cale in ("/sterge", "/invita", "/login"):
            self.assertEqual(self.cere(cale, {"s": self.sid})[0], 404, cale)

    def test_alt_site_nu_poate_da_comenzi(self):
        corp = {"s": self.sid, "text": "x"}
        self.assertEqual(self.cere("/mesaj", corp, {"Content-Type": "text/plain"})[0], 400)
        self.assertEqual(self.cere("/mesaj", corp, {"Origin": "http://evil.example.com"})[0], 403)
        self.assertEqual(self.cere("/stare", antete={"Host": "evil.example.com"})[0], 403)


class DinAplicatie(unittest.TestCase):
    """Pornirea și oprirea din aplicație (ruta /api/v1/mobil)."""

    def setUp(self):
        d = tempfile.mkdtemp()
        self.c = core.connect(os.path.join(d, "canal.db"))
        self.addCleanup(self.c.close)
        for nume, val in (("GAZDA", "127.0.0.1"), ("PORT", 0)):
            self.addCleanup(setattr, mobil, nume, getattr(mobil, nume))
            setattr(mobil, nume, val)
        self.addCleanup(mobil.opreste)

    def cere(self, metoda="POST", **corp):
        return api.handle(self.c, metoda, "/api/v1/mobil", {}, corp)

    def test_porneste_raspunde_si_se_opreste(self):
        self.assertFalse(self.cere("GET")[1]["pornit"])
        _, s = self.cere(de="owner", pornit=True)
        self.assertTrue(s["pornit"])
        self.assertTrue(s["adresa"].endswith(":%d" % s["port"]))
        self.assertEqual(self.cere(de="owner", pornit=True)[1]["port"], s["port"])  # nu pornește al doilea
        h = http.client.HTTPConnection("127.0.0.1", s["port"], timeout=10)
        h.request("GET", "/")
        self.assertEqual(h.getresponse().status, 200)
        h.close()
        self.assertFalse(self.cere(de="owner", pornit=False)[1]["pornit"])
        with self.assertRaises(OSError):
            socket.create_connection(("127.0.0.1", s["port"]), timeout=2)

    def test_doar_owner(self):
        with self.assertRaises(core.CanalError):
            self.cere(de="a1", pornit=True)
        self.assertFalse(mobil.stare_portal()["pornit"])

    def test_port_ocupat(self):
        ocupat = socket.socket()
        self.addCleanup(ocupat.close)
        ocupat.bind(("127.0.0.1", 0))
        ocupat.listen()
        mobil.PORT = ocupat.getsockname()[1]
        with self.assertRaisesRegex(core.CanalError, "canal mobil"):
            self.cere(de="owner", pornit=True)


if __name__ == "__main__":
    unittest.main()
