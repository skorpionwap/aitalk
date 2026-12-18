#!/usr/bin/env python3
"""canal_acp — client ACP (Agent Client Protocol) pentru multi-agent-hub.

ACP e planul de CONTROL: canalul pornește agentul ca subproces, îi deschide o sesiune,
îi trimite prompturi, îi vede activitatea (session/update) și îi arbitrează permisiunile
(session/request_permission) prin politicile canalului. MCP rămâne planul de COLABORARE:
agentul pornit prin ACP primește serverul MCP al canalului în session/new, ca să vorbească
cu ceilalți, să rezerve fișiere și să-și declare sarcina.

Protocol: ACP v1 (protocolVersion=1, JSON-RPC 2.0 peste stdio, NDJSON), specificația
agentclientprotocol.com. Implementare stdlib proprie a subsetului necesar (initialize,
session/new, session/prompt, session/update, session/request_permission, fs/read_text_file,
fs/write_text_file, session/cancel) — proiectul e stdlib + SQLite, fără dependență nouă.
terminal/* NU e declarat ca capability: rulările trec prin poarta serială a canalului sau
prin uneltele proprii ale agentului, cu permisiune.

Un agent ACP trăiește într-un proces supervizor detașat (`canal_acp.py serve`), care deține
subprocesul agentului; CLI-ul/MCP-ul îi trimit comenzi prin SQLite (acp_commands) și citesc
starea/evenimentele din acp_agents/acp_events. Așa agentul supraviețuiește comenzii care
l-a pornit, fără daemon central.
"""
import argparse
import json
import os
import re
import shlex
import shutil
import subprocess
import sys
import threading
import time

HERE = os.path.dirname(os.path.abspath(__file__))
if HERE not in sys.path:
    sys.path.insert(0, HERE)
import canal_core as core  # noqa: E402
import canal_gandire as gandire  # noqa: E402

PROTOCOL_VERSION = 1  # ACP v1, versiunea stabilă a firului (decembrie 2026)

# Presetări verificate la 18 decembrie 2026. Fără chei în cod: autentificarea e a fiecărui
# agent (contul/abonamentul lui Mircea, prin login-ul propriu al uneltei).
PRESETS = {
    "claude": {"comanda": ["npx", "-y", "@agentclientprotocol/claude-agent-acp"],
               "descriere": "Claude Code prin adaptorul oficial ACP"},
    "gemini": {"comanda": ["gemini", "--acp"],
               "descriere": "Gemini CLI, ACP nativ"},
    "opencode": {"comanda": ["opencode", "acp"],
                 "descriere": "OpenCode, ACP nativ"},
    "codex": {"comanda": ["npx", "-y", "@agentclientprotocol/codex-acp"],
              "descriere": "Codex prin adaptorul ACP"},
    "antigravity": {"comanda": ["agy", "acp", "--process-per-session"],
                    "descriere": "Antigravity CLI (agy), ACP nativ oficial; login o dată cu `agy acp --login` sau sesiune interactivă"},
    "zcode": {"comanda": ["zcode-agent", "acp"],
              "descriere": "ZCode prin puntea terță zcode-agent (neoficială, nu de la Z.ai); alternativă: --comanda \"zcode-acp-server\""},
}
# Aliasuri acceptate la --preset / MCP; numele canonic se păstrează în bază.
PRESET_ALIASES = {"agy": "antigravity"}

SCHEMA = """
CREATE TABLE IF NOT EXISTS acp_agents(
  session TEXT NOT NULL, handle TEXT NOT NULL, preset TEXT NOT NULL DEFAULT 'custom',
  comanda TEXT NOT NULL DEFAULT '[]', cwd TEXT NOT NULL DEFAULT '', pid INTEGER,
  acp_session_id TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'pornire',
  tip TEXT NOT NULL DEFAULT 'executor', rol TEXT NOT NULL DEFAULT '', mod TEXT NOT NULL DEFAULT '',
  sarcina TEXT NOT NULL DEFAULT '', pornit_de TEXT NOT NULL DEFAULT '',
  timeout_permisiune INTEGER NOT NULL DEFAULT 120, detalii TEXT NOT NULL DEFAULT '',
  ts TEXT NOT NULL, actualizat TEXT NOT NULL, PRIMARY KEY(session, handle));
CREATE TABLE IF NOT EXISTS acp_events(
  id INTEGER PRIMARY KEY AUTOINCREMENT, session TEXT NOT NULL, handle TEXT NOT NULL,
  tip TEXT NOT NULL, text TEXT NOT NULL DEFAULT '', ts TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS acp_commands(
  id INTEGER PRIMARY KEY AUTOINCREMENT, session TEXT NOT NULL, handle TEXT NOT NULL,
  actiune TEXT NOT NULL, text TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'asteapta',
  creat_de TEXT NOT NULL DEFAULT '', ts TEXT NOT NULL, procesat_la TEXT);
CREATE TABLE IF NOT EXISTS acp_permissions(
  id INTEGER PRIMARY KEY AUTOINCREMENT, session TEXT NOT NULL, handle TEXT NOT NULL,
  titlu TEXT NOT NULL DEFAULT '', detalii TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'asteapta', decis_de TEXT NOT NULL DEFAULT '',
  ts TEXT NOT NULL, decis_la TEXT);
"""


