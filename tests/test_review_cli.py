"""Constatările de review pe CLI-ul `canal`, hook-uri și conectare (unu la unu cu numerele din raport).
Totul rulează într-un HOME / CANAL_DATA temporar: niciodată în ale utilizatorului."""
import importlib.machinery
import importlib.util
import json
import os
import stat
import subprocess
import sys
import tempfile
import unittest
from unittest import mock

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "lib"))

import canal_conectare as k  # noqa: E402
import canal_doctor as doctor  # noqa: E402


def _load_cli():
    loader = importlib.machinery.SourceFileLoader("canal_cli_review_cli", os.path.join(ROOT, "canal"))
    spec = importlib.util.spec_from_loader("canal_cli_review_cli", loader)
    mod = importlib.util.module_from_spec(spec)
    loader.exec_module(mod)
    return mod


cli = _load_cli()


class Baza(unittest.TestCase):
    def setUp(self):
        t = tempfile.TemporaryDirectory()
        self.addCleanup(t.cleanup)
        self.tmp = os.path.realpath(t.name)
        for d in ("h", "data", "proiect", "altul"):
            os.makedirs(os.path.join(self.tmp, d))
        self.h = os.path.join(self.tmp, "h")
        self.env = {x: v for x, v in os.environ.items() if not x.startswith("CANAL_") and not x.endswith("SESSION_ID")}
        self.env.update(HOME=self.h, CANAL_DATA=os.path.join(self.tmp, "data"))

    def canal(self, *args, intrare=None, env=None):
        return subprocess.run([sys.executable, os.path.join(ROOT, "canal"), *args], cwd=ROOT, env=env or self.env,
                              input=intrare, capture_output=True, text=True, timeout=60)

    def ok(self, *args, **kw):
        p = self.canal(*args, **kw)
        self.assertEqual(p.returncode, 0, f"{args}: {p.stderr}")
        return p

    def hook(self, payload, *extra):
        return self.canal("hook", "--format", "zcode", *extra, intrare=json.dumps(payload))


class GardaRezervari(Baza):
    """#1: opencode trimite calea în `filePath`."""

    def setUp(self):
        super().setUp()
        self.p = os.path.join(self.tmp, "proiect")
        self.ok("sesiune", "nou", "S", "--scop", "probă", "--proiect", self.p)
        for de in ("A", "B"):
            self.ok("intra", "--sesiune", "s", "--de", de)
        self.f = os.path.join(self.p, "rez.py")
        self.ok("rezerva", self.f, "--sesiune", "s", "--de", "A")

    def payload(self, cheie):
        return {"hook_event_name": "PreToolUse", "tool_name": "edit", "tool_input": {cheie: self.f}, "cwd": self.p}

    def test_file_path_era_deja_blocat(self):
        self.assertEqual(self.hook(self.payload("file_path"), "--sesiune", "s", "--de", "B").returncode, 2)

    def test_filepath_opencode_e_blocat_pe_fisier_rezervat_de_altul(self):
        for cheie in ("filePath", "file_name", "filename"):
            p = self.hook(self.payload(cheie), "--sesiune", "s", "--de", "B")
            self.assertEqual(p.returncode, 2, f"{cheie}: {p.stdout}{p.stderr}")
            self.assertIn("rezervat", p.stderr)

    def test_filepath_al_proprietarului_trece(self):
        self.assertEqual(self.hook(self.payload("filePath"), "--sesiune", "s", "--de", "A").returncode, 0)


