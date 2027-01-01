"""Zona «Modificări»: ce s-a schimbat în proiectul sesiunii și câteva acțiuni git, fără editor.

Doar fișierele numite explicit se comit; nimic nu pleacă pe GitHub fără `confirmat`;
anularea unui fișier cere și ea confirmare, pentru că nu se poate reface. Mesajul de commit
îl scrie un agent la alegere, printr-un mesaj privat: nu deranjează restul echipei."""

import json
import os
import re
import subprocess
import tempfile
import time

import canal_acp as acp
import canal_core as core
import canal_next as urmator

LIMITA_DIFF = 300_000  # octeți dintr-un diff arătați în aplicație
LIMITA_FISIERE = 500
MAX_CITIT = 200_000  # un fișier nou mai mare nu se citește în întregime

_SUSPECT_CALE = re.compile(
    r"(^|/)(\.env(\..*)?|.*\.(pem|key|p12|pfx|kdbx)|id_(rsa|dsa|ecdsa|ed25519)|"
    r"credentials(\..*)?|secrets?\.(json|ya?ml|toml|env))$", re.I)
_SUSPECT_CONTINUT = re.compile(r"-----BEGIN (?:[A-Z]+ )?PRIVATE KEY-----")


def _git(folder, *args, timeout=15, binar=False):
    env = dict(os.environ, GIT_TERMINAL_PROMPT="0", LC_ALL="C.UTF-8",
               GIT_SSH_COMMAND="ssh -o BatchMode=yes")
    try:
        p = subprocess.run(["git", "-C", folder, "--no-optional-locks", *args],
                           capture_output=True, timeout=timeout, env=env)
    except (OSError, subprocess.SubprocessError) as e:
        raise core.CanalError(f"git nu a răspuns: {e}")
    return p if binar else (p.returncode, p.stdout.decode("utf-8", "replace"),
                            p.stderr.decode("utf-8", "replace"))


def _radacina(c, sid):
    folder = urmator.session_project_dir(c, sid)
    if not os.path.isdir(folder):
        return None
    cod, iesire, _ = _git(folder, "rev-parse", "--show-toplevel")
    return iesire.strip() if cod == 0 and iesire.strip() else None


def _fisiere(radacina, rezervari):
    p = _git(radacina, "status", "--porcelain=v1", "-z", "-uall", binar=True)
    if p.returncode != 0:
        raise core.CanalError("git status a eșuat: " + p.stderr.decode("utf-8", "replace")[:300])
    bucati = p.stdout.decode("utf-8", "replace").split("\0")
    iesire, i = [], 0
    while i < len(bucati):
        rand = bucati[i]
        i += 1
        if len(rand) < 4:
            continue
        cod, cale, vechi = rand[:2], rand[3:], None
        if cod[0] in "RC":  # redenumire: următoarea bucată e calea veche
            vechi = bucati[i] if i < len(bucati) else None
            i += 1
        if cod == "??":
            stare = "nou"
        elif "U" in cod or cod in ("AA", "DD"):
            stare = "conflict"
        elif "D" in cod:
            stare = "sters"
        elif cod[0] in "RC":
            stare = "redenumit"
        elif cod[0] == "A" or cod[1] == "A":
            stare = "nou"
        else:
            stare = "modificat"
        iesire.append({"cale": cale, "stare": stare, "cod": cod.strip() or cod, "vechi": vechi,
                       "indexat": cod[0] not in " ?",
                       "rezervat_de": rezervari.get(os.path.normpath(cale).replace("\\", "/")),
                       "suspect": bool(_SUSPECT_CALE.search(cale))})
    return iesire[:LIMITA_FISIERE]


def _scriitori(c, sid, radacina):
    """Ultimul agent ACP care a editat fiecare fișier: {cale relativă: (handle, moment)}."""
    ies = {}
    try:
        rows = c.execute("SELECT handle, locations_json, actualizat FROM acp_tool_calls WHERE session=? "
                         "AND kind IN ('edit','delete','move') ORDER BY actualizat DESC LIMIT 400", (sid,)).fetchall()
    except Exception:  # noqa: BLE001 — baza veche, fără tabelul agenților ACP
        return ies
    for r in rows:
        try:
            locatii = json.loads(r["locations_json"] or "[]")
        except ValueError:
            continue
        for loc in locatii if isinstance(locatii, list) else []:
            cale = loc.get("path") if isinstance(loc, dict) else None
            if not isinstance(cale, str) or not cale:
                continue
            rel = os.path.relpath(cale, radacina) if os.path.isabs(cale) else os.path.normpath(cale)
            rel = rel.replace("\\", "/")
            if not rel.startswith("..") and rel not in ies:
                ies[rel] = (r["handle"], r["actualizat"])
    return ies


