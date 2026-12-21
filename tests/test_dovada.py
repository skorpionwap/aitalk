"""Lot 8: la «gata» rămân rularea și amprenta modificărilor; logurile sunt scurte și fără secrete."""
import os
import subprocess
import sys
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "lib"))
import canal_acp as acp  # noqa: E402
import canal_core as core  # noqa: E402
import canal_rulari as rulari  # noqa: E402

from test_livrare import Baza  # noqa: E402


class Dovada(Baza):
    def setUp(self):
        super().setUp()
        self.proiect = os.path.join(self.tmp, "proiect")
        os.makedirs(self.proiect)
        self.scrie("a.txt", "unu\n")
        for args in (["init", "-q"], ["add", "-A"],
                     ["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "start"]):
            subprocess.run(["git", "-C", self.proiect, *args], check=True)
        core.update_session(self.c, self.sid, project_dir=self.proiect)

    def scrie(self, nume, text):
        with open(os.path.join(self.proiect, nume), "w") as f:
            f.write(text)

    def test_amprenta_se_schimba_cu_fiecare_modificare_si_cu_fisierele_noi(self):
        curat = core.amprenta_modificari(self.c, self.sid)
        self.scrie("a.txt", "doi\n")
        schimbat = core.amprenta_modificari(self.c, self.sid)
        self.scrie("nou.txt", "x")
        nou = core.amprenta_modificari(self.c, self.sid)
        self.scrie("nou.txt", "y")
        altfel = core.amprenta_modificari(self.c, self.sid)
        self.assertEqual(len({m["hash"] for m in (curat, schimbat, nou, altfel)}), 4)
        self.assertEqual([m["fisiere"] for m in (curat, schimbat, nou)], [0, 1, 2])

    def test_gata_pastreaza_amprenta_in_istoric(self):
        core.add_task(self.c, self.sid, "A", "t1", "o sarcină")
        core.set_state(self.c, self.sid, "A", "t1", "facut", "verificat")
        tasks, _ = core.derive(core.board_events(self.c, self.sid))
        self.assertEqual(len(tasks[0]["istoric"][-1]["modificari"]["hash"]), 12)

    def test_proiect_fara_git_nu_blocheaza(self):
        core.update_session(self.c, self.sid, project_dir=self.tmp)
        self.assertIsNone(core.amprenta_modificari(self.c, self.sid))

    def test_serial_pastreaza_logul_curatat_si_il_arata_mai_departe(self):
        cod = "import sys\nfor i in range(250): print('rand', i)\nprint('token=abc123secret', file=sys.stderr)"
        r = self.cli("serial", "--sesiune", self.sid, "--de", "A", "proba", "--", sys.executable, "-c", cod)
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertIn("rand 249", r.stdout)
        pk = core.list_runs(self.c, self.sid)[0]["pk"]
        log = rulari.citeste_log(self.sid, pk)
        self.assertNotIn("abc123secret", log)
        self.assertIn("rand 249", log)
        self.assertLessEqual(len(log.splitlines()), rulari.LOG_RANDURI)
        self.assertEqual(rulari.sterge_loguri(self.sid, pk), 1)
        with self.assertRaises(core.CanalError):
            rulari.citeste_log(self.sid, pk)


if __name__ == "__main__":
    unittest.main()
