"""Acces la distanță prin Tailscale: poarta după cont, comenzile Tailscale/systemd (cu procese false),
servirea interfeței web din portal."""
import http.client
import json
import os
import sys
import tempfile
import threading
import unittest
from http.server import ThreadingHTTPServer
from unittest import mock

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "lib"))

import canal_core as core  # noqa: E402
import canal_distanta as dist  # noqa: E402
import canal_server as srv  # noqa: E402

HOST = "calc.exemplu.ts.net"
CONT = "owner-test@exemplu.test"


def status_json(stare="Running", host=HOST + ".", cont=CONT, https=True):
    d = {"BackendState": stare, "Self": {"DNSName": host, "UserID": 7}, "User": {"7": {"LoginName": cont}}}
    if https:
        d["CertDomains"] = [host.rstrip(".")]
    return json.dumps(d)


class Fals:
    """Înlocuiește dist._rula: ține minte comenzile și răspunde după prefix."""
    def __init__(self, raspunsuri=None):
        self.apeluri = []
        self.raspunsuri = raspunsuri or {}

    def __call__(self, argv, timeout=20):
        self.apeluri.append(list(argv))
        cheie = " ".join(argv[1:])
        for prefix, r in self.raspunsuri.items():
            if cheie.startswith(prefix):
                return r
        return 0, "", ""


class Baza(unittest.TestCase):
    def setUp(self):
        self.td = tempfile.TemporaryDirectory()
        self.addCleanup(self.td.cleanup)
        self.vechi = core.DATA
        core.DATA = self.td.name
        self.addCleanup(setattr, core, "DATA", self.vechi)
        self.xdg = os.path.join(self.td.name, "xdg")
        p = mock.patch.dict(os.environ, {"XDG_CONFIG_HOME": self.xdg})
        p.start()
        self.addCleanup(p.stop)

    def cu(self, raspunsuri=None):
        f = Fals(raspunsuri)
        p = mock.patch.object(dist, "_rula", f)
        p.start()
        self.addCleanup(p.stop)
        return f


class Poarta(Baza):
    def activ(self, **extra):
        return {"activ": True, "cont": CONT, "host": HOST, "port_https": 443, **extra}

    def test_accepta_contul_owner_prin_loopback(self):
        self.assertTrue(dist.permis(HOST, "127.0.0.1", CONT, cfg=self.activ()))
        self.assertTrue(dist.permis(HOST + ":443", "::1", CONT.upper(), cfg=self.activ()))

    def test_refuza_cand_accesul_e_oprit_sau_lipseste_configul(self):
        self.assertFalse(dist.permis(HOST, "127.0.0.1", CONT, cfg={}))
        self.assertFalse(dist.permis(HOST, "127.0.0.1", CONT, cfg=self.activ(activ=False)))

    def test_refuza_alt_cont_sau_fara_antet(self):
        self.assertFalse(dist.permis(HOST, "127.0.0.1", "altcineva@exemplu.test", cfg=self.activ()))
        self.assertFalse(dist.permis(HOST, "127.0.0.1", None, cfg=self.activ()))
        self.assertFalse(dist.permis(HOST, "127.0.0.1", "", cfg=self.activ()))

    def test_refuza_cererea_care_nu_vine_de_pe_loopback(self):
        self.assertFalse(dist.permis(HOST, "100.64.0.9", CONT, cfg=self.activ()))
        self.assertFalse(dist.permis(HOST, "192.168.1.5", CONT, cfg=self.activ()))

    def test_refuza_alt_host_si_alt_origin(self):
        self.assertFalse(dist.permis("rau.exemplu.ts.net", "127.0.0.1", CONT, cfg=self.activ()))
        self.assertFalse(dist.permis(HOST, "127.0.0.1", CONT, origin="https://rau.exemplu.com", cfg=self.activ()))
        self.assertTrue(dist.permis(HOST, "127.0.0.1", CONT, origin="https://" + HOST, cfg=self.activ()))

    def test_host_local_cu_antetul_corect_trece(self):
        # dacă serve păstrează Host-ul local, antetul de identitate decide
        self.assertTrue(dist.permis("127.0.0.1:8766", "127.0.0.1", CONT, cfg=self.activ()))