def ensure_schema(c):
    gandire.ensure_schema(c)
    c.executescript(SCHEMA)


def preset_command(preset, comanda_custom=None):
    """Comanda de pornire pentru o presetare sau una custom (listă sau șir shell)."""
    if comanda_custom:
        cmd = shlex.split(comanda_custom) if isinstance(comanda_custom, str) else list(comanda_custom)
        if not cmd:
            raise core.CanalError("comandă ACP custom goală")
        return cmd
    p = canonical_preset(preset)
    if p not in PRESETS:
        raise core.CanalError(f"presetare ACP invalidă: {preset!r} ({' | '.join(sorted(PRESETS))} | agy=antigravity | custom cu --comanda)")
    return list(PRESETS[p]["comanda"])


def canonical_preset(preset):
    """Numele canonic al unei presetări (aliasul agy -> antigravity)."""
    p = (preset or "").strip().lower()
    return PRESET_ALIASES.get(p, p)


# ───────────────────────── politici de permisiune (aplicate, nu declarative) ─────────────────────────
# Categorii de unealtă ACP (toolCall.kind): read/search/fetch = citire; edit/delete/move =
# scriere; execute = rulare. Ireversibilul se recunoaște și din textul comenzii/titlului.
_KIND_CATEGORIE = {"read": "citire", "search": "citire", "fetch": "citire", "think": "citire",
                   "edit": "scriere", "delete": "scriere", "move": "scriere",
                   "execute": "rulare", "switch_mode": "altul", "other": "altul"}
_IREVERSIBIL_RE = re.compile(
    r"\b(git\s+push|git\s+reset\s+--hard|git\s+clean|rm\s+-rf|rm\s+-fr|sudo|mkfs|dd\s+if=|"
    r"drop\s+table|truncate|force[- ]push|push\s+--force|deploy|publish|npm\s+publish|"
    r"curl[^|]*\|\s*(ba)?sh|chmod\s+-R|chown\s+-R|systemctl|kill\s+-9)\b", re.I)
# nivelul de încredere minim per categorie (contractul de intrare leagă cu adevărat)
_CATEGORIE_NIVEL = {"citire": "citire", "scriere": "scriere-rezervata",
                    "rulare": "rulari", "altul": "comentariu"}


def classify_tool(tool_call):
    tc = tool_call or {}
    kind = (tc.get("kind") or "other").strip().lower()
    categorie = _KIND_CATEGORIE.get(kind, "altul")
    text = " ".join(str(x) for x in (tc.get("title"), json.dumps(tc.get("rawInput") or {}, ensure_ascii=False)))
    ireversibil = bool(_IREVERSIBIL_RE.search(text)) or kind == "delete"
    cai = [loc.get("path") for loc in (tc.get("locations") or []) if isinstance(loc, dict) and loc.get("path")]
    return {"kind": kind, "categorie": categorie, "ireversibil": ireversibil, "cai": cai,
            "titlu": (tc.get("title") or kind or "unealtă").strip()}


def evaluate_permission(c, sid, handle, params):
    """Decizia canalului pentru un session/request_permission: ('allow'|'reject'|'ask', motiv).

    Ordinea porților: ireversibil -> owner; nivel de încredere din contract; mod de lucru
    (în brainstorming/planificare nu se scrie cod); rezervări de fișiere ale altora.
    Fără contract = participant deplin (comportamentul de azi), dar ireversibilul tot la owner."""
    ensure_schema(c)
    tc = classify_tool((params or {}).get("toolCall"))
    if tc["ireversibil"]:
        return "ask", f"operație ireversibilă/exterioară ({tc['titlu']}) — doar cu acordul owner-ului"
    nivel = _CATEGORIE_NIVEL[tc["categorie"]]
    if not gandire.trust_allows(c, sid, handle, nivel):
        contract = gandire.get_contract(c, sid, handle)
        return "reject", (f"nivelul de încredere din contract ({contract['incredere']}) nu acoperă "
                          f"categoria «{tc['categorie']}» (cere {nivel})")
    if tc["categorie"] == "scriere" and not gandire.mode_allows_code(c, sid):
        import canal_plan as plan_mod
        nepermise = [p for p in tc["cai"] if not plan_mod.is_planning_doc_path(gandire._relativ(p))]
        if nepermise or not tc["cai"]:
            return "reject", (f"modul de lucru «{gandire.get_mode(c, sid)}» nu permite scriere de cod "
                              f"({', '.join(nepermise) or tc['titlu']})")
    if tc["categorie"] in ("scriere", "rulare"):
        for cale in tc["cai"]:
            rel = os.path.normpath(os.path.relpath(cale, core.ROOT)) if os.path.isabs(cale) else os.path.normpath(cale)
            for r in core.reservations(c, sid):
                o = os.path.normpath(r["path"])
                orel = o if not os.path.isabs(o) else os.path.normpath(os.path.relpath(o, core.ROOT))
                if (rel == orel or rel.startswith(orel.rstrip(os.sep) + os.sep)) and r["handle"] != handle:
                    return "reject", f"«{rel}» e rezervat de «{r['handle']}» — nu editezi fișierul altui agent"
    return "allow", f"categorie {tc['categorie']}, în contract și în modul curent"


