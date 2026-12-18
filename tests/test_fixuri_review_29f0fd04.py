#!/usr/bin/env python3
"""Regresii pentru constatările review-ului 2026-12-18-29f0fd04 (branch muse/fixuri-review-29f0fd04).

Fiecare test reproduce o constatare deschisă din review: garda opencode globală moartă tăcut,
canal_intra ca owner/eliminat, merge hook-uri atipic, symlink rupt la scriere, tmp fix la documente,
request_changes aplicat înainte de eșec, coada extensiei blocată de un mesaj otrăvit, diverse mici.
Trezirea extensiei doar la @mențiune explicită e comportament dorit (decizia owner-ului), nu se testează
ca defect — harness-ul de extensie folosește mesaje cu @consilier-web, cum se folosește în realitate.
"""
import importlib.machinery
import importlib.util
import json
import os
import shutil
import subprocess
import sys
import tempfile
import threading
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "lib"))

import canal_core as core  # noqa: E402
import canal_doctor as doctor  # noqa: E402
import canal_identitate as ident  # noqa: E402
import canal_invitatie as inv  # noqa: E402
import canal_mcp as mcp_mod  # noqa: E402
import canal_next as next_mod  # noqa: E402
import canal_plan as plan_mod  # noqa: E402


def _load_cli():
    loader = importlib.machinery.SourceFileLoader("canal_cli_fixuri", os.path.join(ROOT, "canal"))
    spec = importlib.util.spec_from_loader("canal_cli_fixuri", loader)
    mod = importlib.util.module_from_spec(spec)
    loader.exec_module(mod)
    return mod


cli = _load_cli()
NODE = shutil.which("node")


class Baza(unittest.TestCase):
    def setUp(self):
        self.td = tempfile.TemporaryDirectory()
        self.addCleanup(self.td.cleanup)
        self.old_data = core.DATA
        core.DATA = self.td.name
        self.c = core.connect()
        self.sid = core.new_session(self.c, "Fixuri", "test")
        core.join(self.c, self.sid, "agent1", role="dev")
        core.join(self.c, self.sid, "agent2", role="rev")

    def tearDown(self):
        self.c.close()
        core.DATA = self.old_data
        self.td.cleanup()


@unittest.skipUnless(NODE, "node lipsește")
class PluginOpencodeGlobal(Baza):
    """Pluginul instalat global (~/.config/opencode/plugins/) trebuie să găsească garda canalului
    (ROOT copt la instalare) și să eșueze închis, cu mesaj clar, dacă scriptul lipsește."""

    def _ruleaza_plugin(self, canal_root, plugin_dir):
        os.makedirs(plugin_dir, exist_ok=True)
        plugin_path = os.path.join(plugin_dir, "canal.js")
        with open(plugin_path, "w", encoding="utf-8") as f:
            f.write(doctor.plugin_opencode(canal_root))
        harness = os.path.join(self.td.name, "harness.mjs")
        with open(harness, "w", encoding="utf-8") as f:
            f.write(
                "import { pathToFileURL } from 'url'\n"
                "const mod = await import(pathToFileURL(process.argv[2]).href)\n"
                "const hooks = await mod.CanalPlugin()\n"
                "try {\n"
                "  await hooks['tool.execute.before']({tool: 'edit'}, {tool: 'edit', input: {file_path: 'x.py'}})\n"
                "  console.log('PERMIS')\n"
                "} catch (e) { console.log('BLOCAT: ' + e.message) }\n"
            )
        r = subprocess.run([NODE, harness, plugin_path], capture_output=True, text=True, timeout=30)
        self.assertEqual(r.returncode, 0, r.stderr)
        return r.stdout.strip()

    def _canal_root_cu_garda(self, exit_code):
        canal_root = os.path.join(self.td.name, "canal-root")
        hooks = os.path.join(canal_root, ".agents", "hooks")
        os.makedirs(hooks, exist_ok=True)
        with open(os.path.join(hooks, "check_rezerva.sh"), "w", encoding="utf-8") as f:
            f.write(f"#!/usr/bin/env bash\ncat >/dev/null\necho 'BLOCAT-test-rezervat' >&2\nexit {exit_code}\n")
        return canal_root

    def test_plugin_global_gaseste_garda_si_blocheaza(self):
        canal_root = self._canal_root_cu_garda(2)
        global_dir = os.path.join(self.td.name, "home", ".config", "opencode", "plugins")
        out = self._ruleaza_plugin(canal_root, global_dir)
        self.assertIn("BLOCAT", out)
        self.assertIn("BLOCAT-test-rezervat", out)

    def test_plugin_global_permite_cand_garda_spune_da(self):
        canal_root = self._canal_root_cu_garda(0)
        global_dir = os.path.join(self.td.name, "home", ".config", "opencode", "plugins")
        self.assertEqual(self._ruleaza_plugin(canal_root, global_dir), "PERMIS")

    def test_plugin_fara_script_eșueaza_inchis_nu_tacut(self):
        canal_root = os.path.join(self.td.name, "canal-mutat")  # fără .agents/hooks/check_rezerva.sh
        os.makedirs(canal_root, exist_ok=True)
        global_dir = os.path.join(self.td.name, "home", ".config", "opencode", "plugins")
        out = self._ruleaza_plugin(canal_root, global_dir)
        self.assertIn("BLOCAT", out)
        self.assertIn("garda de rezervări nu poate rula", out)
        self.assertIn("canal instalare --client opencode --scrie", out)


