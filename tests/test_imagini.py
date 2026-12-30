"""Imagini în chat și în documente: imaginile trimise de agenți (ACP image) devin atașamente afișabile,
iar `![alt](cale)` din text citește imagini din proiectul sesiunii (doar în interiorul lui)."""
import base64
import os
import shutil
import sys
import tempfile
import time
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "lib"))
TMP = tempfile.mkdtemp(prefix="canal-imagini-")
os.environ["CANAL_DATA"] = TMP
import canal_core as core  # noqa: E402
core.DATA = TMP
import canal_acp as acp  # noqa: E402
import canal_api as api  # noqa: E402
import canal_atasamente as atas  # noqa: E402

# 1x1 PNG valid
PNG = base64.b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==")
JPG = b"\xff\xd8\xff\xe0" + b"\x00" * 20
GIF = b"GIF89a" + b"\x00" * 20
WEBP = b"RIFF\x00\x00\x00\x00WEBPVP8 " + b"\x00" * 10


class Baza(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.mkdtemp(prefix="canal-imagini-ws-")
        self.addCleanup(shutil.rmtree, self.dir, True)
        self.db_path = os.path.join(TMP, f"i{time.time_ns()}.db")
        os.environ["CANAL_DB"] = self.db_path
        self.addCleanup(os.environ.pop, "CANAL_DB", None)
        self.c = core.connect(self.db_path)
        self.addCleanup(self.c.close)
        self.sid = core.new_session(self.c, "Imagini", "scop", project_dir=self.dir)
        core.join(self.c, self.sid, "ag1")

    def scrie(self, rel, continut):
        p = os.path.join(self.dir, rel)
        os.makedirs(os.path.dirname(p), exist_ok=True)
        with open(p, "wb") as f:
            f.write(continut)
        return p


class ImagineAgent(Baza):
    def test_salveaza_si_citeste(self):
        m = atas.salveaza_imagine(self.c, self.sid, "ag1", "image/png", base64.b64encode(PNG).decode(), "schema.png")
        self.assertRegex(m, r"^!\[schema\.png\]\(atasament:\d+\)$")
        aid = int(m.split(":")[-1].rstrip(")"))
        r = atas.ia(self.c, self.sid, aid)
        self.assertEqual((r["kind"], r["mime"]), ("imagine", "image/png"))
        self.assertEqual(base64.b64decode(r["data"]), PNG)

    def test_respinge_ce_nu_e_imagine_buna(self):
        b64 = lambda b: base64.b64encode(b).decode()  # noqa: E731
        for mime, brut in (("image/svg+xml", b"<svg onload=alert(1)/>"), ("text/html", b"<script>"),
                           ("image/png", b"nu sunt un png"),            # semnătura nu corespunde tipului
                           ("image/png", b"")):
            self.assertIsNone(atas.salveaza_imagine(self.c, self.sid, "ag1", mime, b64(brut), "x"), (mime, brut[:8]))
        self.assertIsNone(atas.salveaza_imagine(self.c, self.sid, "ag1", "image/png", "!!nu-base64!!", "x"))
        mare = PNG + b"\0" * (atas.MAX_IMAGINE_AGENT + 1)
        self.assertIsNone(atas.salveaza_imagine(self.c, self.sid, "ag1", "image/png", b64(mare), "x"))

    def test_semnaturi_pentru_toate_tipurile(self):
        for mime, brut in (("image/jpeg", JPG), ("image/gif", GIF), ("image/webp", WEBP)):
            self.assertTrue(atas.salveaza_imagine(self.c, self.sid, "ag1", mime, base64.b64encode(brut).decode(), "i"), mime)

    def test_salveaza_refuza_secret_in_continut(self):
        b64 = lambda b: base64.b64encode(b).decode()  # noqa: E731
        with self.assertRaises(core.CanalError):
            atas.salveaza(self.c, self.sid, "owner", [
                {"name": "chei.txt", "mime": "text/plain",
                 "data": b64(b"-----BEGIN RSA PRIVATE KEY-----\nabc\n-----END RSA PRIVATE KEY-----\n")}])
        marc = atas.salveaza(self.c, self.sid, "owner", [
            {"name": "jurnal.txt", "mime": "text/plain", "data": b64("raport normal, fără secrete\n".encode())}])
        self.assertEqual(len(marc), 1)

    def test_numele_nu_sparge_marcajul(self):
        m = atas.salveaza_imagine(self.c, self.sid, "ag1", "image/png", base64.b64encode(PNG).decode(), "a](http://x)\n[b.png")
        self.assertNotIn("](http", m)
        self.assertEqual(m.count("\n"), 0)


class ImagineProiect(Baza):
    def test_citeste_din_proiect(self):
        self.scrie("docs/img/arh.png", PNG)
        r = atas.imagine_proiect(self.c, self.sid, "docs/img/arh.png")
        self.assertEqual((r["mime"], r["name"], r["kind"]), ("image/png", "arh.png", "imagine"))
        self.assertEqual(base64.b64decode(r["data"]), PNG)

    def test_iesirea_din_proiect_e_refuzata(self):
        afara = tempfile.mkdtemp(prefix="canal-imagini-afara-")
        self.addCleanup(shutil.rmtree, afara, True)
        with open(os.path.join(afara, "secret.png"), "wb") as f:
            f.write(PNG)
        os.symlink(afara, os.path.join(self.dir, "link"))
        for cale in ("../" + os.path.basename(afara) + "/secret.png", afara + "/secret.png", "link/secret.png",
                     "/etc/passwd", "a/../../x.png"):
            with self.assertRaises(core.CanalError, msg=cale):
                atas.imagine_proiect(self.c, self.sid, cale)

    def test_doar_imagini_normale(self):
        self.scrie("n.svg", b"<svg/>")
        self.scrie("n.png", b"nu e png")           # extensie bună, conținut greșit
        self.scrie(".env.png", PNG)                 # nume de secret
        self.scrie("mare.png", PNG + b"\0" * (atas.MAX_IMAGINE_AGENT + 1))
        for cale in ("n.svg", "n.png", ".env.png", "mare.png", "lipseste.png", "", "docs"):
            with self.assertRaises(core.CanalError, msg=cale):
                atas.imagine_proiect(self.c, self.sid, cale)

    def test_ruta_api(self):
        self.scrie("p.png", PNG)
        cod, r = api.handle(self.c, "GET", f"/api/v1/sesiuni/{self.sid}/imagine", {"cale": "p.png"}, {})
        self.assertEqual(cod, 200)
        self.assertEqual(r["mime"], "image/png")


class ChunkDeLaAgent(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.mkdtemp(prefix="canal-imagini-ws-")
        self.addCleanup(shutil.rmtree, self.dir, True)
        self.db_path = os.path.join(TMP, f"c{time.time_ns()}.db")
        os.environ["CANAL_DB"] = self.db_path
        self.addCleanup(os.environ.pop, "CANAL_DB", None)
        self.c = core.connect(self.db_path)
        self.addCleanup(self.c.close)
        self.sid = core.new_session(self.c, "Imagini", "scop", project_dir=self.dir)
        core.join(self.c, self.sid, "ag1")
        acp.ensure_schema(self.c)
        acp.start_agent(self.c, self.sid, "owner", "ag1", comanda=[sys.executable, "-c", "pass"], cwd=self.dir, spawn=False)
        self.sup = acp.Supervisor(self.sid, "ag1")
        self.addCleanup(self.sup._close_thread_db)

    def chunk(self, continut):
        self.sup._on_update({"update": {"sessionUpdate": "agent_message_chunk", "content": continut}})

    def test_imaginea_agentului_ajunge_in_text_ca_marcaj(self):
        self.chunk({"type": "text", "text": "Iată schema:\n"})
        self.chunk({"type": "image", "mimeType": "image/png", "data": base64.b64encode(PNG).decode()})
        self.chunk({"type": "text", "text": "\nGata."})
        text = "".join(self.sup._text_curent)
        self.assertRegex(text, r"Iată schema:\n+!\[[^\]]*\]\(atasament:(\d+)\)\n+Gata\.")
        aid = int(text.split("atasament:")[1].split(")")[0])
        self.assertEqual(atas.ia(self.c, self.sid, aid)["mime"], "image/png")

    def test_imagine_invalida_nu_strica_raspunsul(self):
        self.chunk({"type": "text", "text": "ok"})
        self.chunk({"type": "image", "mimeType": "image/svg+xml", "data": base64.b64encode(b"<svg/>").decode()})
        self.chunk({"type": "image", "mimeType": "image/png"})  # fără date
        text = "".join(self.sup._text_curent)
        self.assertTrue(text.startswith("ok"))
        self.assertNotIn("atasament:", text)

    def test_la_reluare_nu_se_salveaza(self):
        self.sup._replay = True
        self.chunk({"type": "image", "mimeType": "image/png", "data": base64.b64encode(PNG).decode()})
        self.sup._replay = False
        self.assertEqual(self.c.execute("SELECT COUNT(*) FROM message_attachments").fetchone()[0]
                         if self.c.execute("SELECT name FROM sqlite_master WHERE name='message_attachments'").fetchone() else 0, 0)


class AgentiStiuDeImagini(Baza):
    """Funcția nu e completă dacă modelele nu află de ea: sintaxa e în invitații și în promptul modelului local."""
    def test_invitatiile(self):
        import canal_invitatie as inv
        import canal_ollama as oll
        for text in (inv.build(self.c, self.sid, handle="ag1"), inv.build_typed(self.c, self.sid, "ag1"), oll.SISTEM):
            self.assertIn("![", text)
            self.assertIn("cale/relativa.png", text)


if __name__ == "__main__":
    unittest.main()