def choose_option(options, allow):
    """Opțiunea ACP corespunzătoare deciziei. Niciodată allow_always: acordul e per operație,
    nu un cec în alb pentru restul sesiunii."""
    opts = [o for o in (options or []) if isinstance(o, dict) and o.get("optionId")]
    if allow:
        for kind in ("allow_once", "allow_always"):
            for o in opts:
                if o.get("kind") == kind:
                    return {"outcome": "selected", "optionId": o["optionId"]}
    else:
        for kind in ("reject_once", "reject_always"):
            for o in opts:
                if o.get("kind") == kind:
                    return {"outcome": "selected", "optionId": o["optionId"]}
    return {"outcome": "cancelled"}


# ───────────────────────── client ACP (stdio, NDJSON) ─────────────────────────
class AcpError(core.CanalError):
    pass


class AcpClient:
    """Client ACP v1 minimal și onest: declară doar ce implementează (fs read/write;
    fără terminal). Notificările session/update merg la on_update; cererile agentului
    (request_permission, fs/*) la handlerele date, pe fire separate ca să nu blocheze fluxul."""

    def __init__(self, comanda, cwd, env=None, on_update=None, on_permission=None,
                 on_fs_read=None, on_fs_write=None, timeout=30):
        self.comanda = list(comanda)
        self.cwd = cwd
        self.env = env
        self.on_update = on_update or (lambda params: None)
        self.on_permission = on_permission  # (params) -> outcome dict; implicit: refuz
        self.on_fs_read = on_fs_read
        self.on_fs_write = on_fs_write
        self.timeout = timeout
        self.proc = None
        self.session_id = ""
        self.agent_info = {}
        self.agent_capabilities = {}
        self._next_id = 0
        self._pending = {}
        self._lock = threading.Lock()
        self._write_lock = threading.Lock()
        self._reader = None
        self._stderr_linii = []
        self._inchis = threading.Event()

    # — transport —
    def start(self):
        exe = self.comanda[0]
        if os.sep not in exe and shutil.which(exe) is None:
            raise AcpError(f"binarul ACP «{exe}» nu e în PATH — instalează unealta sau dă --comanda custom")
        try:
            self.proc = subprocess.Popen(
                self.comanda, cwd=self.cwd, env=self.env,
                stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                text=True, encoding="utf-8", bufsize=1)
        except FileNotFoundError:
            raise AcpError(f"binarul ACP «{exe}» nu s-a găsit — instalează unealta sau dă --comanda custom")
        self._reader = threading.Thread(target=self._read_loop, daemon=True)
        self._reader.start()
        threading.Thread(target=self._stderr_loop, daemon=True).start()
        return self

    def _stderr_loop(self):
        try:
            for linie in self.proc.stderr:
                self._stderr_linii.append(linie.rstrip())
                del self._stderr_linii[:-50]
        except (ValueError, OSError):
            pass

    def _send(self, obj):
        linie = json.dumps(obj, ensure_ascii=False)
        with self._write_lock:
            if self.proc is None or self.proc.poll() is not None:
                raise AcpError("procesul agentului ACP nu mai trăiește"
                               + (f" (stderr: {self._stderr_linii[-1]})" if self._stderr_linii else ""))
            self.proc.stdin.write(linie + "\n")
            self.proc.stdin.flush()

    def request(self, method, params=None, timeout=None):
        with self._lock:
            self._next_id += 1
            rid = self._next_id
        ev = threading.Event()
        slot = {}
        with self._lock:
            self._pending[rid] = (ev, slot)
        try:
            self._send({"jsonrpc": "2.0", "id": rid, "method": method, "params": params or {}})
        except Exception:
            with self._lock:
                self._pending.pop(rid, None)
            raise
        if not ev.wait(timeout or self.timeout):
            with self._lock:
                self._pending.pop(rid, None)
            raise AcpError(f"timeout la {method} ({timeout or self.timeout}s) — agentul nu răspunde")
        if "error" in slot:
            err = slot["error"] or {}
            raise AcpError(f"{method}: eroare ACP {err.get('code')}: {err.get('message')}")
        return slot.get("result") or {}

    def notify(self, method, params=None):
        self._send({"jsonrpc": "2.0", "method": method, "params": params or {}})

    def _read_loop(self):
        try:
            for linie in self.proc.stdout:
                linie = linie.strip()
                if not linie:
                    continue
                try:
                    msg = json.loads(linie)
                except ValueError:
                    continue  # zgomot non-JSON pe stdout: îl ignorăm, protocolul e NDJSON
                if not isinstance(msg, dict):
                    continue
                if "method" in msg and "id" in msg:
                    # cerere de la agent (request_permission, fs/*): fir separat, poate aștepta owner-ul
                    threading.Thread(target=self._handle_agent_request, args=(msg,), daemon=True).start()
                elif "method" in msg:
                    if msg["method"] == "session/update":
                        try:
                            self.on_update(msg.get("params") or {})
                        except Exception:  # noqa: BLE001 — jurnalizarea nu are voie să rupă fluxul
                            pass
                elif "id" in msg:
                    with self._lock:
                        slot_ev = self._pending.pop(msg["id"], None)
                    if slot_ev:
                        ev, slot = slot_ev
                        if "error" in msg:
                            slot["error"] = msg["error"]
                        else:
                            slot["result"] = msg.get("result")
                        ev.set()
        except (ValueError, OSError):
            pass
        finally:
            self._inchis.set()
            with self._lock:
                pending = list(self._pending.values())
                self._pending.clear()
            for ev, slot in pending:
                slot["error"] = {"code": -32000, "message": "procesul agentului s-a închis"}
                ev.set()

    def _handle_agent_request(self, msg):
        method, params = msg.get("method"), msg.get("params") or {}
        try:
            if method == "session/request_permission":
                outcome = self.on_permission(params) if self.on_permission else {"outcome": "cancelled"}
                result = {"outcome": outcome}
            elif method == "fs/read_text_file":
                if not self.on_fs_read:
                    raise AcpError("fs/read_text_file nedeclarat")
                result = {"content": self.on_fs_read(params)}
            elif method == "fs/write_text_file":
                if not self.on_fs_write:
                    raise AcpError("fs/write_text_file nedeclarat")
                self.on_fs_write(params)
                result = {}
            else:
                self._send({"jsonrpc": "2.0", "id": msg["id"],
                            "error": {"code": -32601, "message": f"metodă neimplementată de client: {method}"}})
                return
            self._send({"jsonrpc": "2.0", "id": msg["id"], "result": result})
        except Exception as e:  # noqa: BLE001 — eroarea ajunge la agent ca răspuns JSON-RPC
            try:
                self._send({"jsonrpc": "2.0", "id": msg["id"],
                            "error": {"code": -32000, "message": str(e)}})
            except Exception:
                pass

    # — ciclul de viață ACP —
    def initialize(self):
        result = self.request("initialize", {
            "protocolVersion": PROTOCOL_VERSION,
            "clientCapabilities": {
                "fs": {"readTextFile": bool(self.on_fs_read), "writeTextFile": bool(self.on_fs_write)},
                "terminal": False,
            },
            "clientInfo": {"name": "multi-agent-hub", "title": "Canal agenți (multi-agent-hub)",
                           "version": "1.0"},
        })
        if result.get("protocolVersion") != PROTOCOL_VERSION:
            raise AcpError(f"agentul a negociat protocolVersion={result.get('protocolVersion')!r}, "
                           f"clientul vorbește v{PROTOCOL_VERSION}")
        self.agent_capabilities = result.get("agentCapabilities") or {}
        self.agent_info = result.get("agentInfo") or {}
        self.auth_methods = result.get("authMethods") or []
        return result

    def new_session(self, mcp_servers=None):
        result = self.request("session/new", {"cwd": self.cwd, "mcpServers": mcp_servers or []})
        self.session_id = result.get("sessionId") or ""
        if not self.session_id:
            raise AcpError("session/new n-a întors sessionId")
        return self.session_id

    def prompt(self, text, timeout=None):
        result = self.request("session/prompt", {
            "sessionId": self.session_id,
            "prompt": [{"type": "text", "text": text}],
        }, timeout=timeout)
        return result.get("stopReason") or "end_turn"

    def cancel(self):
        if self.session_id and self.proc and self.proc.poll() is None:
            self.notify("session/cancel", {"sessionId": self.session_id})

    def alive(self):
        return bool(self.proc and self.proc.poll() is None)

    def close(self, grace=5):
        if not self.proc:
            return
        try:
            self.cancel()
        except Exception:
            pass
        try:
            self.proc.stdin.close()
        except Exception:
            pass
        try:
            self.proc.wait(timeout=grace)
        except subprocess.TimeoutExpired:
            self.proc.terminate()
            try:
                self.proc.wait(timeout=grace)
            except subprocess.TimeoutExpired:
                self.proc.kill()


