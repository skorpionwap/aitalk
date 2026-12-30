"""Doi agenți care deschid brainstorming în același timp: al doilea nu se creează; duplicatele existente se rezolvă."""
import os
import sys
import tempfile
import threading
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "lib"))
import canal_api as api  # noqa: E402
import canal_core as core  # noqa: E402
import canal_gandire as g  # noqa: E402
import canal_mcp as mcp  # noqa: E402


class Baza(unittest.TestCase):
    def setUp(self):
        self.td = tempfile.TemporaryDirectory()
        self.addCleanup(self.td.cleanup)
        self.vechi = core.DATA
        core.DATA = self.td.name
        self.addCleanup(setattr, core, "DATA", self.vechi)
        # test serial setează CANAL_DB către baza canalului; fixture-ul lui trebuie
        # să folosească explicit baza temporară pe care o va deschide și CLI-ul.
        self.db_path = os.path.join(core.DATA, "canal.db")
        self.c = core.connect(self.db_path)
        self.addCleanup(self.c.close)
        self.sid = core.new_session(self.c, "Bs", "test")
        core.join(self.c, self.sid, "A", role="dev")
        core.join(self.c, self.sid, "B", role="rev")
        g.ensure_schema(self.c)

    def deschise(self):
        return [b["id"] for b in g.list_brainstorms(self.c, self.sid) if b["faza"] != "inchis"]


class Prevenire(Baza):
    def test_al_doilea_agent_primeste_trimitere_spre_primul(self):
        a = g.open_brainstorm(self.c, self.sid, "A", "Cum arătăm modificările")["id"]
        with self.assertRaisesRegex(core.CanalError, rf"#{a} «Cum arătăm modificările».*continuă în el"):
            g.open_brainstorm(self.c, self.sid, "B", "Același subiect, alt titlu")
        self.assertEqual(self.deschise(), [a])

    def test_owner_poate_deschide_al_doilea_si_e_avertizat(self):
        a = g.open_brainstorm(self.c, self.sid, "A", "Unu")["id"]
        b = g.open_brainstorm(self.c, self.sid, "owner", "Doi")["id"]
        self.assertEqual(sorted(self.deschise()), [a, b])
        ultim = self.c.execute("SELECT text FROM messages WHERE session=? ORDER BY n DESC LIMIT 1", (self.sid,)).fetchone()[0]
        self.assertIn(f"Mai sunt deschise: #{a}", ultim)

    def test_dupa_inchidere_se_poate_deschide_altul(self):
        a = g.open_brainstorm(self.c, self.sid, "A", "Unu")["id"]
        g.abandon_brainstorm(self.c, a, "A", "început greșit")
        b = g.open_brainstorm(self.c, self.sid, "B", "Doi")["id"]
        self.assertEqual(self.deschise(), [b])

    def test_deschidere_simultana_din_doua_conexiuni_creeaza_unul_singur(self):
        rezultate = []

        def deschide(handle):
            c = core.connect()
            try:
                rezultate.append(("ok", g.open_brainstorm(c, self.sid, handle, f"Tema {handle}")["id"]))
            except core.CanalError as e:
                rezultate.append(("refuz", str(e)))
            finally:
                c.close()
        fire = [threading.Thread(target=deschide, args=(h,)) for h in ("A", "B")]
        [t.start() for t in fire]
        [t.join() for t in fire]
        self.assertEqual(sorted(r[0] for r in rezultate), ["ok", "refuz"], rezultate)
        self.assertEqual(len(self.deschise()), 1)

    def test_prin_api_agentul_e_refuzat_la_fel(self):
        api.handle(self.c, "POST", f"/api/v1/sesiuni/{self.sid}/brainstorming", {}, {"de": "A", "titlu": "Unu"})
        with self.assertRaisesRegex(core.CanalError, "există deja"):
            api.handle(self.c, "POST", f"/api/v1/sesiuni/{self.sid}/brainstorming", {}, {"de": "B", "titlu": "Doi"})


