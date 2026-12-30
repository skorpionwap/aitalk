"""Teste de regresie pentru reparațiile review-ului 23a894dd → 9a574c3."""
import base64
import json
import os
import sys
import tempfile
import unittest
from unittest import mock

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "lib"))
os.environ.pop("CANAL_DB", None)

import canal_acp as acp  # noqa: E402
import canal_api as api  # noqa: E402
import canal_atasamente as atas  # noqa: E402
import canal_bilant as bilant_mod  # noqa: E402
import canal_core as core  # noqa: E402
import canal_intrebari as ib  # noqa: E402
import canal_invitatie as inv  # noqa: E402
import canal_mcp as mcp  # noqa: E402
import canal_next as nxt  # noqa: E402
import canal_rute_noi as rute  # noqa: E402
import canal_unelte_local as local_tools  # noqa: E402
import canal_verificare as ver  # noqa: E402

PNG = base64.b64decode(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="
)


class BaseReviewFix(unittest.TestCase):
    def setUp(self):
        env = mock.patch.dict(os.environ)
        env.start()
        self.addCleanup(env.stop)
        os.environ.pop("CANAL_DB", None)
        td = tempfile.TemporaryDirectory()
        self.addCleanup(td.cleanup)
        self.proiect = os.path.join(td.name, "proiect")
        os.mkdir(self.proiect)
        self.data_dir = os.path.join(td.name, "data")
        os.mkdir(self.data_dir)
        os.environ["CANAL_DATA"] = self.data_dir
        date = mock.patch.object(core, "DATA", self.data_dir)
        date.start()
        self.addCleanup(date.stop)
        self.c = core.connect()
        self.addCleanup(self.c.close)
        self.sid = core.new_session(self.c, "FixReview", "regresii", project_dir=self.proiect)
        acp.ensure_schema(self.c)
        nxt.ensure_schema(self.c)