class Tailscale(Baza):
    def test_identitate_citeste_gazda_si_contul(self):
        self.cu({"status --json": (0, status_json(), "")})
        self.assertEqual(dist.identitate(), {"host": HOST, "cont": CONT, "stare": "Running", "https_activ": True})

    def test_identitate_mesaje_clare(self):
        self.cu({"status": (127, "", "negăsit")})
        with self.assertRaisesRegex(dist.DistantaEroare, "nu e instalat"):
            dist.identitate()
        self.cu({"status --json": (0, status_json(stare="Stopped"), "")})
        with self.assertRaisesRegex(dist.DistantaEroare, "nu e conectat"):
            dist.identitate()

    def test_porneste_publica_doar_portalul_si_fixeaza_contul(self):
        f = self.cu({"status --json": (0, status_json(), ""), "serve status": (0, "{}", ""),
                     "version": (0, "1.0", "")})
        st = dist.porneste_distanta()
        self.assertIn(["tailscale", "serve", "--bg", "--https=443", "http://127.0.0.1:8766"],
                      [[os.path.basename(a[0])] + a[1:] for a in f.apeluri])
        self.assertTrue(st["activ"])
        self.assertEqual(st["url"], "https://" + HOST)
        self.assertEqual(st["cont"], CONT)
        self.assertEqual(dist.citeste_config()["cont"], CONT)

    def test_nu_atinge_o_intrare_straina_pe_acelasi_port(self):
        serve = json.dumps({"Web": {f"{HOST}:443": {"Handlers": {"/": {"Proxy": "http://127.0.0.1:3000"}}}}})
        f = self.cu({"status --json": (0, status_json(), ""), "serve status": (0, serve, "")})
        with self.assertRaisesRegex(dist.DistantaEroare, "deja folosit"):
            dist.porneste_distanta()
        self.assertFalse(any("--bg" in a for a in f.apeluri))
        self.assertFalse(dist.citeste_config().get("activ"))

    def test_serve_refuzat_da_indicatia_pentru_operator(self):
        self.cu({"status --json": (0, status_json(), ""), "serve status": (0, "{}", ""),
                 "serve --bg": (1, "", "Access denied: serve config denied")})
        with self.assertRaisesRegex(dist.DistantaEroare, "set --operator"):
            dist.porneste_distanta()
        self.assertFalse(dist.citeste_config().get("activ"))

    def test_opreste_inchide_poarta_chiar_daca_serve_off_esueaza(self):
        dist._scrie_config({"activ": True, "cont": CONT, "host": HOST, "port_https": 443})
        serve = json.dumps({"Web": {f"{HOST}:443": {"Handlers": {"/": {"Proxy": "http://127.0.0.1:8766"}}}}})
        f = self.cu({"serve status": (0, serve, ""), "serve --https=443 off": (1, "", "boom"), "version": (0, "", "")})
        st = dist.opreste_distanta()
        self.assertFalse(st["activ"])
        self.assertIn("avertisment", st)
        self.assertFalse(dist.permis(HOST, "127.0.0.1", CONT))
        self.assertTrue(any(a[1:4] == ["serve", "--https=443", "off"] for a in f.apeluri))

    def test_opreste_nu_scoate_intrarea_altcuiva(self):
        dist._scrie_config({"activ": True, "cont": CONT, "host": HOST, "port_https": 443})
        serve = json.dumps({"Web": {f"{HOST}:443": {"Handlers": {"/": {"Proxy": "http://127.0.0.1:3000"}}}}})
        f = self.cu({"serve status": (0, serve, ""), "version": (0, "", "")})
        dist.opreste_distanta()
        self.assertFalse(any("off" in a for a in f.apeluri))