class CanalIntra(Baza):
    def setUp(self):
        super().setUp()
        self._cid = ident.client_id
        ident.client_id = lambda: ""

    def tearDown(self):
        ident.client_id = self._cid
        super().tearDown()

    def test_canal_intra_refuza_owner(self):
        with self.assertRaises(core.CanalError):
            mcp_mod.tool_intra(self.c, {"sesiune": self.sid, "handle": "owner"})

    def test_canal_intra_nu_reactiveaza_eliminat(self):
        core.set_participant_status(self.c, self.sid, "agent2", "eliminat")
        with self.assertRaises(core.CanalError):
            mcp_mod.tool_intra(self.c, {"sesiune": self.sid, "handle": "agent2"})
        status = self.c.execute(
            "SELECT status FROM participants WHERE session=? AND handle='agent2'", (self.sid,)).fetchone()[0]
        self.assertEqual(status, "eliminat")

    def test_canal_intra_agent_nou_merge(self):
        r = mcp_mod.tool_intra(self.c, {"sesiune": self.sid, "handle": "agent3", "rol": "extern"})
        self.assertTrue(r["ok"])


class MergeHookuriAtipic(Baza):
    def test_grupuri_atipice_pastrate_mixt_curatat_idempotent(self):
        events = {
            "PreToolUse": {"matcher": "Edit", "hooks": [
                {"type": "command", "command": "echo propriu"},
                {"type": "command", "command": 'python3 "/x/canal" hook --format zcode'},
            ]},
            "Stop": "hook-strain-ca-string",
            "SessionStart": [{"hooks": "nu-e-lista"}, 42,
                             {"command": 'python3 "/x/canal" hook --format zcode'}],
        }
        cli._scrie_hookuri(events, {"PreToolUse": 'python3 "/x/canal" hook --format zcode --nou', "Stop": 'python3 "/x/canal" hook --format zcode --nou', "SessionStart": 'python3 "/x/canal" hook --format zcode --nou'})
        pre = events["PreToolUse"]
        self.assertEqual(pre[0]["hooks"], [{"type": "command", "command": "echo propriu"}])  # mixt: străinul rămâne
        self.assertEqual(pre[-1]["hooks"][0]["command"], 'python3 "/x/canal" hook --format zcode --nou')
        self.assertIn("hook-strain-ca-string", events["Stop"])  # străinul atipic nu se pierde
        self.assertIn({"hooks": "nu-e-lista"}, events["SessionStart"])
        self.assertIn(42, events["SessionStart"])
        # grupul doar-al-nostru a fost înlocuit, nu dublat
        comenzi = [h["command"] for g in events["SessionStart"] if isinstance(g, dict)
                   for h in g.get("hooks", []) if isinstance(h, dict)]
        self.assertEqual(comenzi, ['python3 "/x/canal" hook --format zcode --nou'])
        copie = json.loads(json.dumps(events))
        cli._scrie_hookuri(events, {"PreToolUse": 'python3 "/x/canal" hook --format zcode --nou', "Stop": 'python3 "/x/canal" hook --format zcode --nou', "SessionStart": 'python3 "/x/canal" hook --format zcode --nou'})
        self.assertEqual(events, copie)  # idempotent

    def test_container_atipic_mesaj_prietenos_nu_traceback(self):
        with self.assertRaises(SystemExit) as ctx:
            cli._cere_dict({"hooks": ["nu", "dict"]}, "hooks", "/tmp/settings.json")
        self.assertIn("nu e un obiect JSON", str(ctx.exception))