class GardaDeFaza(Baza):
    """#2: garda de fază nu se întinde peste proiecte străine; pluginul opencode e global și cu cwd real."""

    def setUp(self):
        super().setUp()
        self.p = os.path.join(self.tmp, "proiect")
        self.ok("sesiune", "nou", "Plan", "--scop", "probă", "--proiect", self.p)
        cod = ("import sys; sys.path.insert(0, 'lib'); import canal_core as core, canal_next as nx; "
               "c = core.connect(); nx.apply_playbook(c, 'plan', 'planificare')")
        r = subprocess.run([sys.executable, "-c", cod], cwd=ROOT, env=self.env, capture_output=True, text=True)
        self.assertEqual(r.returncode, 0, r.stderr)

    def edit(self, fisier, *extra, cwd=None):
        return self.hook({"hook_event_name": "PreToolUse", "tool_name": "edit",
                          "tool_input": {"filePath": fisier}, "cwd": cwd or os.path.dirname(fisier)}, *extra)

    def test_sesiune_in_planificare_nu_blocheaza_alt_proiect_fara_global(self):
        p = self.edit(os.path.join(self.tmp, "altul", "x.py"))
        self.assertEqual(p.returncode, 0, p.stderr)

    def test_in_proiectul_sesiunii_faza_blocheaza_si_fara_global(self):
        p = self.edit(os.path.join(self.p, "x.py"))
        self.assertEqual(p.returncode, 2)
        self.assertIn("planificare", p.stderr)

    def test_pluginul_opencode_trece_global_si_cwd_real(self):
        text = doctor.plugin_opencode("/r")
        self.assertIn('"--global"', text)
        self.assertIn("directory", text)
        self.assertIn("cwd: directory", text)

    def test_global_in_afara_proiectelor_tace_chiar_cu_eroare_interna(self):
        # eroarea internă (aici: faza nu se poate citi) nu blochează în afara proiectelor cu canal
        corp = {"hook_event_name": "PreToolUse", "tool_name": "edit",
                "tool_input": {"filePath": os.path.join(self.tmp, "altul", "x.py")}, "cwd": os.path.join(self.tmp, "altul")}
        a = cli.argparse.Namespace(format="zcode", de=None, sesiune=None, cale=None, continua=False, limit=20,
                                   nu_avansa=True, global_hook=True)
        with mock.patch.object(cli, "_hook_payload", return_value=corp), \
                mock.patch.object(cli.core, "DATA", self.env["CANAL_DATA"]), \
                mock.patch.object(cli.plan_mod, "get_phase", side_effect=RuntimeError("boom")):
            cli.cmd_hook(a)  # fără SystemExit

    def test_global_in_proiect_cu_canal_ramane_fail_closed(self):
        corp = {"hook_event_name": "PreToolUse", "tool_name": "edit",
                "tool_input": {"filePath": os.path.join(self.p, "x.py")}, "cwd": self.p}
        a = cli.argparse.Namespace(format="zcode", de=None, sesiune=None, cale=None, continua=False, limit=20,
                                   nu_avansa=True, global_hook=True)
        with mock.patch.object(cli, "_hook_payload", return_value=corp), \
                mock.patch.object(cli.core, "DATA", self.env["CANAL_DATA"]), \
                mock.patch.object(cli.plan_mod, "get_phase", side_effect=RuntimeError("boom")):
            with self.assertRaises(SystemExit) as cm:
                cli.cmd_hook(a)
        self.assertEqual(cm.exception.code, 2)

    # #12a
    def test_global_comanda_shell_cu_cale_absoluta_in_proiect_din_cwd_extern_e_vazuta(self):
        self.ok("sesiune", "nou", "Lucru", "--scop", "probă", "--proiect", os.path.join(self.tmp, "altul"))
        for de in ("A", "B"):
            self.ok("intra", "--sesiune", "lucru", "--de", de)
        f = os.path.join(self.tmp, "altul", "z.py")
        self.ok("rezerva", f, "--sesiune", "lucru", "--de", "A")
        os.makedirs(os.path.join(self.tmp, "nicăieri"))
        corp = {"hook_event_name": "PreToolUse", "tool_name": "Bash",
                "tool_input": {"command": f"echo x > {f}"}, "cwd": os.path.join(self.tmp, "nicăieri")}
        p = self.hook(corp, "--global", "--de", "B")
        self.assertEqual(p.returncode, 2, p.stdout + p.stderr)
        self.assertIn("rezervat", p.stderr)