class TestReparatiiMajore(BaseReviewFix):
    def test_m1_unealta_nu_se_scurge_prin_mcp_sau_local(self):
        acp.start_agent(self.c, self.sid, "owner", "dev", preset="custom",
                        comanda=[sys.executable], spawn=False)
        now = core.now()
        self.c.execute("UPDATE acp_agents SET status='activ', pid=?, tur_de=? WHERE session=? AND handle='dev'",
                       (os.getpid(), now, self.sid))
        self.c.execute(
            "INSERT INTO acp_tool_calls(session,handle,tool_call_id,titlu,kind,status,ts,actualizat) "
            "VALUES(?,'dev','tc1','Secret privat client','read','in_progress',?,?)",
            (self.sid, now, now))
        self.c.commit()
        core.join(self.c, self.sid, "spion")

        # UI-ul owner-ului vede în continuare unealta
        with mock.patch.object(acp, "_e_supervizor", return_value=True):
            self.assertEqual(acp.agenti_cu_activitate(self.c, self.sid)[0]["unealta"], "Secret privat client")
            # MCP și asistentul local NU o primesc
            p_mcp = mcp.tool_participanti(self.c, {"sesiune": self.sid, "handle": "spion"})["participanti"]
            dev_mcp = next(x for x in p_mcp if x["handle"] == "dev")
            self.assertNotIn("unealta", dev_mcp)
            self.assertNotIn("Secret privat client", local_tools._cine_ce_face(self.c, self.sid, "spion"))

    def test_m3_reia_cota_expirata_si_avertizare_cinstita(self):
        acp.start_agent(self.c, self.sid, "owner", "sec", preset="custom",
                        comanda=[sys.executable], spawn=False, trezire="chemat")
        core.set_secretar(self.c, self.sid, "sec")
        self.c.execute("UPDATE acp_agents SET status='activ', pid=? WHERE session=? AND handle='sec'",
                       (os.getpid(), self.sid))
        n_exp = core.post(self.c, self.sid, "owner", "vechi expirat")["n"]
        n_fut = core.post(self.c, self.sid, "owner", "viitor")["n"]
        self.c.execute(
            "INSERT OR REPLACE INTO message_deliveries(session,message_n,handle,status,motiv,reia_dupa,ts,actualizat) "
            "VALUES(?,?,?,'esuat','cota','2020-01-01T00:00:00+00:00',?,?)",
            (self.sid, n_exp, "sec", core.now(), core.now()))
        self.c.execute(
            "INSERT OR REPLACE INTO message_deliveries(session,message_n,handle,status,motiv,reia_dupa,ts,actualizat) "
            "VALUES(?,?,?,'esuat','cota','2099-01-01T00:00:00+00:00',?,?)",
            (self.sid, n_fut, "sec", core.now(), core.now()))
        self.c.commit()

        # avertizarea pentru cotă viitoare nu promite livrare la repornire
        r = acp.post_in_canal(self.c, self.sid, "owner", "mai merge?")
        self.assertIn("fără cotă", r["avertisment_secretar"])
        self.assertIn("2099-01-01T00:00:00+00:00", r["avertisment_secretar"])
        self.assertNotIn("la repornire", r["avertisment_secretar"])

        sup = acp.Supervisor.__new__(acp.Supervisor)
        sup.sid, sup.handle, sup.db = self.sid, "sec", lambda: self.c
        self.assertEqual(sup._reia_cota_expirata(), 1)
        st_exp = self.c.execute("SELECT status FROM message_deliveries WHERE session=? AND message_n=? AND handle='sec'",
                                (self.sid, n_exp)).fetchone()[0]
        st_fut = self.c.execute("SELECT status FROM message_deliveries WHERE session=? AND message_n=? AND handle='sec'",
                                (self.sid, n_fut)).fetchone()[0]
        self.assertEqual((st_exp, st_fut), ("in_asteptare", "esuat"))

    def test_m4_alt_model_real_verdict_legat_si_mesaj_catre_autor(self):
        for h, model in (("c1", "claude-opus"), ("c2", "claude-sonnet"), ("c3", "claude-opus")):
            acp.start_agent(self.c, self.sid, "owner", h, preset="custom",
                            comanda=[sys.executable], model=model, spawn=False)
            self.c.execute("UPDATE acp_agents SET status='activ', pid=? WHERE session=? AND handle=?",
                           (os.getpid(), self.sid, h))
        self.c.execute("UPDATE acp_agents SET status='oprit', pid=NULL WHERE session=? AND handle='c3'", (self.sid,))
        self.c.commit()

        self.assertEqual(acp.get_agent(self.c, self.sid, "c1")["model"], "claude-opus")
        self.assertEqual(ver.alege_recenzor(self.c, self.sid, "c1"), "c2")

        core.add_task(self.c, self.sid, "c1", "T1", "Verificare")
        ver.marcheaza(self.c, self.sid, "owner", "T1", "export", "test")
        ver.preda_spre_verificare(self.c, self.sid, "c1", "T1", ["a.txt"], "true")
        ver.trimite(self.c, self.sid, "c1", "T1", "c2")

        # un al treilea agent nu poate da verdict în locul lui c2
        with self.assertRaises(core.CanalError):
            ver.verdict(self.c, self.sid, "c3", "T1", "ok", "eu zic că e ok")
        # de_corectat postează mesaj către autor (cu doar={autor})
        ver.verdict(self.c, self.sid, "c2", "T1", "de_corectat", "lipsește testul")
        ultim = core.messages(self.c, self.sid)[-1]
        self.assertEqual(ultim["catre"], "c1")
        self.assertIn("de_corectat", ultim["text"])

    def test_m5_dovada_stare_idempotenta_autorizare_si_fara_suprascriere(self):
        path = os.path.join(self.proiect, "a.txt")
        with open(path, "w") as f:
            f.write("ok")
        for h in ("autor", "recenzor", "intrus"):
            core.join(self.c, self.sid, h)
        core.add_task(self.c, self.sid, "autor", "T1", "Dovada")
        ver.marcheaza(self.c, self.sid, "owner", "T1", "a.txt", "test")
        # înainte de predare nu rulează
        with self.assertRaises(core.CanalError):
            ver.ruleaza_dovada(self.c, self.sid, "T1", de="autor")
        ver.preda_spre_verificare(self.c, self.sid, "autor", "T1", ["a.txt"], "test -f a.txt")
        ver.trimite(self.c, self.sid, "autor", "T1", "recenzor")
        with self.assertRaises(core.CanalError):
            ver.ruleaza_dovada(self.c, self.sid, "T1", de="intrus")
        r1 = ver.ruleaza_dovada(self.c, self.sid, "T1", de="autor")
        self.assertEqual(r1["stare"], "confirmat")
        # rerulare fără schimbări → reutilizat
        r2 = ver.ruleaza_dovada(self.c, self.sid, "T1", de="recenzor")
        self.assertTrue(r2.get("reutilizat"))
        self.assertEqual(r2["run_pk"], r1["run_pk"])
        # un agent ACP fără drept deplin (chiar dacă se schimbă commit-ul) nu suprascrie «confirmat» cu «neverificabil»
        acp.start_agent(self.c, self.sid, "owner", "autor", preset="custom",
                        comanda=[sys.executable], mod_permisiune="intreaba", spawn=False)
        with mock.patch.object(ver, "_commit", return_value="commit-nou"):
            with self.assertRaises(core.CanalError):
                ver.ruleaza_dovada(self.c, self.sid, "T1", de="recenzor")
        self.assertEqual(ver.stampila(self.c, self.sid, "T1"), "confirmat")
        # după verdict, starea nu mai e de_verificat → refuză dovada
        ver.verdict(self.c, self.sid, "recenzor", "T1", "ok", "bun")
        with self.assertRaises(core.CanalError):
            ver.ruleaza_dovada(self.c, self.sid, "T1", de="owner")

    def test_m6_ancora_comanda_blocata_pentru_agenti_si_mediu_curatat(self):
        core.join(self.c, self.sid, "bot")
        with self.assertRaises(core.CanalError):
            nxt.add_memory(self.c, "decizie", "Atac", "txt", author="bot",
                           source_session=self.sid, ancora="comanda:echo pwned")
        with self.assertRaises(core.CanalError):
            mcp.tool_memorie(self.c, {
                "actiune": "adauga", "sesiune": self.sid, "handle": "bot",
                "titlu": "Atac", "text": "txt", "ancora": "COMANDA:touch /tmp/x",
            })
        os.environ["CANAL_DB"] = "/fake/live.db"
        m1 = nxt.add_memory(self.c, "decizie", "Check env", "txt", author="owner",
                            source_session=self.sid,
                            ancora="comanda:python3 -c \"import os,sys; sys.exit(0 if 'CANAL_DB' not in os.environ and 'CANAL_DATA' not in os.environ else 1)\"")
        m2 = nxt.add_memory(self.c, "decizie", "Neselectat", "txt", author="owner",
                            source_session=self.sid, ancora="comanda:false")
        res = nxt.verifica_ancore(self.c, self.sid, rulaza_comenzi=True, comanda_ids=[m1["id"]])
        self.assertEqual(res["de_reverificat"], [])
        self.assertEqual(res["necesita_rulare"], [m2["id"]])