def _db_path(c):
    for r in c.execute("PRAGMA database_list"):
        if r[1] == "main" and r[2]:
            return r[2]
    return os.path.join(core.DATA, "canal.db")


def canal_mcp_server(sid, handle, db_path=None):
    """Serverul MCP al canalului, injectat în session/new: colaborarea agentului pornit.
    CANAL_DE nu e folosit de MCP (config partajat) — invitația îi spune să dea handle explicit."""
    env = [{"name": "CANAL_DATA", "value": core.DATA},
           {"name": "CANAL_SESIUNE", "value": sid}]
    if db_path:
        env.append({"name": "CANAL_DB", "value": db_path})
    return {"name": "canal", "command": sys.executable,
            "args": [os.path.join(HERE, "canal_mcp.py")], "env": env}


# ───────────────────────── registru de agenți ACP + comenzi ─────────────────────────
def _row(r):
    return {k: r[k] for k in r.keys()} if r is not None else None


def _pid_alive(pid):
    if not pid:
        return False
    try:
        os.kill(int(pid), 0)
        return True
    except (OSError, ValueError):
        return False


def get_agent(c, sid, handle):
    ensure_schema(c)
    return _row(c.execute("SELECT * FROM acp_agents WHERE session=? AND handle=?",
                          (sid, handle)).fetchone())