class Boot(Baza):
    def test_unitatea_citeaza_caile_si_pastreaza_datele(self):
        t = dist.text_unitate()
        self.assertIn("ExecStart=", t)
        self.assertIn("canal_server.py", t)
        self.assertIn("--port 8766", t)
        self.assertIn(f'Environment="CANAL_DATA={core.DATA}"', t)
        self.assertIn("Restart=on-failure", t)
        self.assertIn("WantedBy=default.target", t)

    def test_q_scapa_spatii_ghilimele_si_procent(self):
        self.assertEqual(dist._q('a "b" 100%'), '"a \\"b\\" 100%%"')

    def test_activeaza_scrie_unitatea_si_o_activeaza_fara_sa_porneasca_nimic(self):
        f = self.cu({"--user is-enabled": (0, "enabled\n", ""), "loginctl": (0, "Linger=no\n", ""),
                     "version": (0, "", "")})
        st = dist.boot(True)
        self.assertTrue(os.path.isfile(os.path.join(self.xdg, "systemd", "user", dist.NUME_SERVICIU)))
        cmds = [" ".join(a[1:]) for a in f.apeluri]
        self.assertIn("--user daemon-reload", cmds)
        self.assertIn("--user enable " + dist.NUME_SERVICIU, cmds)
        self.assertFalse(any(" start" in c or "--now" in c for c in cmds))
        self.assertTrue(st["portal_permanent"])
        self.assertIn("enable-linger", st["comanda_linger"])  # fără linger nu pornește fără login

    def test_dezactiveaza_sterge_unitatea(self):
        self.cu({"--user is-enabled": (0, "enabled\n", ""), "loginctl": (0, "Linger=yes\n", ""), "version": (0, "", "")})
        dist.boot(True)
        f = self.cu({"--user is-enabled": (1, "disabled\n", ""), "version": (0, "", "")})
        st = dist.boot(False)
        self.assertFalse(os.path.exists(os.path.join(self.xdg, "systemd", "user", dist.NUME_SERVICIU)))
        self.assertIn("disable", [a[2] for a in f.apeluri if len(a) > 2])
        self.assertFalse(st["portal_permanent"])

    def test_eroare_systemd_ajunge_la_om(self):
        self.cu({"--user enable": (1, "", "Failed to connect to bus")})
        with self.assertRaisesRegex(dist.DistantaEroare, "Failed to connect"):
            dist.boot(True)
        self.assertFalse(os.path.exists(os.path.join(self.xdg, "systemd", "user", dist.NUME_SERVICIU)))


