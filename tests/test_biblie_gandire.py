"""Teste pentru implementarea bibliei (docs/perspectiva-brainstorming-muse.md + CLAUDE-conceptual.md):
brainstorming cu rundă oarbă, roluri rotative, moduri, contracte de intrare/invitații tipizate,
predicții/calibrare, hook-uri de gândire, plan ca ipoteză, memorie cu motiv + raport minoritar,
CLI și MCP."""
import atexit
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
TMP = tempfile.mkdtemp(prefix="canal-biblie-")
atexit.register(shutil.rmtree, TMP, True)
os.environ["CANAL_DATA"] = TMP
os.environ.pop("CANAL_DB", None)  # moștenit de la poartă sau de la agentul ACP: ar duce testele în baza live
import canal_core as core  # noqa: E402
core.DATA = TMP
import canal_gandire as g  # noqa: E402
import canal_invitatie as inv  # noqa: E402
import canal_mcp as mcp  # noqa: E402
import canal_next as nxt  # noqa: E402


class Baza(unittest.TestCase):
    def setUp(self):
        self.c = core.connect(os.path.join(TMP, f"t{time.time_ns()}.db"))
        self.sid = core.new_session(self.c, "Biblie", "scop")
        for h in ("A", "B", "C"):
            core.join(self.c, self.sid, h, role=f"agent {h}")

    def tearDown(self):
        self.c.close()

    def brainstorm_pana_la(self, faza):
        bs = g.open_brainstorm(self.c, self.sid, "owner", "Decizie mare", problema="cum facem X")
        bid = bs["id"]
        pasi = ["generare", "cartografiere", "atac", "polenizare", "sinteza", "decizie"]
        for p in pasi:
            if g._bs(self.c, bid)["faza"] == faza:
                break
            g.set_brainstorm_phase(self.c, bid, "owner", p)
        return bid


