"""Zona «Modificări»: ce s-a schimbat în proiectul sesiunii și câteva acțiuni git, fără editor.

Doar fișierele numite explicit se comit; nimic nu pleacă pe GitHub fără `confirmat`;
anularea unui fișier cere și ea confirmare, pentru că nu se poate reface. Mesajul de commit
îl scrie un agent la alegere, printr-un mesaj privat: nu deranjează restul echipei."""

import os
import re
import subprocess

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


def stare(c, sid):
    """Branch-ul, ce nu a plecat încă și fișierele schimbate (cu cine le-a rezervat)."""
    radacina = _radacina(c, sid)
    if not radacina:
        return {"git": False, "folder": urmator.session_project_dir(c, sid)}
    rezervari = {os.path.normpath(r["path"]).replace("\\", "/"): r["handle"]
                 for r in core.reservations(c, sid)}
    fisiere = _fisiere(radacina, rezervari)
    # + și − per fișier (doar cele urmărite; cele noi nu au încă un «înainte»)
    cod, stat, _ = _git(radacina, "diff", "HEAD", "--numstat", "--no-ext-diff")
    if cod == 0:
        numere = {}
        for linie in stat.splitlines():
            a, d, *cale = linie.split("\t")
            if cale and a.isdigit() and d.isdigit():
                numere[cale[-1]] = (int(a), int(d))
        for f in fisiere:
            f["adaugate"], f["sterse"] = numere.get(f["cale"], (None, None))
    _, ramura, _ = _git(radacina, "branch", "--show-current")
    cod_u, upstream, _ = _git(radacina, "rev-parse", "--abbrev-ref", "@{u}")
    plecare = []
    if cod_u == 0:
        _, jurnal, _ = _git(radacina, "log", "@{u}..HEAD", "--format=%h %s", "-n", "30")
        plecare = [x for x in jurnal.splitlines() if x]
    _, ultimele, _ = _git(radacina, "log", "-8", "--format=%s")
    return {"git": True, "folder": radacina, "ramura": ramura.strip() or "(detașat)",
            "upstream": upstream.strip() if cod_u == 0 else "", "de_trimis": plecare,
            "fisiere": fisiere, "ultimele": ultimele.splitlines()}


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


def diff(c, sid, cale):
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


def commit(c, sid, cai, mesaj, ignora_avertismente=False):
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
    a = acp.get_agent(c, sid, agent)
    if not a:
        raise core.CanalError(f"«{agent}» nu e un agent pornit de canal în această sesiune")
    if a["status"] not in ("activ", "pornire"):
        raise core.CanalError(f"«{agent}» e oprit: pornește-l sau alege alt agent")
    st, fisiere = _cunoscut(c, sid, list(dict.fromkeys(cai)))
    r = core.post(c, sid, "owner", _cerere_mesaj(st, fisiere), catre=agent, privat=True)
    return {"n": r["n"], "agent": agent}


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
    for m in core.messages(c, sid, after=dupa, pentru="owner"):
        if m["de"] == agent and m["privat"] and m["catre"] == "owner":
            return {"stare": "gata", "mesaj": _curata(m["text"])}
    d = c.execute("SELECT status, detalii FROM message_deliveries WHERE session=? AND message_n=? AND handle=?",
                  (sid, dupa, agent)).fetchone()
    if d and d["status"] == "esuat":
        return {"stare": "eroare", "detalii": d["detalii"]}
    if d and d["status"] == "livrat":
        return {"stare": "tacut"}
    return {"stare": "asteapta"}