class ScrieriAtomice(Baza):
    def test_scrie_json_prin_symlink_nu_peste_el(self):
        tinta = os.path.join(self.td.name, "dotfiles-settings.json")
        with open(tinta, "w", encoding="utf-8") as f:
            f.write('{"vechi": true}\n')
        link = os.path.join(self.td.name, "settings.json")
        os.symlink(tinta, link)
        cli._scrie_json(link, {"nou": 1})
        self.assertTrue(os.path.islink(link))
        with open(tinta, encoding="utf-8") as f:
            self.assertEqual(json.load(f), {"nou": 1})
        self.assertTrue(os.path.isfile(tinta + ".bak"))

    def test_scrie_text_backup_si_continut(self):
        cale = os.path.join(self.td.name, "plugins", "canal.js")
        cli._scrie_text(cale, "// v1\n")
        cli._scrie_text(cale, "// v2\n")
        with open(cale, encoding="utf-8") as f:
            self.assertEqual(f.read(), "// v2\n")
        with open(cale + ".bak", encoding="utf-8") as f:
            self.assertEqual(f.read(), "// v1\n")

    def test_save_skill_atomic_backup_prin_symlink(self):
        root = os.path.join(self.td.name, "repo")
        sdir = os.path.join(root, ".agents", "skills", "s1")
        os.makedirs(sdir)
        tinta = os.path.join(self.td.name, "skill-real.md")
        with open(tinta, "w", encoding="utf-8") as f:
            f.write("# vechi\n")
        os.symlink(tinta, os.path.join(sdir, "SKILL.md"))
        next_mod.save_skill("s1", "# nou", root=root)
        self.assertTrue(os.path.islink(os.path.join(sdir, "SKILL.md")))
        with open(tinta, encoding="utf-8") as f:
            self.assertEqual(f.read(), "# nou\n")
        self.assertTrue(os.path.isfile(tinta + ".bak"))


class Documente(Baza):
    def test_save_doc_tmp_unic_si_list_docs_ignora_tmp(self):
        core.save_doc(self.c, self.sid, "doc.md", "v1")
        d = core.docs_dir(self.sid)
        with open(os.path.join(d, ".tmp.doc.md.ramas"), "w", encoding="utf-8") as f:
            f.write("crash")
        nume = [x["name"] for x in core.list_docs(self.sid)]
        self.assertEqual(nume, ["doc.md"])
        core.save_doc(self.c, self.sid, "doc.md", "v2")
        self.assertEqual(core.read_doc(self.sid, "doc.md"), "v2")
        tmp_ramase = [n for n in os.listdir(d) if n.startswith(".tmp.") and n != ".tmp.doc.md.ramas"]
        self.assertEqual(tmp_ramase, [])

    def test_save_doc_concurent_acelasi_document(self):
        erori = []

        def scrie(i):
            try:
                c = core.connect()
                try:
                    for _ in range(10):
                        core.save_doc(c, self.sid, "doc.md", f"continut-{i}")
                finally:
                    c.close()
            except Exception as e:  # noqa: BLE001
                erori.append(e)

        fire = [threading.Thread(target=scrie, args=(i,)) for i in range(4)]
        for t in fire:
            t.start()
        for t in fire:
            t.join()
        self.assertEqual(erori, [])
        self.assertIn(core.read_doc(self.sid, "doc.md"), {f"continut-{i}" for i in range(4)})
        d = core.docs_dir(self.sid)
        self.assertEqual([n for n in os.listdir(d) if n.startswith(".tmp.")], [])