class SesiuneInchide(Baza):
    """#3: `sesiune inchide` fără id nu înseamnă «toate»."""

    def test_inchide_si_redeschide_cer_id(self):
        for act in ("inchide", "redeschide"):
            p = self.canal("sesiune", act)
            self.assertNotEqual(p.returncode, 0)
            self.assertNotIn("Traceback", p.stderr)
            self.assertIn("lipsește id-ul sesiunii", p.stderr)

    def test_inchide_nu_atinge_agentii_cand_lipseste_id(self):
        with mock.patch.object(cli.acp, "inchide_agenti") as ia, mock.patch.object(cli.core, "connect"):
            a = cli.argparse.Namespace(act="inchide", nume=None, forteaza=False)
            with self.assertRaises(SystemExit):
                cli.cmd_sesiune(a)
        ia.assert_not_called()


class Transfera(unittest.TestCase):
    """#4: --mod-permisiune / --rol / --trezire ajung la transfer_agent."""

    def test_optiunile_se_propaga(self):
        a = cli.argparse.Namespace(act="transfera", la="nou", pe="vechi", preset="claude", comanda=None, model=None,
                                   sarcina=None, rol="recenzor", mod_permisiune="intreaba", trezire="chemat",
                                   asteapta=0, de="owner", sesiune="s")
        with mock.patch.object(cli.core, "connect"), mock.patch.object(cli, "sess", return_value="s"), \
                mock.patch.object(cli, "cine", return_value="owner"), \
                mock.patch.object(cli.acp, "transfer_agent",
                                  return_value={"de_la": "vechi", "la": "nou", "mod_transfer": "invitare"}) as tr:
            cli.cmd_acp(a)
        kw = tr.call_args.kwargs
        self.assertEqual((kw.get("mod_permisiune"), kw.get("rol"), kw.get("trezire")), ("intreaba", "recenzor", "chemat"))


class Opreste(unittest.TestCase):
    """#5: pid-ul din .canal.pid se oprește doar dacă e serverul canal."""

    def test_pid_reciclat_nu_primeste_sigterm(self):
        with tempfile.TemporaryDirectory() as t:
            pid_f = os.path.join(t, ".canal.pid")
            with open(pid_f, "w") as f:
                f.write(str(os.getpid()))  # procesul testului: sigur nu e canal_server.py
            a = cli.argparse.Namespace(forteaza=False)
            with mock.patch.object(cli, "PID", pid_f), mock.patch.object(cli.core, "connect"), \
                    mock.patch.object(cli.acp, "inchide_agenti", return_value=[]), \
                    mock.patch.object(cli.os, "kill") as kill:
                cli.cmd_opreste(a)
            kill.assert_not_called()

    def test_serverul_canal_se_recunoaste_dupa_cmdline(self):
        with mock.patch("builtins.open", mock.mock_open(read_data=b"python3\0/x/lib/canal_server.py\0")):
            self.assertTrue(cli._e_serverul_canal(123))
        self.assertFalse(cli._e_serverul_canal(2 ** 22 + 12345))


class FisiereVersionate(Baza):
    """#6: nicio ramură nu rescrie fișierele versionate de git ale proiectului."""

    def setUp(self):
        super().setUp()
        self.p = os.path.join(self.tmp, "proiect")
        subprocess.run(["git", "init", "-q", self.p], check=True, env=self.env)

    def versionat(self, rel, continut='{"al": "proiectului"}\n'):
        cale = os.path.join(self.p, rel)
        os.makedirs(os.path.dirname(cale), exist_ok=True)
        with open(cale, "w") as f:
            f.write(continut)
        subprocess.run(["git", "-C", self.p, "add", rel], check=True, env=self.env)
        return cale, continut

    def instaleaza(self, client):
        return self.ok("instalare", "--client", client, "--scrie", "--proiect", self.p, "--fara-sesiune")

    def test_claude(self):
        mcp, v1 = self.versionat(".mcp.json")
        st, v2 = self.versionat(".claude/settings.json")
        p = self.instaleaza("claude")
        for cale, v in ((mcp, v1), (st, v2)):
            with open(cale) as f:
                self.assertEqual(f.read(), v)
        self.assertIn("lăsat neatins", p.stdout)

    def test_zcode(self):
        cfg, v = self.versionat(".zcode/config.json")
        self.instaleaza("zcode")
        with open(cfg) as f:
            self.assertEqual(f.read(), v)

    def test_opencode(self):
        cfg, v1 = self.versionat(".opencode/opencode.jsonc")
        plug, v2 = self.versionat(".opencode/plugins/canal.js", "// al meu\n")
        self.instaleaza("opencode")
        for cale, v in ((cfg, v1), (plug, v2)):
            with open(cale) as f:
                self.assertEqual(f.read(), v)

    def test_nevesionat_se_scrie_ca_inainte(self):
        self.instaleaza("claude")
        self.assertTrue(os.path.isfile(os.path.join(self.p, ".mcp.json")))
        self.assertTrue(os.path.isfile(os.path.join(self.p, ".claude", "settings.json")))