def _numere(radacina, *baza):
    cod, stat, _ = _git(radacina, "diff", *baza, "--numstat", "--no-ext-diff")
    numere = {}
    if cod == 0:
        for linie in stat.splitlines():
            a, d, *cale = linie.split("\t")
            if cale and a.isdigit() and d.isdigit():
                numere[cale[-1]] = (int(a), int(d))
    return numere


def stare(c, sid, punct=None):
    """Branch-ul, ce nu a plecat încă și fișierele schimbate (cu cine le-a rezervat).
    Cu `punct`, fișierele sunt cele schimbate de la acel punct de salvare, nu față de ultimul commit."""
    radacina = _radacina(c, sid)
    if not radacina:
        return {"git": False, "folder": urmator.session_project_dir(c, sid)}
    rezervari = {os.path.normpath(r["path"]).replace("\\", "/"): r["handle"]
                 for r in core.reservations(c, sid)}
    fisiere = _fisiere_punct(radacina, rezervari, punct) if punct else _fisiere(radacina, rezervari)
    scriitori = _scriitori(c, sid, radacina)
    for f in fisiere:
        w = scriitori.get(f["cale"])
        f["scris_de"], f["scris_la"] = (w if w else (None, None))
    # + și − per fișier (doar cele urmărite; cele noi nu au încă un «înainte»)
    if punct:
        numere = _numere(radacina, _comit_punct(radacina, punct), _arbore_curent(radacina))
    else:
        numere = _numere(radacina, "HEAD")
    for f in fisiere:
        f["adaugate"], f["sterse"] = numere.get(f["cale"], (None, None))
    _, ramura, _ = _git(radacina, "branch", "--show-current")
    cod_u, upstream, _ = _git(radacina, "rev-parse", "--abbrev-ref", "@{u}")
    plecare, in_urma = [], 0
    if cod_u == 0:
        _, jurnal, _ = _git(radacina, "log", "@{u}..HEAD", "--format=%h %s", "-n", "30")
        plecare = [x for x in jurnal.splitlines() if x]
        cod_n, n, _ = _git(radacina, "rev-list", "--count", "HEAD..@{u}")
        in_urma = int(n) if cod_n == 0 and n.strip().isdigit() else 0
    _, ultimele, _ = _git(radacina, "log", "-8", "--format=%s")
    return {"git": True, "folder": radacina, "ramura": ramura.strip() or "(detașat)",
            "upstream": upstream.strip() if cod_u == 0 else "", "de_trimis": plecare, "in_urma": in_urma,
            "fisiere": fisiere, "ultimele": ultimele.splitlines(), "punct": punct or None}


def rezumat(c, sid):
    """Mic și ieftin, pentru bara de jos: branch-ul și câteva numere, dintr-o singură comandă git."""
    radacina = _radacina(c, sid)
    if not radacina:
        return {"git": False}
    cod, iesire, _ = _git(radacina, "status", "--porcelain=v2", "--branch")
    if cod != 0:
        return {"git": False}
    ramura, ahead, behind, modificate, upstream = "(detașat)", 0, 0, 0, False
    for linie in iesire.splitlines():
        if linie.startswith("# branch.head "):
            ramura = linie[14:].strip()
        elif linie.startswith("# branch.upstream "):
            upstream = True
        elif linie.startswith("# branch.ab "):
            m = re.match(r"# branch\.ab \+(\d+) -(\d+)", linie)
            if m:
                ahead, behind = int(m.group(1)), int(m.group(2))
        elif linie and linie[0] in "12u?":
            modificate += 1
    return {"git": True, "ramura": ramura, "upstream": upstream, "de_trimis": ahead, "in_urma": behind,
            "modificate": modificate}


def _cunoscut(c, sid, cai):
    """Doar căi care apar chiar în `git status`: nimic arbitrar din disc."""
    st = stare(c, sid)
    if not st["git"]:
        raise core.CanalError("folderul proiectului nu e un depozit git")
    pe_cale = {f["cale"]: f for f in st["fisiere"]}
    lipsa = [x for x in cai if x not in pe_cale]
    if lipsa:
        raise core.CanalError(f"fișier fără modificări (sau inexistent): {lipsa[0]}")
    return st, [pe_cale[x] for x in cai]


