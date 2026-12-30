#!/usr/bin/env python3
"""Teste pentru modulele Next Level (`lib/canal_next.py`):
- Memorie persistenta de proiect (`Decizii & Capcane`)
- Acorduri explicite (`REGULI §7`)
- Watchdog `git status`
- Semafor `Definition of Done`
"""
import os
import subprocess
import sys
import tempfile
import unittest
from unittest import mock

# Gardă contra capcanei din memoria #19/#44: o rulare în mediul agentului nu trebuie să scrie
# niciodată în baza live. CANAL_DB nu are ce căuta în teste (core ar prefera-l peste orice);
# CANAL_DATA se păstrează doar când e o bază de test (poarta serială), nu default-ul live.
_livedata = os.path.abspath(os.path.expanduser("~/.local/share/local.canal.agenti/data"))
os.environ.pop("CANAL_DB", None)
if not os.environ.get("CANAL_DATA") or os.path.abspath(os.environ["CANAL_DATA"]) == _livedata:
    os.environ["CANAL_DATA"] = tempfile.mkdtemp(prefix="canal-test-next-")

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
LIB = os.path.join(ROOT, "lib")
sys.path.insert(0, LIB)

import canal_atasamente as atasamente  # noqa: E402
import canal_core as core  # noqa: E402
import canal_digest as dgst  # noqa: E402
import canal_mcp  # noqa: E402
import canal_next as nxt  # noqa: E402
import canal_plan as plan_mod  # noqa: E402


class NextLevelTestCase(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self._tmp.cleanup)
        self._old_data = core.DATA
        core.DATA = self._tmp.name
        self.c = core.connect(os.path.join(core.DATA, "canal.db"))
        nxt.ensure_schema(self.c)
        self.sid = core.new_session(self.c, "Next Level", "Testare memorie, acorduri, watchdog, DoD")
        core.join(self.c, self.sid, "gemini", role="dev")

    def tearDown(self):
        self.c.close()
        core.DATA = self._old_data
        self._tmp.cleanup()

    def test_project_memory_persists_across_sessions(self):
        proj_a = os.path.join(self._tmp.name, "proiect-a")
        proj_b = os.path.join(self._tmp.name, "proiect-b")
        os.makedirs(proj_a)
        os.makedirs(proj_b)
        sid_a1 = core.new_session(self.c, "Lot A1", "Primul lot A", project_dir=proj_a)
        sid_a2 = core.new_session(self.c, "Lot A2", "Al doilea lot A", project_dir=proj_a)
        sid_b1 = core.new_session(self.c, "Lot B1", "Alt proiect", project_dir=proj_b)

        core.join(self.c, sid_a1, "gemini", role="dev")
        m = core.post(self.c, sid_a1, "owner", "Folosim mereu SQLite WAL fără dependențe.", tip="decizie")
        mem = nxt.promote_message_to_memory(self.c, sid_a1, m["n"], kind="decizie", title="Fără dependențe externe")
        self.assertEqual(mem["kind"], "decizie")
        self.assertEqual(mem["project_dir"], os.path.abspath(proj_a))

        cap = nxt.add_memory(self.c, "capcana", "Restart server", "După editări în canal_server.py.", author="gemini", source_session=sid_a1)
        self.assertEqual(cap["kind"], "capcana")

        # Alta sesiune pe ACELASI proiect A vede memoria lui A; proiectul B NU o vede
        self.assertEqual(len(nxt.list_memory(self.c, sid=sid_a2)), 2)
        self.assertEqual(len(nxt.list_memory(self.c, sid=sid_b1)), 0)
        self.assertEqual(len(nxt.list_memory(self.c, all_projects=True)), 2)

        # `prinde` include titlurile memoriei de proiect sub antet, chiar si cand nu e nimic nou
        import canal_digest as dgst
        core.join(self.c, sid_a2, "gemini", role="dev")
        pr_out = dgst.prinde(self.c, sid_a2, "gemini")
        self.assertIn("memorie proiect", pr_out)
        self.assertIn("Restart server", pr_out)
        self.assertIn("canal memorie lista", pr_out)
        self.assertIn("nimic nou pentru tine", pr_out)

        with self.assertRaises(core.CanalError):
            nxt.delete_memory(self.c, mem["id"], author="gemini")
        self.assertTrue(nxt.delete_memory(self.c, mem["id"], author="owner"))
        self.assertEqual(len(nxt.list_memory(self.c, sid=sid_a2)), 1)

    def test_playbooks_skills_and_integrations(self):
        res = nxt.apply_playbook(self.c, self.sid, "brainstorming")
        self.assertEqual(res["phase"], "analiza")
        s = core.get_session(self.c, self.sid)
        self.assertIn("Brainstorming fără cod", s["rules"])

        skills = nxt.list_skills(ROOT)
        ids = {sk["id"] for sk in skills}
        self.assertTrue({"canal-agenti", "canal-plan", "canal-review", "canal-handoff", "canal-triage"}.issubset(ids))

        integs = nxt.client_integrations_status(ROOT)
        self.assertTrue(any(i["path"] == ".agents/hooks.json" and i["configured"] for i in integs))

        # Test save_skill intr-un director izolat
        tmp_repo = os.path.join(self._tmp.name, "skrepo")
        saved = nxt.save_skill("custom-skill", "---\nname: custom-skill\ndescription: Test\n---\n# Body", root=tmp_repo)
        self.assertEqual(saved["id"], "custom-skill")
        loaded = nxt.list_skills(tmp_repo)
        self.assertEqual(len(loaded), 1)
        self.assertEqual(loaded[0]["description"], "Test")

    def test_approvals_owner_only_and_dod(self):
        ap = nxt.request_approval(self.c, self.sid, "gemini", "commit", "lib/canal_next.py", "Lot complet testat")
        self.assertEqual(ap["status"], "in_asteptare")

        dod = nxt.definition_of_done(self.c, self.sid, root=self._tmp.name)
        self.assertFalse(dod["ready"])
        ap_chk = next(ch for ch in dod["checks"] if ch["key"] == "pending_approvals")
        self.assertFalse(ap_chk["ok"])

        with self.assertRaises(core.CanalError):
            nxt.decide_approval(self.c, self.sid, ap["id"], author="gemini", approve=True)

        dec = nxt.decide_approval(self.c, self.sid, ap["id"], author="owner", approve=True, note="Aprobat doar pe scopul cerut")
        self.assertEqual(dec["status"], "aprobat")

        dod2 = nxt.definition_of_done(self.c, self.sid, root=self._tmp.name)
        self.assertTrue(dod2["ready"])

    def test_watchdog_detects_unreserved_dirty_file(self):
        repo = os.path.join(self._tmp.name, "repo")
        os.makedirs(repo)
        subprocess.run(["git", "-C", repo, "init", "-q"], check=True)
        with open(os.path.join(repo, "app.py"), "w") as f:
            f.write("print('hi')\n")
        wd1 = nxt.watchdog_dirty_files(self.c, self.sid, root=repo)
        self.assertTrue(wd1["git"])
        self.assertEqual([x["path"] for x in wd1["unreserved_dirty"]], ["app.py"])

        core.reserve(self.c, self.sid, "gemini", ["app.py"], "edit")
        wd2 = nxt.watchdog_dirty_files(self.c, self.sid, root=repo)
        self.assertEqual(wd2["unreserved_dirty"], [])