class Brainstorming(Baza):
    def test_runda_oarba_sigilata_si_dezvaluire_simultana(self):
        bid = self.brainstorm_pana_la("generare")
        iid = g.submit_proposal(self.c, bid, "A", "propunere secreta despre arhitectura")
        pentru_b = g.list_items(self.c, bid, pentru="B")
        item = next(i for i in pentru_b if i["id"] == iid)
        self.assertNotIn("secreta", item["text"])  # B vede doar existența
        pentru_a = g.list_items(self.c, bid, pentru="A")
        self.assertIn("secreta", next(i for i in pentru_a if i["id"] == iid)["text"])
        r = g.set_brainstorm_phase(self.c, bid, "owner", "cartografiere")
        self.assertEqual(r["dezvaluite"], 1)
        dupa = g.list_items(self.c, bid, pentru="B")
        self.assertIn("secreta", next(i for i in dupa if i["id"] == iid)["text"])

    def test_faze_stricte_in_ordine(self):
        bs = g.open_brainstorm(self.c, self.sid, "owner", "T")
        with self.assertRaises(core.CanalError):
            g.set_brainstorm_phase(self.c, bs["id"], "owner", "atac")  # sare peste generare

    def test_atac_doar_de_la_neautor_si_garda_de_faza(self):
        bid = self.brainstorm_pana_la("generare")
        iid = g.submit_proposal(self.c, bid, "A", "idee")
        with self.assertRaises(core.CanalError):
            g.add_counterargument(self.c, bid, "B", iid, "prea devreme")  # în generare nu se evaluează
        g.set_brainstorm_phase(self.c, bid, "owner", "cartografiere")
        g.set_brainstorm_phase(self.c, bid, "owner", "atac")
        with self.assertRaises(core.CanalError):
            g.add_counterargument(self.c, bid, "A", iid, "auto-atac")
        g.add_counterargument(self.c, bid, "B", iid, "contraargument puternic",
                              dovada_convingere="un test care arată contrariul")
        with self.assertRaises(core.CanalError):
            g.submit_proposal(self.c, bid, "C", "idee noua in atac")  # în atac nu se generează

    def test_cartografiere_familii_si_ecou(self):
        bid = self.brainstorm_pana_la("generare")
        g.submit_proposal(self.c, bid, "A", "folosim sqlite local cu tabele noi pentru brainstorming")
        g.submit_proposal(self.c, bid, "B", "folosim sqlite local cu tabele noi pentru brainstorming sigilat")
        g.submit_proposal(self.c, bid, "C", "rescriem totul in rust cu actor model distribuit")
        g.set_brainstorm_phase(self.c, bid, "owner", "cartografiere")
        r = g.cartograph(self.c, bid, "owner")
        self.assertEqual(r["propuneri"], 3)
        self.assertEqual(r["distincte"], 2)
        self.assertTrue(r["ecou"])  # repetiția nu e validare

    def test_hibrid_genealogie_si_sinteza_neautor(self):
        bid = self.brainstorm_pana_la("generare")
        i1 = g.submit_proposal(self.c, bid, "A", "idee unu")
        i2 = g.submit_proposal(self.c, bid, "B", "idee doi")
        for faza in ("cartografiere", "atac"):
            g.set_brainstorm_phase(self.c, bid, "owner", faza)
        g.add_counterargument(self.c, bid, "B", i1, "contra")
        g.set_brainstorm_phase(self.c, bid, "owner", "polenizare")
        with self.assertRaises(core.CanalError):
            g.add_hybrid(self.c, bid, "C", "hibrid cu un parinte", [i1])
        h = g.add_hybrid(self.c, bid, "C", "hibrid din unu si doi", [i1, i2])
        item = next(i for i in g.list_items(self.c, bid) if i["id"] == h)
        self.assertEqual(item["parinti"], [i1, i2])
        g.set_brainstorm_phase(self.c, bid, "owner", "sinteza")
        with self.assertRaises(core.CanalError):
            g.add_synthesis(self.c, bid, "C", "sinteza autorului", castigator=h)
        g.add_synthesis(self.c, bid, "A", "harta pozitiilor", castigator=h)

    def test_decizie_cere_contraargument_si_raport_minoritar(self):
        bid = self.brainstorm_pana_la("generare")
        i1 = g.submit_proposal(self.c, bid, "A", "idee")
        for faza in ("cartografiere", "atac", "polenizare", "sinteza"):
            g.set_brainstorm_phase(self.c, bid, "owner", faza)
        with self.assertRaises(core.CanalError):  # fără contraargument înregistrat
            g.decide_brainstorm(self.c, bid, "owner", "decidem")
        # cu dezacord înregistrat, raportul minoritar e obligatoriu
        bid2 = self.brainstorm_pana_la("generare")
        j1 = g.submit_proposal(self.c, bid2, "A", "idee doi")
        for faza in ("cartografiere", "atac"):
            g.set_brainstorm_phase(self.c, bid2, "owner", faza)
        g.add_counterargument(self.c, bid2, "B", j1, "contra puternic")
        for faza in ("polenizare", "sinteza"):
            g.set_brainstorm_phase(self.c, bid2, "owner", faza)
        with self.assertRaises(core.CanalError):
            g.decide_brainstorm(self.c, bid2, "owner", "decidem")
        with self.assertRaises(core.CanalError):  # raport fără dovada care te-ar convinge
            g.add_minority_report(self.c, bid2, "B", "nu sunt de acord")
        g.add_minority_report(self.c, bid2, "B", "nu sunt de acord", dovada_convingere="testul X verde")
        with self.assertRaises(core.CanalError):  # doar owner decide
            g.decide_brainstorm(self.c, bid2, "A", "decidem")
        r = g.decide_brainstorm(self.c, bid2, "owner", "mergem pe idee", motiv="cost mic")
        self.assertEqual(r["rapoarte_minoritare"], 1)
        mem = nxt.list_memory(self.c, sid=self.sid)
        self.assertTrue(any("Raport minoritar" in m["text"] and "Motiv: cost mic" in m["text"] for m in mem))

    def test_decizie_fara_contraargument_declarat_explicit(self):
        bid = self.brainstorm_pana_la("generare")
        g.submit_proposal(self.c, bid, "A", "idee")
        for faza in ("cartografiere", "atac", "polenizare", "sinteza"):
            g.set_brainstorm_phase(self.c, bid, "owner", faza)
        r = g.decide_brainstorm(self.c, bid, "owner", "decidem", fara_contraargument=True)
        self.assertEqual(r["contraargumente"], 0)

    def test_anonimat_temporar(self):
        bs = g.open_brainstorm(self.c, self.sid, "owner", "Anonim", anonim=True)
        bid = bs["id"]
        g.set_brainstorm_phase(self.c, bid, "owner", "generare")
        iid = g.submit_proposal(self.c, bid, "A", "idee anonima")
        g.set_brainstorm_phase(self.c, bid, "owner", "cartografiere")
        item = next(i for i in g.list_items(self.c, bid, pentru="B") if i["id"] == iid)
        self.assertEqual(item["autor"], "anonim")

    def test_memento_memorie_la_deschidere(self):
        nxt.add_memory(self.c, "decizie", "Arhitectura brainstorming",
                       "Am decis tabele noi in sqlite pentru brainstorming", author="owner",
                       source_session=self.sid)
        bs = g.open_brainstorm(self.c, self.sid, "owner", "Brainstorming nou",
                               problema="arhitectura pentru brainstorming")
        self.assertTrue(bs["memento"])

    def test_contor_dezacord_si_pozitie_schimbata(self):
        bid = self.brainstorm_pana_la("generare")
        g.submit_proposal(self.c, bid, "A", "idee")
        g.set_brainstorm_phase(self.c, bid, "owner", "cartografiere")
        g.change_position(self.c, bid, "B", "m-am razgandit dupa contraargument")
        contor = g.disagreement_counter(self.c, bid)
        self.assertEqual(contor["pozitii_schimbate"], 1)
        self.assertEqual(contor["propuneri"], 1)


