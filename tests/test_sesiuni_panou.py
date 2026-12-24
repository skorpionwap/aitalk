"""Panoul de proiecte și sesiuni: arhivarea sesiunilor închise și semnalele per sesiune."""
import atexit
import os
import shutil
import sys
import tempfile
import unittest
from unittest import mock

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "lib"))
import canal_core as core  # noqa: E402
import canal_acp as acp  # noqa: E402
import canal_api as api  # noqa: E402

TMP = tempfile.mkdtemp(prefix="canal-panou-")
atexit.register(shutil.rmtree, TMP, True)


class Panou(unittest.TestCase):
    def setUp(self):
        p = mock.patch.object(acp, "_e_supervizor", return_value=True)
        p.start()
        self.addCleanup(p.stop)
        self.dir = tempfile.mkdtemp(dir=TMP)
        vechi = (core.DATA, os.environ.get("CANAL_DATA"), os.environ.get("CANAL_DB"))
        self.addCleanup(self._restaureaza, vechi)
        core.DATA = os.environ["CANAL_DATA"] = self.dir
        os.environ["CANAL_DB"] = os.path.join(self.dir, "canal.db")
        self.c = core.connect(os.environ["CANAL_DB"])
        self.addCleanup(self.c.close)
        self.a = core.new_session(self.c, "A", "scop", project_dir=self.dir)
        self.b = core.new_session(self.c, "B", "scop", project_dir=self.dir)

    @staticmethod
    def _restaureaza(vechi):
        core.DATA = vechi[0]
        for cheie, val in (("CANAL_DATA", vechi[1]), ("CANAL_DB", vechi[2])):
            if val is None:
                os.environ.pop(cheie, None)
            else:
                os.environ[cheie] = val

    def cerere(self, cale, **corp):
        return api.handle(self.c, "POST", cale, {}, {"de": "owner", **corp})

    def test_arhivezi_doar_o_sesiune_inchisa(self):
        with self.assertRaisesRegex(core.CanalError, "închisă"):
            self.cerere(f"/api/v1/sesiuni/{self.a}/arhiveaza")
        self.cerere(f"/api/v1/sesiuni/{self.a}/inchide")
        cod, r = self.cerere(f"/api/v1/sesiuni/{self.a}/arhiveaza")
        self.assertEqual((cod, r["arhivata"]), (200, True))
        lista = {s["id"]: s for s in api.handle(self.c, "GET", "/api/v1/sesiuni", {}, {})[1]}
        self.assertTrue(lista[self.a]["archived_at"])
        self.assertFalse(lista[self.b]["archived_at"])

    def test_redeschiderea_scoate_din_arhiva(self):
        self.cerere(f"/api/v1/sesiuni/{self.a}/inchide")
        self.cerere(f"/api/v1/sesiuni/{self.a}/arhiveaza")
        self.cerere(f"/api/v1/sesiuni/{self.a}/inchide", redeschide=True)
        self.assertIsNone(core.get_session(self.c, self.a)["archived_at"])

    def test_scoate_din_arhiva_fara_sa_redeschizi(self):
        self.cerere(f"/api/v1/sesiuni/{self.a}/inchide")
        self.cerere(f"/api/v1/sesiuni/{self.a}/arhiveaza")
        self.cerere(f"/api/v1/sesiuni/{self.a}/arhiveaza", scoate=True)
        s = core.get_session(self.c, self.a)
        self.assertIsNone(s["archived_at"])
        self.assertTrue(s["closed_at"])

    def test_arhivarea_cere_owner(self):
        self.cerere(f"/api/v1/sesiuni/{self.a}/inchide")
        with self.assertRaisesRegex(core.CanalError, "owner"):
            api.handle(self.c, "POST", f"/api/v1/sesiuni/{self.a}/arhiveaza", {}, {"de": "altcineva"})

    def test_semnale_per_sesiune(self):
        acp.ensure_schema(self.c)
        core.post(self.c, self.a, "owner", "salut")
        core.post(self.c, self.a, "owner", "din nou")
        self.c.execute("INSERT INTO acp_permissions(session,handle,titlu,ts) VALUES(?,?,?,?)",
                       (self.b, "x", "rm -rf", core.now()))
        self.c.execute("INSERT INTO acp_elicitations(session,handle,mesaj,ts) VALUES(?,?,?,?)",
                       (self.b, "x", "ce nume?", core.now()))
        # un agent cu proces viu (procesul de test) care lucrează, unul mort
        for h, pid, tur in (("viu", os.getpid(), "2026-12-23T10:00:00"), ("mort", 2 ** 22 + 7, "2026-12-23T10:00:00")):
            self.c.execute("INSERT INTO acp_agents(session,handle,pid,status,tur_de,ts,actualizat) VALUES(?,?,?,?,?,?,?)",
                           (self.b, h, pid, "activ", tur, core.now(), core.now()))
        cod, sem = api.handle(self.c, "GET", "/api/v1/sesiuni/semnale", {}, {})
        self.assertEqual(cod, 200)
        self.assertEqual(sem[self.a], {"asteapta": 0, "lucreaza": 0, "agenti": 0, "mesaje": 2})
        self.assertEqual(sem[self.b], {"asteapta": 2, "lucreaza": 1, "agenti": 1, "mesaje": 0})

    def test_semnalele_nu_se_confunda_cu_o_sesiune_numita_semnale(self):
        cod, sem = api.handle(self.c, "GET", "/api/v1/sesiuni/semnale", {}, {})
        self.assertEqual(set(sem), {self.a, self.b})


if __name__ == "__main__":
    unittest.main()