class P9UnelteMcpSincere(unittest.TestCase):
    """P9: uneltele MCP nu oferă acțiuni pe care le refuză.
    - schema `canal_plan`/`canal_acord` conține exact acțiunile pe care le poate executa un agent;
      acțiunile rezervate owner-ului (proceed / aproba / refuza) nu apar în schemă și nu mai au
      ramură în dispatcher (mesajul de gardă a owner-ului nu mai apare niciodată prin MCP);
    - fiecare acțiune din schemă poate reuși pentru un agent activ;
    - descrierile board/acp/doctor enumerate în schemă acoperă toate acțiunile implementate (drift D2).
    """
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self._tmp.cleanup)
        self._old_data = core.DATA
        core.DATA = self._tmp.name
        self.c = core.connect(os.path.join(core.DATA, "canal.db"))
        nxt.ensure_schema(self.c)
        self.sid = core.new_session(self.c, "P9 MCP sincer", "Unelte care nu promit ce nu pot")
        core.join(self.c, self.sid, "gemini", role="dev")

    def tearDown(self):
        self.c.close()
        core.DATA = self._old_data
        self._tmp.cleanup()

    def _schema(self, nume):
        unealta = next(t for t in canal_mcp.TOOLS if t["name"] == nume)
        return unealta["inputSchema"]["properties"]["actiune"]["enum"]

    def _apeleaza(self, fn, **args):
        return fn(self.c, {"handle": "gemini", "sesiune": self.sid, **args})

    def test_canal_plan_schema_exacta_si_fara_ramura_moarta(self):
        self.assertEqual(set(self._schema("canal_plan")), {"depune", "comentarii", "rezolva", "stare"})
        with self.assertRaises(core.CanalError) as ctx:
            self._apeleaza(canal_mcp.tool_plan, actiune="proceed", doc="p.md")
        self.assertNotIn("owner", str(ctx.exception).lower(),
                         "proceed încă are ramură în dispatcher (ajunge la garda owner-ului)")

    def test_canal_acord_schema_exacta_si_fara_ramuri_moarte(self):
        self.assertEqual(set(self._schema("canal_acord")), {"cere", "lista"})
        for act in ("aproba", "refuza"):
            with self.assertRaises(core.CanalError) as ctx:
                self._apeleaza(canal_mcp.tool_acord, actiune=act, id=1)
            self.assertNotIn("owner", str(ctx.exception).lower(),
                             f"{act} încă are ramură în dispatcher (ajunge la garda owner-ului)")

    def test_fiecare_actiune_din_schema_poate_reusi_pentru_un_agent(self):
        stare = self._apeleaza(canal_mcp.tool_plan, actiune="stare")
        self.assertIn("faza", stare)
        depus = self._apeleaza(canal_mcp.tool_plan, actiune="depune", doc="p.md",
                               titlu="Plan P9", text="# Plan P9\n- [T1] ceva")
        self.assertTrue(depus)
        comentarii = self._apeleaza(canal_mcp.tool_plan, actiune="comentarii", doc="p.md")
        self.assertIn("comentarii", comentarii)
        cid = plan_mod.add_comment(self.c, self.sid, "p.md", author="owner", text="repara aici")
        rezolvat = self._apeleaza(canal_mcp.tool_plan, actiune="rezolva", id=cid["id"], nota="gata")
        self.assertTrue(rezolvat)

        acord = self._apeleaza(canal_mcp.tool_acord, actiune="cere", tip="altele",
                               scope="fisier.txt", motiv="test P9")
        self.assertTrue(acord["id"])
        lista = self._apeleaza(canal_mcp.tool_acord, actiune="lista")
        self.assertTrue(lista["acorduri"])

    def test_descrieri_acopera_toate_actiunile_implementate(self):
        unealta_board = next(t for t in canal_mcp.TOOLS if t["name"] == "canal_board")
        for act in ("subagent", "important"):
            self.assertIn(act, unealta_board["description"],
                          f"canal_board implementează «{act}» dar descrierea nu-l oferă")
        unealta_acp = next(t for t in canal_mcp.TOOLS if t["name"] == "canal_acp")
        self.assertIn("trezire", unealta_acp["description"],
                      "canal_acp implementează «trezire» dar descrierea nu-l oferă")
        schema_doctor = next(t for t in canal_mcp.TOOLS if t["name"] == "canal_doctor")
        self.assertIn("opencode", schema_doctor["inputSchema"]["properties"]["client"]["enum"],
                      "canal_doctor suportă opencode dar schema nu-l oferă")
        with self.assertRaises(core.CanalError) as ctx:
            self._apeleaza(canal_mcp.tool_acp, actiune="inexistenta")
        self.assertNotIn("deleaga", str(ctx.exception))
        self.assertNotIn("rutare", str(ctx.exception))


