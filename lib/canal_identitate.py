"""Identitatea agentului, legată de sesiunea clientului (ZCode, Claude Code, Antigravity).

Un agent nu poate conta pe variabile de mediu între apeluri, iar hook-urile clientului nu pot primi `--de`.
Clientul dă în schimb fiecărei sesiuni un id stabil: ZCode și Claude Code îl pun în mediu (`ZCODE_SESSION_ID`,
`CLAUDE_SESSION_ID`, `CLAUDE_CODE_SESSION_ID`) și în JSON-ul de pe stdin al hook-urilor (`session_id`);
Antigravity îl trimite numai în JSON-ul de la hook (`conversationId`). `canal intra` leagă handle-ul de acel id,
în `data/conv_handles.json`, iar de acolo îl găsesc hook-urile și comenzile, fără `CANAL_DE`.

Pentru Antigravity, unde agentul nu-și vede id-ul conversației, hook-urile fără identitate notează id-ul în
`data/conv_pending.json`; dacă există un singurul așteptând, `canal intra` (fără id în mediu) se leagă la el.

Subagenții (ZCode): un subagent are sesiunea lui de client, «sess_subagent_» + id-ul agentului, și ZCode îl ține
într-un dosar numit după sesiunea părintelui (~/.zcode/cli/agents/<sesiunea părinte>/<id agent>/). Hook-urile de
proiect nu se declanșează pentru uneltele unui subagent (verificat la 17.12.2026), deci el nu poate fi oprit de la
editare; la comenzile `canal` însă moștenește handle-ul părintelui, iar mesajele lui primesc o semnătură vizibilă.
"""
import json
import os
import re
import tempfile
import time

import canal_core as core

ENV_KEYS = ("ZCODE_SESSION_ID", "CLAUDE_SESSION_ID", "CLAUDE_CODE_SESSION_ID")
JSON_KEYS = ("session_id", "sessionId", "conversationId")
ID_RE = re.compile(r"^[A-Za-z0-9_.:\-]{1,120}$")
PENDING_MAX_AGE = 24 * 3600  # un id notat acum o zi nu mai e «în așteptare»
SUB_PREFIX = "sess_subagent_"  # ZCode: sesiunea unui subagent = prefix + id-ul agentului
SEMN_SUBAGENT = "(scris de un subagent al lui «{de}»)"


def _store(name):
    return os.path.join(core.DATA, name)


def _read(name):
    try:
        with open(_store(name), encoding="utf-8") as f:
            v = json.load(f)
        return v if isinstance(v, dict) else {}
    except (OSError, ValueError):
        return {}


def _write(name, obj):
    os.makedirs(core.DATA, exist_ok=True)
    fd, tmp = tempfile.mkstemp(dir=core.DATA, prefix=".ident-", suffix=".tmp")
    with os.fdopen(fd, "w", encoding="utf-8") as f:
        json.dump(obj, f, ensure_ascii=False, indent=1)
    os.replace(tmp, _store(name))


def client_id(payload=None, env=None):
    """id-ul sesiunii de client: întâi din JSON-ul hook-ului, apoi din mediu; '' dacă nu există niciunul."""
    for k in JSON_KEYS:
        v = (payload or {}).get(k)
        if v and ID_RE.match(str(v)):
            return str(v)
    for k in ENV_KEYS:
        v = (os.environ if env is None else env).get(k)
        if v and ID_RE.match(v.strip()):
            return v.strip()
    return ""


def _handle_of(v):
    """Valoarea din mapă acceptă și formatul vechi (doar handle-ul, ca șir)."""
    return v.get("de", "") if isinstance(v, dict) else (v or "")


def lookup(cid, sid=None):
    """Handle-ul legat de sesiunea de client [cid]; cu [sid], doar dacă legătura e pe aceeași sesiune de canal.
    Un subagent ZCode fără legătură proprie vorbește ca părintele lui."""
    if not cid:
        return ""
    v = _read("conv_handles.json").get(cid)
    if isinstance(v, dict) and sid and v.get("s") and v["s"] != sid:
        return ""
    direct = _handle_of(v)
    if direct:
        return direct
    parinte = parintele(cid)
    return lookup(parinte, sid) if parinte and parinte != cid else ""


def session_of(cid):
    """Sesiunea de canal în care a intrat sesiunea de client [cid] (sau părintele ei); '' dacă nu e legată."""
    v = _read("conv_handles.json").get(cid) if cid else None
    if isinstance(v, dict) and v.get("s"):
        return v["s"]
    parinte = parintele(cid) if cid else ""
    return session_of(parinte) if parinte and parinte != cid else ""