class ServerHttp(Baza):
    """Poarta și interfața web prin serverul real, cu antete false de la `tailscale serve`."""
    def setUp(self):
        super().setUp()
        self.web = os.path.join(self.td.name, "web")
        os.makedirs(os.path.join(self.web, "assets"))
        with open(os.path.join(self.web, "index.html"), "w", encoding="utf-8") as f:
            f.write("<!doctype html><title>AITalk</title><div id=root></div>")
        with open(os.path.join(self.web, "assets", "app-abc123.js"), "w", encoding="utf-8") as f:
            f.write("console.log(1)")
        with open(os.path.join(self.td.name, "secret.txt"), "w", encoding="utf-8") as f:
            f.write("NU-TREBUIE-CITIT")
        p = mock.patch.dict(os.environ, {"CANAL_WEB": self.web})
        p.start()
        self.addCleanup(p.stop)
        self.httpd = ThreadingHTTPServer(("127.0.0.1", 0), srv.Handler)
        self.httpd.daemon_threads = True
        self.port = self.httpd.server_address[1]
        srv.Handler.port = self.port
        threading.Thread(target=self.httpd.serve_forever, daemon=True).start()
        self.addCleanup(self.httpd.server_close)
        self.addCleanup(self.httpd.shutdown)

    def cere(self, cale, host=None, antete=None, metoda="GET", corp=None):
        c = http.client.HTTPConnection("127.0.0.1", self.port, timeout=10)
        h = {"Host": host or f"127.0.0.1:{self.port}", **(antete or {})}
        if corp is not None:
            h["Content-Type"] = "application/json"
        c.request(metoda, cale, json.dumps(corp).encode() if corp is not None else None, h)
        r = c.getresponse()
        data = r.read()
        hdr = dict(r.getheaders())
        c.close()
        return r.status, data, hdr

    def distanta(self):
        dist._scrie_config({"activ": True, "cont": CONT, "host": HOST, "port_https": 443})

    # ── interfața web ──
    def test_radacina_serveste_interfata_cu_antete_de_siguranta(self):
        st, body, h = self.cere("/")
        self.assertEqual(st, 200)
        self.assertIn(b"<div id=root>", body)
        self.assertTrue(h["Content-Type"].startswith("text/html"))
        self.assertIn("default-src 'self'", h["Content-Security-Policy"])
        self.assertEqual(h["X-Content-Type-Options"], "nosniff")
        self.assertEqual(h["Cache-Control"], "no-store")

    def test_resursele_au_tip_corect_si_cache_lung(self):
        st, body, h = self.cere("/assets/app-abc123.js")
        self.assertEqual(st, 200)
        self.assertIn("javascript", h["Content-Type"])
        self.assertIn("immutable", h["Cache-Control"])

    def test_nu_iese_din_folderul_web(self):
        for cale in ("/../secret.txt", "/assets/../../secret.txt", "/%2e%2e/secret.txt",
                     "/assets/%2e%2e/%2e%2e/secret.txt", "//etc/passwd", "/assets/%00.js"):
            st, body, _ = self.cere(cale)
            self.assertNotIn(b"NU-TREBUIE-CITIT", body, cale)
            self.assertIn(st, (400, 403, 404), cale)

    def test_fara_folder_web_ramane_mesajul_vechi(self):
        with mock.patch.dict(os.environ, {"CANAL_WEB": os.path.join(self.td.name, "nu-exista")}):
            st, body, _ = self.cere("/")
        self.assertEqual(st, 200)
        self.assertIn(b"desktop", body)

    # ── poarta de la distanță ──
    def test_de_la_distanta_fara_configurare_e_refuzat(self):
        st, _, _ = self.cere("/api/v1/sanatate", host=HOST, antete={dist.ANTET_CONT: CONT})
        self.assertEqual(st, 403)

    def test_de_la_distanta_cu_contul_corect_merge(self):
        self.distanta()
        st, body, _ = self.cere("/api/v1/sanatate", host=HOST, antete={dist.ANTET_CONT: CONT})
        self.assertEqual(st, 200, body)
        st, _, _ = self.cere("/", host=HOST, antete={dist.ANTET_CONT: CONT})
        self.assertEqual(st, 200)

    def test_de_la_distanta_alt_cont_sau_fara_antet_e_refuzat(self):
        self.distanta()
        st, _, _ = self.cere("/api/v1/sanatate", host=HOST, antete={dist.ANTET_CONT: "altcineva@exemplu.test"})
        self.assertEqual(st, 403)
        st, _, _ = self.cere("/api/v1/sanatate", host=HOST)
        self.assertEqual(st, 403)

    def test_antet_cu_alt_cont_pe_host_local_e_refuzat(self):
        self.distanta()
        st, _, _ = self.cere("/api/v1/sanatate", antete={dist.ANTET_CONT: "altcineva@exemplu.test"})
        self.assertEqual(st, 403)

    def test_accesul_local_ramane_neschimbat(self):
        st, _, _ = self.cere("/api/v1/sanatate")
        self.assertEqual(st, 200)

    def test_post_de_la_distanta_cu_origin_strain_e_refuzat(self):
        self.distanta()
        st, _, _ = self.cere("/api/v1/sesiuni", host=HOST, metoda="POST", corp={},
                             antete={dist.ANTET_CONT: CONT, "Origin": "https://rau.exemplu.com"})
        self.assertEqual(st, 403)

    def test_origin_propriu_primeste_cors_nu_e_nevoie_dar_nu_se_strica(self):
        self.distanta()
        st, _, h = self.cere("/api/v1/sanatate", host=HOST,
                             antete={dist.ANTET_CONT: CONT, "Origin": "https://" + HOST})
        self.assertEqual(st, 200)