class P3UnelteMcpLipsa(unittest.TestCase):
    """P3: uneltele MCP care lipseau (participanti, rezervari, rulari, sesiune — doar citire),
    atașamente din CLI/MCP (trecute prin atasamente.salveaza, cu refuzurile lui) și garda generală
    «descriere ≡ schemă ≡ dispatcher» pentru TOATE uneltele cu acțiuni."""
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self._tmp.cleanup)
        self._old_data = core.DATA
        core.DATA = os.path.join(self._tmp.name, "date")  # datele ≠ proiectul, ca în producție
        os.makedirs(core.DATA)
        self.c = core.connect(os.path.join(core.DATA, "canal.db"))
        nxt.ensure_schema(self.c)
        self.proiect = os.path.join(self._tmp.name, "proiect")
        os.makedirs(self.proiect)
        self.sid = core.new_session(self.c, "P3 MCP complet", "Unelte și atașamente pentru agenți",
                                    project_dir=self.proiect)
        core.join(self.c, self.sid, "gemini", role="dev")
        core.join(self.c, self.sid, "altul", role="dev")
        # png valid (semnătura reală) și un text banal, în proiect
        self.png = os.path.join(self.proiect, "captura.png")
        with open(self.png, "wb") as f:
            f.write(b"\x89PNG\r\n\x1a\n" + b"0" * 100)
        self.text_fisier = os.path.join(self.proiect, "jurnal.txt")
        with open(self.text_fisier, "w") as f:
            f.write("ceva jurnal\n")
        self.secret_txt = os.path.join(self.proiect, "date.txt")
        with open(self.secret_txt, "w") as f:
            f.write("-----BEGIN RSA PRIVATE KEY-----\nabc\n-----END RSA PRIVATE KEY-----\n")

    def tearDown(self):
        self.c.close()
        core.DATA = self._old_data
        self._tmp.cleanup()

    def _schema(self, nume):
        unealta = next(t for t in canal_mcp.TOOLS if t["name"] == nume)
        return unealta["inputSchema"]["properties"]

    def _apeleaza(self, fn, **args):
        return fn(self.c, {"handle": "gemini", "sesiune": self.sid, **args})

    def test_uneltele_read_only_noi_exista_si_raspund(self):
        nume = {t["name"] for t in canal_mcp.TOOLS}
        for n in ("canal_participanti", "canal_rezervari", "canal_rulari", "canal_sesiune"):
            self.assertIn(n, nume)
        parti = self._apeleaza(canal_mcp.tool_participanti)
        handles = {p["handle"] for p in parti["participanti"]}
        self.assertIn("gemini", handles)
        self.assertIn("altul", handles)
        core.reserve(self.c, self.sid, "altul", ["f.txt"], "lucru")
        rez = self._apeleaza(canal_mcp.tool_rezervari)
        self.assertTrue(any(r["handle"] == "altul" for r in rez["rezervari"]))
        rul = self._apeleaza(canal_mcp.tool_rulari)
        self.assertIn("inghetat", rul)
        self.assertEqual(rul["ruleaza_acum"], [])
        ses = self._apeleaza(canal_mcp.tool_sesiune)
        self.assertEqual(ses["nume"], "P3 MCP complet")
        self.assertTrue(ses["scop"])

    def test_post_cu_atasament_imagine_din_fisier(self):
        r = self._apeleaza(canal_mcp.tool_post, text="vezi captura", atasamente=[self.png])
        self.assertTrue(r["ok"])
        m = next(x for x in core.messages(self.c, self.sid, last=5) if x["n"] == r["n"])
        self.assertIn("[[atasament:", m["text"])
        aid = int(m["text"].split("[[atasament:")[1].split(":")[0])
        atas = atasamente.ia(self.c, self.sid, aid)
        self.assertEqual(atas["name"], "captura.png")
        self.assertEqual(atas["mime"], "image/png")

    def test_atasamente_refuzuri(self):
        with self.assertRaises(core.CanalError):
            self._apeleaza(canal_mcp.tool_post, text="x", atasamente=[self.secret_txt])
        with self.assertRaises(core.CanalError):  # director, nu fișier — mesaj curat, nu IsADirectoryError
            self._apeleaza(canal_mcp.tool_post, text="x", atasamente=[self.proiect])
        with self.assertRaises(core.CanalError):  # în afara rădăcinii proiectului
            self._apeleaza(canal_mcp.tool_post, text="x", atasamente=[os.path.join(self._tmp.name, "afara.png")])
        with self.assertRaises(core.CanalError):  # extensie neacceptată
            self._apeleaza(canal_mcp.tool_post, text="x",
                           atasamente=[self._scrie("date.bin", b"\x00\x01binar")])
        with self.assertRaises(core.CanalError):  # peste limita de 4 pe mesaj
            self._apeleaza(canal_mcp.tool_post, text="x",
                           atasamente=[self._scrie(f"t{i}.txt", "x") for i in range(5)])

    def _scrie(self, nume, continut):
        cale = os.path.join(self.proiect, nume)
        mod = "wb" if isinstance(continut, bytes) else "w"
        with open(cale, mod) as f:
            f.write(continut)
        return cale

    def test_participanti_vedere_completa_pentru_delegare(self):
        # piesa 3 (secretar-dispecer): pentru fiecare agent vedem starea reală, modelul,
        # sarcinile deschise, rezervările și capabilitățile — ca secretarul să delege informat
        core.add_task(self.c, self.sid, "owner", "D9", "Delegat lui altul", pista="altul")
        core.reserve(self.c, self.sid, "altul", ["f.py"], "lucru")
        core.join(self.c, self.sid, "consilier-web",
                  capabilitati={"depune": False, "fisiere": False, "shell": False})
        r = self._apeleaza(canal_mcp.tool_participanti)
        p = {x["handle"]: x for x in r["participanti"]}
        pa = p["altul"]
        self.assertEqual(pa["sarcini_deschise"], ["D9 — Delegat lui altul"])
        self.assertEqual(pa["rezervari"], ["f.py"])
        self.assertTrue(pa["capabilitati"]["depune"])
        self.assertFalse(p["consilier-web"]["capabilitati"]["depune"])

    def test_participanti_cu_agent_acp_real(self):
        # claude (#314): cu un agent ACP în sesiune, tool_participanti nu trebuie să cadă
        # (redacteaza e în canal_acp, nu în core) și trebuie să expună starea + modelul
        import canal_acp as acp
        acp.ensure_schema(self.c)  # coloanele migrate trezire există doar după asta
        self.c.execute(
            "INSERT INTO acp_agents(session,handle,preset,status,pid,trezire,config_dorita_json,ts,actualizat) "
            "VALUES(?,?,?,?,?,?,?,?,?)",
            (self.sid, "agent-acp", "claude", "activ", os.getpid(), "mereu",
             '{"model": "claude-sonnet"}', core.now(), core.now()))
        core.join(self.c, self.sid, "agent-acp")
        r = self._apeleaza(canal_mcp.tool_participanti)
        p = {x["handle"]: x for x in r["participanti"]}["agent-acp"]
        # subiectul fix-ului: fără crash (redacteaza din acp) + câmpurile expuse;
        # status_ag depinde de _pid_alive (în test pid-ul e al procesului de test)
        self.assertIn(p["status_ag"], ("activ", "pornire", "mort"))
        self.assertEqual(p["model"], "claude-sonnet")
        self.assertEqual(p["trezire"], "mereu")

    def test_cli_post_cu_atasament(self):
        env = dict(os.environ, CANAL_DATA=core.DATA)
        env.pop("CANAL_DB", None)
        r = subprocess.run([sys.executable, os.path.join(ROOT, "canal"), "post",
                            "--sesiune", self.sid, "--de", "gemini", "--text", "vezi fișierul",
                            "--atasament", self.png],
                           capture_output=True, text=True, env=env, cwd=ROOT, timeout=60)
        self.assertEqual(r.returncode, 0, r.stderr + r.stdout)
        m = core.messages(self.c, self.sid, last=1)[0]
        self.assertEqual(m["de"], "gemini")
        self.assertIn("[[atasament:", m["text"])
        self.assertIn("captura.png", m["text"])

    def test_garda_descrieri_schema_dispatcher_pt_toate_uneltele(self):
        for t in canal_mcp.TOOLS:
            props = t["inputSchema"].get("properties") or {}
            enum_act = props.get("actiune", {}).get("enum")
            if not enum_act:
                continue
            for act in enum_act:
                self.assertIn(act, t["description"],
                              f"{t['name']}: schema oferă «{act}» dar descrierea nu")


