"""R8: modelul ales la editarea unui agent oprit nu se pierde și se poate reveni la cel implicit."""
import json
import os
import sys
import tempfile
import unittest
from unittest import mock

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "lib"))
os.environ.pop("CANAL_DB", None)  # moștenit de la poartă sau de la agentul ACP: ar duce testele în baza live

import canal_acp as acp  # noqa: E402
import canal_core as core  # noqa: E402


class TestEditareModel(unittest.TestCase):
    def setUp(self):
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
        self.sid = core.new_session(self.c, "Editare", "scop")
        acp.start_agent(self.c, self.sid, "owner", "bot", preset="custom",
                        comanda=[sys.executable, "-c", "pass"], model="vechi", spawn=False)

    def _dorita(self):
        r = self.c.execute("SELECT config_dorita_json FROM acp_agents WHERE session=? AND handle='bot'",
                           (self.sid,)).fetchone()
        return json.loads(r[0] or "{}")

    def test_modelul_ales_odata_cu_alta_comanda_se_pastreaza(self):
        acp.editeaza_agent(self.c, self.sid, "owner", "bot",
                           comanda=[sys.executable, "-c", "print()"], model="nou")
        self.assertEqual(self._dorita().get("model"), "nou")

    def test_alta_comanda_fara_model_nu_pastreaza_modelul_vechi(self):
        acp.editeaza_agent(self.c, self.sid, "owner", "bot", comanda=[sys.executable, "-c", "print()"])
        self.assertNotIn("model", self._dorita())

    def test_model_gol_inseamna_modelul_implicit(self):
        acp.editeaza_agent(self.c, self.sid, "owner", "bot", model="")
        self.assertNotIn("model", self._dorita())


if __name__ == "__main__":
    unittest.main()