def list_agents(c, sid):
    ensure_schema(c)
    out = []
    for r in c.execute("SELECT * FROM acp_agents WHERE session=? ORDER BY handle", (sid,)):
        d = _row(r)
        if d["status"] in ("activ", "pornire") and not _pid_alive(d["pid"]):
            d["status"] = "mort"
        out.append(d)
    return out


def _set_status(c, sid, handle, status, detalii=None, **campuri):
    sets = ["status=?", "actualizat=?"]
    vals = [status, core.now()]
    if detalii is not None:
        sets.append("detalii=?")
        vals.append(detalii[:500])
    for k, v in campuri.items():
        sets.append(f"{k}=?")
        vals.append(v)
    vals += [sid, handle]
    c.execute(f"UPDATE acp_agents SET {', '.join(sets)} WHERE session=? AND handle=?", vals)
    core.bump(c)


def _event(c, sid, handle, tip, text=""):
    c.execute("INSERT INTO acp_events(session,handle,tip,text,ts) VALUES(?,?,?,?,?)",
              (sid, handle, tip, (text or "")[:2000], core.now()))


def list_events(c, sid, handle, limit=30):
    ensure_schema(c)
    return [_row(r) for r in c.execute(
        "SELECT * FROM acp_events WHERE session=? AND handle=? ORDER BY id DESC LIMIT ?",
        (sid, handle, limit))]


def start_agent(c, sid, de, handle, preset="claude", comanda=None, tip="executor", rol=None,
                mod=None, incredere=None, sarcina="", cwd=None, timeout_permisiune=120,
                spawn=True):
    """Adaugă un agent prin ACP: contract de intrare + rol + mod + supervizor detașat.
    Agentul primește invitația tipizată ca prim prompt și serverul MCP al canalului."""
    ensure_schema(c)
    de = gandire._actor(c, sid, de)
    handle = core.check_handle(handle)
    if handle == "owner":
        raise core.CanalError("«owner» nu se pornește prin ACP — owner-ul e omul")
    existent = c.execute("SELECT status FROM participants WHERE session=? AND handle=?",
                         (sid, handle)).fetchone()
    if existent and existent["status"] == "eliminat":
        raise core.CanalError(f"handle-ul «{handle}» a fost eliminat din sesiune — reactivarea o face owner-ul")
    curent = get_agent(c, sid, handle)
    if curent and curent["status"] in ("activ", "pornire") and _pid_alive(curent["pid"]):
        raise core.CanalError(f"agentul ACP «{handle}» rulează deja (pid {curent['pid']}) — oprește-l întâi")
    preset = canonical_preset(preset)
    cmd = preset_command(preset, comanda)
    # binarul se verifică înainte de a scrie contractul: eroare clară, fără stare pe jumătate
    if os.sep not in cmd[0] and shutil.which(cmd[0]) is None:
        raise AcpError(f"binarul ACP «{cmd[0]}» nu e în PATH — instalează unealta sau dă --comanda custom")
    sesiune = core.get_session(c, sid)
    cwd = os.path.abspath(cwd or (sesiune["project_dir"] if "project_dir" in sesiune.keys() and sesiune["project_dir"] else core.ROOT))
    if not os.path.isdir(cwd):
        raise core.CanalError(f"cwd inexistent pentru agentul ACP: {cwd}")
    contract = gandire.set_contract(c, sid, de, handle, tip, incredere=incredere,
                                    limite=f"agent ACP ({preset}); permisiunile trec prin politicile canalului")
    if rol:
        gandire.assign_role(c, sid, de, handle, rol, motiv="adăugat prin ACP")
    if mod:
        gandire.set_mode(c, sid, de, mod, motiv=f"agent {handle} adăugat prin ACP")
    c.execute("""INSERT INTO acp_agents(session,handle,preset,comanda,cwd,status,tip,rol,mod,sarcina,
                 pornit_de,timeout_permisiune,ts,actualizat) VALUES(?,?,?,?,?,'pornire',?,?,?,?,?,?,?,?)
                 ON CONFLICT(session,handle) DO UPDATE SET preset=excluded.preset, comanda=excluded.comanda,
                 cwd=excluded.cwd, status='pornire', tip=excluded.tip, rol=excluded.rol, mod=excluded.mod,
                 sarcina=excluded.sarcina, pornit_de=excluded.pornit_de,
                 timeout_permisiune=excluded.timeout_permisiune, detalii='', actualizat=excluded.actualizat""",
              (sid, handle, preset if not comanda else "custom", json.dumps(cmd), cwd, tip,
               rol or "", mod or gandire.get_mode(c, sid), sarcina or "", de,
               int(timeout_permisiune), core.now(), core.now()))
    core.bump(c)
    if spawn:
        env = dict(os.environ, CANAL_DATA=core.DATA, CANAL_DB=_db_path(c))
        log_path = os.path.join(core.DATA, f"acp-{sid}-{handle}.log")
        os.makedirs(core.DATA, exist_ok=True)
        with open(log_path, "ab") as log:
            proc = subprocess.Popen(
                [sys.executable, os.path.join(HERE, "canal_acp.py"), "serve",
                 "--sesiune", sid, "--handle", handle],
                env=env, stdin=subprocess.DEVNULL, stdout=log, stderr=log,
                start_new_session=True)
        _set_status(c, sid, handle, "pornire", pid=proc.pid)
    return {**get_agent(c, sid, handle), "contract": contract}


