"""Owner #172: hook-ul are numele sesiunii scris fix; o sesiune nouă nu trebuie să blocheze editarea."""
import json
import os
import subprocess
import sys
import tempfile
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


class HookCuSesiuneVeche(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.env = {k: v for k, v in os.environ.items()
                    if not k.startswith("CANAL_") and not k.endswith("SESSION_ID")}
        self.env.update(CANAL_DATA=tmp.name, HOME=tmp.name)
        self.canal("sesiune", "nou", "Noua", "--scop", "probă")
        self.canal("intra", "--sesiune", "noua", "--de", "agent", cid="client-1")

    def canal(self, *args, cid="", intrare=None):
        env = dict(self.env, CLAUDE_SESSION_ID=cid) if cid else self.env
        p = subprocess.run([sys.executable, os.path.join(ROOT, "canal"), *args],
                           cwd=ROOT, env=env, input=intrare, capture_output=True, text=True)
        if intrare is None:
            self.assertEqual(p.returncode, 0, p.stderr)
        return p

    def editare(self, sesiune, cid="client-1"):
        corp = {"hook_event_name": "PreToolUse", "session_id": cid,
                "tool_input": {"file_path": os.path.join(ROOT, "lib", "canal_core.py")}}
        return self.canal("hook", "--format", "zcode", "--sesiune", sesiune, cid=cid, intrare=json.dumps(corp))

    def test_sesiunea_fixata_inexistenta_nu_blocheaza(self):
        p = self.editare("sesiune-veche")
        self.assertEqual(p.returncode, 0, p.stderr)

    def test_rezervarile_din_sesiunea_noua_sunt_respectate(self):
        self.canal("intra", "--sesiune", "noua", "--de", "altul", cid="client-2")
        self.canal("rezerva", "lib/canal_core.py", "--sesiune", "noua", "--de", "altul", cid="client-2")
        self.canal("sesiune", "nou", "Veche", "--scop", "rămasă deschisă")
        for fixata in ("sesiune-veche", "veche"):
            p = self.editare(fixata)
            self.assertEqual(p.returncode, 2, p.stdout + p.stderr)
            self.assertIn("altul", p.stderr)


if __name__ == "__main__":
    unittest.main()