class R3CapabilitatiPeIntra(unittest.TestCase):
    """R3 (glue pe MCP/CLI, cerut de codex în #157): canal_intra MCP și `canal intra --capabilitati JSON`
    transmit contractul de capabilități la core.join; invalid e refuzat."""
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self._tmp.cleanup)
        self._old_data = core.DATA
        core.DATA = os.path.join(self._tmp.name, "date")
        os.makedirs(core.DATA)
        self.c = core.connect(os.path.join(core.DATA, "canal.db"))
        nxt.ensure_schema(self.c)
        self.sid = core.new_session(self.c, "R3 intra capabilitati", "Contract declarat la intrare")

    def tearDown(self):
        self.c.close()
        core.DATA = self._old_data
        self._tmp.cleanup()

    def test_intra_mcp_cu_capabilitati(self):
        r = canal_mcp.tool_intra(self.c, {"handle": "consilier-web", "sesiune": self.sid,
                                          "rol": "a doua opinie",
                                          "capabilitati": {"depune": False, "fisiere": False, "shell": False}})
        self.assertTrue(r["ok"], r)
        caps = core.capabilitati(self.c, self.sid, "consilier-web")
        self.assertFalse(caps["depune"])
        self.assertFalse(caps["fisiere"])
        self.assertFalse(caps["shell"])

    def test_intra_mcp_fara_capabilitati_pastreaza_implicitul(self):
        r = canal_mcp.tool_intra(self.c, {"handle": "ag", "sesiune": self.sid})
        self.assertTrue(r["ok"], r)
        self.assertTrue(core.capabilitati(self.c, self.sid, "ag")["depune"])

    def test_intra_mcp_capabilitati_invalid_refuzat(self):
        with self.assertRaises(core.CanalError):
            canal_mcp.tool_intra(self.c, {"handle": "x2", "sesiune": self.sid, "capabilitati": {"zbor": True}})

    def _cli(self, *args):
        env = dict(os.environ, CANAL_DATA=core.DATA)
        env.pop("CANAL_DB", None)
        return subprocess.run([sys.executable, os.path.join(ROOT, "canal"), "intra",
                               "--sesiune", self.sid, *args],
                              capture_output=True, text=True, env=env, cwd=ROOT, timeout=60)

    def test_cli_intra_cu_capabilitati_json(self):
        r = self._cli("--de", "consilier2", "--rol", "recenzor", "--capabilitati", '{"depune": false}')
        self.assertEqual(r.returncode, 0, r.stderr + r.stdout)
        self.assertFalse(core.capabilitati(self.c, self.sid, "consilier2")["depune"])

    def test_cli_intra_capabilitati_invalid_refuzat(self):
        r = self._cli("--de", "x3", "--capabilitati", "nu-e-json")
        self.assertNotEqual(r.returncode, 0)