class Reparare(Baza):
    def doua(self):
        a = g.open_brainstorm(self.c, self.sid, "A", "Unu")["id"]
        b = g.open_brainstorm(self.c, self.sid, "owner", "Doi")["id"]
        return a, b

    def test_abandonarea_inchide_fara_decizie_si_activul_devine_celalalt(self):
        a, b = self.doua()
        self.assertEqual(g.active_brainstorm(self.c, self.sid)["id"], b)
        g.abandon_brainstorm(self.c, b, "owner", "duplicat")
        self.assertEqual(g.active_brainstorm(self.c, self.sid)["id"], a)
        r = self.c.execute("SELECT faza, decizie, decizie_motiv FROM brainstorms WHERE id=?", (b,)).fetchone()
        self.assertEqual((r["faza"], r["decizie"], r["decizie_motiv"]), ("inchis", None, "abandonat: duplicat"))

    def test_abandoneaza_doar_owner_sau_creatorul(self):
        a, _ = self.doua()
        with self.assertRaisesRegex(core.CanalError, "owner-ul sau creatorul"):
            g.abandon_brainstorm(self.c, a, "B")
        with self.assertRaisesRegex(core.CanalError, "deja închis"):
            g.abandon_brainstorm(self.c, a, "A")
            g.abandon_brainstorm(self.c, a, "A")

    def test_unificarea_muta_contributiile_si_inchide_sursa(self):
        a, b = self.doua()
        g.set_brainstorm_phase(self.c, a, "owner", "generare")
        g.set_brainstorm_phase(self.c, b, "owner", "generare")
        g.submit_proposal(self.c, a, "A", "idee din unu")
        g.submit_proposal(self.c, b, "B", "idee din doi")
        r = g.merge_brainstorm(self.c, self.sid, "owner", b, a)
        self.assertEqual((r["sursa"], r["tinta"], r["mutate"]), (b, a, 1))
        itemi = self.c.execute("SELECT autor FROM brainstorm_items WHERE brainstorm=? ORDER BY id", (a,)).fetchall()
        self.assertEqual([i["autor"] for i in itemi], ["A", "B"])
        self.assertEqual(self.c.execute("SELECT COUNT(*) FROM brainstorm_items WHERE brainstorm=?", (b,)).fetchone()[0], 0)
        self.assertEqual(self.deschise(), [a])
        self.assertEqual(g.active_brainstorm(self.c, self.sid)["id"], a)

    def test_unificarea_dezvaluie_sigilatele_daca_tinta_a_trecut_de_runda_oarba(self):
        a, b = self.doua()
        g.set_brainstorm_phase(self.c, a, "owner", "generare")
        g.set_brainstorm_phase(self.c, a, "owner", "cartografiere")
        g.set_brainstorm_phase(self.c, b, "owner", "generare")
        g.submit_proposal(self.c, b, "B", "sigilată")
        self.assertEqual(self.c.execute("SELECT sigilat FROM brainstorm_items WHERE brainstorm=?", (b,)).fetchone()[0], 1)
        g.merge_brainstorm(self.c, self.sid, "owner", b, a)
        self.assertEqual(self.c.execute("SELECT sigilat FROM brainstorm_items WHERE brainstorm=?", (a,)).fetchone()[0], 0)

    def test_unificarea_e_numai_pentru_owner_si_pentru_brainstorminguri_deschise(self):
        a, b = self.doua()
        with self.assertRaisesRegex(core.CanalError, "numai owner-ul"):
            g.merge_brainstorm(self.c, self.sid, "A", b, a)
        with self.assertRaisesRegex(core.CanalError, "același"):
            g.merge_brainstorm(self.c, self.sid, "owner", a, a)
        g.abandon_brainstorm(self.c, b, "owner")
        with self.assertRaisesRegex(core.CanalError, "deschise"):
            g.merge_brainstorm(self.c, self.sid, "owner", b, a)

    def test_prin_api(self):
        a, b = self.doua()
        cale = f"/api/v1/sesiuni/{self.sid}/brainstorming"
        with self.assertRaisesRegex(core.CanalError, "owner"):
            api.handle(self.c, "POST", f"{cale}/{b}/unifica", {}, {"de": "A", "in": a})
        cod, r = api.handle(self.c, "POST", f"{cale}/{b}/unifica", {}, {"de": "owner", "in": a})
        self.assertEqual((cod, r["tinta"]), (200, a))
        a2 = g.open_brainstorm(self.c, self.sid, "owner", "Trei")["id"]
        cod, r = api.handle(self.c, "POST", f"{cale}/{a2}/abandoneaza", {}, {"de": "owner", "motiv": "x"})
        self.assertEqual((cod, r["faza"]), (200, "inchis"))


    def test_prin_mcp_creatorul_abandoneaza_iar_agentul_dublura_e_refuzat(self):
        a = mcp.tool_brainstorm(self.c, {"sesiune": self.sid, "handle": "A", "actiune": "deschide", "titlu": "Unu"})["id"]
        with self.assertRaisesRegex(core.CanalError, "există deja"):
            mcp.tool_brainstorm(self.c, {"sesiune": self.sid, "handle": "B", "actiune": "deschide", "titlu": "Doi"})
        with self.assertRaisesRegex(core.CanalError, "owner-ul sau creatorul"):
            mcp.tool_brainstorm(self.c, {"sesiune": self.sid, "handle": "B", "actiune": "abandoneaza", "id": a})
        mcp.tool_brainstorm(self.c, {"sesiune": self.sid, "handle": "A", "actiune": "abandoneaza", "motiv": "greșit"})
        self.assertEqual(self.deschise(), [])

    def test_prin_cli_unificarea(self):
        import subprocess
        env = dict(os.environ, CANAL_DATA=self.td.name, CANAL_DB=os.path.join(self.td.name, "canal.db"))
        env.pop("CANAL_SESIUNE", None)
        a = g.open_brainstorm(self.c, self.sid, "A", "Unu")["id"]
        b = g.open_brainstorm(self.c, self.sid, "owner", "Doi")["id"]
        r = subprocess.run([sys.executable, os.path.join(ROOT, "canal"), "brainstorm", "unifica", "--sesiune", self.sid,
                            "--de", "owner", "--id", str(b), "--in", str(a)], env=env, capture_output=True, text=True, timeout=60)
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertIn(f"#{b} unificat în #{a}", r.stdout)
        self.assertEqual(self.deschise(), [a])


