"""Imagini și fișiere atașate unui mesaj către agenți.

Fișierul se păstrează în baza de date; textul mesajului primește un marcaj `[[atasament:ID:nume]]`
(deci nu există o clipă în care mesajul e livrat fără atașament). La livrare, supervizorul îl
înlocuiește cu `[📎 nume]` și adaugă blocurile ACP potrivite capabilităților agentului: imaginea doar
dacă agentul anunță `promptCapabilities.image`, fișierul ca resursă încorporată dacă anunță
`embeddedContext`, altfel ca text în prompt. Fișierele cu nume de secret nu se atașează."""

import base64
import binascii
import os
import re

import canal_core as core

MAX_PE_MESAJ = 4
MAX_IMAGINE = 1_200_000  # octeți; cererea API are oricum plafon de 2 MiB, iar base64 umflă cu o treime
MAX_FISIER = 200_000
BUGET_TEXT = 60_000  # caractere de fișiere trimise ca text într-un singur prompt
TIPURI_IMAGINE = {"image/png", "image/jpeg", "image/webp", "image/gif"}
EXTENSII_TEXT = {".md", ".txt", ".json", ".csv", ".log", ".diff", ".patch", ".py", ".ts", ".tsx", ".js", ".jsx",
                 ".rs", ".toml", ".yaml", ".yml", ".html", ".css", ".sh", ".sql", ".xml", ".ini", ".conf"}
_MARCAJ = re.compile(r"\[\[atasament:(\d+):([^\]\n]*)\]\]")
_SECRET = re.compile(r"(^|/)(\.env(\..*)?|.*\.(pem|key|p12|pfx|kdbx)|id_(rsa|dsa|ecdsa|ed25519)|"
                     r"credentials(\..*)?|secrets?\.[a-z]+|\.netrc|\.npmrc)$", re.I)


def ensure_schema(c):
    c.execute("CREATE TABLE IF NOT EXISTS message_attachments(id INTEGER PRIMARY KEY AUTOINCREMENT, "
              "session TEXT NOT NULL, name TEXT NOT NULL, mime TEXT NOT NULL, kind TEXT NOT NULL, "
              "size INTEGER NOT NULL, data BLOB NOT NULL, de TEXT NOT NULL, ts TEXT NOT NULL)")


def _nume(brut):
    nume = os.path.basename(str(brut or "").replace("\\", "/"))
    nume = re.sub(r"[\[\]:\r\n\0]", "_", nume).strip()[:60]
    return nume or "fisier"


def salveaza(c, sid, de, lista):
    """Validează și păstrează atașamentele; întoarce marcajele de pus în text."""
    if not lista:
        return []
    if not isinstance(lista, list) or len(lista) > MAX_PE_MESAJ:
        raise core.CanalError(f"cel mult {MAX_PE_MESAJ} atașamente pe mesaj")
    ensure_schema(c)
    pregatite = []
    for a in lista:
        if not isinstance(a, dict):
            raise core.CanalError("atașament invalid")
        nume = _nume(a.get("name"))
        mime = str(a.get("mime") or "").lower()
        try:
            brut = base64.b64decode(a.get("data") or "", validate=True)
        except (binascii.Error, ValueError):
            raise core.CanalError(f"«{nume}»: conținutul nu e base64 valid")
        if _SECRET.search(nume):
            raise core.CanalError(f"«{nume}» seamănă a fișier cu secrete: nu îl atașez")
        if mime in TIPURI_IMAGINE:
            kind, limita = "imagine", MAX_IMAGINE
        elif os.path.splitext(nume)[1].lower() in EXTENSII_TEXT:
            kind, limita, mime = "fisier", MAX_FISIER, "text/plain"
            try:
                brut.decode("utf-8")
            except UnicodeDecodeError:
                raise core.CanalError(f"«{nume}» nu e text UTF-8")
        else:
            raise core.CanalError(f"«{nume}»: se atașează imagini (png, jpeg, webp, gif) sau fișiere text")
        if not brut or len(brut) > limita:
            raise core.CanalError(f"«{nume}» e {'gol' if not brut else 'prea mare'} (maxim {limita // 1000} kB)")
        pregatite.append((nume, mime, kind, brut))
    marcaje = []
    for nume, mime, kind, brut in pregatite:
        cur = c.execute("INSERT INTO message_attachments(session,name,mime,kind,size,data,de,ts) VALUES(?,?,?,?,?,?,?,?)",
                        (sid, nume, mime, kind, len(brut), brut, de, core.now()))
        marcaje.append(f"[[atasament:{cur.lastrowid}:{nume}]]")
    return marcaje


def ia(c, sid, aid):
    ensure_schema(c)
    r = c.execute("SELECT * FROM message_attachments WHERE session=? AND id=?", (sid, int(aid))).fetchone()
    if not r:
        raise core.CanalError("atașament inexistent")
    return {"id": r["id"], "name": r["name"], "mime": r["mime"], "kind": r["kind"], "size": r["size"],
            "data": base64.b64encode(r["data"]).decode("ascii")}


def ids_din(texte):
    return [int(m.group(1)) for t in texte for m in _MARCAJ.finditer(t or "")]


def curata(text):
    """Marcajul din text devine ceva ce se citește: `[📎 nume]`."""
    return _MARCAJ.sub(lambda m: f"[📎 {m.group(2)}]", text or "")


def curata_in(obiect):
    """La fel, în orice structură de liste/dicționare/șiruri (de ex. conversația trimisă modelului local)."""
    if isinstance(obiect, str):
        return curata(obiect)
    if isinstance(obiect, list):
        return [curata_in(x) for x in obiect]
    if isinstance(obiect, dict):
        return {k: curata_in(v) for k, v in obiect.items()}
    return obiect


def blocuri(c, sid, ids, suporta_imagine, suporta_resursa):
    """Blocurile ACP pentru atașamente, după ce poate agentul. Ce nu se poate trimite devine o notă text."""
    ensure_schema(c)
    ies, ramas = [], BUGET_TEXT
    for aid in dict.fromkeys(ids):
        r = c.execute("SELECT * FROM message_attachments WHERE session=? AND id=?", (sid, aid)).fetchone()
        if not r:
            continue
        if r["kind"] == "imagine":
            if suporta_imagine:
                ies.append({"type": "image", "mimeType": r["mime"], "data": base64.b64encode(r["data"]).decode("ascii")})
            else:
                ies.append({"type": "text", "text": f"[📎 {r['name']}: imagine neacceptată; agentul acesta nu primește imagini]"})
            continue
        text = r["data"].decode("utf-8", "replace")
        if suporta_resursa:
            ies.append({"type": "resource", "resource": {"uri": f"aitalk://atasament/{r['id']}/{r['name']}",
                                                         "mimeType": "text/plain", "text": text}})
        else:
            parte = text[:max(0, ramas)]
            ramas -= len(parte)
            ies.append({"type": "text", "text": f"[📎 {r['name']}]\n```\n{parte}\n```"
                        + ("\n(… tăiat)" if len(parte) < len(text) else "")})
    return ies
