"""Rutele C4 (memorie), T3 (absență) și V5 (verificare), peste logica din canal_rute_noi."""
import datetime
import os
import sys
import tempfile
import unittest
from unittest import mock

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "lib"))
os.environ.pop("CANAL_DB", None)  # moștenit de la poartă sau de la agentul ACP: ar duce testele în baza live

import canal_api as api  # noqa: E402
import canal_core as core  # noqa: E402
import canal_next as next_mod  # noqa: E402
import canal_rute_noi as rute  # noqa: E402
import canal_verificare as ver  # noqa: E402


class TestRuteNoi(unittest.TestCase):
    def setUp(self):
        env = mock.patch.dict(os.environ)
        env.start()
        self.addCleanup(env.stop)
        os.environ.pop("CANAL_DB", None)
        td = tempfile.TemporaryDirectory()
        self.addCleanup(td.cleanup)
        date = mock.patch.object(core, "DATA", td.name)
        date.start()
        self.addCleanup(date.stop)
        self.c = core.connect()
        self.addCleanup(self.c.close)
        self.sid = core.new_session(self.c, "Rute", "scop")
        for h in ("autor", "recenzor"):
            core.join(self.c, self.sid, h)

    def _ruta(self, cale, method="POST", q=None, **body):
        return rute.ruta(self.c, self.sid, cale.split("/"), method, q or {}, body)

    def test_rutele_sunt_legate_in_api(self):
        base = f"/api/v1/sesiuni/{self.sid}"
        self.assertEqual(api.handle(self.c, "POST", base + "/memorie/verifica", {}, {"de": "owner"})[0], 200)
        cod, d = api.handle(self.c, "GET", base + "/absenta", {"de_la": "2000-01-01T00:00:00Z"}, {})
        self.assertEqual((cod, d["decizii"]), (200, []))

    def _api(self, method, cale, q=None, body=None):
        return api.handle(self.c, method, f"/api/v1/sesiuni/{self.sid}/{cale}", q or {}, body or {})

    def test_ancora_cu_comanda_ruleaza_doar_cand_owner_ul_o_cere(self):
        import canal_next as nxt
        m = nxt.add_memory(self.c, "decizie", "Pică", "text", source_session=self.sid, ancora="comanda:false")
        r = self._ruta("memorie/verifica", de="owner")[1]
        self.assertEqual((r["necesita_rulare"], r["de_reverificat"]), ([m["id"]], []))
        r = self._ruta("memorie/verifica", de="owner", rulaza_comenzi=True)[1]
        self.assertEqual(r["de_reverificat"], [m["id"]])

    def test_rutele_cerute_de_interfata(self):
        cod, prev = self._api("POST", "livrare/previzualizare", body={"de": "owner", "text": "x", "tip": "info"})
        self.assertEqual((cod, prev), (200, []))
        self.assertEqual(self._api("POST", "deliveries/retry", body={"de": "owner", "handle": "autor"}),
                         (200, {"reluate": 0}))
        cod, q = self._api("POST", "intrebari", body={"de": "owner", "text": "care?", "termen_min": 5})
        self.assertEqual(cod, 201)
        self.assertEqual(self._api("GET", f"intrebari/{q['id']}")[1]["raspunsuri"], [])
        self.assertIn("unelte", self._api("GET", "bilant")[1])

    def test_mesajele_si_sarcinile_poarta_starea_noua(self):
        core.post(self.c, self.sid, "autor", "salut")
        self.c.execute("INSERT INTO message_deliveries(session,message_n,handle,status,detalii,ts,actualizat) "
                       "VALUES(?,1,'recenzor','esuat','pică',?,?)", (self.sid, core.now(), core.now()))
        core.add_task(self.c, self.sid, "autor", "T1", "Export")
        ver.marcheaza(self.c, self.sid, "owner", "T1", "export", "test")
        for mesaje in (self._api("GET", "mesaje")[1], api.snapshot(self.c, self.sid)["messages"]):
            livrare = mesaje[0]["livrari"][0]
            self.assertEqual((livrare["handle"], livrare["status"], livrare["motiv"]), ("recenzor", "esuat", "pică"))
        for sarcini in (self._api("GET", "tablou")[1]["tasks"], api.snapshot(self.c, self.sid)["tasks"]):
            self.assertEqual(sarcini[0]["verificare"]["livrabil"], "export")

    def test_ruta_necunoscuta_intoarce_none(self):
        self.assertIsNone(self._ruta("altceva"))

    def test_memorie_arhiveaza_si_verifica_doar_owner(self):
        mid = next_mod.add_memory(self.c, "decizie", "D", "text", author="owner", source_session=self.sid)
        mid = mid["id"] if isinstance(mid, dict) else mid
        self.assertEqual(self._ruta("memorie/arhiveaza", de="owner", ids=[mid]), (200, {"arhivate": 1}))
        self.assertEqual(self._ruta("memorie/verifica", de="owner")[1]["de_reverificat"], [])
        with self.assertRaises(core.CanalError):
            self._ruta("memorie/verifica", de="autor")

    def test_absenta_aduce_doar_ce_e_dupa_moment(self):
        core.post(self.c, self.sid, "autor", "veche", tip="decizie")
        viitor = (datetime.datetime.now(datetime.timezone.utc) + datetime.timedelta(hours=1)).isoformat()
        gol = self._ruta("absenta", "GET", q={"de_la": viitor})[1]
        self.assertEqual(gol["decizii"], [])
        core.add_task(self.c, self.sid, "autor", "T1", "Export")
        core.set_state(self.c, self.sid, "autor", "T1", "facut", text="rulat")
        core.post(self.c, self.sid, "autor", "nu merge", tip="blocaj")
        d = self._ruta("absenta", "GET", q={"de_la": "2000-01-01T00:00:00.000Z"})[1]
        self.assertEqual([m["text"] for m in d["decizii"]], ["veche"])
        self.assertEqual((d["sarcini_terminate"][0]["task"], d["sarcini_terminate"][0]["dovada"]), ("T1", "rulat"))
        self.assertEqual(d["blocaje"][0]["text"], "nu merge")

    def test_verificare_se_citeste_si_se_trimite_altuia(self):
        core.add_task(self.c, self.sid, "autor", "T1", "Export")
        ver.marcheaza(self.c, self.sid, "owner", "T1", "export", "test")
        with self.assertRaises(core.CanalError):
            self._ruta("tasks/T1/verificare/trimite", de="owner", verificator="recenzor")
        ver.preda_spre_verificare(self.c, self.sid, "autor", "T1", ["a.py"], "true")
        with self.assertRaises(core.CanalError):
            self._ruta("tasks/T1/verificare/trimite", de="owner", verificator="autor")
        self.assertEqual(self._ruta("tasks/T1/verificare/trimite", de="owner", verificator="recenzor"),
                         (200, {"verificator": "recenzor"}))
        k = self._ruta("tasks/T1/verificare", "GET")[1]
        self.assertEqual((k["livrabil"], k["verificator"], k["stampila"]), ("export", "recenzor", None))
        ultim = core.messages(self.c, self.sid)[-1]
        self.assertEqual(ultim["catre"], "recenzor")
        self.assertIn("export", ultim["text"])


if __name__ == "__main__":
    unittest.main()
