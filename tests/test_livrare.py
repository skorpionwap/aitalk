"""Livrare fără pierderi în clientul real: invitație cu sesiune, prinde pe pagini, cursor până la livrat,
identitate legată de sesiunea clientului, hook-urile (mesaje + refuz la editare + jurnal propriu), MCP compact și
paginat, `canal doctor` (verificarea conectării, cu reparația langă problemă), `verifica` după vechime."""
import datetime
import importlib.machinery
import importlib.util
import json
import os
import shutil
import signal
import subprocess
import sys
import tempfile
import time
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "lib"))
import canal_core as core  # noqa: E402
import canal_digest as dgst  # noqa: E402
import canal_doctor as doctor  # noqa: E402
import canal_identitate as ident  # noqa: E402
import canal_invitatie as inv  # noqa: E402
import canal_mcp as mcp  # noqa: E402
import canal_next as next_mod  # noqa: E402
import canal_rulari as rulari  # noqa: E402


def _load_cli():
    loader = importlib.machinery.SourceFileLoader("canal_cli", os.path.join(ROOT, "canal"))
    spec = importlib.util.spec_from_loader("canal_cli", loader)
    mod = importlib.util.module_from_spec(spec)
    loader.exec_module(mod)
    return mod


cli = _load_cli()
CANAL = os.path.join(ROOT, "canal")
SHIM = os.path.join(ROOT, ".agents", "hooks", "check_rezerva.sh")
FARA_CLIENT = {k: "" for k in ident.ENV_KEYS}  # mediul de test nu moștenește sesiunea clientului care rulează testele


