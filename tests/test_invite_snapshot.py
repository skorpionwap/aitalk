import http.client
import json
import os
import sys
import tempfile
import threading
import unittest
from unittest import mock
from http.server import ThreadingHTTPServer

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "lib"))
os.environ.pop("CANAL_DB", None)  # moștenit de la poartă sau de la agentul ACP: ar duce testele în baza live

import canal_core as core  # noqa: E402
import canal_invitatie as invitatie  # noqa: E402
import canal_next as next_mod  # noqa: E402
import canal_server as srv  # noqa: E402


class TestInviteSnapshot(unittest.TestCase):
    def setUp(self):
        self.td = tempfile.TemporaryDirectory()
        self.addCleanup(self.td.cleanup)
        self.old_data = core.DATA
        core.DATA = self.td.name
        c = core.connect()
        try:
            self.sid = core.new_session(c, "Onboarding Test", "scop")
            core.join(c, self.sid, "glm", role="dev")
            core.add_task(c, self.sid, "glm", "T1", "Task 1")
            core.add_note(c, self.sid, "glm", "T1", "schema făcută", pas="p1")
            core.reserve(c, self.sid, "glm", ["lib/a.py"], "lucru")
            pk = core.run_start(c, self.sid, "glm", "test", "unittest")
            core.run_end(c, pk, 0, 0.5)
            core.post(c, self.sid, "glm", "mesaj recent de test")
            next_mod.add_memory(c, "decizie", "Decizie X", "motiv", author="owner", source_session=self.sid)
        finally:
            c.close()
        self.httpd = ThreadingHTTPServer(("127.0.0.1", 0), srv.Handler)
        self.port = self.httpd.server_address[1]
        self.th = threading.Thread(target=self.httpd.serve_forever, daemon=True)
        self.th.start()

    def tearDown(self):
        self.httpd.shutdown()
        self.httpd.server_close()
        core.DATA = self.old_data
        self.td.cleanup()

    def _get(self, path):
        conn = http.client.HTTPConnection("127.0.0.1", self.port, timeout=5)
        conn.request("GET", path)
        resp = conn.getresponse()
        data = json.loads(resp.read().decode())
        conn.close()
        return resp.status, data

    def test_invite_with_state_and_handover(self):
        st, d = self._get(f"/api/invitatie?s={self.sid}&handle=nou&role=dev&cu_stare=1&preia_de=glm")
        self.assertEqual(st, 200)
        txt = d["text"]
        self.assertIn("Statusul actual al sesiunii", txt)
        self.assertIn("Preluare / Cache cald de la `glm`", txt)
        self.assertIn("schema făcută", txt)
        self.assertIn("lib/a.py", txt)
        self.assertIn("Decizie X", txt)
        self.assertIn("mesaj recent de test", txt)

        st0, d0 = self._get(f"/api/invitatie?s={self.sid}&handle=nou&cu_stare=0")
        self.assertEqual(st0, 200)
        self.assertNotIn("Statusul actual al sesiunii", d0["text"])

class BazaIzolata(unittest.TestCase):
    def setUp(self):
        # agenții ACP au CANAL_DB spre baza reală: fără curățare, testele ar scrie în ea
        env = mock.patch.dict(os.environ)
        env.start()
        self.addCleanup(env.stop)
        os.environ.pop("CANAL_DB", None)
        td = tempfile.TemporaryDirectory()
        self.addCleanup(td.cleanup)
        date = mock.patch.object(core, "DATA", td.name)
        date.start()
        self.addCleanup(date.stop)
        self.c = core.connect()
        self.addCleanup(self.c.close)
        self.sid = core.new_session(self.c, "Invitație ACP", "scop")
        core.join(self.c, self.sid, "glm", role="dev")


