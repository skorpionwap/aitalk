#!/usr/bin/env python3
"""Serverul local al portalului (doar loopback): interfața web + API JSON peste aceeași bază SQLite ca CLI-ul.

  GET  /                          → interfața
  GET  /api/sessions              → sesiunile
  GET  /api/state?s=ID&c=N&b=M&r=K&t=S → mesaje (după N), evenimente tablou (după M), participanți, rezervări; așteaptă până se schimbă ceva (long-poll, ≤25s)
  GET  /api/invitatie?s=ID&handle=H&role=R → textul invitației
  POST /api/post | /api/board | /api/session | /api/join | /api/rules   (doar application/json)
  GET|POST /api/v1/…              → API-ul local complet (docs/api-local.md, lib/canal_api.py)
  GET  /api/v1/evenimente?s=ID    → SSE cu instantaneul complet la fiecare schimbare
"""
import argparse
import http.client
import json
import re
import threading
import os
import sys
import time
import urllib.parse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

HERE = os.path.dirname(os.path.abspath(__file__))
sys.dont_write_bytecode = True
sys.path.insert(0, HERE)
import canal_acp as acp  # noqa: E402
import canal_api as api  # noqa: E402
import canal_conectare as conectare  # noqa: E402
import canal_core as core  # noqa: E402
import canal_gandire as gandire  # noqa: E402
import canal_identitate as ident  # noqa: E402
import canal_invitatie as inv  # noqa: E402
import canal_distanta as distanta  # noqa: E402
import canal_terminal as terminal  # noqa: E402
import canal_next as next_mod  # noqa: E402
import canal_plan as plan_mod  # noqa: E402
import canal_rulari as rulari  # noqa: E402

MAX_BODY = 2 * 1024 * 1024 + 8192
MAX_BODY_MESAJ = 8 * 1024 * 1024
HOSTS = ("127.0.0.1", "localhost")
NOTIFY = threading.Condition()


RADACINA = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
_TIPURI_WEB = {".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8",
               ".css": "text/css; charset=utf-8", ".html": "text/html; charset=utf-8",
               ".svg": "image/svg+xml", ".json": "application/json; charset=utf-8",
               ".webmanifest": "application/manifest+json; charset=utf-8", ".png": "image/png",
               ".ico": "image/x-icon", ".woff2": "font/woff2", ".woff": "font/woff", ".txt": "text/plain; charset=utf-8",
               ".map": "application/json; charset=utf-8"}
_CSP_WEB = ("default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; "
            "img-src 'self' data: blob:; font-src 'self' data:; manifest-src 'self'; worker-src 'self'; "
            "base-uri 'none'; form-action 'none'; frame-ancestors 'none'")


def dir_web():
    """Folderul cu interfața construită (index.html + assets/): CANAL_WEB, altfel <rădăcina>/web din pachet.
    None dacă nu există: atunci `/` spune doar că portalul rulează."""
    rad = os.environ.get("CANAL_WEB") or os.path.join(RADACINA, "web")
    return rad if os.path.isfile(os.path.join(rad, "index.html")) else None


def _notify():
    with NOTIFY:
        NOTIFY.notify_all()


_DOCS_TTL = 2.0
_docs_cache = {}  # (DATA, sid) -> (moment, semnătură): listdir+stat per client la fiecare tur era risipă


def _docs_sig(sid, fresh=False):
    cheie = (core.DATA, sid)
    acum = time.monotonic()
    hit = _docs_cache.get(cheie)
    if hit and not fresh and acum - hit[0] < _DOCS_TTL:
        return hit[1]
    sig = [(d["name"], d["size"], d["mtime_ns"]) for d in core.list_docs(sid)]
    if len(_docs_cache) > 256:
        _docs_cache.clear()
    _docs_cache[cheie] = (acum, sig)
    return sig


def state(c, sid, cm, cb, cr, cv=None, dsig=None):
    # instantaneul complet din canal_api: câmpurile vechi neschimbate (extensia Chrome),
    # plus extinderile v1 (agenți ACP, permisiuni, elicitation, brainstorming, consum…)
    st = api.snapshot(c, sid, cm, cb, cr, cv, dsig)
    uc = core.consultant_ultim_contact(c, sid)
    if uc and isinstance(st, dict) and not st.get("consultant_ultim_contact"):
        st["consultant_ultim_contact"] = uc
    return st


CONSULTANT_WEB = "consilier-web"


def fara_private(st):
    """Extensia trimite mesajele unui AI de pe web: din mesaje primește doar ce e public sau îl privește pe
    consilier. Restul stării (sarcini, memorie) rămâne: extensia îl pune intenționat în prompt."""
    return {**st, "messages": [m for m in st.get("messages") or []
                               if not m.get("privat") or CONSULTANT_WEB in (m.get("de"), m.get("catre"))]}


def wait_state(c, sid, cm, cb, cr, timeout, cv=None):
    end = time.time() + timeout
    while True:
        cnt = core.counts(c, sid)
        ver = core.version(c)
        if cnt["c"] != cm or cnt["b"] != cb or cnt["r"] != cr or (cv is not None and ver != cv) or time.time() >= end:
            return state(c, sid, cm, cb, cr, cv)
        with NOTIFY:
            NOTIFY.wait(min(0.4, max(0.05, end - time.time())))


