"""Structura skilurilor din .agents/skills: constrângeri mecanice, nu judecată.
Judecata (dacă skill-ul schimbă comportamentul) se testează cu agenți: vezi
.agents/skills/canal-skiluri/references/testare.md."""
import os
import re
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SDIR = os.path.join(ROOT, ".agents", "skills")
NUME_RE = re.compile(r"^[a-z0-9]+(-[a-z0-9]+)*$")
LIMITA_OCTETI = 20000
LIMITA_DESCRIERE = 500


def _citeste(*cale):
    with open(os.path.join(*cale), encoding="utf-8") as f:
        return f.read()


def _skiluri():
    return sorted(d for d in os.listdir(SDIR) if os.path.isfile(os.path.join(SDIR, d, "SKILL.md")))


def _meta(raw):
    assert raw.startswith("---\n"), "lipsește frontmatter-ul"
    cap, _, corp = raw[4:].partition("\n---\n")
    meta = {}
    for ln in cap.split("\n"):
        if ":" in ln and not ln.startswith(" "):
            k, v = ln.split(":", 1)
            meta[k.strip()] = v.strip().strip("\"'")
    return meta, corp


class TestSkiluri(unittest.TestCase):
    def test_exista_skiluri(self):
        self.assertGreaterEqual(len(_skiluri()), 17)

    def test_frontmatter_nume_si_descriere(self):
        for d in _skiluri():
            with self.subTest(skill=d):
                raw = _citeste(SDIR, d, "SKILL.md")
                meta, _ = _meta(raw)
                self.assertEqual(meta.get("name"), d, "name trebuie să fie numele directorului")
                self.assertRegex(d, NUME_RE)
                self.assertLessEqual(len(d), 64)
                desc = meta.get("description", "")
                self.assertTrue(desc.startswith("Folosește "), f"descrierea trebuie să înceapă cu «Folosește când/înainte/la»: {desc[:60]!r}")
                self.assertLessEqual(len(desc), LIMITA_DESCRIERE, "descrierea spune doar CÂND, scurt")

    def test_dimensiune(self):
        for d in _skiluri():
            with self.subTest(skill=d):
                n = os.path.getsize(os.path.join(SDIR, d, "SKILL.md"))
                self.assertLessEqual(n, LIMITA_OCTETI)

    def test_miezul_canal_agenti_ramane_scurt(self):
        raw = _citeste(SDIR, "canal-agenti", "SKILL.md")
        self.assertLessEqual(len(raw.split()), 900, "se citește la fiecare tur: detaliile merg în references/")

    def test_trimiteri_la_skiluri_existente(self):
        existente = set(_skiluri())
        for d in _skiluri():
            raw = _citeste(SDIR, d, "SKILL.md")
            for ref in set(re.findall(r"`(canal-[a-z0-9-]+)`", raw)):
                if ref in ("canal-agenti", ) or ref in existente:
                    continue
                # comenzile CLI și fișierele nu sunt skiluri (ex. `canal-handoff` e skill, `canal-mcp` nu)
                with self.subTest(skill=d, ref=ref):
                    self.fail(f"trimitere la skill inexistent: {ref}")

    def test_trimiteri_la_fisiere_references(self):
        for d in _skiluri():
            raw = _citeste(SDIR, d, "SKILL.md")
            for ref in set(re.findall(r"`(references/[A-Za-z0-9_.-]+)`", raw)):
                with self.subTest(skill=d, ref=ref):
                    self.assertTrue(os.path.isfile(os.path.join(SDIR, d, ref)), f"lipsește {ref}")

    def test_fara_incarcare_fortata(self):
        for d in _skiluri():
            raw = _citeste(SDIR, d, "SKILL.md")
            with self.subTest(skill=d):
                self.assertNotRegex(raw, r"(?m)^\s*@\.?agents/", "trimiterile cu @ încarcă fișierul forțat")

    def test_fiecare_skill_e_in_tabelul_de_descoperire(self):
        tabel = _citeste(SDIR, "canal-agenti", "SKILL.md")
        for d in _skiluri():
            if d == "canal-agenti":
                continue
            with self.subTest(skill=d):
                self.assertIn(f"`{d}`", tabel, "skill-ul lipsește din «Ce skill se potrivește»")

    def test_invitatia_numeste_toate_skilurile(self):
        invitatie = _citeste(ROOT, "lib", "canal_invitatie.py")
        for d in _skiluri():
            with self.subTest(skill=d):
                self.assertIn(f"`{d}`", invitatie)

    def test_legile_de_fier_au_semne_de_alarma(self):
        for d in ("canal-agenti", "canal-verificare", "canal-depanare", "canal-primire-recenzie", "canal-incheiere", "canal-skiluri"):
            raw = _citeste(SDIR, d, "SKILL.md")
            with self.subTest(skill=d):
                self.assertRegex(raw, r"(?i)semne de alarmă|scuze și realitate")

    def test_sablonul_planului_pastreaza_ancorele(self):
        """Interfața ancorează comentarii pe cele 4 secțiuni și extrage sarcinile [ID]."""
        import sys
        sys.path.insert(0, os.path.join(ROOT, "lib"))
        import canal_plan
        raw = _citeste(SDIR, "canal-plan", "SKILL.md")
        sablon = raw[raw.index("```markdown") + 11:raw.index("```\n\n> **Atenție")]
        for titlu in ("## 1. Obiectiv & Limite", "## 2. Împărțire pe piste & fișiere",
                      "## 3. Pași executabili & criterii de verificare", "## 4. Riscuri & Decizii pentru owner"):
            self.assertIn(titlu, sablon)
        self.assertEqual([t["task"] for t in canal_plan.parse_plan_tasks(sablon)], ["ID-1", "ID-2"],
                         "pașii mărunți nu trebuie luați drept sarcini")


if __name__ == "__main__":
    unittest.main()
