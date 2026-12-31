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
MAX_IMAGINE_AGENT = 4_000_000  # imaginile generate de agenți sau din proiect (se afișează, nu se trimit înapoi la modele)
BUGET_TEXT = 60_000  # caractere de fișiere trimise ca text într-un singur prompt
TIPURI_IMAGINE = {"image/png", "image/jpeg", "image/webp", "image/gif"}
EXTENSII_TEXT = {".md", ".txt", ".json", ".csv", ".log", ".diff", ".patch", ".py", ".ts", ".tsx", ".js", ".jsx",
                 ".rs", ".toml", ".yaml", ".yml", ".html", ".css", ".sh", ".sql", ".xml", ".ini", ".conf"}
_MARCAJ = re.compile(r"\[\[atasament:(\d+):([^\]\n]*)\]\]")
_MARCAJ_MD = re.compile(r"!\[[^\]\n]*\]\(atasament:(\d+)\)")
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
        if kind == "fisier":
            # și conținutul, nu doar numele: un fișier cu nume inocent poate purta un secret evident
            secret = core.continut_secret_evident(brut.decode("utf-8"))
            if secret:
                raise core.CanalError(f"«{nume}»: conține un secret evident ({secret}) — nu îl atașez")
        if not brut or len(brut) > limita:
            raise core.CanalError(f"«{nume}» e {'gol' if not brut else 'prea mare'} (maxim {limita // 1000} kB)")
        pregatite.append((nume, mime, kind, brut))
    marcaje = []
    for nume, mime, kind, brut in pregatite:
        cur = c.execute("INSERT INTO message_attachments(session,name,mime,kind,size,data,de,ts) VALUES(?,?,?,?,?,?,?,?)",
                        (sid, nume, mime, kind, len(brut), brut, de, core.now()))
        marcaje.append(f"[[atasament:{cur.lastrowid}:{nume}]]")
    return marcaje


def sterge_nefolosite(c, sid, marcaje):
    """Scoate atașamentele pe care niciun mesaj nu le pomenește (postare refuzată sau retrimisă)."""
    for marcaj in marcaje:
        m = _MARCAJ.search(marcaj)
        if m and not c.execute("SELECT 1 FROM messages WHERE session=? AND instr(text, ?) > 0 LIMIT 1",
                               (sid, f"[[atasament:{m.group(1)}:")).fetchone():
            c.execute("DELETE FROM message_attachments WHERE session=? AND id=?", (sid, int(m.group(1))))


def ia(c, sid, aid):
    ensure_schema(c)
    r = c.execute("SELECT * FROM message_attachments WHERE session=? AND id=?", (sid, int(aid))).fetchone()
    if not r:
        raise core.CanalError("atașament inexistent")
    return {"id": r["id"], "name": r["name"], "mime": r["mime"], "kind": r["kind"], "size": r["size"],
            "data": base64.b64encode(r["data"]).decode("ascii")}


_SEMNATURI = {"image/png": (b"\x89PNG\r\n\x1a\n",), "image/jpeg": (b"\xff\xd8\xff",),
              "image/gif": (b"GIF87a", b"GIF89a")}
_EXT_IMAGINE = {".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif",
                ".webp": "image/webp"}


def _semnatura_ok(mime, brut):
    """Conținutul chiar e imaginea declarată (nu HTML/SVG cu extensie de imagine)."""
    if mime == "image/webp":
        return brut[:4] == b"RIFF" and brut[8:12] == b"WEBP"
    return any(brut.startswith(s) for s in _SEMNATURI.get(mime, ()))


def salveaza_imagine(c, sid, de, mime, data_b64, nume):
    """Imagine primită de la un agent (bloc ACP `image`): se păstrează ca atașament al sesiunii și se
    întoarce marcajul markdown `![nume](atasament:ID)`. Ce nu e png/jpeg/gif/webp valid sau e prea mare → None
    (SVG nu se acceptă: poate purta script)."""
    mime = str(mime or "").lower()
    if mime not in TIPURI_IMAGINE:
        return None
    try:
        brut = base64.b64decode(data_b64 or "", validate=True)
    except (binascii.Error, ValueError, TypeError):
        return None
    if not brut or len(brut) > MAX_IMAGINE_AGENT or not _semnatura_ok(mime, brut):
        return None
    ensure_schema(c)
    nume = _nume(nume or "imagine")
    cur = c.execute("INSERT INTO message_attachments(session,name,mime,kind,size,data,de,ts) VALUES(?,?,?,?,?,?,?,?)",
                    (sid, nume, mime, "imagine", len(brut), brut, de, core.now()))
    return f"![{nume}](atasament:{cur.lastrowid})"


def imagine_proiect(c, sid, cale):
    """Imaginea de la `cale` (relativă la proiectul sesiunii sau la folderul documentelor sesiunii),
    pentru `![alt](cale)` din mesaje și documente. Rămâne strict în interiorul rădăcinii acceptate
    (symlink-urile se rezolvă), doar png/jpeg/gif/webp cu semnătură corectă, fără nume de secrete."""
    cale = str(cale or "").strip()
    if not cale or "\0" in cale:
        raise core.CanalError("cale de imagine lipsă")
    radacina = core.session_root(c, sid)
    docs_rad = os.path.realpath(core.docs_dir(sid))
    real = os.path.realpath(cale if os.path.isabs(cale) else os.path.join(radacina, cale))
    in_proiect = real == radacina or real.startswith(radacina + os.sep)
    if not in_proiect:
        raise core.CanalError("imaginea trebuie să fie în proiectul sesiunii")
    if not os.path.isfile(real) and not os.path.isabs(cale):
        alt = os.path.realpath(os.path.join(docs_rad, cale))
        if (alt == docs_rad or alt.startswith(docs_rad + os.sep)) and os.path.isfile(alt):
            real, radacina = alt, docs_rad
    rel = os.path.relpath(real, radacina)
    mime = _EXT_IMAGINE.get(os.path.splitext(real)[1].lower())
    if not mime:
        raise core.CanalError("se afișează doar imagini png, jpeg, gif sau webp")
    if _SECRET.search(rel):
        raise core.CanalError("seamănă a fișier cu secrete: nu îl afișez")
    if not os.path.isfile(real):
        raise core.CanalError(f"imaginea «{rel}» nu există")
    if os.path.getsize(real) > MAX_IMAGINE_AGENT:
        raise core.CanalError(f"«{rel}» e prea mare (maxim {MAX_IMAGINE_AGENT // 1_000_000} MB)")
    with open(real, "rb") as f:
        brut = f.read(MAX_IMAGINE_AGENT + 1)
    if not brut or len(brut) > MAX_IMAGINE_AGENT or not _semnatura_ok(mime, brut):
        raise core.CanalError(f"«{rel}» nu e o imagine {mime.split('/')[1]} validă")
    return {"name": os.path.basename(real), "mime": mime, "kind": "imagine", "size": len(brut),
            "data": base64.b64encode(brut).decode("ascii")}


def ids_din(texte):
    out = []
    for t in texte:
        s = t or ""
        out.extend(int(m.group(1)) for m in _MARCAJ.finditer(s))
        out.extend(int(m.group(1)) for m in _MARCAJ_MD.finditer(s))
    return out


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