class HookuriGandire(Baza):
    def test_consens_prematur(self):
        for h in ("A", "B", "C"):
            core.post(self.c, self.sid, h, "de acord, buna idee, exact asa")
        r = g.consensus_check(self.c, self.sid)
        self.assertTrue(r["consens_prematur"])
        self.assertIn("avocatul diavolului", r["intrebare"])

    def test_acord_scump(self):
        with self.assertRaises(core.CanalError):
            g.agreement_guard("de acord")
        self.assertEqual(g.agreement_guard("de acord, si adaug cazul-limita X"), "")

    def test_garda_de_faza_pe_mesaje(self):
        bid = self.brainstorm_pana_la("generare")
        with self.assertRaises(core.CanalError):
            g.phase_guard(self.c, self.sid, "B", "asta nu merge deloc")
        g.set_brainstorm_phase(self.c, bid, "owner", "cartografiere")
        g.set_brainstorm_phase(self.c, bid, "owner", "atac")
        with self.assertRaises(core.CanalError):
            g.phase_guard(self.c, self.sid, "B", "propunere noua", tip="propunere")

    def test_ruleta_constrangeri(self):
        self.assertIn(g.roulette_constraint(seed=3), g.CONSTRANGERI_RULETA)


class PlanIpotezaSiMemorie(Baza):
    def test_plan_complet_vs_incomplet(self):
        complet = ("# Plan\nRiscuri: migrare. Puncte de decizie: alegerea schemei. Plan B: revenim. "
                   "Estimare 2-4 ore, pentru că am mai făcut asta. Schimbăm planul dacă testele pică. "
                   "Verificare: suita. Întreținere: owner, în săptămâna grea nimic. Nu știm: volumul.")
        self.assertTrue(g.validate_plan_hypothesis(complet)["ok"])
        incomplet = g.validate_plan_hypothesis("# Plan\nFacem X repede.")
        self.assertFalse(incomplet["ok"])
        self.assertIn("plan_b", incomplet["lipsesc"])

    def test_memorie_decizie_cu_motiv_si_minoritate(self):
        r = nxt.add_decision_memory(self.c, "Decizie X", "mergem pe A", motiv="cost",
                                    raport_minoritar="B: risc de întreținere",
                                    author="owner", source_session=self.sid)
        self.assertIn("Motiv: cost", r["text"])
        self.assertIn("Raport minoritar", r["text"])
        r2 = nxt.add_memory(self.c, "minoritate", "Raport", "dezacord păstrat",
                            author="B", source_session=self.sid)
        self.assertEqual(r2["kind"], "minoritate")