class ContractCapabilitati(Baza):
    def test_rejoin_actualizeaza_capabilitati_si_depuneri_le_respecta(self):
        g.open_brainstorm(self.c, self.sid, "owner", "Runda capabilități")
        bid = g.active_brainstorm(self.c, self.sid)["id"]
        g.set_brainstorm_phase(self.c, bid, "owner", "generare")

        cod, _ = api.handle(self.c, "POST", f"/api/v1/sesiuni/{self.sid}/participanti", {}, {
            "de": "owner", "handle": "B", "capabilitati": {"depune": False},
        })
        self.assertEqual(cod, 201)
        self.assertFalse(core.capabilitati(self.c, self.sid, "B")["depune"])
        self.assertEqual(g.depuneri(self.c, bid)["lipsesc"], ["A"])

        # Re-join fără declarație păstrează contractul; declarația explicită îl actualizează.
        core.join(self.c, self.sid, "B")
        self.assertFalse(core.capabilitati(self.c, self.sid, "B")["depune"])
        core.join(self.c, self.sid, "B", capabilitati={"depune": True, "fisiere": False})
        self.assertTrue(core.capabilitati(self.c, self.sid, "B")["depune"])
        self.assertFalse(core.capabilitati(self.c, self.sid, "B")["fisiere"])


if __name__ == "__main__":
    unittest.main()