# ───────────────────────── subagenții (ZCode) ─────────────────────────
def _dosarul_agentilor():
    return os.path.join(os.path.expanduser("~"), ".zcode", "cli", "agents")


def e_subagent(cid):
    """Sesiunea de client [cid] e un subagent ZCode: «sess_subagent_» + id-ul agentului."""
    return bool(cid) and cid.startswith(SUB_PREFIX) and len(cid) > len(SUB_PREFIX)


def parintele(cid):
    """Sesiunea de client a părintelui unui subagent ZCode. ZCode ține subagentul într-un dosar numit după părinte
    (~/.zcode/cli/agents/<sesiunea părinte>/<id agent>/); '' dacă nu e subagent sau dosarul nu se găsește."""
    if not e_subagent(cid):
        return ""
    agent = cid[len(SUB_PREFIX):]
    radacina = _dosarul_agentilor()
    try:
        for parinte in os.listdir(radacina):
            if os.path.isdir(os.path.join(radacina, parinte, agent)):
                return parinte
    except OSError:
        pass
    return ""


def mostenita(cid, sid=None):
    """True dacă [cid] e un subagent fără legătură proprie, care vorbește prin identitatea părintelui lui."""
    if not e_subagent(cid):
        return False
    v = _read("conv_handles.json").get(cid)
    return not _handle_of(v) and bool(lookup(cid, sid))


def semneaza(cid, de, text, sid=None):
    """Mesajul unui subagent care vorbește ca părintele să se vadă că nu e al părintelui însuși: o semnătură la final.
    Cine citește știe cui îi e adresat răspunsul, iar părintele rămâne cel răspunzător de subagentul lui."""
    if mostenita(cid, sid) and SEMN_SUBAGENT.format(de=de) not in (text or ""):
        return (text or "").rstrip() + "\n" + SEMN_SUBAGENT.format(de=de)
    return text


def bind(handle, sid, cid):
    """Leagă (sau re-leagă) sesiunea de client la handle. True dacă mapă s-a schimbat."""
    name = "conv_handles.json"
    m = _read(name)
    v = m.get(cid)
    if isinstance(v, dict) and v.get("de") == handle and v.get("s") == sid:
        return False
    m[cid] = {"de": handle, "s": sid, "ts": core.now()}
    _write(name, m)
    return True


def unbind(handle, sid):
    """Scoate legăturile handle-ului [handle] din sesiunea [sid] de canal: un participant ieșit (`canal iesi`)
    nu mai e găsit de hook-urile și comenzile din sesiunile lui de client. Întoarce câte legături au fost scoase."""
    name = "conv_handles.json"
    m = _read(name)
    rest = {k: v for k, v in m.items() if not (isinstance(v, dict) and v.get("de") == handle and v.get("s") == sid)}
    if rest != m:
        _write(name, rest)
    return len(m) - len(rest)


def resolve(handle, sid, payload=None, env=None):
    """Cine vorbește: handle-ul dat explicit, altfel $CANAL_DE, altfel cel legat sesiunii clientului."""
    h = (handle or "").strip() or (os.environ if env is None else env).get("CANAL_DE", "").strip()
    return h or lookup(client_id(payload, env), sid)


# ───────────────────────── Antigravity: id-ul conversației, notat de hook-uri ─────────────────────────
def pending_add(cid):
    if not cid:
        return
    name = "conv_pending.json"
    m = _read(name)
    m[cid] = time.time()
    _write(name, {k: t for k, t in m.items() if time.time() - t <= PENDING_MAX_AGE})


def pending_one(sid, handle=""):
    """Singurul id de conversație care așteaptă și nu e legat deja la altcineva; '' dacă sunt 0 sau mai multe."""
    now = time.time()
    m = _read("conv_handles.json")
    ids = [k for k, t in _read("conv_pending.json").items()
           if now - t <= PENDING_MAX_AGE
           and not (isinstance(m.get(k), dict) and m[k].get("s") == sid)   # legat la sesiunea asta de canal
           and (not handle or _handle_of(m.get(k)) in ("", handle))]      # sau legat la alt handle
    return ids[0] if len(ids) == 1 else ""


def pending_clear(cid):
    name = "conv_pending.json"
    m = _read(name)
    if cid in m:
        del m[cid]
        _write(name, m)
