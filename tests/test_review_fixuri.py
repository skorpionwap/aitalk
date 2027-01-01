"""Reparații din review: răspuns unic la întrebare, secretar (absorbție, bifă, compensare), harta, corecția owner-ului."""
import os
import sys
import tempfile
import unittest
from unittest import mock

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "lib"))
import canal_acp as acp  # noqa: E402
import canal_api as api  # noqa: E402
import canal_core as core  # noqa: E402
import canal_intrebari_owner as io  # noqa: E402


class Baza(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        p = mock.patch.object(core, "DATA", self.tmp.name)
        p.start()
        self.addCleanup(p.stop)
        self.c = core.connect(os.path.join(self.tmp.name, "canal.db"))
        self.addCleanup(self.c.close)
        self.sid = core.new_session(self.c, "Test", "scop", project_dir=self.tmp.name)
        acp.ensure_schema(self.c)

    def agent(self, handle, **kw):
        return acp.start_agent(self.c, self.sid, "owner", handle, preset="custom",
                               comanda=[sys.executable], spawn=False, **kw)


class RaspunsUnic(Baza):
    def test_raspunsul_ajunge_pe_un_singur_drum(self):
        core.join(self.c, self.sid, "dev")
        q = io.intreaba(self.c, self.sid, "dev", "Șterg?", tip="da_nu")
        io.raspunde(self.c, self.sid, q["id"], "owner", selectate=["da"], trezeste=False)
        self.assertEqual(len(io.raspunsuri_noi(self.c, self.sid, "dev")), 1)
        # citit prin canal_sync: promptul din coadă nu-l mai poate revendica
        self.assertFalse(io.revendica(self.c, self.sid, q["id"]))
        io.revendica(self.c, self.sid, q["id"], inapoi=True)
        self.assertTrue(io.revendica(self.c, self.sid, q["id"]))
        self.assertEqual(io.raspunsuri_noi(self.c, self.sid, "dev"), [])


class RaspunsVazutInLista(Baza):
    def test_lista_cu_toate_nu_mai_lasa_al_doilea_drum(self):
        import canal_mcp as mcp
        core.join(self.c, self.sid, "dev")
        q = io.intreaba(self.c, self.sid, "dev", "Șterg?", tip="da_nu")
        io.raspunde(self.c, self.sid, q["id"], "owner", selectate=["da"], trezeste=False)
        mcp.tool_intreaba_owner(self.c, {"actiune": "lista", "toate": True, "sesiune": self.sid, "handle": "dev"})
        self.assertFalse(io.revendica(self.c, self.sid, q["id"]))  # promptul din coadă se va sări


class Secretar(Baza):
    def test_mereu_nu_e_trezit_de_ce_preia_secretarul(self):
        self.agent("sec")
        self.agent("dev", trezire="mereu")
        core.set_secretar(self.c, self.sid, "sec")
        rand = {"de": "owner", "catre": "toți", "tip": "info", "text": "ce facem?", "privat": False}
        with mock.patch.object(acp, "secretar_indisponibil", return_value=(None, "")):
            self.assertTrue(acp.absorbit_de_secretar(self.c, self.sid, "dev", rand))
            self.assertFalse(acp.absorbit_de_secretar(self.c, self.sid, "sec", rand))
            self.assertFalse(acp.absorbit_de_secretar(self.c, self.sid, "dev", {**rand, "text": "@dev tu"}))
            self.assertFalse(acp.absorbit_de_secretar(self.c, self.sid, "dev", {**rand, "fara_secretar": True}))
        with mock.patch.object(acp, "secretar_indisponibil", return_value=("sec", "oprit")):
            self.assertFalse(acp.absorbit_de_secretar(self.c, self.sid, "dev", rand))

    def test_bifa_scoasa_bate_presetarea(self):
        self.agent("sec", rol_preset="secretar", secretar=False)
        self.assertFalse(core.get_secretar(self.c, self.sid))

    def test_pornirea_esuata_nu_lasa_secretar(self):
        self.agent("vechi", rol_preset="secretar")
        inainte = self.c.execute("SELECT COUNT(*) FROM messages").fetchone()[0]
        with mock.patch.object(acp.subprocess, "Popen", side_effect=OSError("nu")):
            with self.assertRaises(acp.AcpError):
                acp.start_agent(self.c, self.sid, "owner", "nou", preset="custom",
                                comanda=[sys.executable], rol_preset="secretar")
        self.assertEqual(core.get_secretar(self.c, self.sid), "vechi")
        self.assertEqual(self.c.execute("SELECT COUNT(*) FROM messages").fetchone()[0], inainte)


class Harta(Baza):
    def cere(self, **corp):
        return api.handle(self.c, "POST", f"/api/v1/sesiuni/{self.sid}/harta", {}, {"de": "owner", **corp})

    def test_fisierul_existent_cere_confirmare_si_folderul_strain_e_refuzat(self):
        cale = os.path.join(self.tmp.name, "PROJECT_MAP.md")
        with open(cale, "w", encoding="utf-8") as f:
            f.write("scrisă de mână")
        with self.assertRaisesRegex(core.CanalError, "confirmă"):
            self.cere(genereaza=True, scrie_fisier=True)
        with open(cale, encoding="utf-8") as f:
            self.assertEqual(f.read(), "scrisă de mână")
        self.assertEqual(self.cere(content="nou", scrie_fisier=True, suprascrie=True)[0], 200)
        with self.assertRaisesRegex(core.CanalError, "folderul de proiect"):
            self.cere(content="x", project_dir="/tmp")


class Corectie(Baza):
    def test_doar_owner(self):
        self.agent("dev")
        with self.assertRaisesRegex(core.CanalError, "owner"):
            acp.corecteaza_agent(self.c, self.sid, "dev", "dev", "altceva")


if __name__ == "__main__":
    unittest.main()
