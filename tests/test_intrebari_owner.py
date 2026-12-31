"""Întrebări interactive de la agenți către owner: apar doar în «Acum → Cere atenția ta»,
NU scriu în chat, și la răspunsul owner-ului trezesc direct agentul ACP."""
import os
import shutil
import sys
import tempfile
import time
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "lib"))
TMP = tempfile.mkdtemp(prefix="canal-qow-")
os.environ["CANAL_DATA"] = TMP
import canal_core as core  # noqa: E402
core.DATA = TMP
import canal_acp as acp  # noqa: E402
import canal_api as api  # noqa: E402
import canal_intrebari_owner as io  # noqa: E402


class TestIntrebariOwner(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.mkdtemp(prefix="canal-qow-ws-")
        self.addCleanup(shutil.rmtree, self.dir, True)
        self.db_path = os.path.join(TMP, f"q{time.time_ns()}.db")
        os.environ["CANAL_DB"] = self.db_path
        self.addCleanup(os.environ.pop, "CANAL_DB", None)
        self.c = core.connect(self.db_path)
        self.addCleanup(self.c.close)
        self.sid = core.new_session(self.c, "Intrebari", "scop", project_dir=self.dir)
        core.join(self.c, self.sid, "ag1")

    def _nr_mesaje(self):
        return len(core.messages(self.c, self.sid, pentru="owner"))

    def test_da_nu_nu_apare_in_chat_si_salveaza_raspuns(self):
        inainte = self._nr_mesaje()
        q = io.intreaba(self.c, self.sid, "ag1", "Ștergem fișierul vechi?", tip="da_nu")
        self.assertEqual(q["tip"], "da_nu")
        self.assertEqual([o["id"] for o in q["optiuni"]], ["da", "nu"])
        self.assertEqual(self._nr_mesaje(), inainte)

        with self.assertRaises(core.CanalError):
            io.raspunde(self.c, self.sid, q["id"], "ag1", selectate=["da"])

        r = io.raspunde(self.c, self.sid, q["id"], "owner", selectate=["da"], trezeste=False)
        self.assertEqual(r["stare"], "raspunsta")
        self.assertEqual(r["raspuns"], {"selectate": ["da"], "custom": ""})
        self.assertEqual(self._nr_mesaje(), inainte)

        noi = io.raspunsuri_noi(self.c, self.sid, "ag1", marcheaza=True)
        self.assertEqual([x["id"] for x in noi], [q["id"]])
        self.assertEqual(io.raspunsuri_noi(self.c, self.sid, "ag1", marcheaza=True), [])

    def test_alegere_si_custom_si_trezire_acp(self):
        acp.ensure_schema(self.c)
        acp.start_agent(self.c, self.sid, "owner", "ag1", comanda=[sys.executable, "-c", "pass"], cwd=self.dir, spawn=False)
        inainte = self._nr_mesaje()

        q = io.intreaba(
            self.c, self.sid, "ag1", "Ce format vrei pentru export?",
            tip="alegere", optiuni=["JSON", {"id": "csv", "label": "CSV", "descriere": "pentru Excel"}],
            permite_custom=True,
        )
        self.assertEqual(self._nr_mesaje(), inainte)
        r = io.raspunde(self.c, self.sid, q["id"], "owner", custom="Parquet")
        self.assertTrue(r["agent_trezit"])
        self.assertEqual(self._nr_mesaje(), inainte)

        cmd = self.c.execute(
            "SELECT handle, actiune, text FROM acp_commands WHERE session=? ORDER BY id DESC LIMIT 1",
            (self.sid,),
        ).fetchone()
        self.assertEqual((cmd["handle"], cmd["actiune"]), ("ag1", "prompt"))
        self.assertIn("Parquet", cmd["text"])

    def test_multipla_si_validari(self):
        q = io.intreaba(
            self.c, self.sid, "ag1", "Ce verificăm?",
            tip="multipla", optiuni=["UI", "API", "Securitate"], permite_custom=False,
        )
        with self.assertRaises(core.CanalError):
            io.raspunde(self.c, self.sid, q["id"], "owner", custom="altceva", trezeste=False)
        with self.assertRaises(core.CanalError):
            io.raspunde(self.c, self.sid, q["id"], "owner", selectate=["invalida"], trezeste=False)
        r = io.raspunde(self.c, self.sid, q["id"], "owner", selectate=["1", "3"], trezeste=False)
        self.assertEqual(r["raspuns"]["selectate"], ["1", "3"])

    def test_rute_api_si_snapshot(self):
        inainte = self._nr_mesaje()
        cod, creat = api.handle(self.c, "POST", f"/api/v1/sesiuni/{self.sid}/intrebari-owner", {}, {
            "de": "ag1", "tip": "scurt", "intrebare": "Cum numim ramura?",
        })
        self.assertEqual(cod, 201)
        cod, snap = api.handle(self.c, "GET", f"/api/v1/sesiuni/{self.sid}/stare", {}, {})
        self.assertEqual(cod, 200)
        self.assertEqual([x["id"] for x in snap["intrebari_owner"]], [creat["id"]])

        cod, rasp = api.handle(self.c, "POST", f"/api/v1/sesiuni/{self.sid}/intrebari-owner/{creat['id']}/raspunde", {}, {
            "de": "owner", "custom": "feat/img-viewer",
        })
        self.assertEqual(cod, 200)
        self.assertEqual(rasp["stare"], "raspunsta")
        self.assertEqual(self._nr_mesaje(), inainte)


if __name__ == "__main__":
    unittest.main()