class TestInvitatieAcp(BazaIzolata):
    """P2: invitația agentului ACP e scurtă, pe MCP, cu starea sesiunii."""

    def _text(self, handle="nou", caps=None):
        core.join(self.c, self.sid, handle, capabilitati=caps)
        return invitatie.build_typed(self.c, self.sid, handle)

    def test_fara_shell_nu_are_nicio_comanda_de_shell(self):
        txt = self._text(caps={"shell": False})
        self.assertNotIn(invitatie.CANAL_BIN, txt)
        self.assertNotIn("```", txt)
        self.assertNotIn("canal verifica", txt)
        for unealta in ("canal_sync", "canal_post", "canal_board", "canal_reserve", "canal_release", "canal_verifica"):
            self.assertIn(unealta, txt)

    def test_cu_shell_are_doar_o_rezerva_scurta(self):
        txt = self._text()
        self.assertIn("canal_sync", txt)
        self.assertIn(" serial --sesiune ", txt)  # poarta serială nu are unealtă MCP
        self.assertLessEqual(txt.count(invitatie.CANAL_BIN), 2)
        self.assertNotIn("mesajul tău", txt)

    def test_regulile_de_tacere_si_imagini_apar_o_data(self):
        txt = self._text()
        self.assertEqual(txt.count("[[tac]]"), 1)
        self.assertEqual(txt.count("![descriere]"), 1)

    def test_starea_compacta(self):
        core.add_task(self.c, self.sid, "glm", "T1", "Schema")
        core.set_state(self.c, self.sid, "glm", "T1", "in_lucru")
        core.add_task(self.c, self.sid, "glm", "T2", "Migrare")
        core.set_state(self.c, self.sid, "glm", "T2", "blocaj", text="lipsește cheia")
        core.join(self.c, self.sid, "plecat")
        core.add_task(self.c, self.sid, "plecat", "T3", "Documentația")
        core.set_participant_status(self.c, self.sid, "plecat", "eliminat")
        core.reserve(self.c, self.sid, "glm", ["lib/a.py"], "lucru")
        next_mod.add_memory(self.c, "decizie", "Decizie X", "motiv", author="owner", source_session=self.sid)
        txt = self._text()
        for fragment in ("`glm`", "T1", "Schema", "lipsește cheia", "Decizie X", "lib/a.py"):
            self.assertIn(fragment, txt)
        liber = [ln for ln in txt.splitlines() if ln.startswith("**Sarcină liberă:**")]
        self.assertEqual(len(liber), 1)
        self.assertIn("T3", liber[0])


class TestConsultantWeb(BazaIzolata):
    """R4: consultantul web se recunoaște după ce poate face, nu după cuvântul «consilier»."""

    def _nota(self):
        return "Consilier Web disponibil" in invitatie.build(self.c, self.sid, handle="glm")

    def test_rolul_consilier_juridic_nu_e_consultant_web(self):
        core.join(self.c, self.sid, "ana", role="consilier juridic")
        self.assertFalse(self._nota())

    def test_participant_fara_depunere_fisiere_si_shell_e_consultant_web(self):
        core.join(self.c, self.sid, "web", capabilitati={"depune": False, "fisiere": False, "shell": False})
        self.assertTrue(self._nota())

    def test_tipul_web_e_consultant_web_oricare_i_ar_fi_handle_ul(self):
        core.join(self.c, self.sid, "gemini-web",
                  capabilitati={"depune": False, "fisiere": False, "shell": False, "tip": "web"})
        self.assertTrue(self._nota())

    def test_alt_tip_fara_nicio_capabilitate_nu_e_consultant_web(self):
        core.join(self.c, self.sid, "izolat",
                  capabilitati={"depune": False, "fisiere": False, "shell": False, "tip": "local"})
        self.assertFalse(self._nota())

    def test_extensia_veche_fara_capabilitati_ramane_recunoscuta(self):
        core.join(self.c, self.sid, "consilier-web")
        self.assertTrue(self._nota())


if __name__ == "__main__":
    unittest.main()
