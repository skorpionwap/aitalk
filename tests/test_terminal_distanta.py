"""Poarta terminalului de la distanță, pe un server HTTP real (cereri ca prin `tailscale serve`)."""
import json
import os
import sys
import tempfile
import threading
import unittest
import urllib.error
import urllib.request
from unittest import mock

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "lib"))
import canal_core as core  # noqa: E402
import canal_distanta as distanta  # noqa: E402
import canal_server as server  # noqa: E402


class Poarta(unittest.TestCase):
    HOST = "calc.exemplu.ts.net"
    DE_LA_DISTANTA = {"Host": HOST, distanta.ANTET_CONT: "owner@exemplu.test"}

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        for p in (mock.patch.object(core, "DATA", self.tmp.name),
                  mock.patch.dict(os.environ, {"CANAL_DB": os.path.join(self.tmp.name, "canal.db")})):
            p.start()
            self.addCleanup(p.stop)
        c = core.connect()
        self.sid = core.new_session(c, "T", "")
        c.close()
        distanta._scrie_config({"activ": True, "cont": "owner@exemplu.test", "host": self.HOST, "port_https": 443})
        self.srv = server.ThreadingHTTPServer(("127.0.0.1", 0), server.Handler)
        self.addCleanup(self.srv.server_close)
        port = mock.patch.object(server.Handler, "port", self.srv.server_address[1], create=True)
        port.start()
        self.addCleanup(port.stop)
        threading.Thread(target=self.srv.serve_forever, daemon=True).start()
        self.addCleanup(self.srv.shutdown)

    def cere(self, cale, corp=None, antete=()):
        r = urllib.request.Request(f"http://127.0.0.1:{self.srv.server_address[1]}{cale}",
                                   data=None if corp is None else json.dumps(corp).encode(),
                                   headers={"Content-Type": "application/json", **dict(antete)})
        try:
            with urllib.request.urlopen(r, timeout=10) as raspuns:
                return raspuns.status
        except urllib.error.HTTPError as e:
            e.close()
            return e.code

    def test_inchis_de_la_distanta_orice_ar_fi_codificarea(self):
        for cale in (f"/api/v1/sesiuni/{self.sid}/terminale", f"/api/v1/sesiuni/{self.sid}/%74erminale",
                     f"/api/v1//sesiuni/{self.sid}//terminale"):
            self.assertEqual(self.cere(cale, antete=self.DE_LA_DISTANTA), 403, cale)
            self.assertEqual(self.cere(cale, {"de": "owner"}, self.DE_LA_DISTANTA), 403, cale)
        self.assertEqual(self.cere(f"/api/v1/sesiuni/{self.sid}/terminale"), 200)

    def test_permisiunea_nu_se_da_de_la_distanta(self):
        for cale in ("/api/v1/acces-distanta", "/api/v1/acces%2Ddistanta", "/api/v1//acces-distanta"):
            self.assertEqual(self.cere(cale, {"de": "owner", "terminal": True}, self.DE_LA_DISTANTA), 403, cale)
        self.assertFalse(distanta.citeste_config().get("terminal"))

    def test_host_falsificat_nu_trece_drept_local(self):
        # ce face un dispozitiv etichetat sau Funnel: Host local, fără antet de cont, dar prin proxy
        for antete in ({"Host": "127.0.0.1", "X-Forwarded-For": "100.64.0.9"},
                       {"Host": "localhost", "X-Forwarded-Host": self.HOST},
                       {"Host": "127.0.0.1", "Tailscale-Funnel-Request": "?1"}):
            self.assertEqual(self.cere(f"/api/v1/sesiuni/{self.sid}/terminale", antete=antete), 403, antete)
            self.assertEqual(self.cere("/api/v1/sesiuni", antete=antete), 403, antete)

    def test_acordul_vechi_nu_aproba_fara_un_da_explicit(self):
        for corp in ({"de": "owner", "id": 1}, {"de": "owner", "id": 1, "approve": "false"}):
            self.assertEqual(self.cere("/api/approval/decide", {**corp, "sesiune": self.sid}), 400, corp)

    def test_terminalele_agentului_raman_vizibile_de_la_distanta(self):
        cod = self.cere(f"/api/v1/sesiuni/{self.sid}/acp/agenti/dev/terminale", antete=self.DE_LA_DISTANTA)
        self.assertNotEqual(cod, 403)

    def test_dupa_permisiune_merge(self):
        distanta._scrie_config({**distanta.citeste_config(), "terminal": True})
        self.assertEqual(self.cere(f"/api/v1/sesiuni/{self.sid}/terminale", antete=self.DE_LA_DISTANTA), 200)


if __name__ == "__main__":
    unittest.main()