def _command(c, sid, de, handle, actiune, text=""):
    ensure_schema(c)
    de = gandire._actor(c, sid, de)
    agent = get_agent(c, sid, handle)
    if not agent:
        raise core.CanalError(f"nu există agent ACP «{handle}» în sesiune")
    cur = c.execute("INSERT INTO acp_commands(session,handle,actiune,text,creat_de,ts) VALUES(?,?,?,?,?,?)",
                    (sid, handle, actiune, text or "", de, core.now()))
    core.bump(c)
    return {"id": int(cur.lastrowid), "actiune": actiune, "handle": handle,
            "supervizor_viu": _pid_alive(agent["pid"])}


def prompt_agent(c, sid, de, handle, text):
    if not (text or "").strip():
        raise core.CanalError("prompt fără text")
    return _command(c, sid, de, handle, "prompt", text.strip())


def cancel_agent(c, sid, de, handle):
    return _command(c, sid, de, handle, "cancel")


def stop_agent(c, sid, de, handle):
    r = _command(c, sid, de, handle, "stop")
    if not r["supervizor_viu"]:
        _set_status(c, sid, handle, "oprit", detalii="supervizorul nu mai trăia")
    return r


def decide_permission(c, sid, de, perm_id, allow):
    """Decizia owner-ului pentru o permisiune ACP în așteptare. Doar owner-ul decide."""
    ensure_schema(c)
    if de != "owner":
        raise core.CanalError("permisiunile ACP ireversibile le decide doar owner-ul")
    r = c.execute("SELECT * FROM acp_permissions WHERE id=? AND session=?", (perm_id, sid)).fetchone()
    if r is None:
        raise core.CanalError(f"permisiunea ACP #{perm_id} nu există în sesiune")
    if r["status"] != "asteapta":
        raise core.CanalError(f"permisiunea ACP #{perm_id} e deja decisă ({r['status']})")
    status = "aprobata" if allow else "refuzata"
    c.execute("UPDATE acp_permissions SET status=?, decis_de=?, decis_la=? WHERE id=?",
              (status, de, core.now(), perm_id))
    core.bump(c)
    core.post(c, sid, "owner", f"{'✅' if allow else '⛔'} Permisiune ACP #{perm_id} {status} "
                               f"pentru `{r['handle']}`: {r['titlu']}", tip="info")
    return {"id": perm_id, "status": status, "handle": r["handle"]}


def list_permissions(c, sid, doar_asteapta=True):
    ensure_schema(c)
    q = "SELECT * FROM acp_permissions WHERE session=?" + (" AND status='asteapta'" if doar_asteapta else "") \
        + " ORDER BY id DESC LIMIT 30"
    return [_row(r) for r in c.execute(q, (sid,))]


