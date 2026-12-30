"""Conectarea automată a clienților: aplicația scrie ea hook-uri, MCP, skiluri și comanda `canal`; nimic de mână.
Totul rulează într-un $HOME și într-un folder de date de probă: niciodată în ale utilizatorului."""
import json
import os
import subprocess
import sys
import tempfile
import unittest
from unittest import mock

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "lib"))

import canal_conectare as k  # noqa: E402
import canal_doctor as doctor  # noqa: E402


def _l(cale):
    with open(cale) as f:
        return f.read()


def _env(tmp, **extra):
    e = {k_: v for k_, v in os.environ.items() if not k_.startswith("CANAL_") and not k_.endswith("SESSION_ID")}
    e.update(HOME=os.path.join(tmp, "h"), CANAL_DATA=os.path.join(tmp, "data"), **extra)
    return e


class HookulGlobal(unittest.TestCase):
    """Hook-ul instalat în $HOME acționează doar în proiectele cu canal și nu strică niciodată o sesiune."""

    def setUp(self):
        t = tempfile.TemporaryDirectory()
        self.addCleanup(t.cleanup)
        self.tmp = os.path.realpath(t.name)
        for d in ("h", "data", "proiect", "altul"):
            os.makedirs(os.path.join(self.tmp, d))
        self.env = _env(self.tmp)
        self.canal("sesiune", "nou", "Proiect", "--scop", "probă", "--proiect", os.path.join(self.tmp, "proiect"))
        self.sid = "proiect"
        cod = ("import sys; sys.path.insert(0, 'lib'); import canal_core as core, canal_next as nx; "
               "c = core.connect(); nx.apply_playbook(c, 'proiect', 'planificare')")
        r = subprocess.run([sys.executable, "-c", cod], cwd=ROOT, env=self.env, capture_output=True, text=True)
        self.assertEqual(r.returncode, 0, r.stderr)

    def canal(self, *args, intrare=None, env=None):
        p = subprocess.run([sys.executable, os.path.join(ROOT, "canal"), *args], cwd=ROOT, env=env or self.env,
                           input=intrare, capture_output=True, text=True)
        if intrare is None:
            self.assertEqual(p.returncode, 0, f"{args}: {p.stderr}")
        return p

    def hook(self, fisier, *, global_=True, tool="Edit", cwd=None, env=None, comanda=None):
        corp = {"hook_event_name": "PreToolUse", "tool_name": tool,
                "tool_input": {"command": comanda} if comanda else {"file_path": fisier},
                "cwd": cwd or os.path.dirname(fisier or self.tmp)}
        arg = ["hook", "--format", "zcode"] + (["--global"] if global_ else [])
        return self.canal(*arg, intrare=json.dumps(corp), env=env)

    def test_in_afara_proiectului_nu_blocheaza_nimic(self):
        # sesiunea proiectului e în planificare, dar fișierul e într-un alt proiect, fără canal
        p = self.hook(os.path.join(self.tmp, "altul", "x.py"))
        self.assertEqual(p.returncode, 0, p.stderr)
        self.assertEqual(p.stderr, "")

    def test_fara_global_garda_de_faza_nu_blocheaza_in_afara_proiectului(self):
        # review: fără --global garda de fază rula pe TOATE sesiunile deschise; acum doar pe cele al căror proiect conține calea
        p = self.hook(os.path.join(self.tmp, "altul", "x.py"), global_=False)
        self.assertEqual(p.returncode, 0, p.stderr)
        p = self.hook(os.path.join(self.tmp, "proiect", "x.py"), global_=False)
        self.assertEqual(p.returncode, 2)  # în proiectul sesiunii în planificare rămâne blocat

    def test_in_proiect_faza_de_planificare_blocheaza_codul(self):
        p = self.hook(os.path.join(self.tmp, "proiect", "x.py"))
        self.assertEqual(p.returncode, 2)
        self.assertIn("planificare", p.stderr)

    def test_in_proiect_documentele_de_plan_trec(self):
        p = self.hook(os.path.join(self.tmp, "proiect", "docs", "plan.md"))
        self.assertEqual(p.returncode, 0, p.stderr)

    def test_cale_relativa_se_rezolva_fata_de_cwd(self):
        p = self.hook("src/y.py", cwd=os.path.join(self.tmp, "proiect"))
        self.assertEqual(p.returncode, 2)
        p = self.hook("src/y.py", cwd=os.path.join(self.tmp, "altul"))
        self.assertEqual(p.returncode, 0, p.stderr)

    def test_shell_in_afara_proiectului_trece(self):
        p = self.hook(None, tool="Bash", comanda="touch z.py", cwd=os.path.join(self.tmp, "altul"))
        self.assertEqual(p.returncode, 0, p.stderr)

    def test_eroare_interna_nu_blocheaza_in_mod_global(self):
        env = dict(self.env, CANAL_DATA="/proc/nu-exista")
        p = self.hook(os.path.join(self.tmp, "proiect", "x.py"), env=env)
        self.assertEqual(p.returncode, 0, p.stderr)
        p = self.hook(os.path.join(self.tmp, "proiect", "x.py"), global_=False, env=env)
        self.assertEqual(p.returncode, 2)  # fără --global rămâne fail-closed, ca înainte

    def test_session_start_fara_identitate_tace(self):
        corp = {"hook_event_name": "SessionStart", "cwd": os.path.join(self.tmp, "altul")}
        p = self.canal("hook", "--format", "zcode", "--global", intrare=json.dumps(corp))
        self.assertEqual((p.returncode, p.stdout), (0, ""))