class C1PlafonCitire(unittest.TestCase):
    """C1: max_caractere la canal_read/citeste (implicit din config, absent = nelimitat),
    răspuns cu «mai_sunt_caractere» + «continua_cu_pana_la», pagini fără dubluri,
    și «prinde» raportează caracterele livrate în tur."""
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self._tmp.cleanup)
        self._old_data = core.DATA
        core.DATA = os.path.join(self._tmp.name, "date")
        os.makedirs(core.DATA)
        self.c = core.connect(os.path.join(core.DATA, "canal.db"))
        nxt.ensure_schema(self.c)
        self.sid = core.new_session(self.c, "C1 plafon citire", "Context pe buget")
        core.join(self.c, self.sid, "gemini")
        self.texte = {}
        for i in range(6):
            t = f"M{i} " + ("x" * 500) + f" sfM{i}"
            core.post(self.c, self.sid, "owner", t, tip="info")
            self.texte[t] = t

    def tearDown(self):
        self.c.close()
        core.DATA = self._old_data
        self._tmp.cleanup()

    def _citeste(self, **args):
        return canal_mcp.tool_read(self.c, {"handle": "gemini", "sesiune": self.sid,
                                            "ultimele": 50, **args})

    def test_mcp_plafon_pageaza_fara_dubluri_si_reuneste_tot(self):
        resp = self._citeste(complet=True, max_caractere=1200)
        gasite, pasi = [], 0
        while True:
            gasite += [m["text"] for m in resp["mesaje"]]
            if "mai_sunt_caractere" not in resp:
                break
            pasi += 1
            self.assertLessEqual(pasi, 10)
            resp = self._citeste(complet=True, max_caractere=1200, pana_la=resp["continua_cu_pana_la"])
        self.assertEqual(sorted(gasite), sorted(self.texte))  # reunite = toate, fără dubluri, texte întregi
        self.assertGreater(pasi, 0)

    def test_mcp_fara_plafon_comportament_neschimbat(self):
        resp = self._citeste(complet=True)
        self.assertEqual(len(resp["mesaje"]), 6)
        self.assertNotIn("mai_sunt_caractere", resp)
        self.assertNotIn("continua_cu_pana_la", resp)

    def test_cli_citeste_hint_si_plafon(self):
        env = dict(os.environ, CANAL_DATA=core.DATA)
        env.pop("CANAL_DB", None)
        r = subprocess.run([sys.executable, os.path.join(ROOT, "canal"), "citeste",
                            "--sesiune", self.sid, "--ultimele", "50", "--max-caractere", "1200"],
                           capture_output=True, text=True, env=env, cwd=ROOT, timeout=60)
        self.assertEqual(r.returncode, 0, r.stderr + r.stdout)
        self.assertIn("mai sunt", r.stdout)
        self.assertIn("--pana_la", r.stdout)
        r2 = subprocess.run([sys.executable, os.path.join(ROOT, "canal"), "citeste",
                             "--sesiune", self.sid, "--ultimele", "50"],
                            capture_output=True, text=True, env=env, cwd=ROOT, timeout=60)
        self.assertNotIn("mai sunt", r2.stdout)

    def test_pride_raporteaza_caractere_livrate(self):
        text = dgst.prinde(self.c, self.sid, "gemini")
        self.assertIn("caractere livrate", text)


    def test_cli_paginare_cu_pana_la_chiar_functioneaza(self):
        env = dict(os.environ, CANAL_DATA=core.DATA)
        env.pop("CANAL_DB", None)
        run = lambda *extra: subprocess.run(
            [sys.executable, os.path.join(ROOT, "canal"), "citeste", "--sesiune", self.sid,
             "--ultimele", "50", "--max-caractere", "1200", *extra],
            capture_output=True, text=True, env=env, cwd=ROOT, timeout=60)
        r1 = run()
        self.assertEqual(r1.returncode, 0, r1.stderr + r1.stdout)
        self.assertIn("pana_la", r1.stdout)
        p = int(r1.stdout.split("--pana_la ")[1].split()[0])
        r2 = run("--pana-la", str(p))  # urmarea exactă a hint-ului trebuie să meargă
        self.assertEqual(r2.returncode, 0, r2.stderr + r2.stdout)
        ns1 = {m.split(" ")[0] for m in r1.stdout.splitlines() if m.startswith("#")}
        ns2 = {m.split(" ")[0] for m in r2.stdout.splitlines() if m.startswith("#")}
        self.assertFalse(ns1 & ns2, "paginile se suprapun")
        self.assertTrue(ns2, "pagina a doua e goală")
        self.assertTrue(all(int(x[1:]) <= p for x in ns2))

    def test_plafon_implicit_din_config(self):
        self.c.execute("INSERT INTO meta(key,value) VALUES('plafon_citire','1200')")
        self.c.commit()
        resp = self._citeste(complet=True)  # fără max_caractere: plafonul vine din config
        self.assertIn("mai_sunt_caractere", resp)
        self.c.execute("DELETE FROM meta WHERE key='plafon_citire'")
        self.c.commit()
        resp = self._citeste(complet=True)
        self.assertNotIn("mai_sunt_caractere", resp)

    def test_helper_fereastra_caractere(self):
        ms = core.messages(self.c, self.sid, last=50, pentru="gemini")
        pastrate, mai_sunt, continua = dgst.fereastra_caractere(ms, 1200, 10 ** 9)
        self.assertGreater(mai_sunt, 0)
        self.assertIsNotNone(continua)
        self.assertEqual(len(pastrate) + len(ms) - len(pastrate), len(ms))