class McpSiCli(Baza):
    def test_mcp_brainstorm_si_garzi_owner(self):
        # owner nu vorbește prin MCP (D1, valul 3): dezbaterea o deschide un
        # agent, care ca creator îi avansează și faza
        with self.assertRaises(core.CanalError):
            mcp.tool_brainstorm(self.c, {"sesiune": self.sid, "handle": "owner",
                                         "actiune": "deschide", "titlu": "MCP"})
        r = mcp.tool_brainstorm(self.c, {"sesiune": self.sid, "handle": "A",
                                         "actiune": "deschide", "titlu": "MCP"})
        bid = r["id"]
        mcp.tool_brainstorm(self.c, {"sesiune": self.sid, "handle": "A", "actiune": "faza", "la": "generare"})
        mcp.tool_brainstorm(self.c, {"sesiune": self.sid, "handle": "A", "actiune": "propune", "text": "idee mcp"})
        stare = mcp.tool_brainstorm(self.c, {"sesiune": self.sid, "handle": "B", "actiune": "stare"})
        self.assertNotIn("idee mcp", json.dumps(stare["itemi"]))  # sigilat pentru B
        # un al doilea brainstorming deschis de un agent e refuzat (cu trimitere spre primul)
        with self.assertRaisesRegex(core.CanalError, rf"există deja brainstormingul #{bid}"):
            mcp.tool_brainstorm(self.c, {"sesiune": self.sid, "handle": "B", "actiune": "deschide", "titlu": "Dublură"})
        g.abandon_brainstorm(self.c, bid, "A", "ca să încerc nivelul minimal")
        # nivelele: minimal sare fazele opționale, dar nu runda oarbă/cartografierea
        r2 = mcp.tool_brainstorm(self.c, {"sesiune": self.sid, "handle": "A",
                                          "actiune": "deschide", "titlu": "MCP minimal", "nivel": "minimal"})
        mcp.tool_brainstorm(self.c, {"sesiune": self.sid, "handle": "A", "actiune": "faza", "la": "generare",
                                     "id": r2["id"]})
        with self.assertRaises(core.CanalError):
            mcp.tool_brainstorm(self.c, {"sesiune": self.sid, "handle": "A", "actiune": "faza", "la": "decizie",
                                         "id": r2["id"]})
        mcp.tool_brainstorm(self.c, {"sesiune": self.sid, "handle": "A", "actiune": "faza", "la": "cartografiere",
                                     "id": r2["id"]})
        mcp.tool_brainstorm(self.c, {"sesiune": self.sid, "handle": "A", "actiune": "faza", "la": "decizie",
                                     "id": r2["id"]})
        self.assertEqual(g._bs(self.c, r2["id"])["faza"], "decizie")

    def test_mcp_unelte_inregistrate(self):
        nume = {t["name"] for t in mcp.TOOLS}
        for n in ("canal_brainstorm", "canal_acp", "canal_plan", "canal_post"):
            self.assertIn(n, nume)
            self.assertIn(n, mcp.TOOL_FUNCS)
        # conceptele eliminate nu mai sunt unelte
        for n in ("canal_mod", "canal_rol", "canal_predictie", "canal_agent", "canal_gandire"):
            self.assertNotIn(n, nume)

    def test_cli_flux_complet(self):
        env = dict(os.environ, CANAL_DATA=TMP)
        for _k in ("ZCODE_SESSION_ID", "CLAUDE_SESSION_ID", "CLAUDE_CODE_SESSION_ID", "CANAL_DE"):
            env.pop(_k, None)
        # CLI-ul folosește baza implicită din CANAL_DATA, nu fișierul de test al clasei
        r = subprocess.run([sys.executable, os.path.join(ROOT, "canal"), "sesiune", "nou",
                            f"CLI biblie {time.time_ns()}", "--scop", "test"],
                           capture_output=True, text=True, env=env, cwd=ROOT)
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        db_sid = r.stdout.strip().split()[2]
        for h in ("A", "B"):
            subprocess.run([sys.executable, os.path.join(ROOT, "canal"), "intra", "--sesiune", db_sid,
                            "--de", h], capture_output=True, text=True, env=env, cwd=ROOT)

        def run(*args):
            r = subprocess.run([sys.executable, os.path.join(ROOT, "canal")] + list(args),
                               capture_output=True, text=True, env=env, cwd=ROOT)
            self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
            return r.stdout

        out = run("brainstorm", "deschide", "--sesiune", db_sid, "--de", "owner",
                  "--titlu", "CLI", "--problema", "test")
        self.assertIn("ok brainstorming", out)
        run("brainstorm", "faza", "--sesiune", db_sid, "--de", "owner", "--la", "generare")
        out = run("brainstorm", "propune", "--sesiune", db_sid, "--de", "A", "--text", "idee cli")
        self.assertIn("sigilată", out)
        out = run("agent", "adauga", "--sesiune", db_sid, "--de", "owner", "--pe", "D",
                  "--rol", "recenzează diff-ul")
        self.assertIn("ok D adăugat ca participant", out)
        out = run("invitatie", "--sesiune", db_sid, "--de", "D", "--rol", "recenzează")
        self.assertIn("Invitație în canalul de comunicare", out)


