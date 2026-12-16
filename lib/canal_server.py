#!/usr/bin/env python3
"""Serverul local al portalului (doar loopback): interfața web + API JSON peste aceeași bază SQLite ca CLI-ul.

  GET  /                          → interfața
  GET  /api/sessions              → sesiunile
  GET  /api/state?s=ID&c=N&b=M&r=K&t=S → mesaje (după N), evenimente tablou (după M), participanți, rezervări; așteaptă până se schimbă ceva (long-poll, ≤25s)
  GET  /api/invitatie?s=ID&handle=H&role=R → textul invitației
  POST /api/post | /api/board | /api/session | /api/join | /api/rules   (doar application/json)
"""
import argparse
import json
import os
import sys
import time
import urllib.parse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

HERE = os.path.dirname(os.path.abspath(__file__))
sys.dont_write_bytecode = True
sys.path.insert(0, HERE)
import canal_core as core  # noqa: E402
import canal_invitatie as inv  # noqa: E402

MAX_BODY = 256 * 1024
HOSTS = ("127.0.0.1", "localhost")


def state(c, sid, cm, cb, cr):
    s = core.get_session(c, sid)
    cnt = core.counts(c, sid)
    return {
        "session": {"id": s["id"], "name": s["name"], "goal": s["goal"], "closed": bool(s["closed_at"])},
        "participants": core.participants(c, sid),
        "messages": core.messages(c, sid, after=cm),
        "events": core.board_events(c, sid, after=cb),
        "reservations": core.reservations(c, sid),
        "counts": cnt,
        "changed": cnt["c"] != cm or cnt["b"] != cb or cnt["r"] != cr,
    }


def wait_state(c, sid, cm, cb, cr, timeout):
    end = time.time() + timeout
    while True:
        cnt = core.counts(c, sid)
        if cnt["c"] != cm or cnt["b"] != cb or cnt["r"] != cr or time.time() >= end:
            return state(c, sid, cm, cb, cr)
        time.sleep(0.5)


class Handler(BaseHTTPRequestHandler):
    server_version = "CanalAgenti/1.0"
    port = 8766

    def log_message(self, *a):
        pass

    def _json(self, code, obj):
        body = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def _trusted(self):
        host = (self.headers.get("Host") or "").split(":")[0].strip("[]")
        if host not in HOSTS:
            return False
        origin = self.headers.get("Origin")
        return origin is None or origin == "http://" + (self.headers.get("Host") or "")

    def do_GET(self):
        if not self._trusted():
            return self._json(403, {"error": "doar de pe acest calculator"})
        u = urllib.parse.urlsplit(self.path)
        q = {k: v[0] for k, v in urllib.parse.parse_qs(u.query).items()}
        try:
            c = core.connect()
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
                return self._json(200, wait_state(c, sid, int(q.get("c", 0)), int(q.get("b", 0)), int(q.get("r", -1)), t))
            if u.path == "/api/docs":
                return self._json(200, core.list_docs(core.resolve_session(c, q.get("s"))))
            if u.path == "/api/doc":
                return self._json(200, {"text": core.read_doc(core.resolve_session(c, q.get("s")), q.get("name"))})
            if u.path == "/api/invitatie":
                sid = core.resolve_session(c, q.get("s"))
                return self._json(200, {"text": inv.build(c, sid, q.get("handle") or None, q.get("role") or None,
                                                          f"http://127.0.0.1:{self.port}/")})
            return self._json(404, {"error": "necunoscut"})
        except (core.CanalError, ValueError) as e:
            return self._json(400, {"error": str(e)})

    def do_POST(self):
        if not self._trusted():
            return self._json(403, {"error": "origin refuzat"})
        if (self.headers.get("Content-Type") or "").split(";")[0].strip() != "application/json":
            return self._json(415, {"error": "application/json"})
        n = int(self.headers.get("Content-Length") or 0)
        if n <= 0 or n > MAX_BODY:
            return self._json(413, {"error": "corp prea mare"})
        try:
            d = json.loads(self.rfile.read(n).decode("utf-8"))
            if not isinstance(d, dict):
                raise ValueError("obiect așteptat")
            c = core.connect()
            if self.path == "/api/session":
                sid = core.new_session(c, d.get("nume"), d.get("scop") or "")
                return self._json(200, {"id": sid})
            sid = core.resolve_session(c, d.get("s"))
            if self.path == "/api/post":
                rl = d.get("raspuns_la")
                r = core.post(c, sid, d.get("de"), d.get("text"), d.get("catre") or "toți", d.get("tip") or "info",
                              int(rl) if isinstance(rl, (int, float)) and rl > 0 else None)
            elif self.path == "/api/board":
                tip = d.get("tip")
                if tip == "sarcina":
                    r = core.add_task(c, sid, d.get("de"), d.get("task"), d.get("titlu"), d.get("pista"), d.get("text"))
                elif tip == "stare":
                    r = core.set_state(c, sid, d.get("de"), d.get("task"), d.get("stare"), d.get("text"))
                elif tip == "recenzie":
                    r = core.add_review(c, sid, d.get("de"), d.get("despre"), d.get("verdict"), d.get("text"), d.get("task"))
                else:
                    raise core.CanalError("tip necunoscut (sarcina | stare | recenzie)")
            elif self.path == "/api/join":
                r = {"handle": core.join(c, sid, d.get("handle"), role=d.get("role") or "")}
            elif self.path == "/api/rules":
                core.set_rules(c, sid, str(d.get("text") or ""))
                r = {"ok": True}
            else:
                return self._json(404, {"error": "necunoscut"})
        except (core.CanalError, ValueError, UnicodeDecodeError, json.JSONDecodeError) as e:
            return self._json(400, {"error": str(e)})
        self._json(200, r)


def main():
    p = argparse.ArgumentParser(description="Serverul local al portalului de comunicare")
    p.add_argument("--port", type=int, default=8766)
    a = p.parse_args()
    Handler.port = a.port
    core.connect().close()  # creează baza dacă lipsește
    httpd = ThreadingHTTPServer(("127.0.0.1", a.port), Handler)
    httpd.daemon_threads = True
    print(f"Canal: http://127.0.0.1:{a.port}/   (Ctrl+C oprește)", flush=True)
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