def _text_fisier(radacina, f):
    """Diff-ul unui fișier, ca text; fișierele noi se arată ca adăugate integral."""
    if f["cod"] == "??":
        cale = os.path.join(radacina, f["cale"])
        try:
            if os.path.getsize(cale) > MAX_CITIT:
                return f"+++ {f['cale']}\n(fișier nou mare, {os.path.getsize(cale)} octeți: nu îl arăt)\n", False
            with open(cale, "rb") as fh:
                brut = fh.read()
        except OSError:
            return "(fișierul nu mai există)\n", False
        if b"\0" in brut:
            return f"+++ {f['cale']}\n(fișier binar)\n", False
        text = brut.decode("utf-8", "replace")
        return f"+++ {f['cale']}\n" + "".join("+" + x + "\n" for x in text.splitlines()), True
    cai = [f["cale"]] + ([f["vechi"]] if f.get("vechi") else [])
    p = _git(radacina, "diff", "HEAD", "--no-ext-diff", "-M", "--", *cai, binar=True)
    return p.stdout.decode("utf-8", "replace"), True


def diff(c, sid, cale, punct=None):
    if punct:
        radacina = _radacina(c, sid)
        if not radacina:
            raise core.CanalError("folderul proiectului nu e un depozit git")
        if cale not in {f["cale"] for f in stare(c, sid, punct)["fisiere"]}:
            raise core.CanalError(f"fișier fără modificări de la punct: {cale}")
        p = _git(radacina, "diff", "--no-ext-diff", "-M", _comit_punct(radacina, punct),
                 _arbore_curent(radacina), "--", cale, binar=True)
        text = p.stdout.decode("utf-8", "replace")
        taiat = len(text.encode()) > LIMITA_DIFF
        return {"cale": cale, "diff": text[:LIMITA_DIFF] + ("\n… (tăiat)" if taiat else ""), "taiat": taiat}
    st, (f,) = _cunoscut(c, sid, [cale])
    text, _ = _text_fisier(st["folder"], f)
    taiat = len(text.encode()) > LIMITA_DIFF
    return {"cale": cale, "diff": text[:LIMITA_DIFF] + ("\n… (tăiat)" if taiat else ""), "taiat": taiat}


def avertismente(radacina, fisiere):
    """Ceva ce seamănă a cheie sau parolă în fișierele alese (cale ori conținut)."""
    ies = []
    for f in fisiere:
        if f["suspect"]:
            ies.append({"cale": f["cale"], "motiv": "numele fișierului seamănă a secret (cheie, parolă, .env)"})
            continue
        if f["stare"] == "sters":
            continue
        text, _ = _text_fisier(radacina, f)
        adaugat = "\n".join(x[1:] for x in text.splitlines() if x.startswith("+") and not x.startswith("+++"))
        if _SUSPECT_CONTINUT.search(adaugat) or acp.redacteaza(adaugat) != adaugat:
            ies.append({"cale": f["cale"], "motiv": "conținutul adăugat seamănă a cheie, token sau parolă"})
    return ies


def _cai_git(fisiere):
    return [x for f in fisiere for x in ([f["cale"]] + ([f["vechi"]] if f.get("vechi") else []))]


def commit(c, sid, cai, mesaj, ignora_avertismente=False, agent=None):
    mesaj = (mesaj or "").strip()
    if not mesaj:
        raise core.CanalError("mesajul de commit e gol")
    if not cai:
        raise core.CanalError("nu ai ales niciun fișier")
    st, fisiere = _cunoscut(c, sid, list(dict.fromkeys(cai)))
    if any(f["stare"] == "conflict" for f in fisiere):
        raise core.CanalError("un fișier e în conflict: rezolvă-l întâi")
    avert = [] if ignora_avertismente else avertismente(st["folder"], fisiere)
    if avert:
        return {"ok": False, "avertismente": avert}
    radacina, git_cai = st["folder"], _cai_git(fisiere)
    cod, _, err = _git(radacina, "add", "-A", "--", *git_cai, timeout=30)
    if cod != 0:
        raise core.CanalError("git add a eșuat: " + err.strip()[:400])
    cod, iesire, err = _git(radacina, "commit", "-m", mesaj, "--", *git_cai, timeout=120)
    if cod != 0:
        raise core.CanalError("commit eșuat: " + (err.strip() or iesire.strip())[:600])
    _, scurt, _ = _git(radacina, "log", "-1", "--format=%h %s")
    if agent and c.execute("SELECT 1 FROM participants WHERE session=? AND handle=?", (sid, agent)).fetchone():
        _, complet, _ = _git(radacina, "rev-parse", "HEAD")
        _tabel(c)
        c.execute("INSERT OR REPLACE INTO git_commit_agent(session, sha, agent) VALUES(?,?,?)",
                  (sid, complet.strip(), agent))
    core.bump(c)
    return {"ok": True, "commit": scurt.strip(), "fisiere": len(fisiere)}


