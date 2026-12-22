"""Zona «Modificări»: listă, diff, commit doar pe fișierele alese, avertismente, push și anulare cu confirmare."""
import atexit
import os
import shutil
import subprocess
import sys
import tempfile
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "lib"))
TMP = tempfile.mkdtemp(prefix="canal-git-")
atexit.register(shutil.rmtree, TMP, True)
os.environ["CANAL_DATA"] = os.path.join(TMP, "data")
import canal_acp as acp  # noqa: E402
import canal_api as api  # noqa: E402
import canal_core as core  # noqa: E402
import canal_git as g  # noqa: E402


def git(folder, *a):
    return subprocess.run(["git", "-C", folder, *a], check=True, capture_output=True, text=True).stdout


class Git(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.mkdtemp(prefix="proiect-", dir=TMP)
        self.remote = tempfile.mkdtemp(prefix="remote-", dir=TMP)
        git(self.remote, "init", "-q", "--bare", "-b", "master")
        git(self.dir, "init", "-q", "-b", "master")
        for k, v in (("user.name", "t"), ("user.email", "t@t")):
            git(self.dir, "config", k, v)
        git(self.dir, "remote", "add", "origin", self.remote)
        for n, t in (("a.py", "a\n"), ("b.py", "b\n")):
            self.scrie(n, t)
        git(self.dir, "add", "-A")
        git(self.dir, "commit", "-q", "-m", "feat: început")
        git(self.dir, "push", "-q", "-u", "origin", "master")
        self.c = core.connect()
        self.addCleanup(self.c.close)
        self.sid = core.new_session(self.c, "g", "scop", sid=f"g-{self._testMethodName[:40]}", project_dir=self.dir)

    def scrie(self, n, t):
        with open(os.path.join(self.dir, n), "w") as f:
            f.write(t)

    def test_lista_si_diff(self):
        self.scrie("a.py", "a\nnou\n")
        self.scrie("c.py", "c\n")
        os.remove(os.path.join(self.dir, "b.py"))
        core.reserve(self.c, self.sid, "owner", ["a.py"])
        st = g.stare(self.c, self.sid)
        self.assertEqual(st["ramura"], "master")
        stari = {f["cale"]: f for f in st["fisiere"]}
        self.assertEqual({k: v["stare"] for k, v in stari.items()}, {"a.py": "modificat", "b.py": "sters", "c.py": "nou"})
        self.assertEqual(stari["a.py"]["rezervat_de"], "owner")
        self.assertEqual((stari["a.py"]["adaugate"], stari["a.py"]["sterse"]), (1, 0))
        self.assertIn("+nou", g.diff(self.c, self.sid, "a.py")["diff"])
        self.assertIn("+c", g.diff(self.c, self.sid, "c.py")["diff"])
        with self.assertRaises(core.CanalError):
            g.diff(self.c, self.sid, "../../etc/passwd")

    def test_commit_doar_fisierele_alese(self):
        self.scrie("a.py", "a2\n")
        self.scrie("c.py", "c\n")
        r = g.commit(self.c, self.sid, ["c.py"], "feat: c")
        self.assertTrue(r["ok"])
        self.assertEqual(git(self.dir, "show", "--name-only", "--format=", "HEAD").split(), ["c.py"])
        self.assertEqual([f["cale"] for f in g.stare(self.c, self.sid)["fisiere"]], ["a.py"])
        with self.assertRaises(core.CanalError):
            g.commit(self.c, self.sid, ["a.py"], "  ")

    def test_avertisment_la_secrete(self):
        self.scrie(".env", "X=1\n")
        self.scrie("k.py", "api_key = 'sk-abcdefghijklmnopqrstuvwxyz0123456789'\n")
        r = g.commit(self.c, self.sid, [".env", "k.py"], "feat: ceva")
        self.assertFalse(r["ok"])
        self.assertEqual({x["cale"] for x in r["avertismente"]}, {".env", "k.py"})
        self.assertEqual(git(self.dir, "log", "--format=%s").splitlines(), ["feat: început"])
        self.assertTrue(g.commit(self.c, self.sid, [".env"], "chore: env", ignora_avertismente=True)["ok"])

    def test_trimitere_si_anulare_cer_confirmare(self):
        self.scrie("a.py", "a2\n")
        g.commit(self.c, self.sid, ["a.py"], "feat: a2")
        self.assertEqual(len(g.stare(self.c, self.sid)["de_trimis"]), 1)
        with self.assertRaises(core.CanalError):
            g.trimite(self.c, self.sid, False)
        self.assertEqual(g.trimite(self.c, self.sid, True)["trimise"], 1)
        self.assertEqual(g.stare(self.c, self.sid)["de_trimis"], [])
        self.scrie("b.py", "stricat\n")
        self.scrie("nou.txt", "x\n")
        with self.assertRaises(core.CanalError):
            g.anuleaza(self.c, self.sid, "b.py", False)
        g.anuleaza(self.c, self.sid, "b.py", True)
        g.anuleaza(self.c, self.sid, "nou.txt", True)
        with open(os.path.join(self.dir, "b.py")) as f:
            self.assertEqual(f.read(), "b\n")
        self.assertFalse(os.path.exists(os.path.join(self.dir, "nou.txt")))

    def test_api_cere_owner(self):
        self.scrie("a.py", "a2\n")
        cod, st = api.handle(self.c, "GET", f"/api/v1/sesiuni/{self.sid}/git", {}, {})
        self.assertEqual((cod, len(st["fisiere"])), (200, 1))
        with self.assertRaises(core.CanalError):
            api.handle(self.c, "POST", f"/api/v1/sesiuni/{self.sid}/git/commit", {},
                       {"fisiere": ["a.py"], "mesaj": "x"})
        cod, r = api.handle(self.c, "POST", f"/api/v1/sesiuni/{self.sid}/git/commit", {},
                            {"de": "owner", "fisiere": ["a.py"], "mesaj": "feat: x"})
        self.assertTrue(r["ok"])

    def test_mesajul_se_cere_privat_unui_agent(self):
        acp.start_agent(self.c, self.sid, "owner", "scriitor", preset="ollama", spawn=False)
        self.c.execute("UPDATE acp_agents SET status='activ', pid=? WHERE session=?", (os.getpid(), self.sid))
        core.join(self.c, self.sid, "altul")
        self.scrie("a.py", "a2\n")
        r = g.cere_mesaj(self.c, self.sid, "scriitor", ["a.py"])
        m = [x for x in core.messages(self.c, self.sid, pentru="owner") if x["n"] == r["n"]][0]
        self.assertTrue(m["privat"])
        self.assertIn("a.py", m["text"])
        self.assertEqual(g.raspuns_mesaj(self.c, self.sid, "scriitor", r["n"])["stare"], "asteapta")
        core.post(self.c, self.sid, "scriitor", '```\nfeat(ui): schimb a\n\nclarificare\n```', catre="owner", raspuns_la=r["n"])
        ras = g.raspuns_mesaj(self.c, self.sid, "scriitor", r["n"])
        self.assertEqual(ras, {"stare": "gata", "mesaj": "feat(ui): schimb a\n\nclarificare"})
        with self.assertRaises(core.CanalError):
            g.cere_mesaj(self.c, self.sid, "inexistent", ["a.py"])
        self.assertEqual(g._curata('Mesaj de commit: "fix: x"'), "fix: x")


if __name__ == "__main__":
    unittest.main()