class DiverseMici(Baza):
    def test_numar_refuza_bool_si_float_neintreg(self):
        for v in (True, False, 1.5, "abc"):
            with self.assertRaises(core.CanalError, msg=repr(v)):
                mcp_mod._numar(v, "mesaj")
        self.assertEqual(mcp_mod._numar(3, "mesaj"), 3)
        self.assertEqual(mcp_mod._numar(3.0, "mesaj"), 3)
        self.assertEqual(mcp_mod._numar("3", "mesaj"), 3)

    def test_tool_post_raspuns_la_invalid_canal_error(self):
        with self.assertRaises(core.CanalError):
            mcp_mod.tool_post(self.c, {"sesiune": self.sid, "handle": "agent1",
                                       "text": "salut", "raspuns_la": "abc"})
        with self.assertRaises(core.CanalError):
            mcp_mod.tool_post(self.c, {"sesiune": self.sid, "handle": "agent1",
                                       "text": "salut", "raspuns_la": True})

    def test_invitatie_handle_quotat_in_comenzi(self):
        t = inv.build(self.c, self.sid, handle="x; rm -rf /", url="http://127.0.0.1:8766/")
        self.assertIn("'x; rm -rf /'", t)
        self.assertNotIn("--de x;", t)

    def test_request_changes_autor_eliminat_nu_aplica_nimic(self):
        plan_mod.submit_plan(self.c, self.sid, "agent1", "plan.md", "Plan", "# Plan\n## Pas 1\n")
        core.set_participant_status(self.c, self.sid, "agent1", "eliminat")
        with self.assertRaises(core.CanalError):
            plan_mod.request_changes(self.c, self.sid, "plan.md", author="owner", summary="schimbă")
        status = self.c.execute(
            "SELECT status FROM plans WHERE session=? AND doc_name='plan.md'", (self.sid,)).fetchone()[0]
        self.assertNotEqual(status, "modificari_cerute")

    def test_check_rezerva_sesiune_nu_e_cale(self):
        core.reserve(self.c, self.sid, "agent2", ["fisier-rezervat.py"], "al lui agent2")
        env = dict(os.environ, CANAL_DATA=self.td.name)
        env.pop("CANAL_DE", None)
        payload = json.dumps({"hookEventName": "PreToolUse", "toolName": "edit",
                              "tool_input": {"file_path": os.path.join(ROOT, "fisier-rezervat.py")}})
        script = os.path.join(ROOT, ".agents", "hooks", "check_rezerva.sh")
        r = subprocess.run(["bash", script, "--sesiune", self.sid, "--de", "agent1"],
                           input=payload, capture_output=True, text=True, env=env, timeout=30)
        self.assertEqual(r.returncode, 2, r.stdout + r.stderr)
        self.assertIn("BLOCAT", r.stderr)


