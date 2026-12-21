"""Lot 11: secretarul sesiunii îl alege owner-ul; nimic legat de un model anume."""
import os
import sys
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "lib"))
import canal_api as api  # noqa: E402
import canal_core as core  # noqa: E402
import canal_invitatie as inv  # noqa: E402

from test_livrare import Baza  # noqa: E402


class Secretar(Baza):
    def cere(self, d):
        return api.handle(self.c, "POST", f"/api/v1/sesiuni/{self.sid}/secretar", {}, d)[1]

    def test_owner_numeste_schimba_si_scoate(self):
        core.join(self.c, self.sid, "local")
        core.join(self.c, self.sid, "alt")
        with self.assertRaises(core.CanalError):
            self.cere({"de": "local", "handle": "local"})
        with self.assertRaises(core.CanalError):
            self.cere({"de": "owner", "handle": "nimeni"})
        self.cere({"de": "owner", "handle": "local"})
        ultim = core.messages(self.c, self.sid)[-1]
        self.assertEqual((ultim["de"], ultim["catre"]), ("owner", "local"))
        self.assertEqual(api.snapshot(self.c, self.sid)["session"]["secretar"], "local")
        self.assertIn("Ești secretarul", inv.build(self.c, self.sid, "local"))
        self.assertNotIn("Ești secretarul", inv.build(self.c, self.sid, "alt"))
        self.cere({"de": "owner", "handle": "alt"})
        self.assertEqual(core.get_secretar(self.c, self.sid), "alt")
        core.set_participant_status(self.c, self.sid, "alt", "eliminat")
        self.assertEqual(core.get_secretar(self.c, self.sid), "")
        self.cere({"de": "owner", "handle": ""})


if __name__ == "__main__":
    unittest.main()
