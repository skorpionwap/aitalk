"""«Cere sfat» (consilierul) și «Salvează echipa»."""
import json
import os
import subprocess
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "lib"))
os.environ.setdefault("CANAL_DATA", tempfile.mkdtemp())

import canal_acp as acp  # noqa: E402
import canal_core as core  # noqa: E402
import canal_invitatie as inv  # noqa: E402
import canal_mcp as mcp  # noqa: E402
import canal_sfat as sfat  # noqa: E402


class Baza(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp()
        self._vechi = core.DATA
        core.DATA = os.path.join(self.tmp, "data")
        self.addCleanup(setattr, core, "DATA", self._vechi)
        self.proj = os.path.join(self.tmp, "proj")
        os.makedirs(self.proj)
        self.c = core.connect()
        self.addCleanup(self.c.close)
        acp.ensure_schema(self.c)
        self.sid = self.sesiune("s1")

    def sesiune(self, nume):
        return core.new_session(self.c, nume, "scop", project_dir=self.proj)

    def agenti(self, *handles, sid=None):
        for h in handles:
            core.join(self.c, sid or self.sid, h, kind="agent")

    def mesaj(self, n):
        return self.c.execute("SELECT * FROM messages WHERE session=? AND n=?", (self.sid, n)).fetchone()


class CereSfat(Baza):
    def test_fara_consilier_se_cere_alegerea(self):
        self.agenti("a", "b")
        with self.assertRaises(core.CanalError):
            sfat.cere_sfat(self.c, self.sid, "a", "ce fac?")

    def test_cererea_agentului_e_privata_si_are_contextul(self):
        self.agenti("a", "b")
        core.set_consilier(self.c, self.sid, "b")
        for cmd in (["init", "-q"], ["config", "user.email", "t@e.x"], ["config", "user.name", "t"]):
            subprocess.run(["git", "-C", self.proj, *cmd], check=True)
        with open(os.path.join(self.proj, "x.py"), "w") as f:
            f.write("unu\n")
        with open(os.path.join(self.proj, ".env"), "w") as f:
            f.write("CHEIE=veche\n")
        subprocess.run(["git", "-C", self.proj, "add", "-A"], check=True)
        subprocess.run(["git", "-C", self.proj, "commit", "-qm", "i"], check=True)
        for nume, text in (("x.py", "doi\n"), (".env", "CHEIE=nu-trebuie-sa-plece\n")):
            with open(os.path.join(self.proj, nume), "w") as f:
                f.write(text)
        self.c.execute("INSERT INTO acp_tool_calls(session,handle,tool_call_id,titlu,kind,status,raw_output,ts,actualizat) "
                       "VALUES(?,?,?,?,?,?,?,?,?)",
                       (self.sid, "a", "t1", "pytest -q", "execute", "failed", "1 failed", core.now(), core.now()))
        r = sfat.cere_sfat(self.c, self.sid, "a", "merge ideea?")
        m = self.mesaj(r["n"])
        self.assertEqual((m["catre"], m["privat"]), ("b", 1))
        for bucata in ("merge ideea?", "x.py", "+doi", "pytest -q", "1 failed"):
            self.assertIn(bucata, m["text"])
        self.assertNotIn("nu-trebuie-sa-plece", m["text"])

    def test_owner_alege_la_prima_cerere_si_se_tine_minte(self):
        self.agenti("a", "b")
        r = sfat.cere_sfat(self.c, self.sid, "owner", "", despre="a", consilier="b")
        self.assertEqual(core.get_consilier(self.c, self.sid), "b")
        m = self.mesaj(r["n"])
        self.assertEqual((m["catre"], m["privat"]), ("b", 0))
        self.assertIn("@a", m["text"])
        with self.assertRaises(core.CanalError):
            sfat.cere_sfat(self.c, self.sid, "owner", "x", despre="b")

    def test_invitatia_spune_cine_e_consilierul_si_cand(self):
        self.agenti("a", "b")
        core.set_consilier(self.c, self.sid, "b")
        self.assertIn("canal_sfat", inv.build(self.c, self.sid, handle="a", acp=True))
        self.assertIn("Ești consilierul", inv.build(self.c, self.sid, handle="b", acp=True))

    def test_unealta_mcp(self):
        self.agenti("a", "b")
        core.set_consilier(self.c, self.sid, "b")
        r = mcp.TOOL_FUNCS["canal_sfat"](self.c, {"sesiune": self.sid, "handle": "a", "intrebare": "?"})
        self.assertEqual(r["consilier"], "b")


class Reamintire(Baza):
    def test_doar_la_al_doilea_esec_al_aceleiasi_comenzi(self):
        self.agenti("a", "b")
        core.set_consilier(self.c, self.sid, "b")
        supervizor = type("S", (), {"sid": self.sid, "handle": "a"})()

        def esec(tc):
            self.c.execute("INSERT INTO acp_tool_calls(session,handle,tool_call_id,titlu,kind,status,raw_input,ts,"
                           "actualizat) VALUES(?,?,?,?,?,?,?,?,?)",
                           (self.sid, "a", tc, "make", "execute", "failed", "{}", core.now(), core.now()))
            acp.Supervisor._indeamna_la_sfat(supervizor, self.c, tc)
            return self.c.execute("SELECT COUNT(*) FROM messages WHERE session=? AND catre='a' AND privat=1",
                                  (self.sid,)).fetchone()[0]

        self.assertEqual([esec("1"), esec("2"), esec("3")], [0, 1, 1])
        # un eșec vechi de peste o oră nu se mai numără cu cel de acum
        self.c.execute("DELETE FROM messages")
        self.c.execute("UPDATE acp_tool_calls SET actualizat='2000-01-01T00:00:00+00:00'")
        self.assertEqual([esec("4"), esec("5")], [0, 1])


class Echipa(Baza):
    def test_salveaza_si_porneste_in_alta_sesiune_a_proiectului(self):
        cmd = [sys.executable, "-c", "pass"]
        for h, rol in (("a", "implementator"), ("b", "reviewer")):
            acp.start_agent(self.c, self.sid, "owner", h, comanda=cmd, rol=rol, model="m-" + h,
                            trezire="chemat", spawn=False)
        core.set_consilier(self.c, self.sid, "b")
        core.set_secretar(self.c, self.sid, "a")
        self.assertEqual([x["handle"] for x in sfat.salveaza_echipa(self.c, self.sid)["agenti"]], ["a", "b"])

        sid2 = self.sesiune("s2")
        r = sfat.porneste_echipa(self.c, sid2, spawn=False)
        self.assertEqual((r["pornite"], r["esuate"]), (["a", "b"], []))
        a = acp.get_agent(self.c, sid2, "b")
        self.assertEqual((a["rol"], a["trezire"], json.loads(a["config_dorita_json"])["model"]),
                         ("reviewer", "chemat", "m-b"))
        self.assertEqual((core.get_secretar(self.c, sid2), core.get_consilier(self.c, sid2)), ("a", "b"))

    def test_echipa_din_alt_proiect_spune_de_unde_vine(self):
        acp.start_agent(self.c, self.sid, "owner", "a", comanda=[sys.executable, "-c", "pass"], spawn=False)
        self.assertEqual(sfat.salveaza_echipa(self.c, self.sid)["alt_proiect"], "")
        alt = os.path.join(self.tmp, "altul")
        os.makedirs(alt)
        s3 = core.new_session(self.c, "s3", "proba", project_dir=alt)
        self.assertEqual(sfat.echipa_salvata(self.c, s3)["alt_proiect"],
                         os.path.basename(core.session_root(self.c, self.sid)))

    def test_sfat_despre_un_agent_inexistent(self):
        self.agenti("a", "b")
        with self.assertRaises(core.CanalError):
            sfat.cere_sfat(self.c, self.sid, "owner", "?", despre="nimeni", consilier="b")

    def test_fara_echipa_salvata(self):
        self.assertEqual(sfat.echipa_salvata(self.c, self.sid)["agenti"], [])
        with self.assertRaises(core.CanalError):
            sfat.porneste_echipa(self.c, self.sid)
        with self.assertRaises(core.CanalError):
            sfat.salveaza_echipa(self.c, self.sid)


class ReluareEchipa(Baza):
    def _echipa(self):
        for h in ("a", "b", "c"):
            acp.start_agent(self.c, self.sid, "owner", h, comanda=[sys.executable, "-c", "pass"], spawn=False)
        core.set_secretar(self.c, self.sid, "b")

    def _stare(self, handle, status):
        self.c.execute("UPDATE acp_agents SET status=?, pid=NULL WHERE handle=?", (status, handle))

    def _reluare(self, handle):
        return json.loads(self.c.execute("SELECT reluare_json FROM acp_agents WHERE handle=?",
                                         (handle,)).fetchone()[0] or "{}")

    def test_reia_toti_opritii_cu_secretarul_primul(self):
        self._echipa()
        self._stare("a", "activ")  # «activ» fără proces = mort
        self._stare("b", "activ")
        self._stare("c", "oprit")
        self.assertEqual(sfat.echipa_salvata(self.c, self.sid)["de_reluat"], ["b", "a", "c"])
        r = sfat.reia_echipa(self.c, self.sid, spawn=False)
        self.assertEqual((r["pornite"], r["esuate"]), (["b", "a", "c"], []))
        self.assertEqual((self._reluare("b"), self._reluare("a")), ({"anunta": ["a", "c"]}, {"asteapta": "b"}))

    def test_agentul_eliminat_nu_se_reia(self):
        self._echipa()
        for h in ("a", "b", "c"):
            self._stare(h, "oprit")
        core.set_participant_status(self.c, self.sid, "c", "eliminat")
        self.assertEqual(sfat.reia_echipa(self.c, self.sid, spawn=False)["pornite"], ["b", "a"])

    def test_nimic_de_reluat(self):
        with self.assertRaisesRegex(core.CanalError, "niciun agent de reluat"):
            sfat.reia_echipa(self.c, self.sid, spawn=False)

    def test_echipa_salvata_reia_agentii_existenti(self):
        self._echipa()
        sfat.salveaza_echipa(self.c, self.sid)
        for h in ("a", "b", "c"):
            self._stare(h, "oprit")
        r = sfat.porneste_echipa(self.c, self.sid, spawn=False)
        self.assertEqual(r["pornite"], ["b", "a", "c"])
        for h in r["pornite"]:
            self.assertIn("### Reluare", acp.get_agent(self.c, self.sid, h)["sarcina"])

    def test_promptul_de_reluare_e_scurt_si_spune_ce_avea_de_facut(self):
        self._echipa()
        core.reserve(self.c, self.sid, "a", ["x.py"], "edit")
        text = acp.prompt_reluare(self.c, self.sid, "a")
        self.assertIn("x.py", text)
        self.assertIn(acp.TACERE, text)
        self.assertLess(len(text), 600)


if __name__ == "__main__":
    unittest.main()
