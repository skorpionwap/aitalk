"""Lot 7: owner-ul vede fapte despre fiecare agent: tur în curs, unealta, ultimul contact."""
import os
import sys
import unittest
from unittest import mock

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "lib"))
import canal_acp as acp  # noqa: E402
import canal_core as core  # noqa: E402

from test_livrare import Baza  # noqa: E402


class Activitate(Baza):
    def setUp(self):
        p = mock.patch.object(acp, "_e_supervizor", return_value=True)
        p.start()
        self.addCleanup(p.stop)
        super().setUp()
        acp.start_agent(self.c, self.sid, "owner", "vera", preset="custom", comanda=[sys.executable], spawn=False)
        self.c.execute("UPDATE acp_agents SET pid=?, status='activ'", (os.getpid(),))
        self.sup = acp.Supervisor.__new__(acp.Supervisor)
        self.sup.sid, self.sup.handle, self.sup.db = self.sid, "vera", lambda: self.c

    def vera(self):
        return acp.agenti_cu_activitate(self.c, self.sid)[0]

    def unealta(self, stare, titlu):
        self.c.execute("INSERT OR REPLACE INTO acp_tool_calls(session,handle,tool_call_id,titlu,kind,status,ts,actualizat) "
                       "VALUES(?,?,?,?,'',?,?,?)", (self.sid, "vera", "t1", titlu, stare, core.now(), core.now()))

    def test_tur_si_unealta_apar_doar_cat_lucreaza(self):
        self.assertEqual((self.vera()["tur_de"], self.vera()["unealta"]), ("", ""))
        self.sup._marcheaza_tur(core.now())
        self.unealta("in_progress", "Rulează testele")
        self.assertTrue(self.vera()["tur_de"])
        self.assertEqual(self.vera()["unealta"], "Rulează testele")
        self.unealta("completed", "Rulează testele")
        self.assertEqual(self.vera()["unealta"], "")
        self.sup._marcheaza_tur("")
        self.assertEqual(self.vera()["tur_de"], "")

    def test_agent_mort_nu_pare_ca_lucreaza(self):
        self.sup._marcheaza_tur(core.now())
        self.c.execute("UPDATE acp_agents SET pid=NULL")
        self.assertEqual((self.vera()["status"], self.vera()["tur_de"]), ("mort", ""))

    def test_ultimul_contact_si_vazut_in_echipa(self):
        acp._event(self.c, self.sid, "vera", "tacere", "x")
        self.sup._marcheaza_tur("")
        self.assertTrue(self.vera()["ultim_contact"])
        r = self.c.execute("SELECT last_seen FROM participants WHERE handle='vera'").fetchone()
        self.assertTrue(r["last_seen"])


if __name__ == "__main__":
    unittest.main()