class ComenziDeHook(unittest.TestCase):
    def test_varianta_globala_iese_cu_0_daca_aplicatia_a_disparut(self):
        cmd = doctor.hook_comenzi("/nu/exista", "", global_=True)["PreToolUse"]
        self.assertIn("--global", cmd)
        p = subprocess.run(["sh", "-c", cmd], input="{}", capture_output=True, text=True)
        self.assertEqual(p.returncode, 0, "python3 iese cu 2 pe script lipsă, iar clientul ar lua asta drept blocare")

    def test_doctorul_accepta_ambele_variante(self):
        acceptate = doctor.hook_comenzi_acceptate(ROOT, "s")
        self.assertEqual(set(acceptate), {"SessionStart", "PreToolUse", "Stop"})
        for ev, (proiect, global_) in acceptate.items():
            self.assertNotEqual(proiect, global_)
            self.assertIn("--global", global_)


class ConectareaClientilor(unittest.TestCase):
    def setUp(self):
        t = tempfile.TemporaryDirectory()
        self.addCleanup(t.cleanup)
        self.tmp = os.path.realpath(t.name)
        h = os.path.join(self.tmp, "h")
        for d in (".claude", ".zcode", ".config/opencode", ".gemini/antigravity", ".codex", ".local/bin"):
            os.makedirs(os.path.join(h, d))
        os.makedirs(os.path.join(self.tmp, "data"))
        self.proiect = os.path.join(self.tmp, "proiect")
        os.makedirs(os.path.join(self.proiect, ".git"))
        self.h = h
        with open(os.path.join(h, ".claude", "settings.json"), "w") as f:
            json.dump({"model": "x", "theme": "dark"}, f)
        with open(os.path.join(h, ".claude.json"), "w") as f:
            json.dump({"mcpServers": {"altul": {"command": "x"}}}, f)
        p = mock.patch.dict(os.environ, {"HOME": h, "CANAL_DATA": os.path.join(self.tmp, "data"), "PATH": os.environ.get("PATH", "")})
        p.start()
        self.addCleanup(p.stop)
        for nume in [n for n in os.environ if n.startswith("CANAL_") and n != "CANAL_DATA"]:
            q = mock.patch.dict(os.environ)
            q.start()
            self.addCleanup(q.stop)
            os.environ.pop(nume, None)
        pp = mock.patch.object(k, "proiecte", lambda c: [self.proiect])
        pp.start()
        self.addCleanup(pp.stop)

    def test_conecteaza_scrie_totul_si_pastreaza_ce_e_strain(self):
        r = k.conecteaza(object())
        self.assertTrue(r["ok"], r)
        with open(os.path.join(self.h, ".claude", "settings.json")) as f:
            cfg = json.load(f)
        self.assertEqual((cfg["model"], cfg["theme"]), ("x", "dark"))  # setările utilizatorului rămân
        self.assertEqual(set(cfg["hooks"]), {"SessionStart", "PreToolUse", "Stop"})
        self.assertIn("--global", cfg["hooks"]["PreToolUse"][0]["hooks"][0]["command"])
        with open(os.path.join(self.h, ".claude.json")) as f:
            self.assertEqual(set(json.load(f)["mcpServers"]), {"altul", "canal"})  # serverul străin rămâne
        self.assertTrue(os.path.islink(os.path.join(self.h, ".claude", "skills", "canal-agenti")))
        self.assertTrue(os.path.isfile(os.path.join(self.h, ".claude", "skills", "canal-agenti", "SKILL.md")))
        self.assertTrue(os.path.isfile(os.path.join(self.h, ".config", "opencode", "plugins", "canal.js")))
        self.assertTrue(os.path.isfile(os.path.join(self.proiect, ".agents", "hooks.json")))  # Antigravity: în proiect, scris de aplicație
        with open(os.path.join(self.proiect, ".git", "info", "exclude")) as f:
            self.assertIn(".agents/hooks.json", f.read())  # nu apare în git status
        st = k.stare(object())
        self.assertTrue(st["ok"], st)

    def test_fisierele_versionate_ale_proiectului_nu_se_ating(self):
        env = dict(os.environ, GIT_AUTHOR_NAME="t", GIT_AUTHOR_EMAIL="t@t", GIT_COMMITTER_NAME="t", GIT_COMMITTER_EMAIL="t@t")
        subprocess.run(["git", "init", "-q", self.proiect], check=True, env=env)
        os.makedirs(os.path.join(self.proiect, ".agents"))
        hooks = os.path.join(self.proiect, ".agents", "hooks.json")
        with open(hooks, "w") as f:
            f.write('{"hooks": {"al": "proiectului"}}\n')
        subprocess.run(["git", "-C", self.proiect, "add", ".agents/hooks.json"], check=True, env=env)
        subprocess.run(["git", "-C", self.proiect, "commit", "-q", "-m", "x"], check=True, env=env)
        r = k.conecteaza(object())
        self.assertEqual(_l(hooks), '{"hooks": {"al": "proiectului"}}\n')  # neatins
        self.assertFalse(os.path.exists(hooks + ".bak"))
        self.assertTrue(any("lăsat neatins" in p.get("detaliu", "") for p in r["pasi"]), r["pasi"])
        subprocess.run(["git", "-C", self.proiect, "status", "--porcelain"], check=True, env=env)

    # ── fișiere versionate: protecția stă în instalator, pe fiecare fișier, și nu se bazează pe «.git» director ──
    ENV_GIT = dict(os.environ, GIT_AUTHOR_NAME="t", GIT_AUTHOR_EMAIL="t@t", GIT_COMMITTER_NAME="t", GIT_COMMITTER_EMAIL="t@t")

    def _repo(self, dir_, *versionate):
        """Un depozit real; `versionate` = {cale: text} comise în el."""
        shutil_rm = __import__("shutil").rmtree
        shutil_rm(dir_, ignore_errors=True)
        os.makedirs(dir_)
        subprocess.run(["git", "init", "-q", dir_], check=True, env=self.ENV_GIT)
        for rel, text in versionate:
            cale = os.path.join(dir_, rel)
            os.makedirs(os.path.dirname(cale), exist_ok=True)
            with open(cale, "w") as f:
                f.write(text)
            subprocess.run(["git", "-C", dir_, "add", rel], check=True, env=self.ENV_GIT)
        subprocess.run(["git", "-C", dir_, "commit", "-q", "-m", "x", "--allow-empty"], check=True, env=self.ENV_GIT)

    def test_worktree_cu_git_fisier_nu_se_rescrie(self):
        principal = os.path.join(self.tmp, "principal")
        self._repo(principal, (".agents/hooks.json", '{"hooks": {"al": "proiectului"}}\n'))
        wt = os.path.join(self.tmp, "wt")
        subprocess.run(["git", "-C", principal, "worktree", "add", "-q", wt], check=True, env=self.ENV_GIT)
        self.assertTrue(os.path.isfile(os.path.join(wt, ".git")))  # în worktree, «.git» e fișier
        with mock.patch.object(k, "proiecte", lambda c: [wt]):
            k.conecteaza(object())
        self.assertEqual(_l(os.path.join(wt, ".agents", "hooks.json")), '{"hooks": {"al": "proiectului"}}\n')

    def test_git_care_nu_raspunde_nu_inseamna_nu_e_versionat(self):
        proiect = os.path.join(self.tmp, "p2")
        self._repo(proiect, (".agents/hooks.json", '{"hooks": {}}\n'))
        with mock.patch.object(k.subprocess, "run", side_effect=subprocess.TimeoutExpired("git", 10)):
            self.assertTrue(k.core.urmarit_de_git(proiect, ".agents/hooks.json"))
        with mock.patch.object(k.subprocess, "run", side_effect=FileNotFoundError("git")):
            self.assertTrue(k.core.urmarit_de_git(proiect, ".agents/hooks.json"))
        # un folder care nu e depozit nu e blocat de asta
        gol = os.path.join(self.tmp, "fara-git")
        os.makedirs(gol)
        with mock.patch.object(k.subprocess, "run", side_effect=FileNotFoundError("git")):
            self.assertFalse(k.core.urmarit_de_git(gol, ".agents/hooks.json"))

    def test_doar_un_fisier_versionat_celalalt_se_instaleaza(self):
        proiect = os.path.join(self.tmp, "p3")
        self._repo(proiect, (".agents/hooks.json", '{"hooks": {"al": "proiectului"}}\n'))
        with mock.patch.object(k, "proiecte", lambda c: [proiect]):
            r = k.conecteaza(object())
        self.assertEqual(_l(os.path.join(proiect, ".agents", "hooks.json")), '{"hooks": {"al": "proiectului"}}\n')
        mcp = os.path.join(proiect, ".agents", "plugins", "canal", "mcp_config.json")
        self.assertTrue(os.path.isfile(mcp), "jumătatea nevăzută de git trebuie instalată")
        self.assertIn("canal_mcp.py", _l(mcp))

    def test_instalatorul_direct_nu_rescrie_fisierul_versionat_decat_la_cerere(self):
        proiect = os.path.join(self.tmp, "p4")
        self._repo(proiect, (".agents/hooks.json", '{"hooks": {"al": "proiectului"}}\n'))
        cmd = [sys.executable, os.path.join(ROOT, "canal"), "instalare", "--client", "antigravity", "--proiect", proiect,
               "--fara-sesiune", "--scrie"]
        r = subprocess.run(cmd, cwd=ROOT, capture_output=True, text=True, env=os.environ.copy())
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertIn("versionat", r.stdout)
        self.assertEqual(_l(os.path.join(proiect, ".agents", "hooks.json")), '{"hooks": {"al": "proiectului"}}\n')
        r = subprocess.run(cmd + ["--chiar-versionat"], cwd=ROOT, capture_output=True, text=True, env=os.environ.copy())
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertIn("check_rezerva.sh", _l(os.path.join(proiect, ".agents", "hooks.json")))

    def test_a_doua_rulare_nu_schimba_nimic(self):
        k.conecteaza(object())
        cai = [os.path.join(self.h, ".claude", "settings.json"), os.path.join(self.h, ".claude.json"),
               os.path.join(self.h, ".zcode", "config.json")]
        inainte = {c: _l(c) for c in cai}
        pasi = [p["pas"] for p in k.conecteaza(object())["pasi"] if "global" in p["pas"] or " în " in p["pas"]]
        self.assertEqual(pasi, [], "nu mai reinstalează ce e deja bun")
        self.assertEqual({c: _l(c) for c in cai}, inainte)

    def test_lansatorul_cu_numele_vechi_se_repara(self):
        cale = os.path.join(self.h, ".local", "bin", "canal")
        with open(cale, "w") as f:
            f.write('#!/bin/sh\nexec python3 "/usr/lib/Canal Agenti/canal" "$@"\n')
        self.assertFalse(k.stare_lansator()["ok"])
        k.repara_lansator()
        self.assertTrue(k.stare_lansator()["ok"])
        self.assertIn(os.path.join(ROOT, "canal"), _l(cale))
        self.assertTrue(os.access(cale, os.X_OK))

    def test_lansatorul_strain_nu_se_atinge(self):
        cale = os.path.join(self.h, ".local", "bin", "canal")
        with open(cale, "w") as f:
            f.write("#!/bin/sh\necho alt program\n")
        k.repara_lansator()
        self.assertEqual(_l(cale), "#!/bin/sh\necho alt program\n")

    def test_skill_al_utilizatorului_cu_acelasi_nume_nu_se_suprascrie(self):
        d = os.path.join(self.h, ".claude", "skills", "canal-agenti")
        os.makedirs(d)
        with open(os.path.join(d, "SKILL.md"), "w") as f:
            f.write("al meu")
        k.repara_skiluri()
        self.assertFalse(os.path.islink(d))
        self.assertEqual(_l(os.path.join(d, "SKILL.md")), "al meu")

    def test_legaturile_vechi_ale_aplicatiei_se_curata(self):
        folder = os.path.join(self.h, ".claude", "skills")
        os.makedirs(folder)
        os.symlink(os.path.join(ROOT, ".agents", "skills", "canal-disparut"), os.path.join(folder, "canal-disparut"))
        k.repara_skiluri()
        self.assertFalse(os.path.lexists(os.path.join(folder, "canal-disparut")))

    def test_nu_porneste_singura_in_afara_aplicatiei_instalate(self):
        with mock.patch.dict(os.environ):
            os.environ.pop("AITALK_CONECTARE_AUTO", None)
            self.assertFalse(k.auto_activ())
            self.assertIsNone(k.porneste_in_fundal("test"))
        with mock.patch.dict(os.environ, {"AITALK_CONECTARE_AUTO": "1"}):
            self.assertTrue(k.auto_activ())
            with open(os.path.join(self.tmp, "data", "conectare-dezactivata"), "w"):
                pass
            with mock.patch.object(k.core, "DATA", os.path.join(self.tmp, "data")):
                self.assertFalse(k.auto_activ())  # utilizatorul o poate opri cu un fișier

    def test_codex_in_clienti_si_primeste_mcp(self):
        self.assertIn("codex", k.CLIENTI)
        cfg = os.path.join(self.h, ".codex", "config.toml")
        with open(cfg, "w") as f:
            f.write('model = "gpt-x"\n\n[mcp_servers.altul]\ncommand = "altul"\n')
        r = k.conecteaza(object())
        self.assertTrue(r["ok"], r)
        text = _l(cfg)
        self.assertIn('model = "gpt-x"', text)  # configul utilizatorului rămâne
        self.assertIn("[mcp_servers.altul]", text)
        self.assertIn("[mcp_servers.canal]", text)
        self.assertIn("canal_mcp.py", text)
        k.conecteaza(object())
        self.assertEqual(_l(cfg).count("[mcp_servers.canal]"), 1)  # idempotent
        st = {r_["client"]: r_ for r_ in k.stare(object())["clienti"]}
        self.assertTrue(st["codex"]["ok"], st["codex"])

    def test_integrarile_din_setari_reflecta_starea_reala(self):
        k.conecteaza(object())
        rows = {r["label"]: r for r in k.integrari(object())}
        self.assertTrue(rows["Claude Code"]["configured"])
        self.assertTrue(rows["Comanda canal"]["configured"])
        self.assertTrue(rows["Skiluri ale aplicației"]["configured"])


if __name__ == "__main__":
    unittest.main()
