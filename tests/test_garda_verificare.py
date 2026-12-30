"""V1: garda din core.set_state — sarcina cu verificare nu se incheie de autor."""
import os, sys, tempfile, unittest
from unittest import mock
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "lib"))
os.environ.pop("CANAL_DB", None)
import canal_core as core  # noqa: E402
import canal_verificare as ver  # noqa: E402

class Garda(unittest.TestCase):
    def setUp(self):
        td = tempfile.TemporaryDirectory(); self.addCleanup(td.cleanup)
        d = mock.patch.object(core, "DATA", td.name); d.start(); self.addCleanup(d.stop)
        self.c = core.connect(); self.addCleanup(self.c.close)
        self.sid = core.new_session(self.c, "Garda", "scop")
        core.join(self.c, self.sid, "autor")
        core.add_task(self.c, self.sid, "autor", "T1", "Export")

    def test_autorul_nu_incheie_sarcina_cu_verificare(self):
        ver.marcheaza(self.c, self.sid, "owner", "T1", "export", "test trece")
        with self.assertRaises(core.CanalError):
            core.set_state(self.c, self.sid, "autor", "T1", "facut", text="gata")

    def test_ownerul_poate_incheia(self):
        ver.marcheaza(self.c, self.sid, "owner", "T1", "export", "test trece")
        core.set_state(self.c, self.sid, "owner", "T1", "facut", text="verificat de owner")

    def test_fara_contract_autorul_incheie_normal(self):
        core.set_state(self.c, self.sid, "autor", "T1", "facut", text="gata, verificat")

if __name__ == "__main__":
    unittest.main()
