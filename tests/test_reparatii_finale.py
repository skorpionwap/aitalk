#!/usr/bin/env python3
"""Reparațiile finale după verificarea independentă care a blocat push-ul.

Puncte: 1 venv fals în proba_mcp (execuție arbitrară prin doctor), 2 suita
roșie pe comentariul .eval din main.rs, 3 eticheta usage cinstită, 4 TOFU
extensie (ștergere/gol), 5 terminal cleanup pe grup, 6 ocoliri obișnuite ale
gărzii shell, 7 scanare conținut secret, 8 liste sensibile + tokenizer.py,
9 placeholder-uri extensie + răspuns scurt ambiguu, 10 marcheaza_origin
mort/fals, 11 documentație CANAL_PORT/Starea. Fără agenți reali.
"""
import json
import os
import shutil
import subprocess
import sys
import tempfile
import time
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "lib"))

import canal_acp as acp  # noqa: E402
import canal_core as core  # noqa: E402
import canal_doctor as doctor  # noqa: E402
import canal_rulari as rulari  # noqa: E402
import canal_server as srv  # noqa: E402


class Baza(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp(prefix="canal-finale-data-")
        self.addCleanup(shutil.rmtree, self.tmp, True)
        self.proj = tempfile.mkdtemp(prefix="canal-finale-proj-")
        self.addCleanup(shutil.rmtree, self.proj, True)
        self.old = (core.DATA, core.ROOT,
                    os.environ.get("CANAL_CHROME_EXTENSION_ID"))
        core.DATA = self.tmp
        os.environ.pop("CANAL_CHROME_EXTENSION_ID", None)
        srv.Handler._ext_fixata = ("", "")
        self.addCleanup(self._restaureaza)
        self.c = core.connect()
        self.addCleanup(self.c.close)
        self.sid = core.new_session(self.c, "Finale", "test",
                                    project_dir=self.proj)
        for h in ("A", "B"):
            core.join(self.c, self.sid, h, role="dev")

    def _restaureaza(self):
        core.DATA, core.ROOT = self.old[0], self.old[1]
        if self.old[2] is None:
            os.environ.pop("CANAL_CHROME_EXTENSION_ID", None)
        else:
            os.environ["CANAL_CHROME_EXTENSION_ID"] = self.old[2]
        srv.Handler._ext_fixata = ("", "")


class TestDoctorVenv(Baza):
    """Pct. 1: venv fals (script shell + pyvenv.cfg) nu se execută."""

    def setUp(self):
        super().setUp()
        self.root = tempfile.mkdtemp(prefix="canal-finale-root-")
        self.addCleanup(shutil.rmtree, self.root, True)
        shutil.copytree(os.path.join(ROOT, "lib"),
                        os.path.join(self.root, "lib"),
                        ignore=shutil.ignore_patterns("__pycache__", "ui"))
        core.ROOT = self.root
        self.script = os.path.join(self.root, "lib", "canal_mcp.py")
        self.marker = os.path.join(self.tmp, "executat.marker")
        self.home_coerent = os.path.dirname(os.path.realpath(sys.executable))

    def _config(self, command, args=None):
        cfg = {"command": command,
               "args": args if args is not None else [self.script],
               "env": {"CANAL_DATA": self.tmp}}
        with open(os.path.join(self.root, ".mcp.json"), "w") as f:
            json.dump({"mcpServers": {"canal": cfg}}, f)

    def _venv_fals(self, nume, continut_exe, home=None):
        venv = os.path.join(self.tmp, nume)
        os.makedirs(os.path.join(venv, "bin"))
        exe = os.path.join(venv, "bin", "python")
        if callable(continut_exe):
            continut_exe(exe)
        else:
            with open(exe, "w") as f:
                f.write(continut_exe)
            os.chmod(exe, 0o755)
        with open(os.path.join(venv, "pyvenv.cfg"), "w") as f:
            f.write(f"home = {home or self.home_coerent}\n")
        return exe

    def test_venv_fals_shell_nu_se_executa(self):
        exe = self._venv_fals(
            "venv-fals", f"#!/bin/sh\ntouch {self.marker}\n")
        self._config(exe)
        stare, det, _ = doctor.proba_mcp("claude")
        self.assertEqual(stare, doctor.EROARE, det)
        self.assertFalse(os.path.exists(self.marker),
                         "scriptul shell din venv-ul fals a fost executat")
        # aceeași formă, dar cu cale RELATIVĂ în config (venv/bin/python):
        # validarea se face pe calea absolută, tot refuz fără execuție;
        # un venv relativ legitim (symlink spre pythonul real) trece
        for nume, creeaza, asteptat in (
                ("venv-rel-fals",
                 lambda cale: (open(cale, "w").write(
                     f"#!/bin/sh\ntouch {self.marker}\n"),
                     os.chmod(cale, 0o755)), doctor.EROARE),
                ("venv-rel-ok",
                 lambda cale: os.symlink(sys.executable, cale), doctor.OK)):
            venv = os.path.join(self.root, nume)
            os.makedirs(os.path.join(venv, "bin"))
            creeaza(os.path.join(venv, "bin", "python"))
            with open(os.path.join(venv, "pyvenv.cfg"), "w") as f:
                f.write(f"home = {self.home_coerent}\n")
            self._config(f"{nume}/bin/python")
            cwd_vechi = os.getcwd()
            os.chdir(self.root)
            try:
                stare, det, _ = doctor.proba_mcp("claude")
            finally:
                os.chdir(cwd_vechi)
            self.assertEqual(stare, asteptat, (nume, det))
            self.assertFalse(os.path.exists(self.marker))

    def test_venv_copie_shell_elf_nu_e_python(self):
        sh = shutil.which("sh")
        if not sh:
            self.skipTest("fără sh")
        exe = self._venv_fals(
            "venv-sh", lambda cale: (shutil.copy(sh, cale),
                                     os.chmod(cale, 0o755)))
        self._config(exe)
        stare, det, _ = doctor.proba_mcp("claude")
        self.assertEqual(stare, doctor.EROARE, det)

    def test_venv_home_inexistent_sau_gol_refuzat(self):
        for nume, home in (("venv-home-mort", "/nu/exista/nicaieri"),
                           ("venv-home-gol", self.proj)):
            exe = self._venv_fals(
                nume, lambda cale: os.symlink(sys.executable, cale),
                home=home)
            self._config(exe)
            stare, det, _ = doctor.proba_mcp("claude")
            self.assertEqual(stare, doctor.EROARE, (nume, det))

    def test_configuri_legitime_trec(self):
        for command, args in (
                ("python3", [self.script]),
                ("python3", ["-u", self.script]),
                (sys.executable, [self.script])):
            self._config(command, args)
            stare, det, _ = doctor.proba_mcp("claude")
            self.assertEqual(stare, doctor.OK, (command, args, det))
        # venv real, creat de interpretor
        venv = os.path.join(self.tmp, "venv-real")
        r = subprocess.run([sys.executable, "-m", "venv", "--without-pip",
                            venv], capture_output=True, text=True, timeout=120)
        self.assertEqual(r.returncode, 0, r.stderr)
        exe = os.path.join(venv, "bin", "python")
        self.assertTrue(os.path.exists(exe))
        self._config(exe)
        stare, det, _ = doctor.proba_mcp("claude")
        self.assertEqual(stare, doctor.OK, det)

    def test_pth_otravit_in_venv_nu_ruleaza_la_proba(self):
        # symlink spre pythonul real + pyvenv coerent, dar .pth cu import
        # în site-packages: proba rulează cu -S, markerul nu apare
        exe = self._venv_fals(
            "venv-pth", lambda cale: os.symlink(sys.executable, cale))
        venv = os.path.dirname(os.path.dirname(exe))
        site = os.path.join(
            venv, "lib",
            f"python{sys.version_info.major}.{sys.version_info.minor}",
            "site-packages")
        os.makedirs(site)
        with open(os.path.join(site, "evil.pth"), "w") as f:
            f.write(f"import pathlib; pathlib.Path({self.marker!r})"
                    ".write_text('x')\n")
        self._config(exe)
        stare, det, _ = doctor.proba_mcp("claude")
        self.assertEqual(stare, doctor.OK, det)
        self.assertFalse(os.path.exists(self.marker))


class TestUsageCinstit(unittest.TestCase):
    """Pct. 3: ocupare context, nu «buget consumat»."""

    def test_avertisment_tokeni(self):
        parsat = acp.parse_budget("50000 tokeni")
        procent = acp.budget_percent(parsat, {"used": 45000})
        self.assertEqual(procent, 90.0)
        text = acp.avertisment_buget(parsat, "50000 tokeni",
                                     {"used": 45000}, procent)
        self.assertIn("ocupare context 90.0%", text)
        self.assertIn("nu consum cumulat", text)
        self.assertNotIn("consumat", text)

    def test_avertisment_cost(self):
        parsat = acp.parse_budget("2 USD")
        consum = {"used": 10, "cost": {"amount": 1.8, "currency": "USD"}}
        text = acp.avertisment_buget(parsat, "2 USD", consum,
                                     acp.budget_percent(parsat, consum))
        self.assertIn("cost raportat 90.0%", text)


class TestTofuExtensie(Baza):
    """Pct. 4: ștergerea eliberează fixarea; fișierul gol = nefixat."""

    def test_stergere_elibereaza_si_golul_nu_refuza(self):
        h = srv.Handler.__new__(srv.Handler)
        cale = os.path.join(self.tmp, "chrome-extension-id")
        self.assertTrue(h._origin_permis(
            "chrome-extension://extlegitima1", "/api/state"))
        self.assertFalse(h._origin_permis(
            "chrome-extension://extstraina99", "/api/state"))
        # ștergere: fixarea se eliberează, următoarea extensie se fixează
        os.unlink(cale)
        self.assertEqual(srv.Handler._extensie_fixata(), "")
        self.assertTrue(h._origin_permis(
            "chrome-extension://extstraina99", "/api/state"))
        self.assertFalse(h._origin_permis(
            "chrome-extension://extlegitima1", "/api/state"))
        # fișier gol preexistent: nefixat, prima extensie se fixează
        os.unlink(cale)
        open(cale, "w").close()
        self.assertTrue(h._origin_permis(
            "chrome-extension://extlegitima1", "/api/state"))
        with open(cale) as f:
            self.assertEqual(f.read().strip(), "extlegitima1")
        # fișier doar whitespace: la fel
        with open(cale, "w") as f:
            f.write("  \n")
        self.assertTrue(h._origin_permis(
            "chrome-extension://extstraina99", "/api/state"))
        # gunoi non-UTF8 în fișier: refuz curat, fără crash de handler
        with open(cale, "wb") as f:
            f.write(b"\xff\xfe\x00gunoi")
        self.assertFalse(h._origin_permis(
            "chrome-extension://extstraina99", "/api/state"))


class TestTerminalCleanup(Baza):
    """Pct. 5: eșecul parțial omoară grupul, nu doar liderul."""

    def test_copilul_nu_supravietuieste(self):
        acp.ensure_schema(self.c)
        sid, proj = self.sid, self.proj
        pid_copil_cale = os.path.join(proj, "copil.pid")

        class Sup:
            handle = "A"
            cwd = proj

            def db(inner):
                return self.c

            def _post(inner, text):
                pass

            def _close_thread_db(inner):
                pass

            def _inregistreaza_fir(inner, fir):
                pass

            def _cale_in_workspace(inner, path):
                return os.path.realpath(path)

            def _asteapta_owner(inner, titlu, motiv, raw=None):
                return False

        Sup.sid = sid
        manager = acp.TerminalManager(Sup())
        cod = ("import subprocess, sys, time;"
               "p = subprocess.Popen([sys.executable, '-c',"
               " 'import time; time.sleep(30)']);"
               f"open({pid_copil_cale!r}, 'w').write(str(p.pid));"
               "time.sleep(30)")
        original = acp._event

        def crapa_dupa_pornire(*a, **kw):
            # așteptăm copilul pornit, apoi eșecul parțial
            for _ in range(100):
                if os.path.exists(pid_copil_cale):
                    break
                time.sleep(0.1)
            raise RuntimeError("event crapă (test)")

        acp._event = crapa_dupa_pornire
        try:
            with self.assertRaises(RuntimeError):
                manager.create({"command": sys.executable,
                                "args": ["-c", cod], "cwd": proj})
        finally:
            acp._event = original
        with open(pid_copil_cale) as f:
            pid_copil = int(f.read())
        rand = self.c.execute(
            "SELECT pid, status FROM acp_terminals WHERE session=?",
            (sid,)).fetchone()
        self.assertEqual(rand[1], "eroare")
        for pid in (rand[0], pid_copil):
            mort = False
            for _ in range(50):
                try:
                    with open(f"/proc/{pid}/stat") as f:
                        stare = f.read().rsplit(") ", 1)[-1].split()[0]
                    mort = stare == "Z"
                except OSError:
                    mort = True
                if mort:
                    break
                time.sleep(0.1)
            self.assertTrue(mort, f"pid {pid} a supraviețuit cleanup-ului")


class TestGardaShell(Baza):
    """Pct. 6: ocoliri obișnuite pe rezervarea lib/x.py + controale negative."""

    def _loveste(self, cmd):
        rez = os.path.join(self.proj, "lib", "x.py")
        return any(core.cale_atinsa_de(c, rez)
                   for c in core.shell_candidati(cmd, self.proj))

    def test_ocoliri_prinse(self):
        for cmd in (
                "rm lib/{x,y}.py",
                r"rm $'lib/x.py'",
                r"rm $'lib/\x78.py'",
                "bash -c 'rm lib/x.py'",
                'sh -c "rm lib/x.py"',
                "bash -c \"bash -c 'rm lib/x.py'\"",
                "env F=lib/x.py sh -c 'rm $F'",
                "env -i F=lib/x.py bash -lc 'rm $F'",
                "env F=lib/x.py rm $F",
                "F=lib/x.py bash -c 'rm $F'",
                "python3 -c \"open('lib/x.py','w')\"",
                "python3 -c 'open(\"lib/x.py\")'",
                "G=F; F=lib/x.py; rm ${!G}",
                "(cd lib; rm x.py); rm y.py",
                "cd lib; (cd ../docs; cat x.py); cat x.py",
                "bash -c 'cd lib; rm x.py'",
                "sh -c 'rm lib/{x,y}.py'",
        ):
            self.assertTrue(self._loveste(cmd), cmd)

    def test_controale_negative(self):
        for cmd in (
                "cat lib/y.py",
                "cd lib && cat y.py",
                "echo salut",
                "cat docs/x.py",
                "cd docs && cat x.py",
                "(cd lib; cat y.py); cat x.py",
                "(cd docs; cat x.py); cat lib/y.py",
                "bash -c 'cat lib/y.py'",
                "env F=lib/y.py sh -c 'cat $F'",
                "python3 -c \"print('lib/y.py')\"",
                "rm lib/{y,z}.py",
                r"rm $'lib/y.py'",
                "G=F; F=lib/y.py; rm ${!G}",
                "{ cd docs; cat x.py; }",
        ):
            self.assertFalse(self._loveste(cmd), cmd)


class TestSecretContinut(unittest.TestCase):
    """Pct. 7: tipare noi, fără fals-pozitive pe planuri normale."""

    def test_pozitive(self):
        pozitive = [
            "github_pat_" + "11ABCDEFG0aBcDeFgHiJkL_mNoPqRsTuVwXyZ0123456789",
            "Authorization: Bearer " + "abcdef1234567890ABCDEF1234567890",
            "DB_PASSWORD=" + "supersecret123",
            "password=" + "hunter2hunter",
            'password: "S3cret!value"',
            "api_key=" + "abcdef1234567890XYZ",
            ".".join(["eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9",
                      "eyJzdWIiOiIxMjM0NTY3ODkwIiwibmFtZSI6IkpvaG4ifQ",
                      "SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c"]),
            "glpat-" + "abcdef1234567890ABCDEF",
            "AWS_SECRET_ACCESS_KEY=" + "wJalrXUtnFEMI/K7MDENG/bPxRfiCYzEXAMPLE",
        ]
        for text in pozitive:
            self.assertTrue(core.continut_secret_evident(text), text[:40])

    def test_negative_plan_normal(self):
        plan = (
            "# Plan de autentificare\n"
            "Clientul trimite Authorization: Bearer <token> primit la login.\n"
            "DB_PASSWORD= se ia din mediu, nu se scrie în plan; "
            "password=<parola> la fel, api_key=your-api-key-here e exemplu.\n"
            "AWS_SECRET_ACCESS_KEY se setează din vault, api_key: se "
            "configurează local.\n"
            "JWT-ul are forma eyJ... . ... . ...; nu punem tokeni reali "
            "(github_pat_xxxxxxxxxxxx, glpat-xxxxxxxxxxxx).\n"
            "În șablon: password=****, password=changeme, "
            "Authorization: Bearer ...\n"
            "Menționăm private key, token, secret, password fără valori.\n"
            "password: se setează din mediu; db_password = parola-ta "
            "în exemplul de config.\n")
        self.assertEqual(core.continut_secret_evident(plan), "")


class TestListeSensibile(unittest.TestCase):
    """Pct. 8: aws-credentials, .docker/config.json; tokenizer.py liber."""

    def test_pozitive(self):
        for cale in ("/home/u/aws-credentials", "aws-credentials",
                     "/home/u/.docker/config.json", ".docker/config.json",
                     "/x/auth_token.py", "/x/mysecret.txt", "/x/tokens.json",
                     "/x/token.txt", "/x/.env"):
            self.assertTrue(acp.este_cale_sensibila(cale), cale)
        for text in ("cat .docker/config.json", "cat aws-credentials",
                     "citește ~/.docker/config.json te rog"):
            self.assertTrue(acp._cai_sensibile_din_text(text), text)

    def test_negative(self):
        for cale in ("/x/tokenizer.py", "/x/tokenize.py", "/x/secretary.md",
                     "/x/tokenization.md", "/x/docker/config.json",
                     "/x/config.json", "/x/main.py"):
            self.assertFalse(acp.este_cale_sensibila(cale), cale)
        self.assertEqual(acp._cai_sensibile_din_text("cat tokenizer.py"), [])


class TestPlaceholderExtensie(unittest.TestCase):
    """Pct. 9: placeholder-uri noi + ambiguul acceptat doar cu context."""

    HARNESS = r"""
const fs = require('fs'); const vm = require('vm');
const code = fs.readFileSync(__CONTENT_PATH__, 'utf8');
let sent = false; let respText = null; let stopPolls = 0; let stopFor = 0;
const promptEl = {
  tagName: 'TEXTAREA', value: '', textContent: '', disabled: false,
  focus: () => {}, contains: () => false,
  getBoundingClientRect: () => ({width: 200, height: 40}),
  dispatchEvent: function (ev) { return true; }
};
const sendBtn = {disabled: false, contains: () => false,
  getBoundingClientRect: () => ({width: 200, height: 40}),
  click: () => { sent = true; }};
const stopBtn = {disabled: false, contains: () => false,
  getBoundingClientRect: () => (++stopPolls <= stopFor
    ? {width: 200, height: 40} : {width: 0, height: 0}),
  click: () => {}};
const fakeTurn = () => ({closest: () => null, querySelector: () => null,
  cloneNode: () => ({querySelectorAll: () => [], textContent: respText || ''}),
  get innerText() { return respText || ''; }});
function FakeEl() {}
const winObj = {location: {hostname: 'chatgpt.com'},
  HTMLTextAreaElement: FakeEl, HTMLInputElement: FakeEl,
  getSelection: () => ({removeAllRanges: () => {}, addRange: () => {}})};
const ctx = {
  console, setTimeout: (fn, ms) => setTimeout(fn, Math.min(ms, 5)),
  clearTimeout, setInterval, clearInterval, JSON, Object, Array, String,
  Number, Boolean, Error, RegExp, Promise, Date,
  Event: function (t, o) { this.type = t; Object.assign(this, o || {}); },
  InputEvent: function (t, o) { this.type = t; Object.assign(this, o || {}); },
  KeyboardEvent: function (t, o) { this.type = t; Object.assign(this, o || {}); },
  location: {hostname: 'chatgpt.com', href: 'https://chatgpt.com/'},
  document: {
    querySelector: () => null,
    querySelectorAll: (sel) => {
      if (sel.includes('stop') || sel.includes('Stop')) return [stopBtn];
      if (sel.includes('assistant') || sel.includes('markdown')
          || sel.includes('prose') || sel.includes('article')
          || sel.includes('turn')) {
        return (sent && respText !== null) ? [fakeTurn()] : [];
      }
      if (sel.includes('textarea') || sel.includes('prompt-textarea')) return [promptEl];
      if (sel.includes('send') || sel.includes('submit')) return [sendBtn];
      return [];
    },
    getSelection: () => ({removeAllRanges: () => {}, addRange: () => {}}),
    createRange: () => ({selectNodeContents: () => {}, collapse: () => {}})
  },
  window: winObj,
  chrome: {runtime: {onMessage: {addListener: () => {}}}}
};
vm.createContext(ctx);
vm.runInContext(code, ctx);
(async () => { __SCENARIO__ })().catch(e => { console.error(e); process.exit(1); });
"""

    def _ruleaza(self, scenariu):
        node = shutil.which("node")
        if not node:
            self.skipTest("fără node")
        js = (self.HARNESS
              .replace("__CONTENT_PATH__", json.dumps(os.path.join(
                  ROOT, "extensions", "canal-consilier-chrome",
                  "content.js")))
              .replace("__SCENARIO__", scenariu))
        r = subprocess.run([node, "-e", js], capture_output=True, text=True,
                           timeout=60)
        self.assertEqual(r.returncode, 0, r.stderr)
        return json.loads(r.stdout)

    def test_tipare_si_ambiguu(self):
        out = self._ruleaza(r"""
const cases = [
  ['Thought for 5s', true, false], ['Reasoning...', true, false],
  ['Searching...', true, false], ['Analyzing your request', true, false],
  ['Analyzing your request...', true, false],
  ['Se generează răspunsul', true, false],
  ['Se generează răspunsul...', true, false],
  ['Thinking', true, true], ['Scrie', true, true],
  ['Thinking...', true, false],
  ['Thinking about it, recomand X', false, false],
  ['Searching the literature shows results', false, false],
  ['Răspuns final complet', false, false], ['', false, false]
];
console.log(JSON.stringify(cases.map(([t, ph, amb]) =>
  [t, ctx.isPlaceholderText(t), ctx.isAmbiguousPlaceholderText(t), ph, amb])));
""")
        for text, ph, amb, exp_ph, exp_amb in out:
            self.assertEqual((ph, amb), (exp_ph, exp_amb), text)

    def test_ambiguu_acceptat_dupa_generare_tare_nu(self):
        out = self._ruleaza(r"""
const rezultate = [];
// răspuns real scurt ambiguu: generarea se vede, se oprește, text stabil
promptEl.value = ''; sent = false; respText = 'Thinking';
stopPolls = 0; stopFor = 3;
try {
  rezultate.push({ans: await ctx.askWebAi(
    'prompt suficient de lung pentru testul de placeholder',
    {timeoutMs: 5000})});
} catch (e) { rezultate.push({code: e.code}); }
// placeholder tare rămas după oprire: niciodată răspuns
promptEl.value = ''; sent = false; respText = 'Thought for 5s';
stopPolls = 0; stopFor = 3;
try {
  rezultate.push({ans: await ctx.askWebAi(
    'prompt suficient de lung pentru testul de placeholder',
    {timeoutMs: 300})});
} catch (e) { rezultate.push({code: e.code}); }
// ambiguu fără generare văzută: nu se acceptă (poate fi pre-generare)
promptEl.value = ''; sent = false; respText = 'Scrie';
stopPolls = 0; stopFor = 0;
try {
  rezultate.push({ans: await ctx.askWebAi(
    'prompt suficient de lung pentru testul de placeholder',
    {timeoutMs: 300})});
} catch (e) { rezultate.push({code: e.code}); }
console.log(JSON.stringify(rezultate));
""")
        self.assertEqual(out[0], {"ans": "Thinking"})
        self.assertEqual(out[1], {"code": "POST_SEND_TIMEOUT"})
        self.assertEqual(out[2], {"code": "POST_SEND_TIMEOUT"})


class TestOrigin(unittest.TestCase):
    """Pct. 10: origin mort/fals înlocuit, cel valid propagat."""

    def test_origin(self):
        valid = rulari.marcheaza_origin({})["CANAL_ORIGIN_PID"]
        self.assertTrue(valid.startswith(f"{os.getpid()}@"))
        self.assertEqual(
            rulari.marcheaza_origin(
                {"CANAL_ORIGIN_PID": valid})["CANAL_ORIGIN_PID"], valid)
        for fals in ("999999@1", "123@456", "gunoi", "0", "-5@1",
                     f"{os.getpid()}@1"):
            env = rulari.marcheaza_origin({"CANAL_ORIGIN_PID": fals})
            self.assertTrue(
                env["CANAL_ORIGIN_PID"].startswith(f"{os.getpid()}@"), fals)


class TestDocumentatie(unittest.TestCase):
    """Pct. 2 + 11: comentariul .eval și CANAL_PORT/Starea corecte."""

    def _citeste(self, cale):
        with open(os.path.join(ROOT, cale), encoding="utf-8") as f:
            return f.read()

    def test_main_rs_fara_eval(self):
        self.assertNotIn(".eval(", self._citeste("desktop-tauri/src/main.rs"))

    def test_canal_port_corectat(self):
        readme = self._citeste("README.md")
        api = self._citeste("docs/api-local.md")
        self.assertIn("nu mai e respectat de partea desktop", readme)
        self.assertIn("nu respectă", api)
        self.assertNotIn("respectată de nucleul Rust", readme)
        self.assertNotIn("respectat doar de nucleul Rust", api)
        self.assertNotIn("CANAL_PORT` propagat pe jumătate", readme)

    def test_starea_dupa_inchidere(self):
        readme = self._citeste("README.md")
        self.assertIn("istoric, la `181f5092`", readme)
        for reziduu in ("`decide_permission` fără tranzacție",
                        "procesele detașate/orfane tot raportate",
                        "grup de procese lipsă la cleanup-ul Tauri"):
            self.assertNotIn(reziduu, readme)
        for datorie in ("Agenți reali netestați live",
                        "Dualitate web/desktop",
                        "API fără token",
                        "TOFU",
                        "duplicări",
                        "scanare"):
            self.assertIn(datorie, readme)


if __name__ == "__main__":
    unittest.main()