class TestReparatiiMediiSiMici(BaseReviewFix):
    def test_m7_dirijat_si_preview_aliniate(self):
        for h, tr in (("vera", "dirijat"), ("bob", "dirijat"), ("ch", "chemat")):
            acp.start_agent(self.c, self.sid, "owner", h, preset="custom",
                            comanda=[sys.executable], spawn=False, trezire=tr)
            self.c.execute("UPDATE acp_agents SET status='activ', pid=? WHERE session=? AND handle=?",
                           (os.getpid(), self.sid, h))
        self.c.commit()
        rand = {"de": "owner", "catre": "vera", "tip": "info", "text": "salut vera", "privat": 0, "raspuns_la": None}
        self.assertIsNone(acp.motiv_trezire(self.c, self.sid, "bob", rand))
        prev = acp.previzualizare_livrare(self.c, self.sid, "vera", "salut vera", de="owner")
        self.assertFalse(next(x for x in prev if x["handle"] == "bob")["acum"])
        # doar filtrat în preview
        prev_doar = acp.previzualizare_livrare(self.c, self.sid, "toți", "salut", de="owner", doar=["vera"])
        self.assertTrue(next(x for x in prev_doar if x["handle"] == "vera")["acum"])
        self.assertFalse(next(x for x in prev_doar if x["handle"] == "bob")["acum"])
        # raspuns_la trezește agentul pe chemat și apare în preview
        msg_ch = core.post(self.c, self.sid, "ch", "raport")["n"]
        prev_r = acp.previzualizare_livrare(self.c, self.sid, "toți", "mulțumesc", de="owner", raspuns_la=msg_ch)
        self.assertTrue(next(x for x in prev_r if x["handle"] == "ch")["acum"])

    def test_m8_preda_idempotent_si_blocaj_nu_trezeste_echipa(self):
        acp.start_agent(self.c, self.sid, "owner", "autor", preset="claude",
                        comanda=[sys.executable], spawn=False, trezire="chemat")
        acp.start_agent(self.c, self.sid, "owner", "coleg", preset="claude",
                        comanda=[sys.executable], spawn=False, trezire="chemat")
        core.add_task(self.c, self.sid, "autor", "T1", "Task")
        ver.marcheaza(self.c, self.sid, "owner", "T1", "x", "y")
        r1 = ver.preda_spre_verificare(self.c, self.sid, "autor", "T1", ["a.py"], "true")
        r2 = ver.preda_spre_verificare(self.c, self.sid, "autor", "T1", ["a.py"], "true")
        self.assertFalse(r1["duplicat"])
        self.assertTrue(r2["duplicat"])
        self.assertIsNone(ver.trimite_automat(self.c, self.sid, "T1"))
        livrari = self.c.execute(
            "SELECT COUNT(*) FROM message_deliveries WHERE session=? AND message_n=(SELECT MAX(n) FROM messages WHERE session=?)",
            (self.sid, self.sid)).fetchone()[0]
        self.assertEqual(livrari, 0)

    def test_m9_intrebari_oarbe_validari_si_anunt_dezvaluire(self):
        core.join(self.c, self.sid, "a")
        core.join(self.c, self.sid, "b")
        core.join(self.c, self.sid, "intrus")
        q = ib.intrebare_oarba(self.c, self.sid, "owner", "Întrebare?", termen_min=10)
        iid = q["id"]
        with self.assertRaises(core.CanalError):
            ib.raspunde(self.c, self.sid, iid, "a", "   ")
        # participant adăugat ulterior nu intră în snapshot
        core.join(self.c, self.sid, "tarziu")
        with self.assertRaises(core.CanalError):
            ib.raspunde(self.c, self.sid, iid, "tarziu", "târziu")
        ib.raspunde(self.c, self.sid, iid, "a", "răspuns a")
        # cât timp e deschisă, «lipsesc» nu divulgă cine a răspuns
        st = ib.stare(self.c, self.sid, iid)
        self.assertEqual(st["stare"], "deschisa")
        self.assertIn("a", st["lipsesc"])
        self.assertEqual(st["nr_raspunsuri"], 1)
        ib.raspunde(self.c, self.sid, iid, "b", "răspuns b")
        ib.raspunde(self.c, self.sid, iid, "intrus", "răspuns intrus")
        # dezvăluirea a postat mesaj în chat
        self.assertTrue(any(f"Întrebarea oarbă #{iid} a fost dezvăluită" in m["text"]
                            for m in core.messages(self.c, self.sid)))

    def test_m11_post_acp_agenti_secretar_cere_owner(self):
        core.join(self.c, self.sid, "helper")
        with self.assertRaises(core.CanalError):
            api.handle(self.c, "POST", f"/api/v1/sesiuni/{self.sid}/acp/agenti", {},
                       {"de": "helper", "pe": "sec", "preset": "custom",
                        "comanda": [sys.executable], "secretar": True})

    def test_m12_m13_trash_doc_si_nivel_local(self):
        core.save_doc(self.c, self.sid, "note.md", "salut")
        core.delete_doc(self.c, self.sid, "owner", "note.md")
        self.assertEqual(core.list_docs(self.sid), [])
        cos = os.path.join(core.docs_dir(self.sid), ".sters")
        self.assertTrue(os.path.isdir(cos))
        self.assertTrue(any(f.endswith("note.md") for f in os.listdir(cos)))
        # nivel="citire" refuză creeaza_sarcina / trimite_agentului
        core.join(self.c, self.sid, "loc")
        core.join(self.c, self.sid, "dev")
        r = local_tools.executa(self.c, self.sid, "loc", "creeaza_sarcina", {"titlu": "x"}, lambda *_: True, nivel="citire")
        self.assertIn("Nu am voie", r)
        r2 = local_tools.executa(self.c, self.sid, "loc", "trimite_agentului",
                                 {"agent": "dev", "mesaj": "x"}, lambda *_: True, nivel="memorie", delegabili=[])
        self.assertIn("Nu am voie", r2)

    def test_mici_validari_dezarhivare_bilant_si_imagini(self):
        with self.assertRaises(core.CanalError):
            acp.canonical_preset(123)
        with self.assertRaises(core.CanalError):
            acp.preset_command("custom", {"a": 1})
        acp.start_agent(self.c, self.sid, "owner", "bot", preset="custom",
                        comanda=[sys.executable], cwd=self.proiect, spawn=False)
        with self.assertRaises(core.CanalError):
            acp.editeaza_agent(self.c, self.sid, "owner", "bot", mod_permisiune="invalid")
        acp.editeaza_agent(self.c, self.sid, "owner", "bot", cwd="")
        self.assertEqual(acp.get_agent(self.c, self.sid, "bot")["cwd"], "")
        self.assertTrue(any("Configurația lui `bot`" in m["text"] for m in core.messages(self.c, self.sid)))

        # memorie arhivată exclusă din invitație + dezarhivare reversibilă
        m = nxt.add_memory(self.c, "decizie", "Secretarhivat", "text", author="owner", source_session=self.sid)
        nxt.arhiveaza(self.c, self.sid, "owner", [m["id"]])
        self.assertNotIn("Secretarhivat", inv._stare_compacta(self.c, self.sid))
        self.assertEqual(nxt.dezarhiveaza(self.c, self.sid, "owner", [m["id"]]), {"dezarhivate": 1})
        self.assertIn("Secretarhivat", inv._stare_compacta(self.c, self.sid))

        # _moment suportă spațiu între dată și oră
        self.assertIsNotNone(rute._moment("2026-12-30 09:00:00+02:00"))
        with self.assertRaises(core.CanalError):
            rute._moment(123)

        # bilanț separă erorile de unelte și livrările eșuate
        b = bilant_mod.bilant(self.c, self.sid)
        self.assertIn("erori_unelte", b)
        self.assertIn("livrari_esuate", b)

        # imagini: ids_din recunoaște sintaxa markdown; imagine_proiect caută și în docs_dir
        self.assertEqual(atas.ids_din(["[[atasament:2:a.png]] și ![b](atasament:7)"]), [2, 7])
        doc_img = os.path.join(core.docs_dir(self.sid), "img", "schema.png")
        os.makedirs(os.path.dirname(doc_img), exist_ok=True)
        with open(doc_img, "wb") as f:
            f.write(PNG)
        self.assertEqual(atas.imagine_proiect(self.c, self.sid, "img/schema.png")["mime"], "image/png")


if __name__ == "__main__":
    unittest.main()