class PrimaPornire(Baza):
    """Eroarea văzută de owner: «tailscale: nu a răspuns în 45 s». HTTPS nu era activat în rețeaua Tailscale,
    iar `tailscale serve` afișează un link de activare și așteaptă la nesfârșit."""
    def test_fara_https_in_retea_nu_rulam_serve_si_spunem_ce_trebuie_facut(self):
        f = self.cu({"status --json": (0, status_json(https=False), ""), "serve status": (0, "{}", "")})
        with self.assertRaises(dist.DistantaEroare) as cm:
            dist.porneste_distanta()
        msg = str(cm.exception)
        self.assertIn("HTTPS", msg)
        self.assertIn("admin/dns", msg)
        self.assertFalse(any("--bg" in a for a in f.apeluri), "nu pornim serve, ar aștepta la nesfârșit")
        self.assertFalse(dist.citeste_config().get("activ"))

    def test_identitate_spune_daca_https_e_activ(self):
        self.cu({"status --json": (0, status_json(), "")})
        self.assertTrue(dist.identitate()["https_activ"])
        self.cu({"status --json": (0, status_json(https=False), "")})
        self.assertFalse(dist.identitate()["https_activ"])

    def test_rula_pastreaza_ce_a_scris_comanda_inainte_de_timeout(self):
        cod, out, err = dist._rula(["sh", "-c", "echo 'Deschide https://login.exemplu.test/f/serve?node=abc'; exec sleep 5"],
                                   timeout=1)
        self.assertEqual(cod, 124)
        self.assertIn("https://login.exemplu.test/f/serve?node=abc", out + err)
        self.assertIn("nu a răspuns", err)

    def test_timeout_la_serve_arata_linkul_de_activare(self):
        self.cu({"status --json": (0, status_json(), ""), "serve status": (0, "{}", ""),
                 "serve --bg": (124, "Serve nu e activat. Deschide https://login.exemplu.test/f/serve?node=abc\n",
                                "tailscale: nu a răspuns în 45 s")})
        with self.assertRaises(dist.DistantaEroare) as cm:
            dist.porneste_distanta()
        msg = str(cm.exception)
        self.assertIn("https://login.exemplu.test/f/serve?node=abc", msg)
        self.assertIn("activeaz", msg)
        self.assertFalse(dist.citeste_config().get("activ"))


class Remedieri(Baza):
    def test_unitatea_pastreaza_path_ul_ca_agentii_sa_gaseasca_uneltele(self):
        with mock.patch.dict(os.environ, {"PATH": "/opt/exemplu/bin:/usr/bin"}):
            t = dist.text_unitate()
        self.assertIn('Environment="PATH=/opt/exemplu/bin:/usr/bin"', t)

    def test_origin_cu_alt_port_sau_fara_port_cand_portul_nu_e_443(self):
        cfg = {"activ": True, "cont": CONT, "host": HOST, "port_https": 8443}
        self.assertTrue(dist.permis(HOST, "127.0.0.1", CONT, origin=f"https://{HOST}:8443", cfg=cfg))
        self.assertFalse(dist.permis(HOST, "127.0.0.1", CONT, origin=f"https://{HOST}", cfg=cfg))

    def test_origin_se_compara_fara_deosebire_de_majuscule(self):
        cfg = {"activ": True, "cont": CONT, "host": HOST, "port_https": 443}
        self.assertTrue(dist.permis(HOST, "127.0.0.1", CONT, origin=f"https://{HOST.upper()}", cfg=cfg))

    def test_unitatea_are_limita_reporniri_fara_network_online_si_dubleaza_dolar(self):
        t = dist.text_unitate()
        self.assertIn("StartLimitIntervalSec=60", t)
        self.assertIn("StartLimitBurst=5", t)
        self.assertNotIn("network-online.target", t)
        self.assertEqual(dist._q("a$b"), '"a$$b"')

    def test_comanda_linger_nu_contine_dolar_user_literal(self):
        self.cu({"--user is-enabled": (0, "enabled\n", ""), "loginctl": (0, "Linger=no\n", ""),
                 "version": (0, "", "")})
        with mock.patch.dict(os.environ, {}, clear=False):
            os.environ.pop("USER", None)
            st = dist.boot(True)
        self.assertNotIn("$USER", st["comanda_linger"])
        self.assertTrue(dist.citeste_config()["portal_permanent"])

    def test_boot_salvat_citeste_config_fara_systemctl(self):
        dist._scrie_config({"portal_permanent": True})
        f = self.cu({})
        self.assertTrue(dist.boot_salvat())
        self.assertEqual(f.apeluri, [])