class BackupSiAtomic(Baza):
    """#7 și #10."""

    def test_backup_pastreaza_originalul(self):
        f = os.path.join(self.tmp, "c.json")
        with open(f, "w") as fh:
            fh.write("orig")
        cli._scrie_text(f, "nou1")
        cli._scrie_text(f, "nou1")  # neschimbat: nici backup, nici scriere
        cli._scrie_text(f, "nou2")
        with open(f + ".bak") as fh:
            self.assertEqual(fh.read(), "orig")
        with open(f) as fh:
            self.assertEqual(fh.read(), "nou2")

    def test_a_doua_instalare_nu_pierde_originalul(self):
        cfg = os.path.join(self.h, ".zcode", "config.json")
        os.makedirs(os.path.dirname(cfg))
        with open(cfg, "w") as fh:
            fh.write('{"al": "utilizatorului"}')
        for _ in range(2):
            self.ok("instalare", "--client", "zcode", "--scrie", "--global")
        with open(cfg + ".bak") as fh:
            self.assertEqual(json.load(fh), {"al": "utilizatorului"})

    def test_claude_json_reciteste_inainte_de_scriere_si_pastreaza_modul(self):
        f = os.path.join(self.tmp, ".claude.json")
        with open(f, "w") as fh:
            json.dump({"projects": {}}, fh)
        os.chmod(f, 0o600)
        stare = {"o_data": False}

        def mutator(cfg):
            cfg.setdefault("mcpServers", {})["canal"] = {"x": 1}
            if not stare["o_data"]:  # Claude Code scrie fișierul în timp ce noi lucrăm
                stare["o_data"] = True
                with open(f, "w") as fh:
                    json.dump({"projects": {}, "scris_de_client": True}, fh)

        cli._actualizeaza_json(f, mutator)
        with open(f) as fh:
            d = json.load(fh)
        self.assertTrue(d.get("scris_de_client"))
        self.assertEqual(d["mcpServers"]["canal"], {"x": 1})
        self.assertEqual(stat.S_IMODE(os.stat(f).st_mode), 0o600)
        self.assertEqual([x for x in os.listdir(self.tmp) if x.startswith(".tmp.")], [])


class AntigravityCorupt(Baza):
    """#8: un MCP corupt nu lasă hook-urile scrise pe jumătate."""

    def test_mcp_corupt_nu_scrie_hooks(self):
        p = os.path.join(self.tmp, "proiect")
        mcp = os.path.join(p, ".agents", "plugins", "canal", "mcp_config.json")
        os.makedirs(os.path.dirname(mcp))
        with open(mcp, "w") as f:
            f.write("{corupt")
        r = self.canal("instalare", "--client", "antigravity", "--scrie", "--proiect", p, "--fara-sesiune")
        self.assertNotEqual(r.returncode, 0)
        self.assertFalse(os.path.exists(os.path.join(p, ".agents", "hooks.json")), r.stdout)