class PredictiiSiHookuri(Baza):
    def test_adauga_listeaza_puncteaza(self):
        pid = g.add_prediction(self.c, self.sid, "A", "trece la prima rulare", 70, "2030-01-01")
        self.assertEqual([r["id"] for r in g.list_predictions(self.c, self.sid, doar_deschise=True)], [pid])
        r = g.score_prediction(self.c, self.sid, "B", pid, True)
        self.assertEqual((r["rezultat"], r["punctat_de"]), (1, "B"))
        self.assertEqual(g.calibration(self.c, self.sid)["per_autor"]["A"]["brier"], 0.09)
        with self.assertRaises(core.CanalError):
            g.score_prediction(self.c, self.sid, "B", pid, False)

    def test_predictie_invalida_refuzata(self):
        for prob, termen in ((0, "2030-01-01"), (100, "2030-01-01"), (50, "maine")):
            with self.assertRaises(core.CanalError):
                g.add_prediction(self.c, self.sid, "A", "x", prob, termen)

    def test_hookuri_fara_si_cu_brainstorming(self):
        raport = g.thinking_hooks(self.c, self.sid)
        self.assertEqual(set(raport), {"consens"})
        bid = self.brainstorm_pana_la("generare")
        for h in ("A", "B"):
            g.submit_proposal(self.c, bid, h, "cache in memorie pentru raspunsuri")
        g.set_brainstorm_phase(self.c, bid, "owner", "cartografiere")
        raport = g.thinking_hooks(self.c, self.sid, bid=bid)
        self.assertEqual((raport["brainstorm"], raport["faza"]), (bid, "cartografiere"))
        self.assertEqual(raport["contor"]["propuneri"], 2)
        self.assertEqual(len(raport["ecou"]["perechi_ecou"]), 1)
        self.assertTrue(raport["ecou"]["avertisment"])
        self.assertEqual(raport["memento"], [])

    def test_cli_predictie_si_gandire(self):
        db = os.path.join(TMP, f"cli{time.time_ns()}.db")
        c = core.connect(db)
        sid = core.new_session(c, "CLI")
        core.join(c, sid, "A")
        c.close()
        env = dict(os.environ, CANAL_DB=db, CANAL_DATA=TMP)
        for args in (("predictie", "adauga", "--de", "A", "--text", "x", "--probabilitate", "60",
                      "--termen", "2030-01-01"), ("predictie", "lista"), ("gandire",)):
            p = subprocess.run([sys.executable, os.path.join(ROOT, "canal"), args[0], "--sesiune", sid, *args[1:]],
                               env=env, capture_output=True, text=True, timeout=60)
            self.assertEqual(p.returncode, 0, p.stderr)


class ParticipantCareNuDepune(Baza):
    def test_nu_e_asteptat_si_auto_avanseaza(self):
        core.join(self.c, self.sid, "consilier-web", capabilitati={"depune": False, "fisiere": False, "shell": False})
        bid = self.brainstorm_pana_la("generare")
        g.set_auto(self.c, bid, "owner", True)
        for h in ("A", "B"):
            g.submit_proposal(self.c, bid, h, f"idee {h}")
        self.assertEqual(g.depuneri(self.c, bid)["lipsesc"], ["C"])
        g.submit_proposal(self.c, bid, "C", "idee C")
        self.assertEqual(g._bs(self.c, bid)["faza"], "cartografiere")


class AsistentLocalNeasteptat(Baza):
    def test_ollama_fara_capabilitati_declarate_nu_e_asteptat(self):
        import canal_acp as acp
        acp.start_agent(self.c, self.sid, "owner", "local1", preset="ollama", spawn=False)
        bid = self.brainstorm_pana_la("generare")
        self.assertNotIn("local1", g.depuneri(self.c, bid)["lipsesc"])
        # asistent creat înaintea capabilităților: nimic declarat, tot nu e așteptat
        self.c.execute("UPDATE participants SET capabilitati='{}' WHERE session=? AND handle='local1'", (self.sid,))
        self.assertNotIn("local1", g.depuneri(self.c, bid)["lipsesc"])


class SchemaCompatibila(Baza):
    def test_baza_veche_ramane_valida(self):
        # bază creată doar cu schema veche (fără tabelele noi): ensure_schema e aditiv
        c2 = core.connect(os.path.join(TMP, f"veche{time.time_ns()}.db"))
        sid2 = core.new_session(c2, "Veche")
        core.join(c2, sid2, "A")
        g.ensure_schema(c2)
        g.ensure_schema(c2)  # idempotent
        bs = g.open_brainstorm(c2, sid2, "owner", "pe bază veche")
        self.assertEqual(g._bs(c2, bs["id"])["nivel"], "complet")  # migrația aditivă pune nivelul
        core.delete_session(c2, sid2)  # ștergerea curăță și tabelele noi
        c2.close()


if __name__ == "__main__":
    unittest.main()