class C2MemorieCuStare(unittest.TestCase):
    """C2: memoria proiectului cu stare (activa|arhivata|de_reverificat) și ancore verificabile;
    «prinde» ordonează capcanele primele și sare arhivatele; nimic nu se șterge."""
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self._tmp.cleanup)
        self._old_data = core.DATA
        core.DATA = os.path.join(self._tmp.name, "date")
        os.makedirs(core.DATA)
        self.c = core.connect(os.path.join(core.DATA, "canal.db"))
        nxt.ensure_schema(self.c)
        self.proiect = os.path.join(self._tmp.name, "proiect")
        os.makedirs(self.proiect)
        self.nota = os.path.join(self.proiect, "nota.txt")
        with open(self.nota, "w", encoding="utf-8") as f:
            f.write("regula veche\naltceva\n")
        self.sid = core.new_session(self.c, "C2 memorie", "Igiena memoriei", project_dir=self.proiect)
        core.join(self.c, self.sid, "gemini")

    def tearDown(self):
        self.c.close()
        core.DATA = self._old_data
        self._tmp.cleanup()

    def _hash8(self, text):
        import hashlib
        return hashlib.sha256(text.encode("utf-8")).hexdigest()[:8]

    def test_coloane_noi_implicit_active(self):
        m = nxt.add_memory(self.c, "decizie", "Titlu", "Text", source_session=self.sid)
        self.assertEqual(m["stare"], "activa")
        self.assertFalse(m["ancora"])

    def test_arhiveaza_si_prinde_sare_arhivatele_capcanele_primele(self):
        cap = nxt.add_memory(self.c, "capcana", "Capcana veche", "atentie", source_session=self.sid)
        d1 = nxt.add_memory(self.c, "decizie", "Decizie veche", "text", source_session=self.sid)
        d2 = nxt.add_memory(self.c, "decizie", "Decizie nouă", "text", source_session=self.sid)
        arh = nxt.arhiveaza(self.c, self.sid, "owner", [d2["id"]])
        self.assertEqual(arh["arhivate"], 1)
        toate = nxt.list_memory(self.c, sid=self.sid)
        self.assertEqual(len(toate), 3)  # nimic nu se șterge
        self.assertEqual([m["stare"] for m in toate if m["id"] == d2["id"]], ["arhivata"])
        text = dgst.prinde(self.c, self.sid, "gemini")
        self.assertNotIn("Decizie nouă", text)  # arhivata sare din injectare
        self.assertLess(text.index("Capcana veche"), text.index("Decizie veche"))  # capcana primă

    def test_ancora_fisier_se_schimba_de_reverificat(self):
        anc = f"fisier:nota.txt#1#{self._hash8('regula veche')}"
        m = nxt.add_memory(self.c, "decizie", "Regula din nota.txt", "text",
                           source_session=self.sid, ancora=anc)
        nxt.verifica_ancore(self.c, self.sid)
        self.assertEqual(nxt.list_memory(self.c, sid=self.sid)[0]["stare"], "activa")
        with open(self.nota, "w", encoding="utf-8") as f:
            f.write("regula schimbată\naltceva\n")
        rez = nxt.verifica_ancore(self.c, self.sid)
        self.assertIn(m["id"], rez["de_reverificat"])
        r = [x for x in nxt.list_memory(self.c, sid=self.sid) if x["id"] == m["id"]][0]
        self.assertEqual(r["stare"], "de_reverificat")  # marcată, nu ștearsă

    def test_promotare_auto_ancorata_la_mesaj(self):
        m = core.post(self.c, self.sid, "owner", "Decizia din mesaj", tip="decizie")
        mem = nxt.promote_message_to_memory(self.c, self.sid, m["n"], kind="decizie")
        self.assertEqual(mem["ancora"], f"mesaj:{m['n']}")
        rez = nxt.verifica_ancore(self.c, self.sid)
        self.assertNotIn(mem["id"], rez["de_reverificat"])

    def test_arhiveaza_permisiuni(self):
        d = nxt.add_memory(self.c, "decizie", "A owner-ului", "text", source_session=self.sid)
        with self.assertRaises(core.CanalError):
            nxt.arhiveaza(self.c, self.sid, "gemini", [d["id"]])  # nici owner, nici autor
        ok = nxt.arhiveaza(self.c, self.sid, "owner", [d["id"]])
        self.assertEqual(ok["arhivate"], 1)


    def test_ancora_mesaj_din_alta_sesiune_ramane_activa(self):
        # Important din recenzia C2 (#205): memoria promovată într-o sesiune veche trebuie
        # verificată în sesiunea ei de origine, nu în sesiunea curentă
        m = core.post(self.c, self.sid, "owner", "Decizia veche", tip="decizie")
        mem = nxt.promote_message_to_memory(self.c, self.sid, m["n"], kind="decizie")
        sid_nou = core.new_session(self.c, "C2 sesiune nouă", "același proiect",
                                   project_dir=self.proiect)
        rez = nxt.verifica_ancore(self.c, sid_nou)
        self.assertNotIn(mem["id"], rez["de_reverificat"])
        r = [x for x in nxt.list_memory(self.c, sid=self.sid) if x["id"] == mem["id"]][0]
        self.assertEqual(r["stare"], "activa")

    def test_ancora_mesaj_accepta_si_diez(self):
        m = core.post(self.c, self.sid, "owner", "Altă decizie", tip="decizie")
        mem = nxt.add_memory(self.c, "decizie", "Cu diez", "text",
                             source_session=self.sid, ancora=f"mesaj:#{m['n']}")
        rez = nxt.verifica_ancore(self.c, self.sid)
        self.assertNotIn(mem["id"], rez["de_reverificat"])


