"""Loturile 3 și 4: review adunat pe documente; căutare, fire, pagini de istoric."""
import os
import sys
import tempfile
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "lib"))
TMP = tempfile.mkdtemp(prefix="canal-lot34-")
os.environ["CANAL_DATA"] = TMP
os.environ.pop("CANAL_DB", None)

import canal_core as core  # noqa: E402
import canal_api as api  # noqa: E402
import canal_mcp as mcp  # noqa: E402


class Baza(unittest.TestCase):
    def setUp(self):
        self.c = core.connect()
        self.sid = core.new_session(self.c, "L34 " + self.id().split(".")[-1])
        core.join(self.c, self.sid, "a")
        self.base = f"/api/v1/sesiuni/{self.sid}"

    def get(self, cale, **q):
        return api.handle(self.c, "GET", self.base + cale, q, {})

    def post(self, cale, **d):
        return api.handle(self.c, "POST", self.base + cale, {}, d)


class Review(Baza):
    def test_comentariile_nu_ajung_in_chat_pana_la_review(self):
        core.save_doc(self.c, self.sid, "plan nou.md", "# t")
        doc = "/documente/plan nou.md"
        for t in ("unu", "doi", "trei"):
            self.post(doc + "/comentarii", de="owner", text=t, section_title="S", quote="q")
        self.assertEqual(core.messages(self.c, self.sid), [])
        al_treilea = self.get(doc + "/comentarii")[1][2]
        self.post(doc + f"/comentarii/{al_treilea['id']}/sterge", de="owner")
        cod, r = self.post(doc + "/review", de="owner", nota="vezi")
        self.assertEqual((cod, r["trimise"]), (201, 2))
        msgs = core.messages(self.c, self.sid)
        self.assertEqual(len(msgs), 1)
        self.assertIn("unu", msgs[0]["text"])
        self.assertIn("doi", msgs[0]["text"])
        self.assertNotIn("trei", msgs[0]["text"])
        self.assertEqual({x["status"] for x in self.get(doc + "/comentarii")[1]}, {"trimis"})
        with self.assertRaises(core.CanalError):
            self.post(doc + "/review", de="owner")

    def test_document_inexistent_si_comentariul_altuia(self):
        with self.assertRaises(core.CanalError):
            self.post("/documente/nu.md/comentarii", de="owner", text="x")
        core.save_doc(self.c, self.sid, "d.md", "x")
        cm = self.post("/documente/d.md/comentarii", de="owner", text="x")[1]
        with self.assertRaises(core.CanalError):
            self.post(f"/documente/d.md/comentarii/{cm['id']}/sterge", de="a")


class Cautare(Baza):
    def setUp(self):
        super().setUp()
        core.post(self.c, self.sid, "a", "Reîmprospătare panou")                      # 1
        core.post(self.c, self.sid, "owner", "altceva", raspuns_la=1)                 # 2
        core.post(self.c, self.sid, "a", "REIMPROSPATARE din nou", raspuns_la=2)      # 3
        core.post(self.c, self.sid, "a", "separat")                                   # 4

    def test_toate_potrivirile_fara_diacritice_si_paginare(self):
        r = self.get("/cautare", q="reimprospatare")[1]
        self.assertEqual((r["total"], [m["n"] for m in r["rezultate"]]), (2, [3, 1]))
        r = self.get("/cautare", q="reimprospatare", inainte_de="3")[1]
        self.assertEqual([m["n"] for m in r["rezultate"]], [1])
        self.assertEqual(self.get("/cautare", autor="owner")[1]["total"], 1)

    def test_firul_pornit_din_orice_mesaj(self):
        for n in (1, 2, 3):
            self.assertEqual([m["n"] for m in self.get(f"/fir/{n}")[1]["mesaje"]], [1, 2, 3])

    def test_pagini_de_istoric(self):
        stare = self.get("/stare", ultimele="2")[1]
        self.assertEqual(([m["n"] for m in stare["messages"]], stare["messages_total"]), ([3, 4], 4))
        self.assertEqual(len(self.get("/stare")[1]["messages"]), 4)
        vechi = self.get("/mesaje", inainte_de="3", limita="1")[1]
        self.assertEqual([m["n"] for m in vechi], [2])

    def test_intrebarile_iesite_din_fereastra_raman(self):
        q = core.post(self.c, self.sid, "a", "cum facem? @owner " + "x" * 400, tip="întrebare")["n"]
        b = core.post(self.c, self.sid, "a", "stau pe loc", tip="blocaj")["n"]
        raspuns = core.post(self.c, self.sid, "a", "rezolvată?", tip="întrebare")["n"]
        core.post(self.c, self.sid, "owner", "da", raspuns_la=raspuns)
        core.post(self.c, self.sid, "owner", "întrebarea mea", tip="întrebare")
        self.c.commit()
        vechi = self.get("/stare", ultimele="1")[1]["atentie_vechi"]
        self.assertEqual([(m["n"], m["pentru_owner"]) for m in vechi], [(q, True), (b, False)])
        self.assertEqual(len(vechi[0]["text"]), 320)

    def test_unealta_mcp(self):
        r = mcp.tool_cauta(self.c, {"sesiune": self.sid, "handle": "a", "text": "panou"})
        self.assertEqual(r["total"], 1)


if __name__ == "__main__":
    unittest.main()