class Baza(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp(prefix="canal-livrare-")
        self.vechi_data = core.DATA
        core.DATA = self.tmp
        self.c = core.connect()  # baza implicită din CANAL_DATA, ca să o vadă și procesele CLI pornite din teste
        self.sid = core.new_session(self.c, "Livrare", "scop de test")
        core.join(self.c, self.sid, "A", role="agent A")
        core.join(self.c, self.sid, "B")

    def tearDown(self):
        self.c.close()
        core.DATA = self.vechi_data
        shutil.rmtree(self.tmp, ignore_errors=True)

    def env(self, **extra):
        e = dict(os.environ, CANAL_DATA=self.tmp)
        e.update(FARA_CLIENT)  # mediul de test nu moștenește sesiunea clientului care rulează testele
        e.update(extra)
        return e

    def cli(self, *args, inp=None, cwd=None, extra=None):
        return subprocess.run([sys.executable, CANAL, *args], input=inp, capture_output=True, text=True,
                              env=self.env(**(extra or {})), cwd=cwd or self.tmp, timeout=60)


class Invitatie(Baza):
    def test_fiecare_comanda_poarta_sesiunea(self):
        t = inv.build(self.c, self.sid, "X-agent", "test", "http://127.0.0.1:8766/", completa=True)
        bloc = t.split("```bash\n")[1].split("```")[0]
        comenzi = [l for l in bloc.splitlines() if l.startswith('"' + inv.CANAL_BIN)]
        self.assertGreaterEqual(len(comenzi), 15)
        for l in comenzi:
            self.assertIn(f"--sesiune {self.sid}", l, l)
            self.assertIn("--de X-agent", l, l)
        self.assertIn("CANAL_SESIUNE=" + self.sid, t)  # menționează în continuare variabeta, pentru cine o are
        self.assertIn("prinde --sesiune " + self.sid, t.split("## Primul tău pas")[1])


class Livrare(Baza):
    def test_prinde_vine_pe_pagini_si_nu_pierde_nimic(self):
        for i in range(35):
            core.post(self.c, self.sid, "B", f"mesajul {i}")
        t1 = dgst.prinde(self.c, self.sid, "A", limit=30)
        self.assertIn("mesajul 0", t1)
        self.assertIn("mesajul 29", t1)
        self.assertNotIn("mesajul 34", t1)
        self.assertIn("(+5 mai noi, nelivrate", t1)
        self.assertEqual(core.read_cursor(self.c, self.sid, "A")[0], 30)  # cursorul: doar până la ultimul livrat
        t2 = dgst.prinde(self.c, self.sid, "A", limit=30)
        self.assertIn("mesajul 34", t2)
        self.assertNotIn("(+", t2)
        self.assertEqual(core.read_cursor(self.c, self.sid, "A")[0], 35)
        self.assertIn("nimic nou pentru tine", dgst.prinde(self.c, self.sid, "A"))

    def test_prinde_arata_scopul_sesiunii(self):
        self.assertIn("scop: scop de test", dgst.prinde(self.c, self.sid, "A"))

    def test_mark_read_upto_avanseaza_doar_pana_livrat_si_nu_merg_inapoi(self):
        core.post(self.c, self.sid, "B", "unu")
        core.post(self.c, self.sid, "B", "doi")
        core.post(self.c, self.sid, "B", "trei")
        core.mark_read(self.c, self.sid, "A", upto=2)
        self.assertEqual(core.read_cursor(self.c, self.sid, "A")[0], 2)
        core.mark_read(self.c, self.sid, "A", upto=1)
        self.assertEqual(core.read_cursor(self.c, self.sid, "A")[0], 2)
        core.mark_read(self.c, self.sid, "A")
        self.assertEqual(core.read_cursor(self.c, self.sid, "A")[0], 3)

    def test_asteapta_avanseaza_doar_pana_la_ce_a_livrat(self):
        core.post(self.c, self.sid, "B", "un")
        core.post(self.c, self.sid, "B", "doi", catre="A")
        r = self.cli("asteapta", "--sesiune", self.sid, "--de", "A", "--timeout", "5")
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertIn("doi", r.stdout)
        self.assertIn("cursorul e avansat", r.stdout)
        self.assertEqual(core.read_cursor(self.c, self.sid, "A")[0], 2)

    def test_citeste_fara_de_nu_avanseaza_cursorul(self):
        core.post(self.c, self.sid, "B", "un")
        self.cli("citeste", "--sesiune", self.sid, "--ultimele", "5")
        self.assertEqual(core.read_cursor(self.c, self.sid, "A")[0], 0)
        self.cli("citeste", "--sesiune", self.sid, "--ultimele", "5", "--de", "A")
        self.assertEqual(core.read_cursor(self.c, self.sid, "A")[0], 1)


class FaraFantome(Baza):
    def test_handle_gresit_nu_creeaza_participant_la_tablou_rezervare_rulare(self):
        for f in (lambda: core.reserve(self.c, self.sid, "typo", ["x.py"]),
                  lambda: core.add_note(self.c, self.sid, "typo", "T", "n"),
                  lambda: core.ack(self.c, self.sid, "typo", 1),
                  lambda: core.run_start(self.c, self.sid, "typo", "build", "true")):
            with self.assertRaises(core.CanalError):
                f()
        core.post(self.c, self.sid, "A", "x")  # pt. ack: mesajul #1 există, dar semnatarul nu
        with self.assertRaises(core.CanalError):
            core.ack(self.c, self.sid, "typo", 1)
        self.assertNotIn("typo", [p["handle"] for p in core.participants(self.c, self.sid)])
        self.assertEqual(core.reservations(self.c, self.sid), [])

    def test_serial_fara_handle_nu_mai_creeaza_necunoscut(self):
        r = self.cli("serial", "--sesiune", self.sid, "poarta", "--", "true")
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertNotIn("necunoscut", [p["handle"] for p in core.participants(self.c, self.sid)])

    def test_recenzie_cu_sarcina_inexistenta_e_refuzata(self):
        """O recenzie agățată de o sarcină care nu există rămânea pe tablou fără să se vadă că nu are rost (#81)."""
        core.add_task(self.c, self.sid, "A", "T1", "cea adevărată")
        with self.assertRaises(core.CanalError):
            core.add_review(self.c, self.sid, "B", "A", "ok", "bun", "T-nu-exista")
        r = self.cli("tablou", "recenzie", "--sesiune", self.sid, "--de", "B", "--despre", "A", "--verdict", "ok",
                     "--task", "5-leave-uigemini-ag", "--text", "id strâmb")
        self.assertNotEqual(r.returncode, 0)
        self.assertIn("nu există", r.stderr)
        core.add_review(self.c, self.sid, "B", "A", "ok", "bun", "T1")  # sarcină reală: trece
        core.add_review(self.c, self.sid, "B", "A", "ok", "fără sarcină: la fel")  # și fără sarcină
        self.assertEqual(len(core.derive(core.board_events(self.c, self.sid))[1]), 2)


class Iesire(Baza):
    def test_iesirea_scoate_participantul_rezervarile_si_legatura(self):
        """`canal iesi`: participantul iese, rezervările lui se șterg, hook-urile nu-l mai găsesc; istoricul rămâne."""
        ident.bind("B", self.sid, "sess-B")
        core.reserve(self.c, self.sid, "B", ["lib/b.py"], "al lui B")
        core.reserve(self.c, self.sid, "A", ["lib/a.py"])
        core.post(self.c, self.sid, "B", "mesajul lui B rămâne în istoric")
        core.add_task(self.c, self.sid, "B", "T9", "a lui B")
        with self.assertRaises(core.CanalError):  # B nu poate să scoată pe altcineva
            core.leave(self.c, self.sid, "A", by="B")
        self.assertEqual({p["handle"] for p in core.participants(self.c, self.sid)}, {"A", "B", "owner"})  # refuzul nu atinge nimic
        r = self.cli("iesi", "--sesiune", self.sid, "--de", "B")
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertIn(f"ok «B» a ieșit din sesiunea {self.sid} (rezervări eliberate: 1; legături de identitate scoase: 1)", r.stdout)
        self.assertIn("au rămas deschise pe tablou, cu pista «B»: T9", r.stdout)
        self.assertEqual({p["handle"] for p in core.participants(self.c, self.sid)}, {"A", "owner"})
        self.assertEqual([x["handle"] for x in core.reservations(self.c, self.sid)], ["A"])
        self.assertEqual((ident.lookup("sess-B", self.sid), ident.session_of("sess-B")), ("", ""))
        self.assertIn("mesajul lui B", core.messages(self.c, self.sid)[0]["text"])
        r = self.cli("iesi", "--sesiune", self.sid, "--de", "B")  # a doua oară: nu mai e participant
        self.assertNotEqual(r.returncode, 0)
        self.assertIn("nu e în sesiune", r.stderr)

    def test_doar_ownerul_scoate_pe_altcineva_si_doar_rezervarile_aceluia(self):
        core.join(self.c, self.sid, "owner", kind="owner")
        core.join(self.c, self.sid, "sonda")
        core.reserve(self.c, self.sid, "sonda", ["x.py"])
        core.reserve(self.c, self.sid, "A", ["a.py"])
        core.reserve(self.c, self.sid, "owner", ["o.py"])
        r = core.leave(self.c, self.sid, "sonda", by="owner")
        self.assertEqual(r, {"de": "sonda", "rezervari_eliberate": 1, "sarcini_deschise": []})
        self.assertEqual(sorted(x["handle"] for x in core.reservations(self.c, self.sid)), ["A", "owner"])
        # owner-ul nu poate ieși (sesiunea ar rămâne inutilizabilă — review): nimic nu se schimbă
        with self.assertRaises(core.CanalError):
            core.leave(self.c, self.sid, "owner", by="owner")
        self.assertEqual(sorted(x["handle"] for x in core.reservations(self.c, self.sid)), ["A", "owner"])
        with self.assertRaises(core.CanalError):
            core.leave(self.c, self.sid, "nu_exista", by="owner")


class Identitate(Baza):
    def test_legarea_si_cautarea(self):
        ident.bind("A", self.sid, "sess-client-1")
        self.assertEqual(ident.lookup("sess-client-1"), "A")
        self.assertEqual(ident.lookup("sess-client-1", self.sid), "A")
        self.assertEqual(ident.lookup("sess-client-1", "alta-sesiune"), "")  # legată pe alt canal: nu
        self.assertEqual(ident.session_of("sess-client-1"), self.sid)
        self.assertEqual(ident.lookup("necunoscut"), "")
        # formatul vechi (doar handle-ul ca șir) rămâne citibil
        with open(os.path.join(self.tmp, "conv_handles.json"), "w", encoding="utf-8") as f:
            json.dump({"vechi": "B"}, f)
        self.assertEqual(ident.lookup("vechi"), "B")

    def test_comenzile_gasesc_singure_handleul_dupa_intra(self):
        e = self.env(ZCODE_SESSION_ID="sess-client-z")
        r = subprocess.run([sys.executable, CANAL, "intra", "--sesiune", self.sid, "--de", "A"], capture_output=True, text=True, env=e)
        self.assertIn("identitate legată", r.stdout)
        # fără --de: verifică și raport vorbesc ca A
        r = subprocess.run([sys.executable, CANAL, "verifica", "--sesiune", self.sid], capture_output=True, text=True, env=e)
        self.assertEqual((r.returncode, r.stdout.strip()), (0, "fără datorii de protocol"))
        r = subprocess.run([sys.executable, CANAL, "raport", "--sesiune", self.sid], capture_output=True, text=True, env=e)
        self.assertIn("## Raport — A", r.stdout)
        # al doilea intra din aceeași sesiune de client nu ia locul primului (un subagent n-ar răpi identitatea)
        r = subprocess.run([sys.executable, CANAL, "intra", "--sesiune", self.sid, "--de", "B"], capture_output=True, text=True, env=e)
        self.assertIn("deja legată de «A»", r.stdout)
        r = subprocess.run([sys.executable, CANAL, "raport", "--sesiune", self.sid], capture_output=True, text=True, env=e)
        self.assertIn("## Raport — A", r.stdout)
        r = subprocess.run([sys.executable, CANAL, "intra", "--sesiune", self.sid, "--de", "B", "--releaga"], capture_output=True, text=True, env=e)
        self.assertIn("acum legată la «B»", r.stdout)
        r = subprocess.run([sys.executable, CANAL, "raport", "--sesiune", self.sid], capture_output=True, text=True, env=e)
        self.assertIn("## Raport — B", r.stdout)

    def test_fara_identitate_comanda_cere_de(self):
        r = self.cli("verifica", "--sesiune", self.sid)
        self.assertNotEqual(r.returncode, 0)
        self.assertIn("lipsește --de", r.stderr)

    def test_handle_din_alt_sesiune_de_canal_e_refuzat(self):
        s2 = core.new_session(self.c, "Alta", "")
        r = self.cli("prinde", "--sesiune", s2, "--de", "A")
        self.assertNotEqual(r.returncode, 0)
        self.assertIn("nu e în sesiunea", r.stderr)

    def test_subagentul_mosteneste_identitatea_parintelui_si_se_semneaza(self):
        """Un subagent ZCode are alt id de sesiune («sess_subagent_» + id-ul agentului) și ZCode îl ține într-un dosar
        numit după părinte. Fără legătură proprie vorbește ca părintele, iar mesajul i se semnează: cine citește știe
        că nu e părintele însuși. Hook-urile nu se declanșează pentru uneltele lui, deci asta e singura punte."""
        acasa = tempfile.mkdtemp(prefix="canal-acasa-")
        self.addCleanup(shutil.rmtree, acasa, True)
        vechi = os.environ.get("HOME")
        os.environ["HOME"] = acasa
        try:
            ident.bind("A", self.sid, "sess-parinte")
            os.makedirs(os.path.join(acasa, ".zcode", "cli", "agents", "sess-parinte", "agent_1"))
            os.makedirs(os.path.join(acasa, ".zcode", "cli", "agents", "sesiune-straina", "agent_9"))
            sub = "sess_subagent_agent_1"
            semn = ident.SEMN_SUBAGENT.format(de="A")
            self.assertEqual((ident.e_subagent(sub), ident.e_subagent("sess-parinte")), (True, False))
            self.assertEqual(ident.parintele(sub), "sess-parinte")
            self.assertEqual((ident.parintele("sess-parinte"), ident.parintele("sess_subagent_agent_necunoscut")), ("", ""))
            self.assertEqual((ident.lookup(sub, self.sid), ident.session_of(sub), ident.mostenita(sub, self.sid)), ("A", self.sid, True))
            self.assertFalse(ident.mostenita("sess-parinte", self.sid))
            self.assertEqual(ident.semneaza(sub, "A", "raport  \n"), "raport\n" + semn)
            self.assertEqual(ident.semneaza(sub, "A", "raport\n" + semn), "raport\n" + semn)  # o singură semnătură
            self.assertEqual(ident.semneaza("sess-parinte", "A", "raport"), "raport")
            # prin CLI, fără --de, din mediul subagentului: vorbește ca «A», cu semnătura
            mediu = {k: sub for k in ident.ENV_KEYS}
            r = self.cli("post", "--sesiune", self.sid, "--text", "raport din subagent", extra=mediu)
            self.assertEqual(r.returncode, 0, r.stderr)
            m = core.messages(self.c, self.sid, last=1)[0]
            self.assertEqual((m["de"], m["text"]), ("A", "raport din subagent\n" + semn))
            # nu moștenește nimic în altă sesiune de canal; cu legătură proprie e el însuși, fără semnătură
            self.assertEqual(ident.lookup(sub, "alta-sesiune"), "")
            ident.bind("B", self.sid, sub)
            self.assertEqual((ident.lookup(sub, self.sid), ident.mostenita(sub, self.sid), ident.semneaza(sub, "B", "al meu")),
                             ("B", False, "al meu"))
        finally:
            if vechi is None:
                os.environ.pop("HOME", None)
            else:
                os.environ["HOME"] = vechi


class Hook(Baza):
    def hook(self, payload, *args, fmt="zcode", shim=False, cwd=None):
        """Rulează hook-ul ca îl rulează clientul: comanda din config (sau shim-ul), cu JSON-ul de pe stdin."""
        if shim:
            cmd = ["bash", SHIM, *args]
        else:
            cmd = [sys.executable, CANAL, "hook", "--format", fmt, "--sesiune", self.sid, *args]
        inp = payload if isinstance(payload, str) else json.dumps(payload)
        return subprocess.run(cmd, input=inp, capture_output=True, text=True, env=self.env(), cwd=cwd or self.tmp, timeout=60)

    def edit(self, cale, sid_client="sess-A", **extra):
        return {"hook_event_name": "PreToolUse", "tool_name": "Edit", "tool_input": {"file_path": cale},
                **({"session_id": sid_client} if sid_client else {}), **extra}

    def setUp(self):
        super().setUp()
        ident.bind("A", self.sid, "sess-A")
        ident.bind("B", self.sid, "sess-B")
        self.cale = lambda nume: os.path.join(ROOT, "lib", nume)  # noqa: E731

    def test_editare_pe_fișierul_meu_trece_al_altuia_e_refuzat(self):
        core.reserve(self.c, self.sid, "B", ["lib/x.py", "dir"], "al lui B")
        core.reserve(self.c, self.sid, "A", ["lib/al-meu.py"])
        r = self.hook(self.edit(self.cale("al-meu.py")))
        self.assertEqual((r.returncode, r.stdout, r.stderr), (0, "", ""))  # al meu: tăcere
        r = self.hook(self.edit(self.cale("x.py")))
        self.assertEqual(r.returncode, 2)  # al lui B: refuz deliberat
        self.assertEqual(r.stdout, "")
        self.assertIn("BLOCAT: «lib/x.py» e rezervat în canal de «B»", r.stderr)
        self.assertNotIn("canal intra", r.stderr)  # are identitate: nu i se cere înscrierea
        r = self.hook(self.edit(self.cale("x.py"), sid_client="sess-B"))
        self.assertEqual(r.returncode, 0)  # proprietarul trece
        # un director rezervat acoperă fișierele din el; căile relative se rezolvă din rădăcina proiectului
        r = self.hook(self.edit("dir/nou.py"))
        self.assertEqual(r.returncode, 2)
        r = self.hook(self.edit("dir/nou.py", sid_client="sess-B"))
        self.assertEqual(r.returncode, 0)
        r = self.hook(self.edit(self.cale("liber.py")))
        self.assertEqual(r.returncode, 0)  # fișier liber
        # Antigravity: decizia pe stdout, cu exit 0
        p = {"hookEventName": "PreToolUse", "toolCall": {"args": {"TargetFile": self.cale("x.py")}}, "conversationId": "sess-A"}
        r = self.hook(p, "--de", "A", fmt="agy")
        self.assertEqual((r.returncode, json.loads(r.stdout)["decision"]), (0, "deny"))

    def test_fara_identitate_refuzul_spune_cum_te_recunoaste(self):
        core.reserve(self.c, self.sid, "B", ["lib/x.py"])
        r = self.hook(self.edit(self.cale("x.py"), sid_client=None))
        self.assertEqual(r.returncode, 2)
        self.assertIn("canal intra --de B", r.stderr)
        r = self.hook(self.edit(self.cale("x.py"), sid_client="sesiune-necunoscuta"))
        self.assertEqual(r.returncode, 2)

    def test_shimul_merge_din_orice_director(self):
        core.reserve(self.c, self.sid, "B", ["lib/x.py"])
        core.reserve(self.c, self.sid, "A", ["lib/al-meu.py"])
        r = self.hook(self.edit(self.cale("al-meu.py")), shim=True, cwd="/")
        self.assertEqual((r.returncode, r.stdout), (0, ""), r.stderr)
        r = self.hook(self.edit(self.cale("x.py")), shim=True, cwd="/")
        self.assertEqual(r.returncode, 2)

    def test_antigravity_deny_si_ask(self):
        core.reserve(self.c, self.sid, "B", ["lib/x.py"])
        p = {"hookEventName": "PreToolUse", "toolCall": {"args": {"TargetFile": self.cale("x.py")}}, "conversationId": "conv-1"}
        r = self.hook(p, "--de", "A", fmt="agy")
        self.assertEqual(json.loads(r.stdout)["decision"], "deny")
        r = self.hook(p, "--de", "B", fmt="agy")
        self.assertEqual((r.returncode, r.stdout), (0, ""))  # proprietarul trece, în tăcere
        r = self.hook(p, fmt="agy")  # fără identitate: întreabă, și notează conversația pentru următorul `intra`
        self.assertEqual(json.loads(r.stdout)["decision"], "ask")
        self.assertEqual(ident.pending_one(self.sid, "A"), "conv-1")

    def test_stop_cere_continuare_doar_la_ce_e_prioritar(self):
        r = self.hook({"hook_event_name": "Stop", "session_id": "sess-A"}, "--continua")
        self.assertEqual((r.returncode, r.stdout), (0, ""))  # nimic nou: tăcere
        core.post(self.c, self.sid, "B", "doar o informație")
        r = self.hook({"hook_event_name": "Stop", "session_id": "sess-A"}, "--continua")
        d = json.loads(r.stdout)
        self.assertEqual(set(d), {"additionalContext"})  # nimic prioritar: doar context, fără continuare forțată
        self.assertIn("doar o informație", d["additionalContext"])
        r = self.hook({"hook_event_name": "Stop", "session_id": "sess-A"}, "--continua")
        self.assertEqual(r.stdout, "")  # livrat: nu se mai repetă
        lung = ("text lung de la owner " * 40).strip()
        core.post(self.c, self.sid, "owner", lung)
        r = self.hook({"hook_event_name": "Stop", "session_id": "sess-A"}, "--continua")
        d = json.loads(r.stdout)
        self.assertEqual(set(d), {"decision", "reason"})
        self.assertEqual(d["decision"], "block")
        self.assertIn(lung, d["reason"])  # ce e prioritar vine integral, nu tăiat la 140 de caractere
        core.post(self.c, self.sid, "B", "încă unul")
        r = self.hook({"hook_event_name": "SessionStart", "session_id": "sess-A"})
        self.assertIn("additionalContext", json.loads(r.stdout))
        self.assertNotIn("text lung", json.loads(r.stdout)["additionalContext"])  # neprioritar: un rând

    def test_nu_avansa_arata_fara_sa_consume_cursorul(self):
        """Proba doctorului trebuie să vadă ce s-ar livra fără să citească în locul agentului (#130)."""
        core.post(self.c, self.sid, "B", "un mesaj de arătat")
        for _ in range(2):
            r = self.hook({"hook_event_name": "Stop", "session_id": "sess-A"}, "--nu-avansa")
            self.assertIn("un mesaj de arătat", json.loads(r.stdout)["additionalContext"])
            self.assertEqual(core.read_cursor(self.c, self.sid, "A")[0], 0)
        r = self.hook({"hook_event_name": "Stop", "session_id": "sess-A"})  # hook-ul adevărat livrează și avansează
        self.assertIn("un mesaj de arătat", json.loads(r.stdout)["additionalContext"])
        self.assertEqual(core.read_cursor(self.c, self.sid, "A")[0], 1)

    def test_payload_ciudat_nu_strica_sesiunea(self):
        for p in ({"hook_event_name": "PreToolUse", "tool_input": "șir", "toolCall": [1, 2]},
                  {"hook_event_name": "PreToolUse", "tool_input": {"file_path": 123}},
                  {}, "nu e json", ""):
            r = self.hook(p, "--continua")
            self.assertEqual(r.returncode, 0, (p, r.stderr))
            self.assertNotIn("eroare internă", r.stderr)

    def test_hook_fara_sesiune_cauta_rezervarea_in_toate_sesiunile_deschise(self):
        core.reserve(self.c, self.sid, "B", ["lib/x.py"])
        r = subprocess.run([sys.executable, CANAL, "hook", "--format", "zcode", "--de", "A"], input=json.dumps(
            self.edit(os.path.join(ROOT, "lib", "x.py"))), capture_output=True, text=True, env=self.env(), timeout=60)
        self.assertEqual(r.returncode, 2)

    def test_configuratiile_mai_vechi_raman_inofensive(self):
        """Comanda înregistrată în încrederea ZCode înainte de reparare: `bash "…/canal" hook --de ${CANAL_DE} --sesiune ID`,
        cu variabila nedefinită. Trebuie să livreze JSON și să iasă cu 0: prin bash ieșea cu 2, iar exit 2 la `Stop` blochează
        oprirea turului."""
        core.post(self.c, self.sid, "owner", "mesaj pentru agent")
        cmd = ["bash", CANAL, "hook", "--de", "--sesiune", self.sid]  # ${CANAL_DE} nedefinit: valoarea lipsește
        r = subprocess.run(cmd, input=json.dumps({"hook_event_name": "Stop", "session_id": "sess-A"}),
                           capture_output=True, text=True, env=self.env(), cwd="/", timeout=60)
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertEqual(set(json.loads(r.stdout)), {"additionalContext"})  # fără --continua nu cere continuarea turului
        self.assertIn("mesaj pentru agent", json.loads(r.stdout)["additionalContext"])
        self.assertEqual(core.read_cursor(self.c, self.sid, "A")[0], 1)
        core.post(self.c, self.sid, "B", "încă unul")
        r = subprocess.run([sys.executable, CANAL, "hook", "--de", "A"], input="", capture_output=True, text=True,
                           env=self.env(), timeout=60)
        self.assertIn("[canal «", r.stdout)  # apel de mână, fără JSON de hook pe stdin: text simplu, pentru om

    def test_jsonul_zcode_prin_shim_e_refuzat_ca_la_zcode(self):
        """ZCode trimite ambele denumiri (hookEventName lângă hook_event_name; #100). Shim-ul alege formatul după JSON
        și nu are voie să-l ia drept Antigravity: acolo refuzul e JSON cu exit 0, pe care ZCode nu-l ia drept refuz."""
        core.reserve(self.c, self.sid, "B", ["lib/x.py"])
        p = {"hookEventName": "PreToolUse", "hook_event_name": "PreToolUse", "sessionId": "sess-A", "session_id": "sess-A",
             "toolInput": {"file_path": self.cale("x.py")}, "tool_input": {"file_path": self.cale("x.py")},
             "toolName": "Edit", "tool_name": "Edit", "cwd": ROOT}
        r = self.hook(p, shim=True)
        self.assertEqual((r.returncode, r.stdout), (2, ""), r.stderr)
        self.assertIn("BLOCAT: «lib/x.py» e rezervat în canal de «B»", r.stderr)
        liber = dict(p, toolInput={"file_path": self.cale("liber.py")}, tool_input={"file_path": self.cale("liber.py")})
        r = self.hook(liber, shim=True)
        self.assertEqual((r.returncode, r.stdout, r.stderr), (0, "", ""))
        # comanda veche de Stop, cu același JSON: livrare ZCode (additionalContext), nu „decision: continue”
        core.post(self.c, self.sid, "owner", "pentru agent")
        r = subprocess.run(["bash", CANAL, "hook", "--de", "--sesiune", self.sid], input=json.dumps(
            {"hookEventName": "Stop", "hook_event_name": "Stop", "sessionId": "sess-A", "session_id": "sess-A"}),
            capture_output=True, text=True, env=self.env(), cwd="/", timeout=60)
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertEqual(set(json.loads(r.stdout)), {"additionalContext"})

    def test_jurnalul_propriu_al_hookului(self):
        """Fiecare rulare lasă o linie în data/hook.log: evenimentul, formatul, rezultatul, cine și prin ce comandă.
        Jurnalul clientului nu păstrează motivul unui eșec (#97); aici apare, iar doctorul îl citește."""
        def jurnalul():
            with open(os.path.join(self.tmp, "hook.log"), encoding="utf-8") as f:
                return f.read().splitlines()

        core.reserve(self.c, self.sid, "B", ["lib/x.py"])
        self.hook(self.edit(self.cale("x.py")))
        linii = jurnalul()
        self.assertEqual(len(linii), 1, linii)
        self.assertRegex(linii[0], r"^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d[^ ]* refuz ev=PreToolUse fmt=zcode cerut=zcode .*client=sess-A .* parinte=")
        self.hook(self.edit(self.cale("liber.py")))
        self.assertRegex(jurnalul()[-1], r" ok ev=PreToolUse fmt=zcode .*ms=\d+ parinte=")
        vazute = doctor.din_jurnal("sess-A")  # ultima rulare pe eveniment: aici procesul de test e părintele hook-ului
        self.assertEqual(list(vazute), ["PreToolUse"])
        self.assertIn("python", vazute["PreToolUse"])
        self.assertFalse(any("sess-B" in l for l in jurnalul()))
        # o eroare internă nu iese cu alt cod decât 0 și se notează: baza nu poate fi creată (calea e un fișier)
        fisier = os.path.join(self.tmp, "nu-e-director")
        open(fisier, "w").close()
        r = subprocess.run([sys.executable, CANAL, "hook", "--format", "zcode", "--sesiune", self.sid], input=json.dumps(
            {"hook_event_name": "Stop", "session_id": "sess-A"}), capture_output=True, text=True,
            env=self.env(CANAL_DATA=fisier), timeout=60)
        self.assertEqual((r.returncode, r.stdout), (0, ""), r.stderr)
        self.assertIn("eroare internă", r.stderr)

    def test_configurarea_hookurilor(self):
        comenzi = doctor.hook_comenzi("/proiect", "ses-1")
        self.assertTrue(comenzi["SessionStart"].startswith('python3 "/proiect/canal" hook --format zcode --sesiune ses-1'))
        self.assertTrue(comenzi["Stop"].endswith("--continua"))
        self.assertNotIn("CANAL_DE", " ".join(comenzi.values()))
        self.assertIs(cli.doctor.hook_comenzi, doctor.hook_comenzi)  # `instalare` scrie ce verifică doctorul
        vezi = {"Stop": [{"hooks": [{"type": "command", "command": 'bash "/proiect/canal" hook --de ${CANAL_DE} --sesiune veche'}]}],
                "PreToolUse": [{"matcher": "Edit|Write", "hooks": [{"type": "command", "command": 'bash "/proiect/.agents/hooks/check_rezerva.sh"'}]}],
                "UserPromptSubmit": [{"hooks": [{"type": "command", "command": "echo al meu"}]}]}
        cli._scrie_hookuri(vezi, comenzi)
        self.assertEqual(vezi["Stop"], [{"hooks": [{"type": "command", "command": comenzi["Stop"]}]}])  # cea veche nu rămâne alături
        self.assertEqual(vezi["PreToolUse"][0]["matcher"], "Edit|Write|MultiEdit|NotebookEdit|Bash|edit_file|write_file|"
                             "replace_file_content|multi_replace_file_content|apply_patch|create_file")
        self.assertEqual(vezi["UserPromptSubmit"], [{"hooks": [{"type": "command", "command": "echo al meu"}]}])  # nu se atinge altceva
        copie = json.loads(json.dumps(vezi))
        cli._scrie_hookuri(vezi, comenzi)
        self.assertEqual(vezi, copie)  # idempotent


    def test_o_rezervare_devine_datorie_abia_dupa_o_ora_fara_nota(self):
        """După existență, orice rezervare proaspătă era semnalată ca problemă (#84). Acum: datorie abia când e mai
        veche de o oră și nu există o notă de-a agentului mai nouă decât ea."""
        acum = datetime.datetime.now().astimezone()
        acum_ora = lambda ore: (acum - datetime.timedelta(hours=ore)).isoformat(timespec="seconds")  # noqa: E731
        core.reserve(self.c, self.sid, "A", ["z.py"], "test")
        self.assertEqual(core.dues(self.c, self.sid, "A"), [])  # proaspătă
        self.assertEqual(len(core.dues(self.c, self.sid, "A", rez_min=0)), 1)
        self.assertEqual(core.dues(self.c, self.sid, "A", rez_min=10 ** 9), [])  # prag nelimitat: niciodată
        self.c.execute("UPDATE reservations SET ts=? WHERE session=? AND handle='A'", (acum_ora(3), self.sid))
        self.assertEqual(len(core.dues(self.c, self.sid, "A")), 1)  # veche de trei ore, fără notă de atunci
        r = self.cli("verifica", "--sesiune", self.sid, "--de", "A")
        self.assertEqual((r.returncode, "rezervare fără notă de progres" in r.stdout), (1, True))
        core.add_task(self.c, self.sid, "A", "T1", "de lucru")
        self.c.execute("UPDATE board SET ts=? WHERE session=?", (acum_ora(2.5), self.sid))  # notă de acum două ore și jumătate
        self.assertEqual(core.dues(self.c, self.sid, "A"), [])  # nota e mai nouă decât rezervarea: nu mai e datorie
        r = self.cli("verifica", "--sesiune", self.sid, "--de", "A")
        self.assertEqual((r.returncode, r.stdout.strip()), (0, "fără datorii de protocol"))
        core.reserve(self.c, self.sid, "A", ["y.py", "w.py"])
        self.c.execute("UPDATE reservations SET ts=? WHERE session=? AND handle='A' AND path='y.py'", (acum_ora(2), self.sid))
        cine = lambda **kw: [d[1].split(" ")[0] for d in core.dues(self.c, self.sid, "A", **kw)]  # noqa: E731
        self.assertEqual(cine(), ["y.py"])  # veche și fără notă mai nouă; z.py are nota, w.py e proaspătă
        self.assertEqual(cine(rez_min=0), ["y.py", "w.py"])
        r = self.cli("verifica", "--sesiune", self.sid, "--de", "A", "--rezervare-min", "0")
        self.assertEqual((r.returncode, r.stdout.count("rezervare fără notă de progres")), (1, 2))


class Doctor(Baza):
    """`canal doctor` pe o copie a portalului, într-o rădăcină proprie: configurația și acordul sunt ale testului."""

    def setUp(self):
        super().setUp()
        self.root = tempfile.mkdtemp(prefix="canal-doctor-root-")
        self.addCleanup(shutil.rmtree, self.root, True)
        shutil.copy2(CANAL, os.path.join(self.root, "canal"))
        shutil.copytree(os.path.join(ROOT, "lib"), os.path.join(self.root, "lib"), ignore=shutil.ignore_patterns("__pycache__", "ui"))
        self.acasa = tempfile.mkdtemp(prefix="canal-doctor-home-")
        self.addCleanup(shutil.rmtree, self.acasa, True)
        self.vechi = (core.ROOT, os.environ.get("HOME"), os.environ.get("CANAL_DATA"))
        core.ROOT = self.root
        os.environ["HOME"] = self.acasa
        os.environ["CANAL_DATA"] = self.tmp  # și probele pornite din procesul de test văd baza de test
        self.comenzi = doctor.hook_comenzi(self.root, self.sid)

    def tearDown(self):
        core.ROOT, home, data = self.vechi
        self.env_var("HOME", home)
        self.env_var("CANAL_DATA", data)
        super().tearDown()

    @staticmethod
    def env_var(nume, valoare):
        if valoare is None:
            os.environ.pop(nume, None)
        else:
            os.environ[nume] = valoare

    def copia(self, *args):
        """Rulează `canal` din copia de test, nu pe cel al proiectului: `instalare --scrie` scrie în rădăcina lui."""
        return subprocess.run([sys.executable, os.path.join(self.root, "canal"), *args], capture_output=True, text=True,
                              env=self.env(), cwd=self.tmp, timeout=60)

    def scrie(self, cale, obj):
        os.makedirs(os.path.dirname(cale), exist_ok=True)
        with open(cale, "w", encoding="utf-8") as f:
            json.dump(obj, f)

    def jurnal(self, *linii):
        with open(os.path.join(self.tmp, "hook.log"), "w", encoding="utf-8") as f:
            f.writelines(l + "\n" for l in linii)

    def rand(self, titlu, client="zcode"):
        randuri, _ = doctor.raport(self.c, self.sid, "A", client, port=1)
        return next(r for r in randuri if r["titlu"] == titlu)

    def test_fara_configuratie_spune_ce_lipseste_si_cum_se_repara(self):
        r = self.rand("configurația hook-urilor")
        self.assertEqual((r["stare"], r["detaliu"], r["reparatie"]),
                         (doctor.EROARE, ".zcode/config.json lipsește", f"canal instalare --client zcode --sesiune {self.sid} --scrie"))
        out = self.copia("doctor", "--sesiune", self.sid, "--de", "A", "--client", "zcode", "--port", "1")
        self.assertEqual(out.returncode, 1, out.stdout + out.stderr)
        self.assertIn("✗ configurația hook-urilor: .zcode/config.json lipsește\n"
                      f"   → canal instalare --client zcode --sesiune {self.sid} --scrie", out.stdout)
        r = self.copia("instalare", "--client", "zcode", "--sesiune", self.sid, "--de", "A", "--scrie")
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertEqual(self.rand("configurația hook-urilor")["stare"], doctor.OK)
        self.assertEqual(self.rand("acordul din ZCode")["stare"], doctor.AVERTISMENT)  # fără acord: nu rulează
        out = self.copia("doctor", "--sesiune", self.sid, "--de", "A", "--client", "zcode", "--port", "1")
        self.assertEqual(out.returncode, 0, out.stdout)  # doar avertismente: nu e o eroare
        for fragment in ("✓ configurația hook-urilor", "! acordul din ZCode", "! ce rulează de fapt", "✓ proba de hook",
                         "✓ MCP: handshake ok prin pipe", "! portalul: portalul nu rulează pe portul 1",
                         "   → ./canal start --fundal --port 1", "── 0 erori,"):
            self.assertIn(fragment, out.stdout)
        acordate = [{"decision": "trusted", "workspaceIdentity": self.root, "displayCommandAtGrant": c} for c in self.comenzi.values()]
        self.scrie(os.path.join(self.acasa, ".zcode", "security", "workspace-hook-trust-v1.json"), {"records": acordate})
        self.assertEqual(self.rand("acordul din ZCode")["stare"], doctor.OK)

    def test_ce_ruleaza_de_fapt_se_stie_din_jurnalul_propriu(self):
        """Configurația de pe disc nu spune ce rulează clientul: o sesiune veche ține comenzile de la deschidere (#100)."""
        veche = f'/bin/sh -c bash "{self.root}/.agents/hooks/check_rezerva.sh"'
        self.assertEqual(doctor.ce_ruleaza("sess-A", self.comenzi, "zcode")[0], doctor.AVERTISMENT)  # încă nici o rulare
        self.jurnal(f"2026-12-17T19:07:21+02:00 ok ev=PreToolUse fmt=zcode cerut=auto de= client=sess-A ms=2 parinte={veche!r}")
        stare, detaliu, reparatie = doctor.ce_ruleaza("sess-A", self.comenzi, "zcode")
        self.assertEqual(stare, doctor.EROARE)
        self.assertEqual(detaliu, "clientul rulează altă comandă decât cea din configurație (PreToolUse: /bin/sh -c bash \"…/.agents/hooks/check_rezerva.sh\")")
        self.assertIn("deschide o sesiune nouă", reparatie)
        self.jurnal(f"… ok ev=Stop fmt=zcode de= client=sess-A ms=2 parinte='/bin/sh -c {self.comenzi['Stop']}'",
                    f"… ok ev=PreToolUse fmt=zcode de= client=sess-A ms=2 parinte={veche!r}")
        self.assertEqual(doctor.ce_ruleaza("sess-A", self.comenzi, "zcode")[0], doctor.EROARE)  # Stop bun, PreToolUse nu
        self.jurnal(f"… ok ev=PreToolUse fmt=zcode de= client=sess-B ms=2 parinte='/bin/sh -c {self.comenzi['PreToolUse']}'",
                    f"… ok ev=Stop fmt=zcode de= client=sess-B ms=2 parinte='/bin/sh -c {self.comenzi['Stop']}'")
        stare, detaliu, _ = doctor.ce_ruleaza("sess-B", self.comenzi, "zcode")
        self.assertEqual((stare, detaliu), (doctor.OK, "clientul rulează comenzile din configurație (văzute în jurnal: PreToolUse, Stop)"))
        self.jurnal("… ok ev=Stop de= client=sess-C ms=2 parinte='node'")
        self.assertEqual(doctor.ce_ruleaza("sess-C", self.comenzi, "zcode")[0], doctor.AVERTISMENT)  # comanda nu se vede
        shim = "'sh -c \"$(git rev-parse --show-toplevel)/.agents/hooks/check_rezerva.sh\"'"
        self.jurnal(f"… ok ev=PreToolUse de= client=conv-1 ms=2 parinte={shim}")
        self.assertEqual(doctor.ce_ruleaza("conv-1", self.comenzi, "antigravity")[0], doctor.OK)  # la Antigravity shim-ul e comanda configurată
        self.assertEqual(doctor.ce_ruleaza("conv-1", self.comenzi, "zcode")[0], doctor.EROARE)
        self.assertEqual(doctor.din_jurnal("conv-1"), {"PreToolUse": "sh -c \"$(git rev-parse --show-toplevel)/.agents/hooks/check_rezerva.sh\""})

    def test_configuratia_pe_fiecare_client(self):
        z = {"hooks": {"enabled": True, "events": {}}}
        cli._scrie_hookuri(z["hooks"]["events"], self.comenzi)
        cale_z = os.path.join(self.root, ".zcode", "config.json")
        self.scrie(cale_z, z)
        self.assertEqual(doctor.configuratia_hookurilor("zcode", self.sid), (doctor.OK, ".zcode/config.json: SessionStart, PreToolUse, Stop", ""))
        del z["hooks"]["events"]["Stop"]
        self.scrie(cale_z, z)
        reparatie = f"canal instalare --client zcode --sesiune {self.sid} --scrie"
        self.assertEqual(doctor.configuratia_hookurilor("zcode", self.sid), (doctor.EROARE, "lipsesc din .zcode/config.json: Stop", reparatie))
        z["hooks"]["events"]["Stop"] = [{"hooks": [{"type": "command", "command": 'bash "/p/canal" hook --de ${CANAL_DE} --sesiune veche'}]}]
        self.scrie(cale_z, z)
        self.assertEqual(doctor.configuratia_hookurilor("zcode", self.sid)[0], doctor.EROARE)  # comanda veche nu contează
        z["hooks"]["events"]["Stop"] = [{"hooks": [{"type": "command", "command": self.comenzi["Stop"]}]},
                                        {"hooks": [{"type": "command", "command": "echo al meu"}]}]
        z["hooks"]["enabled"] = False
        self.scrie(cale_z, z)
        self.assertEqual(doctor.configuratia_hookurilor("zcode", self.sid)[:2],
                         (doctor.EROARE, "hook-urile sunt dezactivate în ZCode (lipsește hooks.enabled: true)"))
        z["hooks"]["enabled"] = True
        z["hooks"]["events"]["Stop"].append({"hooks": [{"type": "command", "command": 'bash "/p/.agents/hooks/check_rezerva.sh"'}]})
        self.scrie(cale_z, z)
        self.assertEqual(doctor.configuratia_hookurilor("zcode", self.sid)[0], doctor.AVERTISMENT)  # a noastră veche, alături de cea nouă
        cl = {"hooks": {}}
        cli._scrie_hookuri(cl["hooks"], self.comenzi)
        self.scrie(os.path.join(self.root, ".claude", "settings.json"), cl)
        self.assertEqual(doctor.configuratia_hookurilor("claude", self.sid)[:2], (doctor.OK, ".claude/settings.json: SessionStart, PreToolUse, Stop"))
        semn = '"$(git rev-parse --show-toplevel 2>/dev/null || echo .)'
        agy = {"canal-hook": {"SessionStart": [{"type": "command", "command": semn + '/canal" hook --format agy'}],
                             "PreToolUse": [{"matcher": "edit_file|write_file", "hooks": [{"type": "command", "command": semn + '/.agents/hooks/check_rezerva.sh"'}]}],
                             "Stop": [{"type": "command", "command": semn + '/canal" hook --format agy'}]}}
        cale_a = os.path.join(self.root, ".agents", "hooks.json")
        self.scrie(cale_a, agy)
        # matcher-ul vechi (doar editare) nu mai trece drept OK: garda shell
        # cere Bash/run_command în matcher
        self.assertEqual(doctor.configuratia_hookurilor("antigravity", self.sid)[0], doctor.AVERTISMENT)
        del agy["canal-hook"]["Stop"]
        self.scrie(cale_a, agy)
        self.assertEqual(doctor.configuratia_hookurilor("antigravity", self.sid)[:2], (doctor.EROARE, "lipsesc din .agents/hooks.json: Stop"))
        with open(cale_a, "w", encoding="utf-8") as f:
            f.write("{nu e json")
        self.assertEqual(doctor.configuratia_hookurilor("antigravity", self.sid)[0], doctor.EROARE)
        self.assertEqual(doctor.configuratia_hookurilor("", self.sid)[0], doctor.AVERTISMENT)

    def test_un_subagent_vorbeste_ca_parintele_si_stie_ca_nu_are_hook_uri(self):
        """Într-un subagent doctorul spune două lucruri altfel: identitatea e moștenită, iar hook-urile clientului nu
        se declanșează pentru uneltele lui (verificat în ZCode), deci garda rezervărilor nu îl privește."""
        os.makedirs(os.path.join(self.acasa, ".zcode", "cli", "agents", "sess-parinte", "agent_1"))
        ident.bind("A", self.sid, "sess-parinte")
        vechi = os.environ.get("ZCODE_SESSION_ID")
        os.environ["ZCODE_SESSION_ID"] = "sess_subagent_agent_1"
        try:
            randuri, _ = doctor.raport(self.c, self.sid, None, "zcode", port=1)
        finally:
            Doctor.env_var("ZCODE_SESSION_ID", vechi)
        rand = lambda titlu: next(r for r in randuri if r["titlu"].startswith(titlu))  # noqa: E731
        self.assertEqual((rand("identitatea")["stare"], rand("identitatea")["detaliu"]),
                         (doctor.OK, "vorbești ca «A»: ești un subagent, identitatea e moștenită de la părintele tău "
                                     "(mesajele tale primesc o semnătură)"))
        ce = rand("ce rulează")
        self.assertEqual(ce["stare"], doctor.AVERTISMENT)
        self.assertIn("nu se declanșează pentru uneltele unui subagent", ce["detaliu"])
        self.assertIn("nu edita fișiere rezervate de altcineva", ce["reparatie"])

    def test_proba_de_hook_a_doctorului_nu_consume_cursorul(self):
        """Doctorul arată ce i s-ar livra agentului, dar nu citește în locul lui: altfel un `canal doctor`
        însemna o pagină de mesaje citită fără să fi fost văzută."""
        ident.bind("A", self.sid, "sess-A")
        for i in range(3):
            core.post(self.c, self.sid, "B", f"mesajul {i} de la B")
        vechi = os.environ.get("ZCODE_SESSION_ID")
        os.environ["ZCODE_SESSION_ID"] = "sess-A"
        try:
            randuri, _ = doctor.raport(self.c, self.sid, None, "zcode", port=1)
        finally:
            Doctor.env_var("ZCODE_SESSION_ID", vechi)
        proba = next(r for r in randuri if r["titlu"].startswith("proba de hook"))
        self.assertEqual(proba["stare"], doctor.OK)
        self.assertIn("cursorul neatins", proba["detaliu"])
        self.assertIn("mesajul 2 de la B", proba["text"])
        self.assertEqual(core.read_cursor(self.c, self.sid, "A")[0], 0)

    def test_eroarea_din_jurnal_apare_in_raport(self):
        self.jurnal("… ok ev=Stop de= client=sess-A ms=2 parinte='sh -c x'",
                    "… eroare ev=Stop fmt=zcode de=A client=sess-A ms=3 eroare='OperationalError: baza blocată' parinte='sh -c y'")
        out = self.copia("doctor", "--sesiune", self.sid, "--de", "A", "--client", "antigravity", "--port", "1")
        self.assertIn("── erori recente ale hook-ului, din jurnalul propriu (data/hook.log) ──\n   … eroare ev=Stop", out.stdout)
        self.assertIn("OperationalError: baza blocată", out.stdout)


class Rulari(Baza):
    """«Ce rulează acum» (#146 A+B): jurnalul cu pid viu, compilatoarele din afara porții, poarta care refuză."""

    def setUp(self):
        super().setUp()
        core.update_session(self.c, self.sid, project_dir=self.tmp)  # procesele din tmp sunt ale proiectului

    def call(self, name, **args):
        resp = mcp.handle({"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": {"name": name, "arguments": args}})
        r = resp["result"]
        return r["isError"], json.loads(r["content"][0]["text"]) if r["content"][0]["text"].startswith("{") else r["content"][0]["text"]

    def mort(self):
        p = subprocess.Popen([sys.executable, "-c", "pass"])
        p.wait()  # pid-ul există, procesul nu mai e: exact cazul unei rulări cu poarta prăbușită
        return p.pid

    def viu(self, secunde=8):
        p = subprocess.Popen(["sleep", str(secunde)])
        time.sleep(0.3)  # timp să-și facă exec-ul, altfel scanarea îl vede încă fără cmdline
        return p.pid

    def ucide(self, pk):
        pid = self.c.execute("SELECT pid FROM runs WHERE pk=?", (pk,)).fetchone()[0]
        subprocess.Popen(["kill", str(pid)]).wait()

    def test_stare_inchide_rularea_fara_proces_si_pastreaza_pe_cea_vie(self):
        pk_mort = core.run_start(self.c, self.sid, "A", "build", "make all", pid=self.mort())
        pid_viu = self.viu()
        try:
            pk_viu = core.run_start(self.c, self.sid, "B", "test", "python3 -m unittest", pid=pid_viu)
            s = rulari.stare(self.c)
            self.assertEqual([r["pk"] for r in s["rulari"]], [pk_viu])
            mort = self.c.execute("SELECT * FROM runs WHERE pk=?", (pk_mort,)).fetchone()
            self.assertEqual((mort["ts_end"] is not None, mort["exit"]), (True, core.EXIT_INTRERUPT))
            self.assertIsNone(mort["durata"])
        finally:
            subprocess.Popen(["kill", str(pid_viu)]).wait()

    def test_rularea_tanara_fara_pid_ramane_in_curs(self):
        core.run_start(self.c, self.sid, "A", "build", "make")  # poartă din versiunea veche, pornită acum
        self.assertEqual([r["de"] for r in rulari.stare(self.c)["rulari"]], ["A"])

    def test_rularea_veche_fara_pid_e_inchisa(self):
        c = self.c
        pk = core.run_start(c, self.sid, "A", "build", "make")
        vechi = (datetime.datetime.now() - datetime.timedelta(minutes=30)).astimezone().isoformat(timespec="seconds")
        c.execute("UPDATE runs SET ts_start=? WHERE pk=?", (vechi, pk))
        s = rulari.stare(c)
        self.assertEqual(s["rulari"], [])
        self.assertEqual(c.execute("SELECT exit FROM runs WHERE pk=?", (pk,)).fetchone()[0], core.EXIT_INTRERUPT)

    def test_procesul_extern_din_proiect_apare_iar_cel_de_afara_nu(self):
        # argv0 «make», viu, cu cwd în folderul de proiect: apare; un «make» din altă parte: nu apare
        ext = subprocess.Popen(["bash", "-c", "exec -a make sleep 10"], cwd=self.tmp, start_new_session=True)
        afara = subprocess.Popen(["bash", "-c", "exec -a make sleep 10"], cwd="/tmp", start_new_session=True)
        time.sleep(0.4)  # timp să-și facă exec-ul (argv0 «make»), altfel scanarea îl vede încă bash
        try:
            ai_noi = {ext.pid, afara.pid}
            invelis = rulari._lant(os.getpid(), rulari._ppid)  # suita de teste: graniță, nu strămoș pentru copiii mei
            ls = [p for p in rulari.procese(rulari.radacini(self.c), ai_mei=invelis) if p["pid"] in ai_noi]
            self.assertEqual([p["pid"] for p in ls], [ext.pid])
            self.assertEqual(ls[0]["tool"], "make")
            self.assertEqual(ls[0]["cwd"], os.path.realpath(self.tmp))
            self.assertTrue(ls[0]["cmd"].startswith("make 10"))
            # gcc sub make (același lanț) se raportează o singură dată, la make: «make + gcc»
            grup = subprocess.Popen(
                ["bash", "-c", 'bash -c "exec -a gcc sleep 10" & exec -a make sleep 10; wait'],
                cwd=self.tmp, start_new_session=True)
            time.sleep(0.3)  # timp să se ramifice ambele procese
            try:
                ls2 = rulari.procese(rulari.radacini(self.c), ai_mei=invelis)
                din_grup = [p for p in ls2 if os.path.realpath(p["cwd"]) == os.path.realpath(self.tmp) and p["pid"] != ext.pid]
                self.assertEqual(len(din_grup), 1)
                self.assertEqual(din_grup[0]["tool"], "make + gcc")
            finally:
                os.killpg(os.getpgid(grup.pid), signal.SIGKILL)
        finally:
            os.killpg(os.getpgid(ext.pid), signal.SIGKILL)
            os.killpg(os.getpgid(afara.pid), signal.SIGKILL)

    def test_blocatori_si_acordat(self):
        pk = core.run_start(self.c, self.sid, "B", "build", "make all", pid=self.viu())
        try:
            bloc = rulari.blocatori(self.c, de="A")
            self.assertEqual(len(bloc), 1)
            self.assertIn("«B» rulează pe poarta «build»", bloc[0])
            self.assertEqual(rulari.blocatori(self.c, de="B"), [])  # rularea lui B nu-l blochează pe el
            core.set_freeze(self.c, "lot în curs")
            self.assertIn("înghețate", rulari.blocatori(self.c, de="A")[0])
            core.set_freeze(self.c)
            # acordul aprobat de owner, proaspăt, lasă rularea să treacă; cel vechi, nu
            aid = next_mod.request_approval(self.c, self.sid, "A", "extern", "poarta build")["id"]
            self.assertFalse(rulari.acordat(self.c, self.sid, "A"))
            next_mod.decide_approval(self.c, self.sid, aid, approve=True)
            self.assertTrue(rulari.acordat(self.c, self.sid, "A"))
            self.c.execute("UPDATE approvals SET decided_at=? WHERE id=?",
                           ((datetime.datetime.now() - datetime.timedelta(minutes=45)).astimezone().isoformat(timespec="seconds"), aid))
            self.assertFalse(rulari.acordat(self.c, self.sid, "A"))
        finally:
            self.ucide(pk)

    def test_poarta_refuza_iar_owner_si_acordul_trec(self):
        pk = core.run_start(self.c, self.sid, "B", "build", "make all", pid=self.viu())
        try:
            r = self.cli("serial", "--de", "A", "build", "--", "true", extra={"CANAL_SESIUNE": self.sid})
            self.assertNotEqual(r.returncode, 0)
            self.assertIn("rulează deja altceva greu", r.stdout + r.stderr)
            self.assertIn("canal acord cere", r.stdout + r.stderr)
            # owner-ul trece; şi agentul cu acord aprobat trece
            self.assertEqual(self.cli("serial", "--de", "owner", "build", "--", "true", extra={"CANAL_SESIUNE": self.sid}).returncode, 0)
            aid = next_mod.request_approval(self.c, self.sid, "A", "extern", "poarta build")["id"]
            next_mod.decide_approval(self.c, self.sid, aid, approve=True)
            self.assertEqual(self.cli("serial", "--de", "A", "build", "--", "true", extra={"CANAL_SESIUNE": self.sid}).returncode, 0)
        finally:
            self.ucide(pk)

    def test_poarta_cu_asteapta_asteapta_la_rand(self):
        # rularea altcuiva se termină în ~1 s; --asteapta o aşteaptă şi porneşte, exit 0
        pk = core.run_start(self.c, self.sid, "B", "build", "sleep 1", pid=self.viu(1))
        try:
            r = self.cli("serial", "--de", "A", "--asteapta", "build", "--", "true", extra={"CANAL_SESIUNE": self.sid})
            self.assertEqual(r.returncode, 0)
            self.assertIn("--asteapta: aștept", r.stderr)
        finally:
            self.ucide(pk)

    def test_fara_handle_poarta_merge_nejurnalizat(self):
        r = self.cli("serial", "gol", "--", "true", extra={"CANAL_SESIUNE": self.sid})
        self.assertEqual(r.returncode, 0)
        self.assertEqual(self.c.execute("SELECT COUNT(*) FROM runs").fetchone()[0], 0)

    def test_unealta_recunoaste_grelele_si_lasa_deoparte_restul(self):
        u = rulari.unealta
        self.assertEqual(u(["make", "-j2"]), "make")
        self.assertEqual(u(["cargo", "build", "--release"]), "cargo build")
        self.assertEqual(u(["cargo", "fmt"]), "")
        self.assertEqual(u(["go", "test", "./..."]), "go test")
        self.assertEqual(u(["npm", "run", "build"]), "npm build")
        self.assertEqual(u(["npm", "run", "test:unit"]), "npm test")
        self.assertEqual(u(["npm", "install"]), "")
        self.assertEqual(u(["pnpm", "test"]), "pnpm test")
        self.assertEqual(u(["python3", "-m", "unittest", "discover"]), "python -m unittest")
        self.assertEqual(u(["python3", CANAL, "serial", "x", "--", "python3", "-m", "unittest"]), "")  # nu e rularea ei
        self.assertEqual(u(["node", "vite", "build"]), "node vite")
        self.assertEqual(u(["node", "vite"]), "")  # server de dezvoltare, nu build
        self.assertEqual(u(["gcc", "-O2", "a.c"]), "gcc")
        self.assertEqual(u(["python3", "-c", "print(1)"]), "")
        self.assertEqual(u(["bash", "-c", "make"]), "")  # nu deschidem subshell-uri

    def test_prinde_si_sync_arata_ce_ruleaza(self):
        pk = core.run_start(self.c, self.sid, "B", "build", "make all", pid=self.viu())
        try:
            self.assertIn("rulează acum", dgst.prinde(self.c, self.sid, "A"))
            err, d = self.call("canal_sync", sesiune=self.sid, handle="A")
            self.assertFalse(err)
            self.assertEqual(len(d["ruleaza_acum"]), 1)
            self.assertEqual((d["ruleaza_acum"][0]["sursa"], d["ruleaza_acum"][0]["cine"]), ("poarta serială", "B"))
            self.assertEqual(d["inghetat"], "")
            self.assertIn("pe poarta «build»", "\n".join(rulari.randuri(rulari.stare(self.c))))
        finally:
            self.ucide(pk)


class Mcp(Livrare):
    def call(self, name, **args):
        resp = mcp.handle({"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": {"name": name, "arguments": args}})
        r = resp["result"]
        return r["isError"], json.loads(r["content"][0]["text"]) if r["content"][0]["text"].startswith("{") else r["content"][0]["text"]

    def test_sync_compact_si_paginat_fara_pierderi(self):
        texte = [("mesaj " + "x" * 900) for _ in range(30)]
        for i, t in enumerate(texte):
            core.post(self.c, self.sid, "B", f"{i} {t}")
        err, d = self.call("canal_sync", sesiune=self.sid, handle="A")
        self.assertFalse(err)
        self.assertEqual((len(d["mesaje_noi"]), d["nelivrate_inca"]), (20, 10))
        self.assertTrue(all(m["trunchiat"] and len(m["text"]) == 401 for m in d["mesaje_noi"]))  # compact: 400 + „…"
        err, d2 = self.call("canal_sync", sesiune=self.sid, handle="A")
        self.assertEqual((len(d2["mesaje_noi"]), d2["nelivrate_inca"]), (10, 0))
        self.assertEqual([m["n"] for m in d["mesaje_noi"] + d2["mesaje_noi"]], list(range(1, 31)))  # nimic pierdut, nimic dublat
        err, d3 = self.call("canal_sync", sesiune=self.sid, handle="A")
        self.assertEqual(d3["mesaje_noi"], [])
        # textul integral se cere expres
        err, d4 = self.call("canal_read", sesiune=self.sid, handle="A", dupa=0, pana_la=1, complet=True)
        self.assertEqual(len(d4["mesaje"][0]["text"]), len(texte[0]) + 2)

    def test_uneltele_de_sinteză_tablou_si_documente(self):
        core.add_task(self.c, self.sid, "A", "T1", "de lucru")
        err, d = self.call("canal_prinde", sesiune=self.sid, handle="A")
        self.assertFalse(err)
        self.assertIn("scop: scop de test", d["text"])
        self.assertIn("[preluata] T1 — de lucru", d["text"])
        err, d = self.call("canal_board", sesiune=self.sid, actiune="nota", handle="A", task="T1", text="jumate")
        self.assertFalse(err)
        err, d = self.call("canal_board", sesiune=self.sid, actiune="predare", handle="A", task="T1", despre="B", text="ia-o")
        self.assertFalse(err)
        err, d = self.call("canal_board", sesiune=self.sid, handle="A", actiune="lista")
        self.assertEqual(d["sarcini"][0]["pista"], "B")
        err, d = self.call("canal_docs", sesiune=self.sid, handle="A", actiune="salveaza", nume="plan.md", text="# Plan\npași")
        self.assertEqual(d["salvat"], "plan.md")
        err, d = self.call("canal_docs", sesiune=self.sid, handle="A", actiune="citeste", nume="plan.md")
        self.assertEqual(d["continut"], "# Plan\npași")
        self.assertTrue(any(t["name"] == "plan.md" for t in self.call("canal_docs", sesiune=self.sid, handle="A", actiune="lista")[1]["documente"]))
        err, d = self.call("canal_raport", sesiune=self.sid, handle="B")
        self.assertIn("## Raport — B", d["text"])
        self.assertIn("T1", d["text"])
        self.assertEqual(self.call("canal_verifica", sesiune=self.sid, handle="A")[1]["exit"], 0)
        core.reserve(self.c, self.sid, "A", ["z.py"], "test")
        self.assertEqual(self.call("canal_verifica", sesiune=self.sid, handle="A")[1],
                         {"sesiune": self.sid, "datorii": 0, "exit": 0, "text": "fără datorii de protocol"})  # proaspătă
        err, d = self.call("canal_verifica", sesiune=self.sid, handle="A", rezervare_min=0)
        self.assertEqual((d["exit"], d["datorii"]), (1, 1))
        self.assertIn("rezervare fără notă de progres", d["text"])
        err, d = self.call("canal_doctor", sesiune=self.sid, handle="A", client="antigravity")
        self.assertFalse(err)
        self.assertEqual(sorted(d), ["iesire", "text"])
        self.assertIn(f"── canal doctor: sesiunea «{self.sid}» ──", d["text"])

    def test_fara_handle_si_fara_identitate_unealta_refuaza(self):
        err, text = self.call("canal_post", sesiune=self.sid, text="salut")
        self.assertTrue(err)
        self.assertIn("handle", text)
        err, text = self.call("canal_post", sesiune=self.sid, handle="nu-exist", text="salut")
        self.assertTrue(err)
        self.assertIn("nu e în sesiune", text)

    def test_cine_arata_identitatea_procesului(self):
        err, d = self.call("canal_cine", sesiune=self.sid)
        self.assertFalse(err)
        self.assertEqual(d["client"]["legat_la"], "")  # în teste nu există sesiune de client în mediu
        err, d = self.call("canal_post", sesiune=self.sid, handle="B", text="prin mcp", raspuns_la=None)
        self.assertEqual((d["de"], d["n"]), ("B", 1))

    def test_lista_de_unelte(self):
        names = [t["name"] for t in mcp.handle({"jsonrpc": "2.0", "id": 1, "method": "tools/list"})["result"]["tools"]]
        self.assertEqual(names, list(mcp.TOOL_FUNCS))


if __name__ == "__main__":
    unittest.main(verbosity=2)


class Opencode(Baza):
    """Suportul pentru opencode: pluginul de proiect (refuzul rezervărilor) + MCP în .opencode/opencode.jsonc."""

    def test_pluginul_si_configurația(self):
        text = doctor.plugin_opencode("/un/root/cu spații")
        self.assertIn("ROOT = '/un/root/cu spații'", text)
        self.assertIn("check_rezerva.sh", text)
        self.assertIn("tool.execute.before", text)
        # instalarea scrie în ROOT-ul propriului repo (subprocesul îl ia din locul scriptului); aici verificăm
        # in-process: scriem pluginul la fel cum o face instalarea și doctor-ul îl vede
        os.makedirs(os.path.join(self.tmp, ".opencode", "plugins"), exist_ok=True)
        with open(os.path.join(self.tmp, ".opencode", "plugins", "canal.js"), "w", encoding="utf-8") as f:
            f.write(doctor.plugin_opencode(self.tmp))
        with open(os.path.join(self.tmp, ".opencode", "opencode.jsonc"), "w", encoding="utf-8") as f:
            json.dump({"mcp": {"canal": {"type": "local", "command": "python3", "args": ["x/canal_mcp.py"],
                                         "environment": {"CANAL_SESIUNE": self.sid}}}}, f)
        with open(os.path.join(self.tmp, ".opencode", "opencode.jsonc"), encoding="utf-8") as f:
            cfg = json.load(f)
        srv = cfg["mcp"]["canal"]
        self.assertEqual((srv["type"], srv["command"]), ("local", "python3"))
        self.assertEqual(srv["environment"]["CANAL_SESIUNE"], self.sid)
        root_vechi = core.ROOT
        core.ROOT = self.tmp
        try:
            stare, detaliu, reparatie = doctor.configuratia_hookurilor("opencode", self.sid)
            self.assertEqual((stare, reparatie), (doctor.OK, ""))
        finally:
            core.ROOT = root_vechi
        # fără plugin, doctor cere instalarea
        os.remove(os.path.join(self.tmp, ".opencode", "plugins", "canal.js"))
        core.ROOT = self.tmp
        try:
            stare, detaliu, reparatie = doctor.configuratia_hookurilor("opencode", self.sid)
            self.assertEqual(stare, doctor.EROARE)
        finally:
            core.ROOT = root_vechi
        self.assertIn("canal instalare --client opencode", reparatie)


class L3TraseuMesaj(Baza):
    """L3: delivery_events (fără text de mesaj), traseu_mesaj în ordine, curățare după 30 zile."""

    def test_traseu_complet_trimis_esec_reluare_livrat_si_retentie(self):
        import canal_acp as acp
        acp.start_agent(self.c, self.sid, "owner", "vera", preset="custom",
                        comanda=[sys.executable], spawn=False)
        secret_text = "TEXT_SECRET_NU_INTRA_IN_DELIVERY_EVENTS"
        n = acp.post_in_canal(self.c, self.sid, "owner", secret_text)["n"]

        sup = acp.Supervisor.__new__(acp.Supervisor)
        sup.sid, sup.handle, sup._grupare_sec, sup.db = self.sid, "vera", 0, lambda: self.c
        sup.client = None
        sup.agent = acp.get_agent(self.c, self.sid, "vera")

        def pica(blocuri, eticheta=""):
            raise acp.AcpError("timeout la prompt")
        sup._ruleaza_prompt = pica
        sup._livreaza_mesaje()

        acp.reia_livrare(self.c, self.sid, "owner", "vera", n=n)

        def ok(blocuri, eticheta=""):
            sup._ultimul_rezultat = "raspuns"
            return "end_turn"
        sup._ruleaza_prompt = ok
        sup._livreaza_mesaje()

        traseu = acp.traseu_mesaj(self.c, self.sid, n)
        evenimente = [e["eveniment"] for e in traseu]
        self.assertEqual(evenimente, ["trimis", "in_lucru", "esec", "reluare", "in_lucru", "livrat"])
        # Niciun text de mesaj nu ajunge în delivery_events
        for e in traseu:
            self.assertNotIn(secret_text, str(e))
            self.assertEqual(set(e.keys()), {"handle", "eveniment", "motiv", "ts"})

        # Rândurile mai vechi de 30 de zile se curăță
        self.c.execute(
            "INSERT INTO delivery_events(session,message_n,handle,eveniment,motiv,ts) VALUES(?,?,?,?,?,?)",
            (self.sid, n, "vera", "trimis", "", "2020-01-01T00:00:00+00:00"))
        self.c.commit()
        sterse = acp.curata_evenimente_livrare(self.c, zile=30)
        self.assertEqual(sterse, 1)
        self.assertEqual(len(acp.traseu_mesaj(self.c, self.sid, n)), 6)