class RuteSiPornire(Baza):
    def test_ruta_cere_owner_explicit_si_traduce_erorile(self):
        import canal_api as api
        c = core.connect()
        self.addCleanup(c.close)
        self.cu({"status": (127, "", "negăsit")})
        with self.assertRaises(core.CanalError):
            api.handle(c, "POST", "/api/v1/acces-distanta", {}, {"activ": True})  # fără de:"owner"
        with self.assertRaisesRegex(core.CanalError, "nu e instalat"):
            api.handle(c, "POST", "/api/v1/acces-distanta", {}, {"de": "owner", "activ": True})

    def test_ruta_scurta_spune_doar_daca_portalul_e_permanent(self):
        import canal_api as api
        c = core.connect()
        self.addCleanup(c.close)
        self.cu({"--user is-enabled": (1, "disabled\n", ""), "version": (0, "", "")})
        self.assertEqual(api.handle(c, "GET", "/api/v1/acces-distanta", {"scurt": "1"}, {}), (200, {"portal_permanent": False}))
        # scurt=0 nu mai e tratat ca adevărat: întoarce starea completă
        cod, corp = api.handle(c, "GET", "/api/v1/acces-distanta", {"scurt": "0"}, {})
        self.assertEqual(cod, 200)
        self.assertIn("tailscale", corp)

    def test_a_doua_copie_a_portalului_iese_curat(self):
        """Unitatea de boot pornește portalul și când aplicația l-a pornit deja: nu e eroare, nu se repornește."""
        import subprocess
        httpd = ThreadingHTTPServer(("127.0.0.1", 0), srv.Handler)
        threading.Thread(target=httpd.serve_forever, daemon=True).start()
        self.addCleanup(httpd.server_close)
        self.addCleanup(httpd.shutdown)
        port = httpd.server_address[1]
        r = subprocess.run([sys.executable, os.path.join(ROOT, "lib", "canal_server.py"), "--port", str(port)],
                           env={**os.environ, "CANAL_DATA": self.td.name}, capture_output=True, text=True, timeout=30)
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertIn("rulează deja", r.stdout)


class Cli(unittest.TestCase):
    def test_comanda_exista(self):
        import subprocess
        r = subprocess.run([sys.executable, os.path.join(ROOT, "canal"), "acces-la-distanta", "--help"],
                           capture_output=True, text=True, timeout=30)
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertIn("porneste", r.stdout)


class PaginaVecheScoasa(Baza):
    """Pagina separată pentru telefon (canal mobil, :8767, fără parolă) a fost înlocuită de interfața completă prin Tailscale."""
    def test_modulul_si_comanda_nu_mai_exista(self):
        import subprocess
        self.assertFalse(os.path.exists(os.path.join(ROOT, "lib", "canal_mobil.py")))
        r = subprocess.run([sys.executable, os.path.join(ROOT, "canal"), "mobil"], capture_output=True, text=True, timeout=30)
        self.assertNotEqual(r.returncode, 0)
        self.assertIn("invalid choice", r.stderr)

    def test_ruta_veche_da_404(self):
        import canal_api as api
        c = core.connect()
        self.addCleanup(c.close)
        with self.assertRaises(Exception) as cm:
            api.handle(c, "GET", "/api/v1/mobil", {}, {})
        self.assertIn("RutaNecunoscuta", type(cm.exception).__name__)


if __name__ == "__main__":
    unittest.main()