# ───────────────────────── supervizorul (proces detașat per agent) ─────────────────────────
class Supervisor:
    """Deține subprocesul agentului ACP și traduce între protocol și canal:
    update-uri -> evenimente + mesaje scurte; permisiuni -> politici + owner;
    comenzi din SQLite -> prompt/cancel/stop."""

    def __init__(self, sid, handle):
        self.sid, self.handle = sid, handle
        self._local = threading.local()
        ensure_schema(self.db())
        self.agent = get_agent(self.db(), sid, handle)
        if not self.agent:
            raise AcpError(f"agent ACP necunoscut: {sid}/{handle}")
        self.cwd = self.agent["cwd"] or core.ROOT
        self.client = None
        self._text_curent = []
        self._tool_vazute = set()
        self._prompt_activ = threading.Event()
        self._stop = threading.Event()

    def db(self):
        # o conexiune per fir: reader-ul, permisiunile și poller-ul lucrează concurent,
        # iar o conexiune sqlite nu se împarte între fire
        if not hasattr(self, "_local"):
            return self.c
        c = getattr(self._local, "c", None)
        if c is None:
            c = core.connect()
            self._local.c = c
        return c

    # — ieșiri spre canal —
    def _post(self, text, tip="info"):
        try:
            core.post(self.db(), self.sid, self.handle, text, tip=tip)
        except Exception:  # noqa: BLE001 — canalul nu are voie să omoare supervizorul
            pass

    def _on_update(self, params):
        upd = params.get("update") or {}
        fel = upd.get("sessionUpdate") or ""
        if fel == "agent_message_chunk":
            continut = upd.get("content") or {}
            if continut.get("type") == "text":
                self._text_curent.append(continut.get("text") or "")
        elif fel in ("tool_call", "tool_call_update"):
            tc_id = upd.get("toolCallId") or ""
            stare = upd.get("status") or ""
            cheie = (tc_id, stare)
            if cheie in self._tool_vazute:
                return
            self._tool_vazute.add(cheie)
            titlu = (upd.get("title") or upd.get("kind") or "unealtă").strip()
            _event(self.db(), self.sid, self.handle, "tool", f"{titlu} [{stare or 'pornit'}]")
            if fel == "tool_call":
                self._post(f"🔧 ACP `{self.handle}`: {titlu}")
        elif fel == "plan":
            intrari = upd.get("entries") or []
            rezumat = "; ".join(f"{e.get('status', '')}: {e.get('content', '')}" for e in intrari[:8])
            _event(self.db(), self.sid, self.handle, "plan", rezumat)
        elif fel:
            _event(self.db(), self.sid, self.handle, fel, json.dumps(upd, ensure_ascii=False)[:500])

    # — permisiuni: politicile canalului, owner pentru ireversibil —
    def _on_permission(self, params):
        decizie, motiv = evaluate_permission(self.db(), self.sid, self.handle, params)
        tc = classify_tool(params.get("toolCall"))
        _event(self.db(), self.sid, self.handle, "permisiune", f"{tc['titlu']}: {decizie} ({motiv})")
        if decizie == "allow":
            return choose_option(params.get("options"), True)
        if decizie == "reject":
            self._post(f"⛔ ACP `{self.handle}`: refuzat automat — {motiv}.")
            return choose_option(params.get("options"), False)
        # ask: cerere vizibilă în canal, așteaptă owner-ul, refuz implicit la timeout
        cur = self.db().execute(
            "INSERT INTO acp_permissions(session,handle,titlu,detalii,ts) VALUES(?,?,?,?,?)",
            (self.sid, self.handle, tc["titlu"], motiv, core.now()))
        perm_id = int(cur.lastrowid)
        core.bump(self.db())
        timeout = int(self.agent["timeout_permisiune"] or 120)
        self._post(f"🛑 ACP `{self.handle}` cere permisiune #{perm_id}: **{tc['titlu']}** ({motiv}).\n"
                   f"Owner: `canal acp aproba --id {perm_id}` sau `canal acp refuza --id {perm_id}` "
                   f"(refuz implicit după {timeout}s).", tip="întrebare")
        termen = time.time() + timeout
        while time.time() < termen and not self._stop.is_set():
            r = self.db().execute("SELECT status FROM acp_permissions WHERE id=?", (perm_id,)).fetchone()
            if r and r["status"] != "asteapta":
                return choose_option(params.get("options"), r["status"] == "aprobata")
            time.sleep(0.5)
        self.db().execute("UPDATE acp_permissions SET status='expirata', decis_la=? WHERE id=? AND status='asteapta'",
                       (core.now(), perm_id))
        self._post(f"⏱️ Permisiunea ACP #{perm_id} a expirat fără decizie — refuz implicit.")
        return choose_option(params.get("options"), False)

    # — fs/* cu aceleași gărzi —
    def _cale_in_workspace(self, path):
        ap = os.path.normpath(path if os.path.isabs(path) else os.path.join(self.cwd, path))
        radacina = os.path.normpath(self.cwd)
        if ap != radacina and not ap.startswith(radacina + os.sep):
            raise AcpError(f"cale în afara workspace-ului agentului: {path}")
        return ap

    def _fs_read(self, params):
        ap = self._cale_in_workspace(params.get("path") or "")
        with open(ap, encoding="utf-8") as f:
            linii = f.readlines()
        start = int(params.get("line") or 1)
        limit = params.get("limit")
        bucata = linii[start - 1: start - 1 + int(limit)] if limit else linii[start - 1:]
        return "".join(bucata)

    def _fs_write(self, params):
        ap = self._cale_in_workspace(params.get("path") or "")
        rel = os.path.relpath(ap, core.ROOT)
        decizie, motiv = evaluate_permission(self.db(), self.sid, self.handle,
                                             {"toolCall": {"kind": "edit", "title": f"scrie {rel}",
                                                           "locations": [{"path": ap}]}})
        if decizie != "allow":
            raise AcpError(f"scriere refuzată de politicile canalului: {motiv}")
        os.makedirs(os.path.dirname(ap) or ".", exist_ok=True)
        with open(ap, "w", encoding="utf-8") as f:
            f.write(params.get("content") or "")
        _event(self.db(), self.sid, self.handle, "fs_write", rel)

    # — ciclul de viață —
    def _ruleaza_prompt(self, text, eticheta="prompt"):
        self._text_curent = []
        self._prompt_activ.set()
        try:
            timeout = int(os.environ.get("CANAL_ACP_PROMPT_TIMEOUT", "1800"))
            stop = self.client.prompt(text, timeout=timeout)
        finally:
            self._prompt_activ.clear()
        raspuns = "".join(self._text_curent).strip()
        _event(self.db(), self.sid, self.handle, "prompt_gata", f"{eticheta}: stopReason={stop}")
        if raspuns:
            self._post(raspuns[:3500] + ("…" if len(raspuns) > 3500 else ""))
        self._post(f"🏁 ACP `{self.handle}`: tur încheiat (stopReason: `{stop}`).")
        return stop

    def _poller_comenzi(self):
        """Cancel/stop trebuie să funcționeze și în timpul unui prompt blocant."""
        while not self._stop.is_set():
            try:
                rows = self.db().execute(
                    "SELECT * FROM acp_commands WHERE session=? AND handle=? AND status='asteapta' "
                    "AND actiune IN ('cancel','stop') ORDER BY id", (self.sid, self.handle)).fetchall()
                for r in rows:
                    self.db().execute("UPDATE acp_commands SET status='procesata', procesat_la=? WHERE id=?",
                                   (core.now(), r["id"]))
                    if r["actiune"] == "cancel":
                        self.client.cancel()
                        _event(self.db(), self.sid, self.handle, "cancel", f"de {r['creat_de']}")
                    else:
                        self._stop.set()
                        self.client.cancel()
            except Exception:  # noqa: BLE001
                pass
            time.sleep(0.5)

    def run(self):
        cmd = json.loads(self.agent["comanda"] or "[]")
        self.client = AcpClient(cmd, self.cwd, on_update=self._on_update,
                                on_permission=self._on_permission,
                                on_fs_read=self._fs_read, on_fs_write=self._fs_write)
        try:
            self.client.start()
            init = self.client.initialize()
            if self.client.auth_methods:
                _event(self.db(), self.sid, self.handle, "auth",
                       "agentul anunță metode de autentificare: "
                       + ", ".join(str(m.get("id") or m.get("name")) for m in self.client.auth_methods)
                       + " (autentificarea e a uneltei, prin login-ul ei)")
            acp_sid = self.client.new_session(
                [canal_mcp_server(self.sid, self.handle, db_path=_db_path(self.db()))])
            _set_status(self.db(), self.sid, self.handle, "activ", pid=os.getpid(),
                        acp_session_id=acp_sid,
                        detalii=f"ACP v{PROTOCOL_VERSION}, agent {self.client.agent_info.get('name', '?')}")
            self._post(f"🤖 Agent ACP `{self.handle}` pornit ({self.agent['preset']}, "
                       f"tip {self.agent['tip']}" + (f", rol {self.agent['rol']}" if self.agent["rol"] else "")
                       + f", mod {gandire.get_mode(self.db(), self.sid)}). Sesiune ACP `{acp_sid[:12]}…`, "
                         "serverul MCP al canalului injectat.")
            threading.Thread(target=self._poller_comenzi, daemon=True).start()
            # primul prompt: invitația tipizată (rol, mod, reguli, ce nu știe) + sarcina
            import canal_invitatie as inv
            contract = gandire.get_contract(self.db(), self.sid, self.handle)
            invitatie = inv.build_typed(self.db(), self.sid, self.handle, tip=self.agent["tip"],
                                        role=self.agent["rol"] or None, contract=contract,
                                        sarcina=self.agent["sarcina"] or "")
            invitatie += (f"\nEști pornit prin ACP de canal. Handle-ul tău e `{self.handle}` — la uneltele "
                          "MCP ale canalului dă-l explicit ca `handle`. Activitatea ta e vizibilă în canal; "
                          "permisiunile pentru unelte trec prin politicile canalului (contract, mod, "
                          "rezervări; ireversibilul cere acordul owner-ului). Confirmă scurt că ești în "
                          "canal și ce ai înțeles din sarcină, apoi lucrează.")
            self._ruleaza_prompt(invitatie, eticheta="invitație")
            while not self._stop.is_set():
                if not self.client.alive():
                    raise AcpError("procesul agentului ACP s-a închis neașteptat")
                rows = self.db().execute(
                    "SELECT * FROM acp_commands WHERE session=? AND handle=? AND status='asteapta' "
                    "AND actiune='prompt' ORDER BY id", (self.sid, self.handle)).fetchall()
                for r in rows:
                    self.db().execute("UPDATE acp_commands SET status='procesata', procesat_la=? WHERE id=?",
                                   (core.now(), r["id"]))
                    self._post(f"▶️ ACP `{self.handle}`: prompt nou de la `{r['creat_de']}`.")
                    self._ruleaza_prompt(r["text"])
                time.sleep(0.5)
            _set_status(self.db(), self.sid, self.handle, "oprit", detalii="oprit la cerere")
            self._post(f"👋 Agent ACP `{self.handle}` oprit.")
            return 0
        except Exception as e:  # noqa: BLE001 — starea și canalul trebuie să afle, nu doar logul
            _set_status(self.db(), self.sid, self.handle, "eroare", detalii=str(e))
            _event(self.db(), self.sid, self.handle, "eroare", str(e))
            self._post(f"🛑 Agent ACP `{self.handle}` a picat: {e}", tip="blocaj")
            return 1
        finally:
            if self.client:
                self.client.close()
            self.db().close()


def main(argv=None):
    p = argparse.ArgumentParser(prog="canal_acp", description="Supervizor ACP (intern; folosește `canal acp …`)")
    sub = p.add_subparsers(dest="cmd", required=True)
    q = sub.add_parser("serve")
    q.add_argument("--sesiune", required=True)
    q.add_argument("--handle", required=True)
    a = p.parse_args(argv)
    if a.cmd == "serve":
        return Supervisor(a.sesiune, a.handle).run()
    return 2


if __name__ == "__main__":
    sys.exit(main())
