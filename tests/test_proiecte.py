"""Lot 9: proiecte și ce rămâne după ștergerea unei sesiuni."""
import os
import sys
import unittest
from unittest import mock

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "lib"))
import canal_api as api  # noqa: E402
import canal_core as core  # noqa: E402
import canal_next as next_mod  # noqa: E402
import canal_proiecte as proiecte  # noqa: E402
import canal_rulari as rulari  # noqa: E402

from test_livrare import Baza  # noqa: E402


class Proiecte(Baza):
    def setUp(self):
        super().setUp()
        self.proiect = os.path.join(self.tmp, "proiect")
        os.makedirs(self.proiect)
        self.s = core.new_session(self.c, "Scurtă", "repar ceva", project_dir=self.proiect)
        core.join(self.c, self.s, "A")

    def test_dupa_stergere_raman_memoria_documentele_si_rezumatul(self):
        core.post(self.c, self.s, "A", "mergem pe varianta doi", tip="decizie")
        core.post(self.c, self.s, "owner", "taină-privată", catre="A", tip="decizie", privat=True)
        core.add_task(self.c, self.s, "A", "t1", "prima sarcină")
        core.save_doc(self.c, self.s, "plan.md", "planul")
        next_mod.add_memory(self.c, "capcana", "atenție", "text", source_session=self.s)
        rulari.salveaza_log(self.s, 7, "rând", lambda t: t)
        aid = core.delete_session(self.c, self.s)

        r = proiecte.get_archive(self.c, aid)
        self.assertEqual((r["documente"], r["project_dir"]), (["plan.md"], self.proiect))
        for bucata in ("repar ceva", "mergem pe varianta doi", "t1", "prima sarcină"):
            self.assertIn(bucata, r["rezumat"])
        self.assertNotIn("taină-privată", r["rezumat"])
        self.assertEqual(proiecte.read_archive_doc(self.c, aid, "plan.md"), "planul")
        self.assertEqual(len(next_mod.list_memory(self.c, project_dir=self.proiect)), 1)
        self.assertEqual(rulari.sterge_loguri(self.s), 0)

    def test_sesiunea_noua_cu_acelasi_id_nu_mosteneste_nimic(self):
        core.save_doc(self.c, self.s, "plan.md", "vechi")
        a1 = core.delete_session(self.c, self.s)
        s2 = core.new_session(self.c, "Scurtă", "altceva", project_dir=self.proiect)
        self.assertEqual(s2, self.s)
        self.assertEqual(core.list_docs(s2), [])
        a2 = core.delete_session(self.c, s2)
        self.assertNotEqual(a1, a2)
        self.assertEqual(proiecte.read_archive_doc(self.c, a1, "plan.md"), "vechi")

    def test_daca_arhivarea_esueaza_sesiunea_ramane_intreaga(self):
        core.save_doc(self.c, self.s, "plan.md", "planul")
        with mock.patch.object(proiecte.os, "rename", side_effect=OSError("disc plin")):
            with self.assertRaises(core.CanalError):
                core.delete_session(self.c, self.s)
        core.get_session(self.c, self.s)
        self.assertEqual(core.read_doc(self.s, "plan.md"), "planul")
        with mock.patch.object(proiecte, "inscrie", side_effect=RuntimeError("bază stricată")):
            with self.assertRaises(RuntimeError):
                core.delete_session(self.c, self.s)
        self.assertEqual(core.read_doc(self.s, "plan.md"), "planul")
        self.assertEqual(proiecte.list_archive(self.c), [])

    def test_lista_proiectelor_si_scoaterea(self):
        proiecte.register(self.c, self.proiect, "Al meu")
        p = {x["dir"]: x for x in proiecte.list_projects(self.c)}
        self.assertEqual((p[self.proiect]["nume"], len(p[self.proiect]["sesiuni"])), ("Al meu", 1))
        self.assertEqual(p[""]["nume"], "Fără proiect")
        with self.assertRaises(core.CanalError):
            proiecte.unregister(self.c, self.proiect)
        core.delete_session(self.c, self.s)
        proiecte.unregister(self.c, self.proiect)
        self.assertTrue(os.path.isdir(self.proiect))

    def test_api_cere_owner_si_nu_iese_din_arhiva(self):
        def cere(metoda, cale, d=None):
            return api.handle(self.c, metoda, "/api/v1/" + cale, {}, d or {})

        core.save_doc(self.c, self.s, "plan.md", "planul")
        with self.assertRaises(core.CanalError):
            cere("POST", "proiecte", {"de": "A", "dir": self.proiect})
        cere("POST", "proiecte", {"de": "owner", "dir": self.proiect, "nume": "Prin API"})
        lista = {p["dir"]: p["nume"] for p in cere("GET", "proiecte")[1]}
        self.assertEqual(lista[self.proiect], "Prin API")
        aid = cere("POST", f"sesiuni/{self.s}/sterge", {"de": "owner"})[1]["arhiva"]
        self.assertEqual(cere("GET", f"arhiva/{aid}/documente/plan.md")[1]["text"], "planul")
        with self.assertRaises(core.CanalError):
            cere("GET", f"arhiva/{aid}/documente/..%2Frezumat.md")
        with self.assertRaises(core.CanalError):
            cere("POST", f"arhiva/{aid}/sterge", {"de": "A"})
        cere("POST", f"arhiva/{aid}/sterge", {"de": "owner"})
        self.assertEqual(cere("GET", "arhiva")[1], [])


if __name__ == "__main__":
    unittest.main()
