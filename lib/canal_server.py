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
import json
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
import canal_core as core  # noqa: E402
import canal_gandire as gandire  # noqa: E402
import canal_identitate as ident  # noqa: E402
import canal_invitatie as inv  # noqa: E402
import canal_next as next_mod  # noqa: E402
import canal_plan as plan_mod  # noqa: E402
import canal_rulari as rulari  # noqa: E402

MAX_BODY = 2 * 1024 * 1024 + 8192
HOSTS = ("127.0.0.1", "localhost")
NOTIFY = threading.Condition()


def _notify():
    with NOTIFY:
        NOTIFY.notify_all()


def _docs_sig(sid):
    return [(d["name"], d["size"], d["mtime_ns"]) for d in core.list_docs(sid)]


def state(c, sid, cm, cb, cr, cv=None, dsig=None):
    # instantaneul complet din canal_api: câmpurile vechi neschimbate (panoul web),
    # plus extinderile v1 (agenți ACP, permisiuni, elicitation, brainstorming, consum…)
    return api.snapshot(c, sid, cm, cb, cr, cv, dsig)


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


class Handler(BaseHTTPRequestHandler):
    server_version = "CanalAgenti/1.0"
    port = 8766
    timeout = 30

    def log_message(self, *a):
        pass

    # Origin-uri de încredere pe lângă același host, RESTRÂNSE PE RUTE (review
    # 5a1acfb9): extensia Chrome (orice id — e neîmpachetată, id-ul variază) are
    # acces doar la rutele ei de consilier; aplicația Tauri (webview-ul ei nu e
    # pe 127.0.0.1:8766) doar la API-ul v1. O extensie/aplicație străină nu mai
    # ajunge la ștergere de sesiune, reguli, înghețare, decizii sau agenți ACP.
    ORIGINURI_TAURI = ("tauri://localhost", "http://tauri.localhost",
                       "https://tauri.localhost")
    RUTE_EXTENSIE = ("/api/sessions", "/api/state", "/api/join", "/api/post")

    def _cale(self):
        return urllib.parse.urlsplit(getattr(self, "path", "") or "").path

    def _origin_permis(self, origin, cale):
        if origin.startswith("chrome-extension://"):
            return cale in self.RUTE_EXTENSIE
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
        self.wfile.write(body)

    def _trusted(self):
        # Decizie explicită a owner-ului («fără parole»): server personal pe 127.0.0.1
        # fără token/parolă locală. Protecția: loopback + Host allowlist + Origin
        # restrâns pe rute (vezi _origin_permis) + Content-Type application/json la
        # POST + declarația explicită de:"owner" pe rutele sensibile. Rămâne încredere
        # locală: un proces local (inclusiv un agent cu shell, același utilizator)
        # poate apela API-ul fără Origin — politicile sunt coordonare, nu sandbox.
        host = (self.headers.get("Host") or "").split(":")[0].strip("[]")
        if host not in HOSTS:
            return False
        origin = self.headers.get("Origin")
        return (origin is None
                or origin == "http://" + (self.headers.get("Host") or "")
                or self._origin_permis(origin, self._cale()))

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
        dsig = _docs_sig(sid)
        ping_at = time.time() + 15.0
        try:
            while True:
                now_t = time.time()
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
                        ping_at = now_t + 15.0
                if now_t >= ping_at:
                    self.wfile.write(b": ping\n\n")
                    self.wfile.flush()
                    ping_at = now_t + 15.0
                with NOTIFY:
                    NOTIFY.wait(0.35)
        except (BrokenPipeError, ConnectionResetError, OSError):
            pass

    def do_GET(self):
        if not self._trusted():
            return self._json(403, {"error": "doar de pe acest calculator"})
        u = urllib.parse.urlsplit(self.path)
        q = {k: v[0] for k, v in urllib.parse.parse_qs(u.query).items()}
        try:
            c = core.connect()
            try:
                if u.path in ("/", "/index.html"):
                    with open(os.path.join(HERE, "ui", "index.html"), "rb") as f:
                        body = f.read()
                    self.send_response(200)
                    self.send_header("Content-Type", "text/html; charset=utf-8")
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
                    return self._json(200, wait_state(c, sid, int(q.get("c", 0)), int(q.get("b", 0)), int(q.get("r", -1)), t, cv))
                if u.path in ("/api/events", "/api/v1/evenimente"):
                    sid = core.resolve_session(c, q.get("s"))
                    return self._sse(c, sid, q)
                if u.path.startswith("/api/v1/"):
                    try:
                        cod, obiect = api.handle(c, "GET", urllib.parse.unquote(u.path), q, {},
                                                 port=self.port)
                    except api._RutaNecunoscuta:
                        return self._json(404, {"error": "necunoscut"})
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
                    rawp = (q.get("path") or "").strip() or os.path.dirname(core.ROOT)
                    ap = os.path.abspath(os.path.expanduser(rawp))
                    if not os.path.isdir(ap):
                        ap = core.ROOT
                    dirs = []
                    try:
                        for ent in sorted(os.scandir(ap), key=lambda x: x.name.lower()):
                            if ent.is_dir() and not ent.name.startswith("."):
                                dirs.append({"name": ent.name, "path": ent.path,
                                             "is_git": os.path.isdir(os.path.join(ent.path, ".git"))})
                    except OSError:
                        pass
                    return self._json(200, {"path": ap, "parent": os.path.dirname(ap), "dirs": dirs})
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
                    )})
                return self._json(404, {"error": "necunoscut"})
            finally:
                c.close()  # fără conexiuni scăpate (T1)
        except (core.CanalError, ValueError) as e:
            return self._json(400, {"error": str(e)})
        except Exception as e:
            return self._json(500, {"error": str(e)})

    def do_POST(self):
        if not self._trusted():
            return self._json(403, {"error": "origin refuzat"})
        if (self.headers.get("Content-Type") or "").split(";")[0].strip() != "application/json":
            return self._json(415, {"error": "application/json"})
        try:
            raw_len = self.headers.get("Content-Length")
            if raw_len is None:
                return self._json(411, {"error": "lipsește Content-Length"})
            n = int(raw_len)
            if n <= 0:
                return self._json(400, {"error": "corp gol"})
            if n > MAX_BODY:
                return self._json(413, {"error": "corp prea mare"})
            d = json.loads(self.rfile.read(n).decode("utf-8"))
            if not isinstance(d, dict):
                raise ValueError("obiect așteptat")
            if self._cale() in ("/api/opreste", "/api/v1/opreste"):
                if d.get("de") != "owner":
                    return self._json(403, {"error": "oprirea nucleului cere declarația "
                                                     "explicită de: \"owner\""})
                self._json(200, {"ok": True})
                threading.Thread(target=self.server.shutdown, daemon=True).start()
                return
            c = core.connect()
            if self.path.startswith("/api/v1/"):
                try:
                    u = urllib.parse.urlsplit(self.path)
                    q = {k: v[0] for k, v in urllib.parse.parse_qs(u.query).items()}
                    cod, obiect = api.handle(c, "POST", urllib.parse.unquote(u.path), q, d,
                                             port=self.port)
                except api._RutaNecunoscuta:
                    c.close()
                    return self._json(404, {"error": "necunoscut"})
                except BaseException:
                    c.close()
                    raise
                c.close()
                _notify()
                return self._json(cod, obiect)
            try:
                if self.path == "/api/session":
                    sid = core.new_session(c, d.get("nume"), d.get("scop") or "", project_dir=d.get("project_dir") or "")
                    if d.get("playbook"):
                        next_mod.apply_playbook(c, sid, d.get("playbook"))
                    _notify()
                    return self._json(200, {"id": sid})
                if self.path == "/api/session/delete":
                    if d.get("de") != "owner":
                        raise core.CanalError("ștergerea sesiunii cere declarația explicită de: \"owner\"")
                    del_sid = (d.get("s") or "").strip()
                    if not del_sid:
                        raise core.CanalError("lipsește id-ul sesiunii «s»")
                    core.delete_session(c, del_sid)
                    ident.unbind_session(del_sid)
                    r = {"ok": True, "deleted": del_sid}
                    _notify()
                    return self._json(200, r)
                if self.path == "/api/skill":
                    if d.get("de") != "owner":
                        raise core.CanalError("salvarea unui skill cere declarația explicită de: \"owner\"")
                    r = next_mod.save_skill(d.get("name"), d.get("text") or "", root=core.ROOT)
                    _notify()
                    return self._json(200, r)
                sid = core.resolve_session(c, d.get("s"))
                if self.path in ("/api/session/update", "/api/participant", "/api/freeze",
                                 "/api/rules") and d.get("de") != "owner":
                    raise core.CanalError("operația cere declarația explicită de: \"owner\"")
                if self.path == "/api/session/update":
                    if "goal" in d and d.get("goal") is not None:
                        core.update_session(c, sid, goal=d.get("goal"))
                    if "project_dir" in d and d.get("project_dir") is not None:
                        core.update_session(c, sid, project_dir=d.get("project_dir"))
                    if "phase" in d and d.get("phase") is not None:
                        plan_mod.set_phase(c, sid, d.get("phase"))
                    if d.get("playbook"):
                        next_mod.apply_playbook(c, sid, d.get("playbook"))
                    if "closed" in d:
                        core.close_session(c, sid, reopen=not bool(d.get("closed")))
                    r = {"ok": True}
                elif self.path == "/api/participant":
                    core.set_participant_status(c, sid, d.get("handle"), d.get("status"))
                    r = {"ok": True}
                elif self.path == "/api/freeze":
                    core.set_freeze(c, d.get("reason"))
                    r = {"freeze": core.get_freeze(c)}
                elif self.path == "/api/doc":
                    name = core.save_doc(c, sid, d.get("name"), d.get("text"))
                    if d.get("announce"):
                        core.post(c, sid, _de_explicit(d), f"📄 am atașat documentul `{name}`", tip="info")
                    r = {"ok": True, "name": name}
                elif self.path == "/api/post":
                    if (self.headers.get("Origin") or "").startswith("chrome-extension://") \
                            and d.get("de") == "owner":
                        raise core.CanalError("extensia nu postează ca «owner» — folosește handle-ul consilierului")
                    rl = d.get("raspuns_la")
                    r = core.post(c, sid, d.get("de"), d.get("text"), d.get("catre") or "toți", d.get("tip") or "info",
                                  int(rl) if isinstance(rl, (int, float)) and rl > 0 else None)
                elif self.path == "/api/board":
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
                elif self.path == "/api/rezervare":
                    act = d.get("actiune") or "elibereaza"
                    if act == "elibereaza":
                        r = {"eliberate": core.release(c, sid, _de_explicit(d), d.get("cai"))}
                    elif act == "rezerva":
                        r = {"rezervate": core.reserve(c, sid, d.get("de"), d.get("cai") or [], d.get("scop") or "")}
                    else:
                        raise core.CanalError("acțiune necunoscută (rezerva | elibereaza)")
                elif self.path == "/api/join":
                    h_join = core.check_handle(d.get("handle") or "")
                    if h_join == "owner":
                        raise core.CanalError("«owner» nu se înregistrează prin /api/join — owner-ul intră prin CLI/UI")
                    existent = c.execute("SELECT status FROM participants WHERE session=? AND handle=?",
                                         (sid, h_join)).fetchone()
                    if existent and existent["status"] == "eliminat":
                        raise core.CanalError(f"handle-ul «{h_join}» a fost eliminat — reactivarea o face owner-ul")
                    r = {"handle": core.join(c, sid, h_join, role=d.get("role") or "")}
                    if not existent:
                        # self-join pe ruta legacy = același contract implicit
                        # minim «comentariu» ca API v1/MCP (val 2c): fără el,
                        # extensia intra cu drepturi depline din lipsa contractului
                        implicit = gandire.contract_implicit(c, sid, h_join,
                                                             sursa="/api/join")
                        if implicit:
                            r["contract_implicit"] = implicit
                elif self.path == "/api/leave":
                    de_leave = _de_explicit(d)
                    if de_leave not in ("owner", d.get("handle")):
                        raise core.CanalError("ieșirea o face participantul însuși sau owner-ul")
                    r = core.leave(c, sid, d.get("handle"), by=de_leave)
                    ident.unbind(r["de"], sid)
                elif self.path == "/api/rules":
                    core.set_rules(c, sid, str(d.get("text") or ""))
                    r = {"ok": True}
                elif self.path == "/api/plan/submit":
                    r = plan_mod.submit_plan(
                        c, sid, _de_explicit(d),
                        doc_name=d.get("doc") or d.get("doc_name"),
                        title=d.get("titlu") or d.get("title"),
                        content=d.get("text") if "text" in d else d.get("content"),
                        announce=bool(d.get("announce", True)),
                        enter_planning=bool(d.get("enter_planning", True)),
                    )
                elif self.path == "/api/plan/comment":
                    r = plan_mod.add_comment(
                        c, sid, d.get("doc") or d.get("doc_name"),
                        section_anchor=d.get("section_anchor") or "sec-general",
                        section_title=d.get("section_title") or "General",
                        author=_de_explicit(d),
                        text=d.get("text"),
                        version=d.get("version") or d.get("v"),
                        quote=d.get("quote") or "",
                    )
                elif self.path == "/api/plan/resolve":
                    r = plan_mod.resolve_comment(
                        c, sid, d.get("id"), _de_explicit(d),
                        note=d.get("nota") or d.get("note"),
                        reopen=bool(d.get("reopen", False)),
                    )
                elif self.path == "/api/plan/request_changes":
                    r = plan_mod.request_changes(
                        c, sid, d.get("doc") or d.get("doc_name"),
                        author=_de_explicit(d),
                        version=d.get("version") or d.get("v"),
                        summary=d.get("summary") or d.get("nota") or d.get("text"),
                    )
                elif self.path == "/api/plan/proceed":
                    r = plan_mod.proceed_plan(
                        c, sid, d.get("doc") or d.get("doc_name"),
                        author=_de_explicit(d),
                        version=d.get("version") or d.get("v"),
                        note=d.get("nota") or d.get("note"),
                        create_tasks=bool(d.get("create_tasks", False)),
                        next_phase=d.get("next_phase") or "implementare",
                    )
                elif self.path == "/api/memory/add":
                    r = next_mod.add_memory(
                        c, d.get("kind") or "decizie", d.get("title"), d.get("text"),
                        author=_de_explicit(d), source_session=sid, project_dir=d.get("project_dir")
                    )
                elif self.path == "/api/memory/promote":
                    r = next_mod.promote_message_to_memory(
                        c, sid, d.get("mesaj"), kind=d.get("kind") or "decizie",
                        title=d.get("title"), author=_de_explicit(d)
                    )
                elif self.path == "/api/memory/delete":
                    if d.get("de") != "owner":
                        raise core.CanalError("ștergerea din memorie cere declarația explicită de: \"owner\"")
                    r = {"ok": next_mod.delete_memory(c, d.get("id"), author="owner")}
                elif self.path == "/api/approval/request":
                    r = next_mod.request_approval(
                        c, sid, d.get("de"), d.get("action_kind") or "altele",
                        d.get("scope"), d.get("reason") or ""
                    )
                elif self.path == "/api/approval/decide":
                    if d.get("de") != "owner":
                        raise core.CanalError("decizia unui acord cere declarația explicită de: \"owner\"")
                    r = next_mod.decide_approval(
                        c, sid, d.get("id"), author="owner",
                        approve=bool(d.get("approve", True)), note=d.get("nota") or d.get("note") or ""
                    )
                else:
                    return self._json(404, {"error": "necunoscut"})
            finally:
                c.close()  # fără conexiuni scăpate (T1)
        except (core.CanalError, ValueError, TypeError, UnicodeDecodeError, json.JSONDecodeError) as e:
            return self._json(400, {"error": str(e)})
        except Exception as e:
            return self._json(500, {"error": str(e)})
        _notify()
        self._json(200, r)


def main():
    p = argparse.ArgumentParser(description="Serverul local al portalului de comunicare")
    p.add_argument("--port", type=int, default=8766)
    a = p.parse_args()
    Handler.port = a.port
    c = core.connect()
    plan_mod.ensure_schema(c)
    next_mod.ensure_schema(c)
    acp.ensure_schema(c)
    c.close()  # creează baza și tabelele dacă lipsesc
    httpd = ThreadingHTTPServer(("127.0.0.1", a.port), Handler)
    httpd.daemon_threads = True
    print(f"Canal: http://127.0.0.1:{a.port}/   (Ctrl+C oprește)", flush=True)
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