def trimite(c, sid, confirmat):
    """git push, doar cu confirmare; nu ghicește un upstream lipsă."""
    if not confirmat:
        raise core.CanalError("trimiterea pe GitHub cere confirmarea ta (confirmat: true)")
    st = stare(c, sid)
    if not st["git"]:
        raise core.CanalError("folderul proiectului nu e un depozit git")
    if not st["upstream"]:
        raise core.CanalError(f"ramura «{st['ramura']}» nu are upstream: leag-o o dată din terminal "
                              "(git push -u origin <ramura>)")
    if not st["de_trimis"]:
        return {"ok": True, "iesire": "Nimic de trimis.", "trimise": 0}
    cod, iesire, err = _git(st["folder"], "push", timeout=120)
    if cod != 0:
        raise core.CanalError("push eșuat: " + (err.strip() or iesire.strip())[:600])
    core.bump(c)
    return {"ok": True, "iesire": (err + iesire).strip()[:800], "trimise": len(st["de_trimis"])}


def anuleaza(c, sid, cale, confirmat):
    """Aruncă modificările unui fișier. Nu se poate reface, deci doar cu confirmare."""
    if not confirmat:
        raise core.CanalError("anularea unui fișier cere confirmarea ta (confirmat: true)")
    st, (f,) = _cunoscut(c, sid, [cale])
    if f["stare"] == "conflict":
        raise core.CanalError("fișier în conflict: rezolvă-l din terminal")
    if f["cod"] == "??":
        cod, _, err = _git(st["folder"], "clean", "-f", "--", cale)
    else:
        cod, _, err = _git(st["folder"], "restore", "--source=HEAD", "--staged", "--worktree",
                           "--", *_cai_git([f]))
    if cod != 0:
        raise core.CanalError("nu am putut anula: " + err.strip()[:400])
    core.bump(c)
    return {"ok": True, "cale": cale}