class C6CautareIndexata(unittest.TestCase):
    """C6: căutarea indexată (FTS5 trigram, text normalizat fără diacritice) cu rezultate
    IDENTICE scanării clasice, fallback «scanare» când FTS5 nu e disponibil,
    și mesajele private invizibile celorlalta participanți."""
    def setUp(self):
        td = tempfile.TemporaryDirectory()
        self.addCleanup(td.cleanup)
        self._old_data = core.DATA
        core.DATA = os.path.join(td.name, "date")
        os.makedirs(core.DATA)
        self.c = core.connect(os.path.join(core.DATA, "canal.db"))
        self.addCleanup(self.c.close)
        self.sid = core.new_session(self.c, "C6 cautare", "Căutare pe buget, fără pierderi")
        core.join(self.c, self.sid, "gemini")
        core.join(self.c, self.sid, "altul")
        core.post(self.c, self.sid, "owner", "Sarcină urgentă pentru echipă")
        core.post(self.c, self.sid, "owner", "raport lunar fără detalii")
        core.post(self.c, self.sid, "owner", "Secret privat numai pentru gemini",
                  catre="gemini", privat=True)

    def tearDown(self):
        self.c.close()
        core.DATA = self._old_data

    def _cauta(self, q, pentru="gemini", scanare=False):
        vechi = core._FTS_OK
        if scanare:
            core._FTS_OK = False
        try:
            return core.search_messages(self.c, self.sid, q, pentru=pentru)
        finally:
            core._FTS_OK = vechi

    def test_fts_dă_aceleași_rezultate_ca_scanarea(self):
        r_fts = self._cauta("sarcina")
        self.assertEqual(r_fts["motor"], "fts5")
        r_scan = self._cauta("sarcina", scanare=True)
        self.assertEqual(r_scan["motor"], "scanare")
        self.assertEqual([m["n"] for m in r_fts["rezultate"]], [m["n"] for m in r_scan["rezultate"]])
        self.assertEqual(r_fts["total"], 1)
        self.assertIn("Sarcină urgentă", r_fts["rezultate"][0]["text"])

    def test_cuvânt_din_mijloc_merge_prin_trigram(self):
        r_fts = self._cauta("rcin")
        r_scan = self._cauta("rcin", scanare=True)
        self.assertEqual(r_fts["motor"], "fts5")
        self.assertEqual([m["n"] for m in r_fts["rezultate"]], [m["n"] for m in r_scan["rezultate"]])

    def test_mai_multe_cuvinte_sunt_siată_cu_și(self):
        self.assertEqual(self._cauta("sarcina urgenta")["total"], 1)
        self.assertEqual(self._cauta("sarcina detalii")["total"], 0)
        self.assertEqual(self._cauta("sarcina urgenta", scanare=True)["total"], 1)

    def test_cuvinte_scurte_cad_pe_scanare(self):
        r = self._cauta("sa ar")  # cuvinte sub 3 caractere normalizate → scanare; „sa”+„ar” = doar M1
        self.assertEqual(r["motor"], "scanare")
        self.assertEqual(r["total"], 1)

    def test_private_invizibile_altora(self):
        self.assertEqual(self._cauta("secret", pentru="altul")["total"], 0)
        self.assertEqual(self._cauta("secret", pentru="gemini")["total"], 1)


    def test_repararea_este_atomica_si_erorile_ajung_la_scanare(self):
        # obiecțiile 1+2 ale lui claude (#235): repararea rulează în tranzacție (fără index
        # pe jumătate vizibil) și o eroare de reparare cade pe scanare, nu raportează fts5
        import canal_core as coremod
        m = core.post(self.c, self.sid, "owner", "Text de găsit prin index")
        self.c.execute("DELETE FROM messages_fts WHERE n=?", (m["n"],))  # desincronizare manuală
        orig_fd, orig_tx = coremod._fara_diacritice, coremod._tx
        stare = {"in_reparare": False}

        def fd(t):
            if stare["in_reparare"] and "de găsit" in t:
                raise RuntimeError("insert capcană")  # INSERT-ul eșuează în mijlocul reconstrucției
            return orig_fd(t)

        def tx(c):
            cm = orig_tx(c)
            stare["in_reparare"] = True

            class CM:
                def __enter__(self):
                    return cm.__enter__()

                def __exit__(self, *a):
                    stare["in_reparare"] = False
                    return cm.__exit__(*a)

            return CM()

        with mock.patch.object(coremod, "_fara_diacritice", fd), \
                mock.patch.object(coremod, "_tx", tx):
            r = core.search_messages(self.c, self.sid, "gasit", pentru="gemini")
        self.assertEqual(r["motor"], "scanare")  # eroarea NU e înghițită: cade pe scanare
        self.assertEqual(r["total"], 1)  # și scanarea chiar găsește mesajul
        cnt = self.c.execute("SELECT COUNT(*) FROM messages_fts").fetchone()[0]
        self.assertEqual(cnt, 3)  # rollback: indexul e în starea veche completă, nu pe jumătate

    def test_repararea_compara_cheile_nu_doar_numarul(self):
        # obiecția 3 (#235): aplicația veche (fără C6) șterge o sesiune FĂRĂ să curățe indexul,
        # apoi postează tot atâtea mesaje noi prin SQL direct (fără indexare) — numerele ies
        # egale, cheile nu; reconstrucția pe chei aduce mesajele noi în căutare
        side = core.new_session(self.c, "C6 side", "sesiune care va fi ștearsă de aplicația veche")
        for i in range(3):
            core.post(self.c, side, "owner", f"vechi {i}")
        # aplicația veche: șterge sesiunea fără curățare de index
        self.c.execute("DELETE FROM messages WHERE session=?", (side,))
        self.c.execute("DELETE FROM sessions WHERE id=?", (side,))
        # aplicația veche: postează prin SQL direct, fără indexare
        for i in range(3):
            n = 4 + i
            self.c.execute(
                "INSERT INTO messages(session,n,ts,de,catre,tip,raspuns_la,text,idempotency_key,sistem,privat) "
                "VALUES(?,?,?,?,?,?,?,?,?,?,?)",
                (self.sid, n, core.now(), "owner", "toți", "info", None,
                 f"nou {i} cu text proaspăt", None, 0, 0))
        self.assertEqual(self.c.execute("SELECT COUNT(*) FROM messages_fts").fetchone()[0],
                         self.c.execute("SELECT COUNT(*) FROM messages").fetchone()[0])  # numere egale
        r = core.search_messages(self.c, self.sid, "proaspăt", pentru="gemini")
        self.assertEqual(r["motor"], "fts5")
        self.assertEqual(r["total"], 3)  # mesajele noi se găsesc: cheile au forțat reconstrucția


    def test_ancora_executabila_doar_la_cererea_owner(self):
        # C3: ancora „comanda:…" se verifică doar când owner-ul cere explicit rularea;
        # pică → de_reverificat; trece → rămâne activă; fără cerere → necesită rulare
        m_ok = nxt.add_memory(self.c, "decizie", "Comandă care trece", "text", source_session=self.sid,
                              ancora="comanda:python3 -c \"print('verificat')\"")
        m_bad = nxt.add_memory(self.c, "decizie", "Comandă care pică", "text", source_session=self.sid,
                               ancora="comanda:python3 -c \"raise SystemExit(1)\"")
        rez = nxt.verifica_ancore(self.c, self.sid)
        self.assertIn(m_ok["id"], rez.get("necesita_rulare", []))
        self.assertNotIn(m_bad["id"], rez.get("de_reverificat", []))
        rez = nxt.verifica_ancore(self.c, self.sid, rulaza_comenzi=True)
        self.assertNotIn(m_ok["id"], rez.get("de_reverificat", []))
        self.assertIn(m_bad["id"], rez.get("de_reverificat", []))
        r = [x for x in nxt.list_memory(self.c, sid=self.sid) if x["id"] == m_bad["id"]][0]
        self.assertEqual(r["stare"], "de_reverificat")
        r = [x for x in nxt.list_memory(self.c, sid=self.sid) if x["id"] == m_ok["id"]][0]
        self.assertEqual(r["stare"], "activa")


if __name__ == "__main__":
    unittest.main(verbosity=2)