def _de_explicit(d):
    """Lipsa lui `de` nu înseamnă owner implicit (nici pe rutele legacy)."""
    de = (d or {}).get("de")
    if not de:
        raise core.CanalError("operația cere «de» explicit în corpul cererii")
    return de



def handle_legacy_post(c, sid, d, origin=""):
    """POST /api/post (UI web + extensia Chrome): același drum ca UI/MCP/CLI —
    gărzi, idempotență, livrări. Extensia nu postează ca owner."""
    if origin.startswith("chrome-extension://") and str(d.get("de") or "").strip().lower() == "owner":
        raise core.CanalError("extensia nu postează ca «owner» — folosește handle-ul consilierului")
    rl = d.get("raspuns_la")
    return acp.post_in_canal(
        c, sid, d.get("de"), d.get("text"), catre=d.get("catre") or "toți",
        tip=d.get("tip") or "info",
        raspuns_la=int(rl) if isinstance(rl, (int, float)) and not isinstance(rl, bool) and rl > 0 else None,
        idempotency_key=d.get("idempotency_key") or d.get("cheie_idempotenta"))


class Handler(BaseHTTPRequestHandler):
    server_version = "CanalAgenti/1.0"
    port = 8766
    timeout = 30

    def log_message(self, *a):
        pass

    # Origin-uri de încredere pe lângă același host, RESTRÂNSE PE RUTE (review
    # 5a1acfb9): extensia Chrome are acces doar la rutele ei de consilier;
    # aplicația Tauri (webview-ul ei nu e pe 127.0.0.1:8766) doar la API-ul v1.
    # O extensie/aplicație străină nu mai ajunge la ștergere de sesiune, reguli,
    # înghețare, decizii sau agenți ACP.
    #
    # Care extensie e «a noastră» (pct. 4): id-ul unei extensii neîmpachetate
    # variază per instalare, deci nu poate sta în cod. Ordinea:
    #   1. CANAL_CHROME_EXTENSION_ID (listă cu virgulă) — suprascriere explicită;
    #   2. prima extensie văzută pe rutele de consilier se FIXEAZĂ în
    #      data/chrome-extension-id și de atunci doar ea trece (TOFU, ca la
    #      SSH known_hosts). Schimbi extensia/profilul: ștergi fișierul sau
    #      setezi variabila. Riscul asumat: o extensie străină care vorbește
    #      prima cu un portal proaspăt, înaintea celei legitime, se fixează ea
    #      — dar ajunge doar la cele 4 rute de consilier, nu la API-ul complet,
    #      iar fixarea e vizibilă în data/ (doctorul o arată).
    ORIGINURI_TAURI = ("tauri://localhost", "http://tauri.localhost",
                       "https://tauri.localhost")
    RUTE_EXTENSIE = ("/api/sessions", "/api/state", "/api/join", "/api/post", "/api/v1/consultant/ping")
    _EXT_ID_RE = re.compile(r"^chrome-extension://([A-Za-z0-9_-]{8,64})$")
    _ext_lock = threading.Lock()
    _ext_fixata = ("", "")  # (DATA, id) cache în proces; fișierul e adevărul

    def _cale(self):
        return urllib.parse.urlsplit(getattr(self, "path", "") or "").path

    @classmethod
    def _extensie_fixata(cls, eid=None):
        """Id-ul fixat, RE-CITIT din data/ la fiecare chemare (fișierul e
        adevărul, cache-ul doar rezervă la eroare de citire); cu [eid] și
        fără fixare existentă, îl fixează atomic (primul câștigă, sub lock
        + O_EXCL între procese). Ștergerea fișierului ELIBEREAZĂ fixarea
        (următoarea extensie văzută se fixează), iar un fișier gol/whitespace
        preexistent înseamnă nefixat, nu refuz definitiv (pct. 4).
        Întoarce id-ul fixat sau '' dacă nu s-a putut citi/scrie."""
        cale = os.path.join(core.DATA, "chrome-extension-id")
        with cls._ext_lock:
            try:
                with open(cale, encoding="utf-8", errors="replace") as f:
                    fixat = f.read().strip()
            except FileNotFoundError:
                fixat = None  # șters/inexistent: fixarea e eliberată
            except OSError:
                # eroare de citire (permisiuni etc.): cache-ul, nu deschidem
                if cls._ext_fixata[0] == core.DATA and cls._ext_fixata[1]:
                    return cls._ext_fixata[1]
                if not eid:
                    return ""
                cls._ext_fixata = (core.DATA, eid)
                return eid
            if fixat:
                cls._ext_fixata = (core.DATA, fixat)
                return fixat
            # fișier absent sau gol: nefixat, cache-ul vechi nu mai contează
            cls._ext_fixata = (core.DATA, "")
            if not eid:
                return ""
            try:
                os.makedirs(core.DATA, exist_ok=True)
                if fixat is None:
                    fd = os.open(cale, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
                    try:
                        os.write(fd, (eid + "\n").encode("utf-8"))
                    finally:
                        os.close(fd)
                else:
                    # fișier gol preexistent: scriem în el sub flock, după
                    # re-citire (alt proces poate fi fixat între timp)
                    import fcntl
                    with open(cale, "r+", encoding="utf-8", errors="replace") as f:
                        fcntl.flock(f, fcntl.LOCK_EX)
                        existent = f.read().strip()
                        if existent:
                            cls._ext_fixata = (core.DATA, existent)
                            return existent
                        f.seek(0)
                        f.write(eid + "\n")
                        f.truncate()
                        f.flush()
                        os.fsync(f.fileno())
            except FileExistsError:
                # alt proces a fixat între citire și creare: câștigă el;
                # dacă fișierul lui e încă gol (scriere în zbor), re-citim o
                # dată — gol rămâne nefixat, nu refuz definitiv
                try:
                    with open(cale, encoding="utf-8", errors="replace") as f:
                        existent = f.read().strip()
                except OSError:
                    existent = ""
                cls._ext_fixata = (core.DATA, existent)
                return existent
            except OSError:
                # data/ nescriibil: fixăm măcar în proces, nu deschidem tuturor
                cls._ext_fixata = (core.DATA, eid)
                return eid
            cls._ext_fixata = (core.DATA, eid)
            return eid

    def _origin_permis(self, origin, cale):
        if origin.startswith("chrome-extension://"):
            if cale not in self.RUTE_EXTENSIE:
                return False
            m = self._EXT_ID_RE.match(origin)
            if not m:
                return False
            allow_ids = (os.environ.get("CANAL_CHROME_EXTENSION_ID") or "").strip()
            if allow_ids:
                permise = {eid.strip() for eid in allow_ids.split(",") if eid.strip()}
                return m.group(1) in permise
            return self._extensie_fixata(m.group(1)) == m.group(1)
        if origin in self.ORIGINURI_TAURI:
            return cale.startswith("/api/v1/")
        return False

    def _cors(self):
        origin = self.headers.get("Origin") or ""
        if self._origin_permis(origin, self._cale()):
            self.send_header("Access-Control-Allow-Origin", origin)
            self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
            self.send_header("Access-Control-Allow-Headers", "Content-Type")
            self.send_header("Vary", "Origin")

    def _json(self, code, obj):
        body = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self._cors()
        self.end_headers()
        try:
            self.wfile.write(body)
        except (BrokenPipeError, ConnectionResetError):
            pass  # pagina închisă cât aștepta un răspuns (terminal, stare): nu e o eroare

    def _e_local(self):
        """Cerere chiar de pe calculator. `Host: 127.0.0.1` singur nu dovedește nimic: `tailscale serve` păstrează
        Host-ul trimis de client și nu pune antet de cont pentru dispozitive etichetate sau Funnel — dar un proxy
        pune mereu antetele lui de redirecționare."""
        if any(k.lower().startswith(("x-forwarded-", "tailscale-")) for k in self.headers.keys()):
            return False
        return (self.headers.get("Host") or "").split(":")[0].strip("[]") in HOSTS

    def _trusted(self):
        # Decizie explicită a owner-ului («fără parole»): server personal pe 127.0.0.1
        # fără token/parolă locală. Protecția: loopback + Host allowlist + Origin
        # restrâns pe rute (vezi _origin_permis) + Content-Type application/json la
        # POST + declarația explicită de:"owner" pe rutele sensibile. Rămâne încredere
        # locală: un proces local (inclusiv un agent cu shell, același utilizator)
        # poate apela API-ul fără Origin — politicile sunt coordonare, nu sandbox.
        host_brut = self.headers.get("Host") or ""
        login = self.headers.get(distanta.ANTET_CONT)
        if not self._e_local():
            # de la distanță, prin `tailscale serve`: doar contul owner-ului (vezi canal_distanta.permis)
            return distanta.permis(host_brut, self.client_address[0], login, self.headers.get("Origin"))
        origin = self.headers.get("Origin")
        return (origin is None
                or origin == "http://" + (self.headers.get("Host") or "")
                or self._origin_permis(origin, self._cale()))

    def _segmente(self):
        """Ruta exact cum o vede `canal_api`: fără segmente goale, fiecare decodat o singură dată.
        O pază pe textul brut s-ar ocoli cu `%74erminale` sau `//`."""
        return [urllib.parse.unquote(x) for x in self._cale().split("/") if x]

    def _terminal_oprit(self):
        """Terminalul rulează orice comandă: de la distanță merge doar dacă owner-ul l-a deschis din Setări."""
        seg = self._segmente()
        # doar terminalele owner-ului: …/sesiuni/{s}/terminale; cele ale agentului rămân vizibile
        if not (seg[:3] == ["api", "v1", "sesiuni"] and seg[4:5] == ["terminale"]):
            return False
        if self._e_local():
            return False
        return not distanta.citeste_config().get("terminal")

    def do_OPTIONS(self):
        if not self._trusted():
            return self._json(403, {"error": "origin refuzat"})
        self.send_response(204)
        self._cors()
        self.end_headers()


    def _sse(self, c, sid, q):
        """Flux SSE: instantaneul complet la conectare și la fiecare schimbare."""
        def _int_q(cheie, implicit):
            try:
                return int(q[cheie]) if q.get(cheie) not in (None, "") else implicit
            except (TypeError, ValueError):
                raise core.CanalError(f"parametrul «{cheie}» trebuie să fie număr întreg")
        cm, cb, cr, cv = _int_q("c", 0), _int_q("b", 0), _int_q("r", -1), _int_q("v", None)
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Accel-Buffering", "no")
        self._cors()
        self.end_headers()
        ping_at = time.time() + 15.0
        try:
            dsig = _docs_sig(sid, fresh=True)
            while True:
                now_t = time.time()
                core.get_session(c, sid)  # sesiunea ștearsă între ture: eroare curată, nu al doilea răspuns HTTP
                cnt = core.counts(c, sid)
                ver = core.version(c)
                cur_dsig = _docs_sig(sid)
                dirty = (cv is None or cnt["c"] != cm or cnt["b"] != cb
                         or cnt["r"] != cr or ver != cv or cur_dsig != dsig)
                if dirty:
                    st_obj = state(c, sid, cm, cb, cr, cv, dsig)
                    if st_obj["changed"] or cv is None:
                        payload = json.dumps(st_obj, ensure_ascii=False).encode("utf-8")
                        self.wfile.write(b"event: state\ndata: " + payload + b"\n\n")
                        self.wfile.flush()
                        cm = st_obj["counts"]["c"]
                        cb = st_obj["counts"]["b"]
                        cr = st_obj["counts"]["r"]
                        cv = st_obj["version"]
                        dsig = st_obj["docs_sig"]
                        _docs_cache[(core.DATA, sid)] = (time.monotonic(), dsig)  # cache-ul rămâne în pas cu fluxul
                        ping_at = now_t + 15.0
                if now_t >= ping_at:
                    self.wfile.write(b": ping\n\n")
                    self.wfile.flush()
                    ping_at = now_t + 15.0
                with NOTIFY:
                    NOTIFY.wait(0.35)
        except (BrokenPipeError, ConnectionResetError, OSError):
            pass
        except Exception as e:  # noqa: BLE001 — antetele sunt deja trimise: nu mai putem răspunde cu HTTP
            if not isinstance(e, core.CanalError):
                print(f"SSE: eroare internă: {type(e).__name__}: {e}", file=sys.stderr, flush=True)
            msg = str(e) if isinstance(e, core.CanalError) else "eroare internă"
            try:
                self.wfile.write(b"event: error\ndata: " + json.dumps({"error": msg}, ensure_ascii=False).encode("utf-8")
                                 + b"\n\n")
                self.wfile.flush()
            except OSError:
                pass
            self.close_connection = True

    def _web(self, cale):
        """Interfața (aceeași aplicație React ca în Tauri), servită ca pagină web. Fișiere doar din dir_web()."""
        rad = dir_web()
        if not rad:
            return False
        rel = urllib.parse.unquote(cale)
        if "\0" in rel or "\\" in rel:
            self._json(400, {"error": "cale nevalidă"})
            return True
        rel = rel.lstrip("/") or "index.html"
        rad_real = os.path.realpath(rad)
        full = os.path.realpath(os.path.join(rad_real, rel))
        if not (full == rad_real or full.startswith(rad_real + os.sep)) or not os.path.isfile(full):
            self._json(404, {"error": "negăsit"})
            return True
        try:
            with open(full, "rb") as f:
                body = f.read()
        except OSError:
            self._json(404, {"error": "negăsit"})
            return True
        ext = os.path.splitext(full)[1].lower()
        self.send_response(200)
        self.send_header("Content-Type", _TIPURI_WEB.get(ext, "application/octet-stream"))
        self.send_header("Content-Length", str(len(body)))
        relativ = os.path.relpath(full, rad_real).replace(os.sep, "/")
        self.send_header("Cache-Control", "public, max-age=31536000, immutable" if relativ.startswith("assets/")
                         else "no-store")
        self.send_header("Content-Security-Policy", _CSP_WEB)
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("X-Frame-Options", "DENY")
        self.end_headers()
        self.wfile.write(body)
        return True

    def do_GET(self):
        if not self._trusted():
            return self._json(403, {"error": "doar de pe acest calculator"})
        if self._terminal_oprit():
            return self._json(403, {"error": "terminalul e închis de la distanță (se deschide din Setări, pe calculator)"})
        u = urllib.parse.urlsplit(self.path)
        if not u.path.startswith("/api/") and self._web(u.path):
            return
        q = {k: v[0] for k, v in urllib.parse.parse_qs(u.query).items()}
        try:
            c = core.connect()
            try:
                if u.path in ("/", "/index.html"):
                    # panoul web a fost scos (decizia owner-ului): interfața e aplicația desktop
                    body = "AITalk rulează. Interfața este aplicația desktop.\n".encode("utf-8")
                    self.send_response(200)
                    self.send_header("Content-Type", "text/plain; charset=utf-8")
                    self.send_header("Content-Length", str(len(body)))
                    self.send_header("Cache-Control", "no-store")
                    self.end_headers()
                    return self.wfile.write(body)
                if u.path == "/api/sessions":
                    return self._json(200, core.list_sessions(c))
                if u.path == "/api/state":
                    sid = core.resolve_session(c, q.get("s"))
                    t = min(25.0, max(0.0, float(q.get("t", "25"))))
                    cv = int(q["v"]) if "v" in q and q["v"] != "" else None
                    st = wait_state(c, sid, int(q.get("c", 0)), int(q.get("b", 0)), int(q.get("r", -1)), t, cv)
                    if (self.headers.get("Origin") or "").startswith("chrome-extension://"):
                        st = fara_private(st)
                    return self._json(200, st)
                if u.path in ("/api/events", "/api/v1/evenimente"):
                    sid = core.resolve_session(c, q.get("s"))
                    return self._sse(c, sid, q)
                if u.path.startswith("/api/v1/"):
                    try:
                        cod, obiect = api.handle(c, "GET", u.path, q, {},
                                                 port=self.port)
                    except api._RutaNecunoscuta:
                        return self._json(404, {"error": "necunoscut"})
                    if (cod == 200 and isinstance(obiect, dict)
                            and u.path.endswith("/stare") and not obiect.get("consultant_ultim_contact")):
                        sid_st = (obiect.get("session") or {}).get("id")
                        uc = core.consultant_ultim_contact(c, sid_st)
                        if uc:
                            obiect["consultant_ultim_contact"] = uc
                    return self._json(cod, obiect)
                if u.path == "/api/docs":
                    return self._json(200, core.list_docs(core.resolve_session(c, q.get("s"))))
                if u.path == "/api/doc":
                    return self._json(200, {"text": core.read_doc(core.resolve_session(c, q.get("s")), q.get("name"))})
                if u.path == "/api/plans":
                    return self._json(200, plan_mod.list_plans(c, core.resolve_session(c, q.get("s"))))
                if u.path == "/api/plan":
                    return self._json(200, plan_mod.get_plan(c, core.resolve_session(c, q.get("s")), q.get("doc"), q.get("v")))
                if u.path == "/api/next":
                    nsid = core.resolve_session(c, q.get("s"))
                    return self._json(200, {
                        "memory": next_mod.list_memory(c, sid=nsid),
                        "project_dir": next_mod.session_project_dir(c, nsid),
                        "projects": next_mod.list_known_projects(c),
                        "approvals": next_mod.list_approvals(c, nsid),
                        "dod": next_mod.definition_of_done(c, nsid),
                    })
                if u.path == "/api/browse":
                    if q.get("de") != "owner":
                        raise core.CanalError("răsfoirea folderelor cere declarația explicită de=owner")
                    return self._json(200, api.browse_folders(q.get("path")))
                if u.path == "/api/settings":
                    ssid = core.resolve_session(c, q.get("s")) if q.get("s") else None
                    sroot = next_mod.session_project_dir(c, ssid) if ssid else core.ROOT
                    return self._json(200, {
                        "playbooks": next_mod.TEAM_PLAYBOOKS,
                        "role_presets": next_mod.ROLE_PRESETS,
                        "skills": next_mod.list_skills(core.ROOT),
                        "integrations": next_mod.client_integrations_status(sroot),
                        "extension_path": os.path.join(core.ROOT, "extensions", "canal-consilier-chrome"),
                    })
                if u.path == "/api/rules":
                    s = core.get_session(c, core.resolve_session(c, q.get("s")))
                    return self._json(200, {"rules": s["rules"]})
                if u.path == "/api/invitatie":
                    sid = core.resolve_session(c, q.get("s"))
                    return self._json(200, {"text": inv.build(
                        c, sid, q.get("handle") or None, q.get("role") or None,
                        f"http://127.0.0.1:{self.port}/",
                        cu_stare=(q.get("cu_stare", "1") != "0"),
                        preia_de=q.get("preia_de") or None,
                        completa=q.get("completa") == "1",
                    )})
                return self._json(404, {"error": "necunoscut"})
            finally:
                c.close()  # fără conexiuni scăpate (T1)
        except (core.CanalError, ValueError) as e:
            return self._json(400, {"error": str(e), **({"cod": e.cod} if getattr(e, "cod", None) else {})})
        except Exception as e:  # noqa: BLE001
            print(f"GET {self._cale()}: eroare internă: {type(e).__name__}: {e}", file=sys.stderr, flush=True)
            return self._json(500, {"error": "eroare internă a serverului"})

    def do_POST(self):
        if not self._trusted():
            return self._json(403, {"error": "origin refuzat"})
        if self._terminal_oprit():
            return self._json(403, {"error": "terminalul e închis de la distanță (se deschide din Setări, pe calculator)"})
        if (self.headers.get("Content-Type") or "").split(";")[0].strip() != "application/json":
            return self._json(415, {"error": "application/json"})
        try:
            raw_len = self.headers.get("Content-Length")
            if raw_len is None:
                return self._json(411, {"error": "lipsește Content-Length"})
            n = int(raw_len)
            if n <= 0:
                return self._json(400, {"error": "corp gol"})
            # un mesaj poate duce 4 imagini de ~1,1 MB, care în base64 trec de limita obișnuită
            if n > (MAX_BODY_MESAJ if self._segmente()[-1:] == ["mesaje"] else MAX_BODY):
                return self._json(413, {"error": "corp prea mare"})
            d = json.loads(self.rfile.read(n).decode("utf-8"))
            if not isinstance(d, dict):
                raise ValueError("obiect așteptat")
            cale = self._cale()
            if self._segmente() == ["api", "v1", "acces-distanta"] and "terminal" in d and not self._e_local():
                return self._json(403, {"error": "terminalul de la distanță se permite doar de pe calculator"})
            if cale in ("/api/opreste", "/api/v1/opreste"):
                if d.get("de") != "owner":
                    return self._json(403, {"error": "oprirea nucleului cere declarația "
                                                     "explicită de: \"owner\""})
                # oprirea cerută de owner închide și agenții; o repornire sau o cădere
                # a nucleului (semnal) NU trece pe aici și îi lasă vii
                c = core.connect()
                try:
                    opriti = acp.inchide_agenti(c, forteaza=bool(d.get("forteaza")),
                                                doar_libere=bool(d.get("doar_libere")))
                    ramasi = [f"{r['session']}/{r['handle']}" for r in
                              c.execute("SELECT session,handle,pid FROM acp_agents ORDER BY session,handle")
                              if acp.proces_viu(r["pid"], r["handle"])]
                except core.CanalError as e:
                    return self._json(409, {"error": str(e)})
                finally:
                    c.close()
                terminal.inchide_toate()
                self._json(200, {"ok": True, "agenti_opriti": opriti, "agenti_ramasi": ramasi})
                threading.Thread(target=self.server.shutdown, daemon=True).start()
                return
            c = core.connect()
            if cale == "/api/v1/consultant/ping":
                try:
                    sid_p = (d.get("s") or d.get("session") or "").strip() or None
                    if sid_p:
                        sid_p = core.resolve_session(c, sid_p)
                    ts = core.ping_consultant(c, sid=sid_p, handle=d.get("handle") or "consilier-web")
                finally:
                    c.close()
                _notify()
                return self._json(200, {"ok": True, "consultant_ultim_contact": ts})
            if cale.startswith("/api/v1/"):
                try:
                    u = urllib.parse.urlsplit(self.path)
                    q = {k: v[0] for k, v in urllib.parse.parse_qs(u.query).items()}
                    cod, obiect = api.handle(c, "POST", u.path, q, d,
                                             port=self.port)
                except api._RutaNecunoscuta:
                    c.close()
                    return self._json(404, {"error": "necunoscut"})
                except BaseException:
                    c.close()
                    raise
                c.close()
                if "/terminale/" not in u.path:  # o tastă în terminal nu reîncarcă toată interfața
                    _notify()
                return self._json(cod, obiect)
            try:
                if cale == "/api/session":
                    sid = core.new_session(c, d.get("nume"), d.get("scop") or "", project_dir=d.get("project_dir") or "")
                    if d.get("playbook"):
                        next_mod.apply_playbook(c, sid, d.get("playbook"))
                    _notify()
                    return self._json(200, {"id": sid})
                if cale == "/api/session/delete":
                    if d.get("de") != "owner":
                        raise core.CanalError("ștergerea sesiunii cere declarația explicită de: \"owner\"")
                    del_sid = (d.get("s") or "").strip()
                    if not del_sid:
                        raise core.CanalError("lipsește id-ul sesiunii «s»")
                    acp.inchide_agenti(c, del_sid, forteaza=bool(d.get("forteaza")))
                    terminal.inchide_toate(del_sid)
                    core.delete_session(c, del_sid)
                    ident.unbind_session(del_sid)
                    r = {"ok": True, "deleted": del_sid}
                    _notify()
                    return self._json(200, r)
                if cale == "/api/skill":
                    if d.get("de") != "owner":
                        raise core.CanalError("salvarea unui skill cere declarația explicită de: \"owner\"")
                    r = next_mod.save_skill(d.get("name"), d.get("text") or "", root=core.ROOT)
                    _notify()
                    return self._json(200, r)
                sid = core.resolve_session(c, d.get("s"))
                if cale in ("/api/session/update", "/api/participant", "/api/freeze",
                            "/api/rules") and d.get("de") != "owner":
                    raise core.CanalError("operația cere declarația explicită de: \"owner\"")
                if cale == "/api/session/update":
                    if "goal" in d and d.get("goal") is not None:
                        core.update_session(c, sid, goal=d.get("goal"))
                    if "project_dir" in d and d.get("project_dir") is not None:
                        core.update_session(c, sid, project_dir=d.get("project_dir"))
                    if "phase" in d and d.get("phase") is not None:
                        plan_mod.set_phase(c, sid, d.get("phase"))
                    if d.get("playbook"):
                        next_mod.apply_playbook(c, sid, d.get("playbook"))
                    if "closed" in d:
                        if d.get("closed"):
                            acp.inchide_agenti(c, sid, forteaza=bool(d.get("forteaza")))
                            terminal.inchide_toate(sid)
                        core.close_session(c, sid, reopen=not bool(d.get("closed")))
                    r = {"ok": True}
                elif cale == "/api/participant":
                    core.set_participant_status(c, sid, d.get("handle"), d.get("status"))
                    r = {"ok": True}
                elif cale == "/api/freeze":
                    core.set_freeze(c, d.get("reason"))
                    r = {"freeze": core.get_freeze(c)}
                elif cale == "/api/doc":
                    de_doc = core._actor(c, sid, _de_explicit(d))
                    name = core.save_doc(c, sid, d.get("name"), d.get("text"))
                    if d.get("announce"):
                        core.post(c, sid, de_doc, f"📄 am atașat documentul `{name}`", tip="info")
                    r = {"ok": True, "name": name}
                elif cale == "/api/post":
                    r = handle_legacy_post(c, sid, d, origin=self.headers.get("Origin") or "")
                elif cale == "/api/board":
                    tip = d.get("tip")
                    if tip == "sarcina":
                        r = core.add_task(c, sid, d.get("de"), d.get("task"), d.get("titlu"), d.get("pista"), d.get("text"))
                    elif tip == "stare":
                        r = core.set_state(c, sid, d.get("de"), d.get("task"), d.get("stare"), d.get("text"),
                                           fara_dovada=bool(d.get("fara_dovada")))
                    elif tip == "nota":
                        r = core.add_note(c, sid, d.get("de"), d.get("task"), d.get("text"))
                    elif tip == "predare":
                        r = core.handover(c, sid, d.get("de"), d.get("task"), d.get("catre"), d.get("text"))
                    elif tip == "recenzie":
                        r = core.add_review(c, sid, d.get("de"), d.get("despre"), d.get("verdict"), d.get("text"), d.get("task"))
                    elif tip == "ack":
                        r = core.ack(c, sid, d.get("de"), d.get("mesaj"), d.get("nota"))
                    else:
                        raise core.CanalError("tip necunoscut (sarcina | stare | nota | predare | recenzie | ack)")
                elif cale == "/api/rezervare":
                    act = d.get("actiune") or "elibereaza"
                    if act == "elibereaza":
                        r = {"eliberate": core.release(c, sid, _de_explicit(d), d.get("cai"))}
                    elif act == "rezerva":
                        de_rez = _de_explicit(d)
                        r = {"rezervate": core.reserve(c, sid, de_rez, d.get("cai") or [], d.get("scop") or "")}
                    else:
                        raise core.CanalError("acțiune necunoscută (rezerva | elibereaza)")
                elif cale == "/api/join":
                    h_join = core.check_handle(d.get("handle") or "")
                    if h_join == "owner":
                        raise core.CanalError("«owner» nu se înregistrează prin /api/join — owner-ul intră prin CLI/UI")
                    existent = c.execute("SELECT status FROM participants WHERE session=? AND handle=?",
                                         (sid, h_join)).fetchone()
                    if existent and existent["status"] == "eliminat":
                        raise core.CanalError(f"handle-ul «{h_join}» a fost eliminat — reactivarea o face owner-ul")
                    r = {"handle": core.join(c, sid, h_join, role=d.get("role") or "",
                                             capabilitati=d.get("capabilitati"))}
                elif cale == "/api/leave":
                    de_leave = _de_explicit(d)
                    if de_leave not in ("owner", d.get("handle")):
                        raise core.CanalError("ieșirea o face participantul însuși sau owner-ul")
                    r = core.leave(c, sid, d.get("handle"), by=de_leave)
                    ident.unbind(r["de"], sid)
                elif cale == "/api/rules":
                    core.set_rules(c, sid, str(d.get("text") or ""))
                    r = {"ok": True}
                elif cale == "/api/plan/submit":
                    r = plan_mod.submit_plan(
                        c, sid, _de_explicit(d),
                        doc_name=d.get("doc") or d.get("doc_name"),
                        title=d.get("titlu") or d.get("title"),
                        content=d.get("text") if "text" in d else d.get("content"),
                        announce=bool(d.get("announce", True)),
                        enter_planning=bool(d.get("enter_planning", True)),
                    )
                elif cale == "/api/plan/comment":
                    r = plan_mod.add_comment(
                        c, sid, d.get("doc") or d.get("doc_name"),
                        section_anchor=d.get("section_anchor") or "sec-general",
                        section_title=d.get("section_title") or "General",
                        author=_de_explicit(d),
                        text=d.get("text"),
                        version=d.get("version") or d.get("v"),
                        quote=d.get("quote") or "",
                    )
                elif cale == "/api/plan/resolve":
                    r = plan_mod.resolve_comment(
                        c, sid, d.get("id"), _de_explicit(d),
                        note=d.get("nota") or d.get("note"),
                        reopen=bool(d.get("reopen", False)),
                    )
                elif cale == "/api/plan/request_changes":
                    r = plan_mod.request_changes(
                        c, sid, d.get("doc") or d.get("doc_name"),
                        author=_de_explicit(d),
                        version=d.get("version") or d.get("v"),
                        summary=d.get("summary") or d.get("nota") or d.get("text"),
                    )
                elif cale == "/api/plan/proceed":
                    r = plan_mod.proceed_plan(
                        c, sid, d.get("doc") or d.get("doc_name"),
                        author=_de_explicit(d),
                        version=d.get("version") or d.get("v"),
                        note=d.get("nota") or d.get("note"),
                        create_tasks=bool(d.get("create_tasks", False)),
                        next_phase=d.get("next_phase") or "implementare",
                    )
                elif cale == "/api/memory/add":
                    r = next_mod.add_memory(
                        c, d.get("kind") or "decizie", d.get("title"), d.get("text"),
                        author=_de_explicit(d), source_session=sid, project_dir=d.get("project_dir")
                    )
                elif cale == "/api/memory/promote":
                    r = next_mod.promote_message_to_memory(
                        c, sid, d.get("mesaj"), kind=d.get("kind") or "decizie",
                        title=d.get("title"), author=_de_explicit(d)
                    )
                elif cale == "/api/memory/delete":
                    if d.get("de") != "owner":
                        raise core.CanalError("ștergerea din memorie cere declarația explicită de: \"owner\"")
                    r = {"ok": next_mod.delete_memory(c, d.get("id"), author="owner")}
                elif cale == "/api/approval/request":
                    r = next_mod.request_approval(
                        c, sid, d.get("de"), d.get("action_kind") or "altele",
                        d.get("scope"), d.get("reason") or ""
                    )
                elif cale == "/api/approval/decide":
                    if d.get("de") != "owner":
                        raise core.CanalError("decizia unui acord cere declarația explicită de: \"owner\"")
                    hotarare = d.get("aproba", d.get("approve"))
                    if not isinstance(hotarare, bool):  # lipsă sau text: nu ghicim o aprobare
                        raise core.CanalError("decizia unui acord cere «aproba»: true sau false")
                    r = next_mod.decide_approval(
                        c, sid, d.get("id"), author="owner",
                        approve=hotarare, note=d.get("nota") or d.get("note") or ""
                    )
                else:
                    return self._json(404, {"error": "necunoscut"})
            finally:
                c.close()  # fără conexiuni scăpate (T1)
        except (core.CanalError, ValueError, TypeError, UnicodeDecodeError, json.JSONDecodeError) as e:
            return self._json(400, {"error": str(e), **({"cod": e.cod} if getattr(e, "cod", None) else {})})
        except Exception as e:  # noqa: BLE001
            print(f"POST {self._cale()}: eroare internă: {type(e).__name__}: {e}", file=sys.stderr, flush=True)
            return self._json(500, {"error": "eroare internă a serverului"})
        _notify()
        self._json(200, r)


def _portal_nostru_pe(port):
    try:
        c = http.client.HTTPConnection("127.0.0.1", port, timeout=2)
        c.request("GET", "/api/v1/sanatate", headers={"Host": f"127.0.0.1:{port}"})
        r = c.getresponse()
        r.read()
        ok = "CanalAgenti" in (r.getheader("Server") or "")
        c.close()
        return ok
    except OSError:
        return False


def main():
    p = argparse.ArgumentParser(description="Serverul local al portalului de comunicare")
    p.add_argument("--port", type=int, default=8766)
    a = p.parse_args()
    Handler.port = a.port
    os.environ["CANAL_PORT"] = str(a.port)
    c = core.connect()
    plan_mod.ensure_schema(c)
    next_mod.ensure_schema(c)
    acp.ensure_schema(c)
    acp.curata_evenimente_livrare(c)  # L3: traseele vechi (30 de zile sau meta «retentie_livrari_zile»)
    c.close()  # creează baza și tabelele dacă lipsesc
    try:
        httpd = ThreadingHTTPServer(("127.0.0.1", a.port), Handler)
    except OSError as e:
        # pornit la boot (systemd) după ce aplicația a pornit deja portalul: nu e eroare
        if _portal_nostru_pe(a.port):
            print(f"Portalul rulează deja pe 127.0.0.1:{a.port}: nu pornesc a doua copie.", flush=True)
            return
        raise SystemExit(f"Nu pot porni pe 127.0.0.1:{a.port}: {e}")
    httpd.daemon_threads = True
    # portul real, pentru supervizorii porniți fără CANAL_PORT în mediu
    # (canal_acp._portal_ports verifică pid-ul, deci un fișier vechi e ignorat)
    port_file = os.path.join(core.DATA, "server.port")
    try:
        core.scrie_atomic(port_file, f"{a.port} {os.getpid()}\n")
    except OSError:
        pass
    print(f"Canal: http://127.0.0.1:{a.port}/   (Ctrl+C oprește)", flush=True)
    conectare.porneste_in_fundal("pornirea portalului")  # doar în aplicația instalată (AITALK_CONECTARE_AUTO=1)
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        try:
            with open(port_file, encoding="utf-8") as f:
                if f.read().split()[1:] == [str(os.getpid())]:
                    os.unlink(port_file)
        except (OSError, IndexError):
            pass


if __name__ == "__main__":
    main()