# ── mesajul de commit, scris de un agent ──
def _cerere_mesaj(st, fisiere, buget=7000):
    linii = [f"- {f['stare']}: {f['cale']}" + (f" (+{f['adaugate']} −{f['sterse']})" if f.get("adaugate") is not None else "")
             for f in fisiere]
    parti, ramas = [], buget
    for f in fisiere:
        text, _ = _text_fisier(st["folder"], f)
        text = acp.redacteaza(text)
        parte = text[:max(400, ramas // max(1, len(fisiere) - len(parti)))]
        ramas -= len(parte)
        parti.append(parte + ("\n… (tăiat)" if len(parte) < len(text) else ""))
    stil = "\n".join(f"  {x}" for x in st["ultimele"][:6]) or "  (niciunul încă)"
    return ("🧾 Scrie mesajul de commit pentru modificările de mai jos.\n"
            f"Stilul din ultimele commituri:\n{stil}\n\n"
            "Răspunde DOAR cu mesajul: prima linie de cel mult 72 de caractere, în același stil, apoi, dacă "
            "merită, o linie goală și 2–4 rânduri despre ce s-a schimbat și de ce. Fără ghilimele, fără "
            "markdown, fără alt text.\n\nFișiere:\n" + "\n".join(linii) + "\n\nModificări (tăiate):\n"
            + "\n".join(parti))


def cere_mesaj(c, sid, agent, cai):
    """Trimite lista și diff-ul agentului ales, privat. Întoarce numărul mesajului, ca să aștepți răspunsul."""
    if not cai:
        raise core.CanalError("alege fișierele pentru care vrei mesajul")
    st, fisiere = _cunoscut(c, sid, list(dict.fromkeys(cai)))
    return {"n": acp.cere_privat(c, sid, agent, _cerere_mesaj(st, fisiere)), "agent": agent}


def _curata(text):
    t = (text or "").strip()
    bloc = re.search(r"```[a-z]*\n(.*?)```", t, re.S)
    if bloc:
        t = bloc.group(1).strip()
    t = re.sub(r"^(mesaj(ul)? de commit|commit message)\s*:\s*", "", t, flags=re.I).strip()
    if len(t) > 1 and t[0] == t[-1] and t[0] in "\"'`«":
        t = t[1:-1].strip()
    return t


def raspuns_mesaj(c, sid, agent, dupa):
    """Răspunsul agentului la cererea #dupa: «gata», «asteapta», «tacut» sau «eroare»."""
    stare, text = acp.raspuns_privat(c, sid, agent, dupa)
    if stare == "gata":
        return {"stare": "gata", "mesaj": _curata(text)}
    return {"stare": stare, **({"detalii": text} if stare == "eroare" else {})}


# ───────────────── puncte de salvare ─────────────────
# O fotografie a folderului (inclusiv fișierele noi), păstrată sub refs/aitalk/…: nu e commit în istoric,
# nu e branch și nu pleacă pe GitHub. Fișierele care seamănă a secret nu intră în fotografie.
PREFIX_PUNCT = "refs/aitalk/puncte/"
MAX_PUNCTE = 30


def _tabel(c):
    c.execute("CREATE TABLE IF NOT EXISTS git_commit_agent(session TEXT NOT NULL, sha TEXT NOT NULL, "
              "agent TEXT NOT NULL, PRIMARY KEY(session, sha))")


def _arbore_curent(radacina):
    """Arborele folderului de acum (urmărite + noi, fără ce ignoră .gitignore și fără secrete)."""
    fd, idx = tempfile.mkstemp(prefix="aitalk-idx-")
    os.close(fd)
    os.unlink(idx)  # git creează el fișierul de index
    env = dict(os.environ, GIT_INDEX_FILE=idx, GIT_TERMINAL_PROMPT="0", LC_ALL="C.UTF-8")

    def g(*a, intrare=None):
        p = subprocess.run(["git", "-C", radacina, *a], capture_output=True, env=env, timeout=60, input=intrare)
        return p.returncode, p.stdout.decode("utf-8", "replace"), p.stderr.decode("utf-8", "replace")
    try:
        if g("rev-parse", "--verify", "-q", "HEAD")[0] == 0:
            g("read-tree", "HEAD")
        cod, _, err = g("add", "-A")
        if cod != 0:
            raise core.CanalError("nu pot face fotografia: " + err.strip()[:300])
        _, lista, _ = g("ls-files", "-z")
        secrete = [x for x in lista.split("\0") if x and _SUSPECT_CALE.search(x)]
        if secrete:
            g("rm", "--cached", "-q", "--", *secrete)
        cod, arbore, err = g("write-tree")
        if cod != 0:
            raise core.CanalError("nu pot face fotografia: " + err.strip()[:300])
        return arbore.strip()
    finally:
        try:
            os.unlink(idx)
        except OSError:
            pass


def _nume_punct(nume):
    if not re.fullmatch(r"[0-9]{14}-[0-9a-f]{4}", nume or ""):
        raise core.CanalError("punct de salvare necunoscut")
    return nume


def _comit_punct(radacina, nume):
    cod, sha, _ = _git(radacina, "rev-parse", "--verify", "-q", PREFIX_PUNCT + _nume_punct(nume) + "^{commit}")
    if cod != 0:
        raise core.CanalError("punctul de salvare nu mai există")
    return sha.strip()


def _fisiere_punct(radacina, rezervari, punct):
    baza, acum = _comit_punct(radacina, punct), _arbore_curent(radacina)
    p = _git(radacina, "diff", "--name-status", "-z", "-M", baza, acum, binar=True)
    if p.returncode != 0:
        raise core.CanalError("nu pot compara cu punctul: " + p.stderr.decode("utf-8", "replace")[:300])
    bucati, i, ies = p.stdout.decode("utf-8", "replace").split("\0"), 0, []
    while i < len(bucati) and bucati[i]:
        cod = bucati[i]
        i += 1
        if cod[0] in "RC":
            vechi, cale = bucati[i], bucati[i + 1]
            i += 2
        else:
            vechi, cale = None, bucati[i]
            i += 1
        stare_ = {"A": "nou", "D": "sters", "R": "redenumit"}.get(cod[0], "modificat")
        ies.append({"cale": cale, "stare": stare_, "cod": cod[0], "vechi": vechi, "indexat": False,
                    "rezervat_de": rezervari.get(os.path.normpath(cale).replace("\\", "/")),
                    "suspect": bool(_SUSPECT_CALE.search(cale))})
    return ies[:LIMITA_FISIERE]


def puncte(c, sid):
    radacina = _radacina(c, sid)
    if not radacina:
        return []
    cod, iesire, _ = _git(radacina, "for-each-ref", "--sort=-creatordate", f"--count={MAX_PUNCTE}",
                          "--format=%(refname:strip=3)%1f%(creatordate:iso-strict)%1f%(contents:subject)", PREFIX_PUNCT)
    ies = []
    for linie in iesire.splitlines() if cod == 0 else []:
        nume, data, titlu = (linie.split("\x1f") + ["", ""])[:3]
        if re.fullmatch(r"[0-9]{14}-[0-9a-f]{4}", nume):
            ies.append({"nume": nume, "data": data, "titlu": titlu})
    return ies


def marcheaza(c, sid, titlu=""):
    radacina = _radacina(c, sid)
    if not radacina:
        raise core.CanalError("folderul proiectului nu e un depozit git")
    arbore = _arbore_curent(radacina)
    titlu = " ".join((titlu or "").split())[:80] or "Punct de salvare"
    cod_h, cap, _ = _git(radacina, "rev-parse", "--verify", "-q", "HEAD")
    argumente = ["commit-tree", arbore, "-m", titlu] + (["-p", cap.strip()] if cod_h == 0 else [])
    env = dict(os.environ, GIT_AUTHOR_NAME="AITalk", GIT_AUTHOR_EMAIL="aitalk@localhost",
               GIT_COMMITTER_NAME="AITalk", GIT_COMMITTER_EMAIL="aitalk@localhost", LC_ALL="C.UTF-8")
    p = subprocess.run(["git", "-C", radacina, *argumente], capture_output=True, env=env, timeout=30)
    if p.returncode != 0:
        raise core.CanalError("nu pot salva punctul: " + p.stderr.decode("utf-8", "replace")[:300])
    nume = time.strftime("%Y%m%d%H%M%S") + "-" + os.urandom(2).hex()
    cod, _, err = _git(radacina, "update-ref", PREFIX_PUNCT + nume, p.stdout.decode().strip())
    if cod != 0:
        raise core.CanalError("nu pot salva punctul: " + err.strip()[:300])
    # păstrăm doar cele mai noi
    for vechi in puncte(c, sid)[MAX_PUNCTE:]:
        _git(radacina, "update-ref", "-d", PREFIX_PUNCT + vechi["nume"])
    core.bump(c)
    return {"ok": True, "nume": nume, "titlu": titlu}


def sterge_punct(c, sid, nume):
    radacina = _radacina(c, sid)
    if not radacina:
        raise core.CanalError("folderul proiectului nu e un depozit git")
    _comit_punct(radacina, nume)
    _git(radacina, "update-ref", "-d", PREFIX_PUNCT + nume)
    core.bump(c)
    return {"ok": True}


def revino(c, sid, cale, punct, confirmat):
    """Readuce un fișier la cum era în punctul de salvare (un fișier apărut după punct se șterge)."""
    if not confirmat:
        raise core.CanalError("revenirea la punct cere confirmarea ta (confirmat: true)")
    radacina = _radacina(c, sid)
    if not radacina:
        raise core.CanalError("folderul proiectului nu e un depozit git")
    fisiere = {f["cale"]: f for f in stare(c, sid, punct)["fisiere"]}
    f = fisiere.get(cale)
    if not f:
        raise core.CanalError(f"fișier fără modificări de la punct: {cale}")
    baza = _comit_punct(radacina, punct)
    for x in ([f["vechi"]] if f.get("vechi") else []) + [cale]:  # la redenumire refacem ambele căi
        if _git(radacina, "cat-file", "-e", f"{baza}:{x}")[0] == 0:
            cod, _, err = _git(radacina, "restore", f"--source={baza}", "--worktree", "--", x)
            if cod != 0:
                raise core.CanalError("nu am putut reveni: " + err.strip()[:300])
        else:  # nu exista în punct: a apărut după el
            # fără realpath pe ultimul nume: un link apărut după punct se șterge el, nu fișierul spre care duce
            cale_abs = os.path.join(radacina, x)
            parinte = os.path.realpath(os.path.dirname(cale_abs))
            if os.path.commonpath([parinte, os.path.realpath(radacina)]) != os.path.realpath(radacina):
                raise core.CanalError("cale în afara proiectului")
            try:
                os.remove(cale_abs)
            except FileNotFoundError:
                pass
    core.bump(c)
    return {"ok": True, "cale": cale}


# ───────────────── branch-uri, istoric, fetch ─────────────────
def ramuri(c, sid):
    radacina = _radacina(c, sid)
    if not radacina:
        return {"git": False, "ramuri": []}
    _, curenta, _ = _git(radacina, "branch", "--show-current")
    cod, iesire, _ = _git(radacina, "for-each-ref", "--sort=-committerdate", "refs/heads",
                          "--format=%(refname:short)%1f%(committerdate:iso-strict)%1f%(contents:subject)")
    ies = []
    for linie in iesire.splitlines() if cod == 0 else []:
        nume, data, subiect = (linie.split("\x1f") + ["", ""])[:3]
        ies.append({"nume": nume, "data": data, "subiect": subiect, "curenta": nume == curenta.strip()})
    return {"git": True, "curenta": curenta.strip(), "ramuri": ies}


def _nume_ramura(radacina, nume):
    nume = (nume or "").strip()
    if not nume or nume.startswith("-") or _git(radacina, "check-ref-format", "--branch", nume)[0] != 0:
        raise core.CanalError(f"nume de ramură nepotrivit: «{nume}»")
    return nume


def schimba_ramura(c, sid, nume, confirmat, creeaza=False):
    """Schimbă ramura (sau creează una nouă, doar cu `creeaza`). Cere confirmare: agenții lucrează în același folder."""
    if not confirmat:
        raise core.CanalError("schimbarea ramurii cere confirmarea ta (confirmat: true)")
    radacina = _radacina(c, sid)
    if not radacina:
        raise core.CanalError("folderul proiectului nu e un depozit git")
    nume = _nume_ramura(radacina, nume)
    if creeaza:
        if _git(radacina, "show-ref", "--verify", "-q", "refs/heads/" + nume)[0] == 0:
            raise core.CanalError(f"ramura «{nume}» există deja")
        cod, iesire, err = _git(radacina, "switch", "-c", nume)
    else:
        if _git(radacina, "show-ref", "--verify", "-q", "refs/heads/" + nume)[0] != 0:
            raise core.CanalError(f"ramura «{nume}» nu există")
        cod, iesire, err = _git(radacina, "switch", nume)
    if cod != 0:
        raise core.CanalError("nu am putut schimba ramura: " + (err.strip() or iesire.strip())[:500])
    core.bump(c)
    return {"ok": True, "ramura": nume, "noua": bool(creeaza)}


def istoric(c, sid, n=15):
    radacina = _radacina(c, sid)
    if not radacina:
        return []
    n = max(1, min(int(n or 15), 50))
    cod, iesire, _ = _git(radacina, "log", f"-{n}", "--format=%H%x1f%h%x1f%s%x1f%an%x1f%aI")
    if cod != 0:
        return []
    cod_u, plecate, _ = _git(radacina, "rev-list", "@{u}", f"--max-count=200")
    pe_remote = set(plecate.split()) if cod_u == 0 else None
    _tabel(c)
    agenti = {r["sha"]: r["agent"] for r in c.execute("SELECT sha, agent FROM git_commit_agent WHERE session=?", (sid,))}
    ies = []
    for linie in iesire.splitlines():
        h, scurt, subiect, autor, data = (linie.split("\x1f") + ["", "", "", "", ""])[:5]
        ies.append({"sha": scurt, "subiect": subiect, "autor": autor, "data": data, "agent": agenti.get(h),
                    "plecat": (h in pe_remote) if pe_remote is not None else None})
    return ies


def aduce(c, sid):
    """git fetch: doar actualizează ce știm despre GitHub; nu schimbă fișierele tale."""
    radacina = _radacina(c, sid)
    if not radacina:
        raise core.CanalError("folderul proiectului nu e un depozit git")
    cod, iesire, err = _git(radacina, "fetch", "--prune", timeout=90)
    if cod != 0:
        raise core.CanalError("fetch eșuat: " + (err.strip() or iesire.strip())[:500])
    core.bump(c)
    return {"ok": True, "stare": rezumat(c, sid)}