class Skiluri(Baza):
    """#9: nu ștergem ce nu e al aplicației; «ocupat de utilizator» nu ține ok=False."""

    def setUp(self):
        super().setUp()
        self.folder = os.path.join(self.h, ".claude", "skills")
        os.makedirs(self.folder)
        self.n = k._skiluri_aplicatiei()[0]
        self.cale = os.path.join(self.folder, self.n)
        self.patch = mock.patch.dict(os.environ, {"HOME": self.h})
        self.patch.start()
        self.addCleanup(self.patch.stop)

    def test_legatura_utilizatorului_spre_alt_loc_nu_se_sterge(self):
        alt = os.path.join(self.tmp, "skilul-meu")
        os.makedirs(alt)
        os.symlink(alt, self.cale)
        k.repara_skiluri(["claude"])
        self.assertTrue(os.path.islink(self.cale))
        self.assertEqual(os.path.realpath(self.cale), alt)
        st = k.stare_skiluri(["claude"])[0]
        self.assertIn(self.n, st["ocupate"])
        self.assertTrue(st["ok"])  # nu rămâne ok=False în buclă
        self.assertIn("utilizator", st["detaliu"])

    def test_director_real_cu_acelasi_nume_nu_tine_ok_pe_fals(self):
        os.makedirs(self.cale)
        k.repara_skiluri(["claude"])
        st = k.stare_skiluri(["claude"])[0]
        self.assertTrue(os.path.isdir(self.cale) and not os.path.islink(self.cale))
        self.assertEqual(st["ocupate"], [self.n])
        self.assertTrue(st["ok"])
        self.assertEqual(st["lipsa"], [])

    def test_legatura_veche_a_aplicatiei_se_reface(self):
        os.symlink(os.path.join(self.tmp, "vechi", ".agents", "skills", self.n), self.cale)
        self.assertIn(self.n, k.stare_skiluri(["claude"])[0]["lipsa"])
        k.repara_skiluri(["claude"])
        self.assertEqual(os.path.realpath(self.cale), os.path.realpath(os.path.join(ROOT, ".agents", "skills", self.n)))


class CliMesaje(Baza):
    """#11: help și erori fără traceback."""

    def helptext(self, *args):
        return self.ok(*args, "--help").stdout

    def test_help_mod_permisiune_nu_repeta_deplin(self):
        t = " ".join(self.helptext("agent").split())
        i = t.index("legea permisiunilor")
        zona = t[i:i + 500]
        self.assertEqual(zona.count("deplin (lege"), 0)  # a doua «deplin» pretindea alt mod
        self.assertEqual(zona.split("intreaba")[0].count("deplin"), 1)

    def test_help_preset_mentioneaza_ollama(self):
        self.assertIn("ollama", " ".join(self.helptext("agent").split()).split("--preset")[1][:300])

    def test_descrierea_acp_listeaza_reporneste(self):
        self.assertIn("reporneste", self.ok("--help").stdout)

    def test_continut_json_invalid_e_eroare_clara(self):
        self.ok("sesiune", "nou", "S", "--scop", "probă")
        p = self.canal("acp", "elicitare", "--sesiune", "s", "--de", "owner", "--id", "1",
                       "--actiune", "accept", "--continut", "{nu-e-json")
        self.assertNotEqual(p.returncode, 0)
        self.assertNotIn("Traceback", p.stderr)
        self.assertIn("eroare:", p.stderr)

    def test_imagine_inexistenta_e_eroare_clara(self):
        a = cli.argparse.Namespace(act="prompt", pe="x", imagine="/nu/exista.png", audio=None, context=None,
                                   link=None, text="salut", fisier=None, asteapta=0, de="owner", sesiune="s")
        with mock.patch.object(cli.core, "connect"), mock.patch.object(cli, "sess", return_value="s"), \
                mock.patch.object(cli, "cine", return_value="owner"), \
                mock.patch.object(cli.acp, "verifica_control"):
            with self.assertRaises(cli.core.CanalError) as cm:
                cli.cmd_acp(a)
        self.assertIn("--imagine", str(cm.exception))


if __name__ == "__main__":
    unittest.main()