@unittest.skipUnless(NODE, "node lipsește")
class ExtensieCoada(unittest.TestCase):
    """Harness Node: background.js cu chrome/fetch stub-uite. Mesaj otrăvit + mesaj bun, ambele cu
    @consilier-web: bunul trece din primul poll, otrăvitul e încercat de 3 ori, apoi dead-letter."""

    HARNESS = r"""
const fs = require('fs'); const vm = require('vm');
const scenario = JSON.parse(process.env.SCENARIO);
let storage = {...scenario.storage};
let messages = scenario.messages.map(m => ({...m}));
let posts = [], sends = [], stateFetches = 0, alarmCb = null;
const chrome = {
  storage: {local: {
    get: async defaults => ({...defaults, ...storage}),
    set: async patch => { storage = {...storage, ...patch}; },
  }},
  alarms: {get: (n, cb) => cb({name: n}), create: () => {}, onAlarm: {addListener: cb => { alarmCb = cb; }}},
  runtime: {onInstalled: {addListener: () => {}}, onStartup: {addListener: () => {}},
            onMessage: {addListener: () => {}}, getPlatformInfo: async () => ({})},
  tabs: {
    query: async () => [{id: 1, url: 'https://muse.ai/chat', active: true, lastAccessed: 1}],
    sendMessage: async (id, msg) => {
      sends.push(msg.prompt);
      if (msg.prompt.includes('Mesaj direct către tine (#1')) throw new Error('tab mort');
      return {ok: true, reply: 'răspuns bun'};
    },
  },
  scripting: {executeScript: async () => {}},
};
const fetchStub = async (url, opts = {}) => {
  const u = String(url);
  if (u.includes('/api/state')) {
    stateFetches++;
    return {ok: true, json: async () => ({session: {name: 's', goal: 'g'}, memory: [], messages})};
  }
  if (u.includes('/api/join')) return {ok: true, json: async () => ({ok: true})};
  if (u.includes('/api/post')) {
    const body = JSON.parse(opts.body);
    const n = 100 + posts.length;
    posts.push({...body, n});
    messages.push({n, de: body.de, catre: body.catre, tip: body.tip, raspuns_la: body.raspuns_la, text: body.text});
    return {ok: true, json: async () => ({ok: true, n})};
  }
  throw new Error('fetch neașteptat: ' + u);
};
const ctx = vm.createContext({chrome, fetch: fetchStub, console, setInterval, clearInterval,
                              AbortSignal, URL, Date, JSON, Math, Promise, RegExp, Set, Map, Error});
vm.runInContext(fs.readFileSync(process.argv[2], 'utf8'), ctx);
(async () => {
  for (let i = 0; i < scenario.polls; i++) {
    alarmCb({name: 'canal-poll'});
    await new Promise(r => setTimeout(r, 120));
  }
  console.log(JSON.stringify({posts, sends: sends.length,
    sendsPoison: sends.filter(p => p.includes('Mesaj direct către tine (#1')).length,
    stateFetches, storage}));
})();
"""

    def _ruleaza(self, scenario):
        with tempfile.TemporaryDirectory() as td:
            harness = os.path.join(td, "harness.cjs")
            with open(harness, "w", encoding="utf-8") as f:
                f.write(self.HARNESS)
            env = dict(os.environ, SCENARIO=json.dumps(scenario))
            r = subprocess.run(
                [NODE, harness, os.path.join(ROOT, "extensions", "canal-consilier-chrome", "background.js")],
                capture_output=True, text=True, env=env, timeout=60)
            self.assertEqual(r.returncode, 0, r.stderr)
            return json.loads(r.stdout.strip().splitlines()[-1])

    def test_mesaj_otravit_nu_blocheaza_coada_si_ajunge_dead_letter(self):
        out = self._ruleaza({
            "polls": 4,
            "storage": {"sessionId": "s", "handle": "consilier-web", "autoReply": True,
                        "lastMsgBySession": {"s": 0}},
            "messages": [
                {"n": 1, "de": "owner", "catre": "consilier-web", "tip": "info",
                 "text": "@consilier-web otravit"},
                {"n": 2, "de": "owner", "catre": "consilier-web", "tip": "info",
                 "text": "@consilier-web bun"},
            ],
        })
        # bunul a trecut o singură dată, din primul poll; otrăvitul încercat de exact 3 ori, apoi sărit
        self.assertEqual([p["raspuns_la"] for p in out["posts"]], [2])
        self.assertEqual(out["sendsPoison"], 3)
        self.assertGreaterEqual(out["storage"]["lastMsgBySession"]["s"], 2)  # cursorul a trecut de ambele
        self.assertEqual(len(out["storage"]["deadLetters"]), 1)
        self.assertEqual(out["storage"]["deadLetters"][0]["n"], 1)
        self.assertIn("dead-letter", out["storage"]["lastStatus"])
        # context proaspăt per mesaj: mai multe fetch-uri de state decât poll-uri
        self.assertGreater(out["stateFetches"], 4)

    def test_raspuns_deja_postat_nu_se_dubleaza(self):
        out = self._ruleaza({
            "polls": 2,
            "storage": {"sessionId": "s", "handle": "consilier-web", "autoReply": True,
                        "lastMsgBySession": {"s": 0}},
            "messages": [
                {"n": 2, "de": "owner", "catre": "consilier-web", "tip": "info",
                 "text": "@consilier-web bun"},
                {"n": 3, "de": "consilier-web", "catre": "owner", "tip": "propunere",
                 "raspuns_la": 2, "text": "răspuns deja postat"},
            ],
        })
        self.assertEqual(out["posts"], [])
        self.assertEqual(out["sends"], 0)
        self.assertEqual(out["storage"]["lastMsgBySession"]["s"], 3)


if __name__ == "__main__":
    unittest.main(verbosity=2)
