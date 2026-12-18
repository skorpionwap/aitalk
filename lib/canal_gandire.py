#!/usr/bin/env python3
"""Gândire împreună: brainstorming cu dezacord productiv, roluri rotative, moduri de lucru,
invitații ca contract de intrare, predicții/calibrare și hook-uri de gândire.

Implementează documentele conceptuale din docs/ (perspectiva-brainstorming-muse.md și
CLAUDE-conceptual.md, 18 decembrie 2026): coordonarea execuției exista deja; aici e
coordonarea gândirii — rundă oarbă sigilată, atac structurat de la ne-autor, polenizare cu
genealogie, sinteză de ne-autor, raport minoritar arhivat, acord scump, contraargument
obligatoriu. Python stdlib + SQLite, ca restul; schema e aditivă (tabele/coloane noi), bazele
existente rămân valide.
"""
import datetime
import json
import os
import random
import re
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
if HERE not in sys.path:
    sys.path.insert(0, HERE)
import canal_core as core  # noqa: E402

# ───────────────────────── moduri de lucru ─────────────────────────
MODURI = ("explorare", "brainstorming", "planificare", "analiza", "implementare",
          "verificare", "arbitraj", "mentenanta", "retrospectiva")
MOD_ALIASES = {"mentenanță": "mentenanta", "retrospectivă": "retrospectiva", "analiză": "analiza"}
# tranziții sănătoase; restul sunt permise dar semnalate (vizibile, nu interzise) — mai puțin
# brainstorming -> implementare direct, semnalat explicit ca tranziție bolnavă clasică
TRANZITII_SANATOASE = {
    "explorare": ("brainstorming", "planificare", "analiza"),
    "brainstorming": ("planificare", "analiza", "arbitraj"),
    "planificare": ("implementare", "brainstorming", "analiza"),
    "analiza": ("planificare", "brainstorming", "arbitraj", "implementare"),
    "implementare": ("verificare", "analiza", "mentenanta"),
    "verificare": ("implementare", "retrospectiva", "mentenanta"),
    "arbitraj": ("planificare", "analiza", "brainstorming"),
    "mentenanta": ("verificare", "explorare", "retrospectiva"),
    "retrospectiva": ("explorare", "brainstorming", "planificare"),
}
# moduri în care editarea codului de producție e interzisă (ca fazele planificare/analiza de azi)
MODURI_FARA_COD = ("explorare", "brainstorming", "planificare", "analiza", "arbitraj", "retrospectiva")

# ───────────────────────── roluri rotative ─────────────────────────
ROLURI = {
    # execuție
    "executor": ("executie", "construiește, cu sarcină declarată și dovezi"),
    "reviewer": ("executie", "recenzie încrucișată cu verdict și fișier:linie, fără aprobare formală"),
    "integrator": ("executie", "ține branch-urile și conflictele"),
    "gardian-build": ("executie", "poarta serială și ferestrele de build/teste"),
    "documentarist": ("executie", "transformă dezbaterea în document"),
    # gândire
    "avocatul-diavolului": ("gandire", "contrazice consensul emergent cu cel mai puternic contraargument"),
    "premortem-ist": ("gandire", "«e peste șase luni și a eșuat» — scrie povestea eșecului"),
    "steelman": ("gandire", "reconstruiește cea mai slabă propunere în forma ei cea mai puternică"),
    "arheolog": ("gandire", "precedentul din memorie/istoric: s-a mai decis, motivul a fost"),
    "extraterestru": ("gandire", "fără soluțiile standard ale domeniului"),
    "contabil": ("gandire", "costul fiecărei idei: timp, complexitate, întreținere, ce se rupe"),
    "avocat-utilizator": ("gandire", "owner-ul obosit la 23:00, pe telefon: ce-mi iese concret mâine"),
    "consilier-viitor": ("gandire", "proiectul peste trei ani: decizia asta vă va durea când…"),
    "cartograf": ("gandire", "harta pozițiilor, familiilor de idei și golurilor"),
    # proces
    "moderator": ("proces", "ține fazele și timpul dezbaterii"),
    "arbitru": ("proces", "experimentul cel mai ieftin care decide, nu verdict de autoritate"),
    "sintetizator": ("proces", "sinteza ca hartă, de către ne-autorul variantei câștigătoare"),
    "pastrator-minoritate": ("proces", "raportul minoritar nu se pierde la sinteză/decizie"),
}
# Roluri cu putere de proces (C-M7): moderatorul avansează fazele și dezvăluie
# runda oarbă; sintetizatorul/arbitrul/păstrătorul-minoritate țin închiderea
# dezbaterii. Nu se auto-atribuie: le dă owner-ul sau un moderator existent.
ROLURI_PUTERE = ("moderator", "sintetizator", "arbitru", "pastrator-minoritate")

# ───────────────────────── invitații: tipuri și contract ─────────────────────────
TIPURI_INVITATIE = ("executor", "consilier", "reviewer", "brainstormer", "arbitru",
                    "arheolog", "observator", "invitat-zi")
NIVELURI_INCREDERE = ("citire", "comentariu", "scriere-rezervata", "rulari")
VIZIBILITATI = ("tot", "fir", "digest")
DECLANSATOARE_TREZIRE = ("mentiune", "catre", "faza", "blocaj", "tot")
DURATE = ("sesiune", "sarcina", "runda", "revocare")
# implicitul e cel mai mic nivel care ajunge pentru rol (privilegiu minim la intrare)
INCREDERE_IMPLICITA = {"executor": "scriere-rezervata", "consilier": "comentariu",
                       "reviewer": "comentariu", "brainstormer": "comentariu",
                       "arbitru": "comentariu", "arheolog": "citire",
                       "observator": "citire", "invitat-zi": "comentariu"}

# ───────────────────────── brainstorming ─────────────────────────
FAZE_BRAINSTORM = ("incadrare", "generare", "cartografiere", "atac", "polenizare",
                   "sinteza", "decizie", "inchis")
TIPURI_ITEM = ("propunere", "contraargument", "steelman", "hibrid", "sinteza",
               "raport_minoritar", "experiment", "premortem", "pozitie_schimbata")
CONSTRANGERI_RULETA = ("fără bază de date", "trebuie să meargă offline", "în 100 de linii",
                       "pentru un singur utilizator care ești tu", "ca și cum ar fi 2008",
                       "fără framework-uri", "doar cu unelte din stdlib",
                       "trebuie să coste zero întreținere", "fără interfață grafică")

SCHEMA = """
CREATE TABLE IF NOT EXISTS brainstorms(
  id INTEGER PRIMARY KEY AUTOINCREMENT, session TEXT NOT NULL, titlu TEXT NOT NULL,
  problema TEXT NOT NULL DEFAULT '', constrangeri TEXT NOT NULL DEFAULT '',
  criterii TEXT NOT NULL DEFAULT '', buget TEXT NOT NULL DEFAULT '',
  prag TEXT NOT NULL DEFAULT 'mare', faza TEXT NOT NULL DEFAULT 'incadrare',
  anonim INTEGER NOT NULL DEFAULT 0, creat_de TEXT NOT NULL, ts TEXT NOT NULL,
  decizie TEXT, decizie_motiv TEXT, decis_de TEXT, decis_la TEXT);
CREATE TABLE IF NOT EXISTS brainstorm_items(
  id INTEGER PRIMARY KEY AUTOINCREMENT, brainstorm INTEGER NOT NULL, session TEXT NOT NULL,
  tip TEXT NOT NULL, autor TEXT NOT NULL, text TEXT NOT NULL, parinti TEXT NOT NULL DEFAULT '[]',
  tinta INTEGER, dovada_convingere TEXT NOT NULL DEFAULT '', sigilat INTEGER NOT NULL DEFAULT 0,
  familie TEXT NOT NULL DEFAULT '', ts TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS idx_bs_items ON brainstorm_items(brainstorm, tip);
CREATE TABLE IF NOT EXISTS predictions(
  id INTEGER PRIMARY KEY AUTOINCREMENT, session TEXT NOT NULL, autor TEXT NOT NULL,
  text TEXT NOT NULL, probabilitate REAL NOT NULL, termen TEXT NOT NULL,
  brainstorm INTEGER, rezultat INTEGER, punctat_de TEXT, punctat_la TEXT, nota TEXT NOT NULL DEFAULT '',
  ts TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS role_assignments(
  id INTEGER PRIMARY KEY AUTOINCREMENT, session TEXT NOT NULL, handle TEXT NOT NULL,
  rol TEXT NOT NULL, atribuit_de TEXT NOT NULL, motiv TEXT NOT NULL DEFAULT '',
  activ INTEGER NOT NULL DEFAULT 1, ts TEXT NOT NULL, incheiat_la TEXT);
CREATE TABLE IF NOT EXISTS mode_history(
  id INTEGER PRIMARY KEY AUTOINCREMENT, session TEXT NOT NULL, de_la TEXT NOT NULL,
  la TEXT NOT NULL, de TEXT NOT NULL, motiv TEXT NOT NULL DEFAULT '',
  avertisment TEXT NOT NULL DEFAULT '', ts TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS agent_contracts(
  session TEXT NOT NULL, handle TEXT NOT NULL, tip_invitatie TEXT NOT NULL,
  incredere TEXT NOT NULL, durata TEXT NOT NULL DEFAULT 'sesiune',
  vizibilitate TEXT NOT NULL DEFAULT 'tot', buget TEXT NOT NULL DEFAULT '',
  trezire TEXT NOT NULL DEFAULT 'mentiune', pereche TEXT NOT NULL DEFAULT '',
  integrat INTEGER NOT NULL DEFAULT 0, limite TEXT NOT NULL DEFAULT '',
  ts TEXT NOT NULL, PRIMARY KEY(session, handle));
"""

_MIGRARI = [("sessions", "mode", "TEXT NOT NULL DEFAULT 'implementare'")]


def ensure_schema(c):
    core.ensure_schema_sigur(c, SCHEMA, ("brainstorms", "brainstorm_items", "predictions",
                                         "role_assignments", "mode_history", "agent_contracts"))
    for table, col, decl in _MIGRARI:
        cols = {r[1] for r in c.execute(f"PRAGMA table_info({table})")}
        if col not in cols:
            try:
                c.execute(f"ALTER TABLE {table} ADD COLUMN {col} {decl}")
            except Exception as e:  # cursă între procese, ca în canal_core.connect
                if "duplicate column name" not in str(e):
                    raise


def _row(r):
    return {k: r[k] for k in r.keys()} if r is not None else None


def _actor(c, sid, de):
    return core._actor(c, sid, de)


# ───────────────────────── moduri ─────────────────────────
def norm_mod(mod):
    m = (mod or "").strip().lower()
    m = MOD_ALIASES.get(m, m)
    if m not in MODURI:
        raise core.CanalError(f"mod invalid: {mod!r} ({' | '.join(MODURI)})")
    return m


def get_mode(c, sid):
    ensure_schema(c)
    s = core.get_session(c, sid)
    return s["mode"] if "mode" in s.keys() and s["mode"] else "implementare"


def set_mode(c, sid, de, mod, motiv=""):
    """Schimbarea de mod e un eveniment în canal, nu o derivă tăcută. Tranzițiile nesănătoase
    sunt permise dar semnalate; brainstorming -> implementare direct e numit explicit.
    Modul e global pe sesiune (B-M3): îl schimbă owner-ul sau un participant cu
    încredere de scriere — un observator (citire) nu comută echipa în implementare."""
    ensure_schema(c)
    de = _actor(c, sid, de)
    if de != "owner" and not trust_allows(c, sid, de, "scriere-rezervata"):
        contract = get_contract(c, sid, de)
        raise core.CanalError(
            f"modul de lucru îl schimbă owner-ul sau un participant cu «scriere-rezervata» "
            f"(contractul tău: «{contract['incredere'] if contract else '?'}»)")
    nou = norm_mod(mod)
    vechi = get_mode(c, sid)
    avertisment = ""
    if vechi == "brainstorming" and nou == "implementare":
        avertisment = ("tranziție bolnavă clasică: brainstorming -> implementare direct, fără plan "
                       "și fără contraargument înregistrat")
    elif nou != vechi and nou not in TRANZITII_SANATOASE.get(vechi, ()):
        avertisment = f"tranziție neobișnuită {vechi} -> {nou} (sănătoase: {', '.join(TRANZITII_SANATOASE.get(vechi, ()))})"
    c.execute("UPDATE sessions SET mode=? WHERE id=?", (nou, sid))
    c.execute("INSERT INTO mode_history(session,de_la,la,de,motiv,avertisment,ts) VALUES(?,?,?,?,?,?,?)",
              (sid, vechi, nou, de, (motiv or "").strip(), avertisment, core.now()))
    core.bump(c)
    text = f"🧭 Mod de lucru: `{vechi}` → `{nou}`" + (f" — {motiv.strip()}" if (motiv or "").strip() else "")
    if avertisment:
        text += f"\n⚠️ {avertisment}."
    core.post(c, sid, de, text, tip="info")
    return {"de_la": vechi, "la": nou, "avertisment": avertisment}


def mode_history(c, sid, limit=20):
    ensure_schema(c)
    return [_row(r) for r in c.execute(
        "SELECT * FROM mode_history WHERE session=? ORDER BY id DESC LIMIT ?", (sid, limit))]


def mode_allows_code(c, sid):
    return get_mode(c, sid) not in MODURI_FARA_COD


# ───────────────────────── roluri ─────────────────────────
def norm_rol(rol):
    r = (rol or "").strip().lower()
    if r not in ROLURI:
        raise core.CanalError(f"rol invalid: {rol!r} ({' | '.join(sorted(ROLURI))})")
    return r


def assign_role(c, sid, de, handle, rol, motiv="", _intern=False):
    """Atribuirea unui rol. Auto-atribuirea e liberă doar pentru roluri fără
    putere; rolurile de proces cu putere (ROLURI_PUTERE) le atribuie doar
    owner-ul sau un moderator existent (C-M7: altfel oricine se făcea singur
    moderator și dezvăluia runda oarbă). `_intern` e doar pentru start_agent,
    după garda lui proprie (rol de putere la pornire = doar owner): sare peste
    cerința de încredere pentru rolurile altora, NU peste garda de putere."""
    ensure_schema(c)
    de = _actor(c, sid, de)
    handle = _actor(c, sid, handle)
    rol = norm_rol(rol)
    if rol in ROLURI_PUTERE and de != "owner" and role_of(c, sid, de) != "moderator":
        raise core.CanalError(
            f"rolul «{rol}» e rol de proces cu putere — îl atribuie owner-ul sau un "
            "moderator existent, nu se auto-atribuie")
    if not _intern and de != "owner" and de != handle \
            and role_of(c, sid, de) != "moderator" \
            and not trust_allows(c, sid, de, "scriere-rezervata"):
        raise core.CanalError(
            "rolurile altora le atribuie owner-ul sau un participant cu «scriere-rezervata»; "
            "îți poți atribui singur un rol fără putere")
    c.execute("UPDATE role_assignments SET activ=0, incheiat_la=? WHERE session=? AND handle=? AND activ=1",
              (core.now(), sid, handle))
    cur = c.execute("INSERT INTO role_assignments(session,handle,rol,atribuit_de,motiv,ts) VALUES(?,?,?,?,?,?)",
                    (sid, handle, rol, de, (motiv or "").strip(), core.now()))
    core.bump(c)
    core.post(c, sid, de, f"🎭 Rol: `{handle}` joacă **{rol}** ({ROLURI[rol][1]}). "
                          f"Mesajele în rol se declară («vorbesc ca {rol}»).", tip="info")
    return _row(c.execute("SELECT * FROM role_assignments WHERE id=?", (cur.lastrowid,)).fetchone())


def active_roles(c, sid):
    ensure_schema(c)
    return [_row(r) for r in c.execute(
        "SELECT * FROM role_assignments WHERE session=? AND activ=1 ORDER BY handle", (sid,))]


def role_of(c, sid, handle):
    ensure_schema(c)
    r = c.execute("SELECT rol FROM role_assignments WHERE session=? AND handle=? AND activ=1",
                  (sid, handle)).fetchone()
    return r["rol"] if r else ""


def rotate_roles(c, sid, de, handles, roluri=None, seed=None):
    """Atribuire prin rotație: nimeni nu primește același rol ca runda trecută (dacă se poate),
    nimeni nu e permanent criticul. Determinist cu seed, pentru teste și reproductibilitate."""
    ensure_schema(c)
    de = _actor(c, sid, de)
    if de != "owner" and not trust_allows(c, sid, de, "scriere-rezervata"):
        raise core.CanalError(
            "rotația rolurilor o face owner-ul sau un participant cu «scriere-rezervata»")
    handles = [_actor(c, sid, h) for h in handles]
    if not handles:
        raise core.CanalError("rotația are nevoie de cel puțin un handle")
    pool = [norm_rol(r) for r in roluri] if roluri else \
        ["avocatul-diavolului", "premortem-ist", "steelman", "contabil", "arheolog",
         "extraterestru", "avocat-utilizator", "cartograf"]
    # rotația nu e o portiță spre rolurile cu putere (C-M7): verificăm tot
    # pool-ul ÎNAINTE de prima atribuire, ca să nu rămână rotație pe jumătate
    if any(r in ROLURI_PUTERE for r in pool) and de != "owner" \
            and role_of(c, sid, de) != "moderator":
        raise core.CanalError(
            "rotația cu roluri de proces cu putere (moderator/sintetizator/arbitru/"
            "pastrator-minoritate) o face owner-ul sau un moderator existent")
    rng = random.Random(seed)
    pool = pool[:]
    rng.shuffle(pool)
    anterior = {r["handle"]: r["rol"] for r in active_roles(c, sid)}
    # istoric: ultimul rol jucat de fiecare, chiar dacă nu mai e activ
    for h in handles:
        if h not in anterior:
            r = c.execute("SELECT rol FROM role_assignments WHERE session=? AND handle=? ORDER BY id DESC LIMIT 1",
                          (sid, h)).fetchone()
            if r:
                anterior[h] = r["rol"]
    atribuiri = {}
    disponibili = pool[:]
    for h in handles:
        candidati = [r for r in disponibili if r != anterior.get(h)] or disponibili[:]
        if not candidati:  # pool epuizat: reumple, tot fără repetarea rolului anterior dacă se poate
            disponibili = pool[:]
            candidati = [r for r in disponibili if r != anterior.get(h)] or disponibili[:]
        rol = candidati[0]
        disponibili.remove(rol)
        atribuiri[h] = rol
    for h, rol in atribuiri.items():
        assign_role(c, sid, de, h, rol, motiv="rotație")
    return atribuiri


# ───────────────────────── contracte de intrare (invitații) ─────────────────────────
def set_contract(c, sid, de, handle, tip_invitatie, incredere=None, durata="sesiune",
                 vizibilitate="tot", buget="", trezire="mentiune", pereche="",
                 integrat=False, limite="", _intern=False):
    """Contractul de intrare al unui agent: tip, nivel de încredere (privilegiu minim implicit),
    durată, vizibilitate, buget, declanșator de trezire, pereche de verificare, limite declarate.

    Anti-escaladare (B-C2/C-M3/D4): un ne-owner nu-și ridică propria încredere, nu
    rescrie contractul altui agent (în special `pereche`, care dă drept de control
    ACP — deturnarea agentului altuia) și nu reactivează un eliminat. Poate invita
    un agent NOU cu încredere cel mult cât a lui și pereche cel mult el însuși,
    sau își poate coborî propria încredere. Participantului DEJA existent fără
    contract nu-i creează contract un ne-owner (nici cu pereche=self: ar câștiga
    control ACP peste un agent pe care nu l-a invitat el) — contractul lui îl
    setează owner-ul. `_intern` e doar pentru start_agent, după verifica_pornire
    (garda anti-escaladare a pornirii)."""
    ensure_schema(c)
    de = _actor(c, sid, de)
    handle = core.check_handle(handle)
    if handle == "owner":
        raise core.CanalError("«owner» nu primește contract de intrare — owner-ul e omul")
    existent_part = c.execute("SELECT status FROM participants WHERE session=? AND handle=?",
                              (sid, handle)).fetchone()
    if existent_part and existent_part["status"] == "eliminat" and de != "owner":
        raise core.CanalError(
            f"handle-ul «{handle}» a fost eliminat din sesiune — reactivarea o face owner-ul")
    tip = (tip_invitatie or "").strip().lower()
    if tip not in TIPURI_INVITATIE:
        raise core.CanalError(f"tip invitație invalid: {tip_invitatie!r} ({' | '.join(TIPURI_INVITATIE)})")
    inc = (incredere or INCREDERE_IMPLICITA[tip]).strip().lower()
    if inc not in NIVELURI_INCREDERE:
        raise core.CanalError(f"nivel de încredere invalid ({' | '.join(NIVELURI_INCREDERE)})")
    if durata not in DURATE:
        raise core.CanalError(f"durată invalidă ({' | '.join(DURATE)})")
    if vizibilitate not in VIZIBILITATI:
        raise core.CanalError(f"vizibilitate invalidă ({' | '.join(VIZIBILITATI)})")
    if trezire not in DECLANSATOARE_TREZIRE:
        raise core.CanalError(f"declanșator de trezire invalid ({' | '.join(DECLANSATOARE_TREZIRE)})")
    if pereche:
        pereche = _actor(c, sid, pereche)
    if de != "owner" and not _intern:
        vechi = get_contract(c, sid, handle)
        if handle == de:
            # auto-escaladare interzisă: doar coborâre (sau același nivel)
            curent = vechi["incredere"] if vechi else INCREDERE_IMPLICITA[tip]
            if NIVELURI_INCREDERE.index(inc) > NIVELURI_INCREDERE.index(curent):
                raise core.CanalError(
                    f"nu-ți poți ridica singur încrederea din «{curent}» în «{inc}» — "
                    "ridicarea o face owner-ul")
            if pereche and pereche != (vechi or {}).get("pereche", ""):
                raise core.CanalError("perechea de verificare din contractul tău o schimbă owner-ul")
        elif vechi is not None:
            raise core.CanalError(
                f"contractul lui «{handle}» există deja — îl modifică owner-ul "
                "(altfel oricine s-ar pune pereche și i-ar deturna controlul ACP)")
        elif existent_part is not None:
            raise core.CanalError(
                f"«{handle}» e deja participant fără contract — contractul lui îl "
                "creează owner-ul (altfel ți-ai pune pereche=self și ai câștiga "
                "control ACP peste un agent pe care nu l-ai invitat tu)")
        else:
            if not trust_allows(c, sid, de, inc):
                raise core.CanalError(
                    f"nu poți invita un agent cu încredere «{inc}» peste nivelul tău")
            if pereche and pereche != de:
                raise core.CanalError(
                    "la o invitație făcută de tine, perechea de verificare poți fi doar tu "
                    "(sau nimeni); altcineva ca pereche setează owner-ul")
            if integrat:
                raise core.CanalError("statutul «integrat» îl acordă doar owner-ul")
    core.join(c, sid, handle, role=f"{tip}" + (" integrat" if integrat else ""))
    c.execute("""INSERT INTO agent_contracts(session,handle,tip_invitatie,incredere,durata,vizibilitate,
                 buget,trezire,pereche,integrat,limite,ts) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)
                 ON CONFLICT(session,handle) DO UPDATE SET tip_invitatie=excluded.tip_invitatie,
                 incredere=excluded.incredere, durata=excluded.durata, vizibilitate=excluded.vizibilitate,
                 buget=excluded.buget, trezire=excluded.trezire, pereche=excluded.pereche,
                 integrat=excluded.integrat, limite=excluded.limite, ts=excluded.ts""",
              (sid, handle, tip, inc, durata, vizibilitate, (buget or "").strip(), trezire,
               pereche or "", 1 if integrat else 0, (limite or "").strip(), core.now()))
    core.bump(c)
    return get_contract(c, sid, handle)


def contract_implicit(c, sid, handle, sursa=""):
    """Contractul minim al unui participant NOU intrat singur prin API/MCP
    (B-C2): «comentariu» — poate vorbi și propune, nu rezervă/editează/rulează
    până când owner-ul îi ridică nivelul. Fără el, «fără contract = participant
    deplin» făcea self-join-ul o intrare cu drepturi depline. Nu se aplică
    participantului deja existent (invitat
    de owner / intrat prin CLI — starea lui o decide owner-ul). Apelanții îl
    cheamă doar pentru participantul NOU/reintrat pe cont propriu, deci un
    contract vechi rămas în urmă (participant scos înainte de curățarea de la
    leave, val 2c) se SUPRASCRIE cu «comentariu» și rolurile active rămase se
    încheie: reintrarea nu recapătă putere/rulări. Întoarce contractul creat
    sau None (doar pentru owner)."""
    ensure_schema(c)
    if handle == "owner":
        return None
    core.contract_implicit_minim(c, sid, handle, sursa=sursa)
    return get_contract(c, sid, handle)


def get_contract(c, sid, handle):
    ensure_schema(c)
    return _row(c.execute("SELECT * FROM agent_contracts WHERE session=? AND handle=?",
                          (sid, handle)).fetchone())


def list_contracts(c, sid):
    ensure_schema(c)
    return [_row(r) for r in c.execute(
        "SELECT * FROM agent_contracts WHERE session=? ORDER BY handle", (sid,))]


def trust_allows(c, sid, handle, nivel):
    """Fără contract = comportamentul de azi (participant deplin). Cu contract, nivelul leagă."""
    contract = get_contract(c, sid, handle)
    if not contract:
        return True
    return NIVELURI_INCREDERE.index(contract["incredere"]) >= NIVELURI_INCREDERE.index(nivel)


# ───────────────────────── gărzi aplicate: contract + mod ─────────────────────────
# Permisiunile nu mai sunt declarative (review 18 decembrie 2026): contractul de intrare și
# modul de lucru sunt impuse în post, rezervări și hook-ul de editare, nu doar afișate.
def guard_post(c, sid, de, tip="info"):
    """Nivelul «citire» nu postează (observator/arheolog); «decizie» o postează doar owner-ul
    când vorbitorul are contract — decizia e a omului, agenții cartografiază."""
    if de == "owner":
        return
    contract = get_contract(c, sid, de)
    if not contract:
        return
    if not trust_allows(c, sid, de, "comentariu"):
        raise core.CanalError(
            f"contractul tău de intrare e «{contract['incredere']}» (tip {contract['tip_invitatie']}): "
            "nu poți posta în canal; cere owner-ului un nivel mai mare dacă ai nevoie să vorbești")
    if (tip or "info") == "decizie":
        raise core.CanalError("«decizie» o postează owner-ul; tu propui, ataci, sintetizezi "
                              "(tip propunere/info) — decizia și merge-ul sunt ale omului")


def _session_root(c, sid):
    if sid:
        try:
            s = core.get_session(c, sid)
            if "project_dir" in s.keys() and s["project_dir"]:
                return os.path.abspath(s["project_dir"])
        except core.CanalError:
            pass
    return os.path.abspath(core.ROOT)


def _relativ(path, root=None):
    """Cale relativă la rădăcina proiectului/sesiunii (verificarea de document de
    planificare respinge căile absolute sau cu `..`; agenții ACP dau căi absolute)."""
    if not path:
        return ""
    base = os.path.realpath(root or core.ROOT)
    # adevărul, nu deghizare: un .md sau symlink din afara rădăcinii rămâne «../…»
    # și is_planning_doc_path îl respinge (B-M2: .md extern nu e document de plan)
    return os.path.relpath(os.path.realpath(os.path.join(base, path)), base)


def guard_reserve(c, sid, handle, paths):
    """Rezervarea cere «scriere-rezervata» în contract și un mod care permite cod
    (în brainstorming/planificare se rezervă doar documente de planificare)."""
    if handle != "owner" and not trust_allows(c, sid, handle, "scriere-rezervata"):
        contract = get_contract(c, sid, handle)
        raise core.CanalError(
            f"contractul tău de intrare e «{contract['incredere']}»: rezervarea de fișiere cere "
            "«scriere-rezervata»; cere owner-ului ridicarea nivelului sau lucrează prin pereche")
    if not mode_allows_code(c, sid):
        import canal_plan as plan_mod
        sroot = _session_root(c, sid)
        blocked = [p for p in paths if not plan_mod.is_planning_doc_path(_relativ(p, sroot))]
        if blocked:
            raise core.CanalError(
                f"modul de lucru «{get_mode(c, sid)}» nu permite rezervarea codului ("
                + ", ".join(blocked) + "); doar documente de planificare până la schimbarea modului")


def guard_edit(c, sid, handle, path):
    """Garda hook-ului de editare: contract + mod, pentru fișierul concret. Întoarce motivul
    blocării sau '' dacă editarea e permisă. Fără handle cunoscut nu blocăm aici (identitatea
    necunoscută e tratată de hook ca «ask» la Antigravity / tăcere în rest)."""
    if not handle or handle == "owner":
        return ""
    contract = get_contract(c, sid, handle)
    if contract and not trust_allows(c, sid, handle, "scriere-rezervata"):
        return (f"contractul de intrare al lui «{handle}» e «{contract['incredere']}»: "
                "editarea cere «scriere-rezervata»")
    if not mode_allows_code(c, sid):
        import canal_plan as plan_mod
        if not plan_mod.is_planning_doc_path(_relativ(path, _session_root(c, sid))):
            return (f"modul de lucru «{get_mode(c, sid)}» nu permite editarea codului "
                    f"(«{path}»); doar documente de planificare")
    return ""


# ───────────────────────── brainstorming ─────────────────────────
def _bs(c, bid, sid=None):
    ensure_schema(c)
    r = c.execute("SELECT * FROM brainstorms WHERE id=?", (bid,)).fetchone()
    if r is None:
        raise core.CanalError(f"brainstormingul #{bid} nu există")
    if sid is not None and r["session"] != sid:
        # brainstormingul nu e citibil cross-sesiune după id (review 18 decembrie 2026):
        # fiecare sesiune își vede doar dezbaterile ei
        raise core.CanalError(f"brainstormingul #{bid} nu există în această sesiune")
    return _row(r)


def check_brainstorm_session(c, bid, sid):
    return _bs(c, bid, sid=sid)


def _items(c, bid, tip=None):
    if tip:
        rows = c.execute("SELECT * FROM brainstorm_items WHERE brainstorm=? AND tip=? ORDER BY id", (bid, tip))
    else:
        rows = c.execute("SELECT * FROM brainstorm_items WHERE brainstorm=? ORDER BY id", (bid,))
    out = []
    for r in rows:
        d = _row(r)
        d["parinti"] = json.loads(d["parinti"] or "[]")
        out.append(d)
    return out


def memory_memento(c, sid, subiect, limit=5):
    """Memento de memorie (arheologul automat): decizii/capcane din memoria proiectului care
    ating subiectul, căutate prin suprapunere de cuvinte-cheie."""
    try:
        import canal_next as next_mod
        rows = next_mod.list_memory(c, sid=sid)
    except Exception:
        return []
    cuvinte = {w for w in re.findall(r"[a-zăâîșț0-9]{4,}", (subiect or "").lower())}
    if not cuvinte:
        return []
    scored = []
    for r in rows:
        text = f"{r['title']} {r['text']}".lower()
        scor = sum(1 for w in cuvinte if w in text)
        if scor:
            scored.append((scor, r))
    scored.sort(key=lambda x: -x[0])
    return [r for _, r in scored[:limit]]


def open_brainstorm(c, sid, de, titlu, problema="", constrangeri="", criterii="",
                    buget="", prag="mare", anonim=False):
    """Încadrarea: problema, constrângerile, criteriile de alegere, bugetul de dezbatere.
    La deschidere se injectează memento-ul de memorie (precedentul relevant)."""
    ensure_schema(c)
    de = _actor(c, sid, de)
    titlu = (titlu or "").strip()
    if not titlu:
        raise core.CanalError("brainstormingul are nevoie de un titlu")
    if prag not in ("mic", "mare"):
        raise core.CanalError("prag invalid (mic | mare) — peste prag, runda oarbă e obligatorie")
    cur = c.execute("""INSERT INTO brainstorms(session,titlu,problema,constrangeri,criterii,buget,prag,
                       faza,anonim,creat_de,ts) VALUES(?,?,?,?,?,?,?,'incadrare',?,?,?)""",
                    (sid, titlu, (problema or "").strip(), (constrangeri or "").strip(),
                     (criterii or "").strip(), (buget or "").strip(), prag,
                     1 if anonim else 0, de, core.now()))
    bid = int(cur.lastrowid)
    core.bump(c)
    memento = memory_memento(c, sid, f"{titlu} {problema}")
    linii = [f"🧠 Brainstorming #{bid} deschis: **{titlu}** (prag: {prag}"
             + (f", buget: {buget}" if buget else "") + (", anonim temporar" if anonim else "") + ")"]
    if problema:
        linii.append(f"Problema: {problema.strip()}")
    if constrangeri:
        linii.append(f"Constrângeri: {constrangeri.strip()}")
    if criterii:
        linii.append(f"Criterii de alegere: {criterii.strip()}")
    if memento:
        linii.append("📚 Memento de memorie (precedent relevant):")
        for m in memento:
            linii.append(f"- [{m['kind']}] **{m['title']}**: {m['text'][:200]}")
    linii.append("Faza: `incadrare`. Urmează generarea oarbă sigilată (`canal brainstorm faza --la generare`).")
    core.post(c, sid, de, "\n".join(linii), tip="info")
    return {"id": bid, "memento": memento, **_bs(c, bid)}


def set_brainstorm_phase(c, bid, de, faza):
    """Fazele se succed strict, în ordine; dezvăluirea simultană se întâmplă la ieșirea din generare."""
    ensure_schema(c)
    faza = (faza or "").strip().lower()
    if faza not in FAZE_BRAINSTORM:
        raise core.CanalError(f"fază invalidă ({' | '.join(FAZE_BRAINSTORM)})")
    with core._tx(c):
        bs = _bs(c, bid)
        de = _actor(c, bs["session"], de)
        if de != "owner" and de != bs["creat_de"] and role_of(c, bs["session"], de) != "moderator":
            raise core.CanalError(
                "faza brainstormingului o avansează owner-ul, creatorul dezbaterii sau moderatorul "
                f"(creat de «{bs['creat_de']}») — altfel oricine ar dezvălui runda oarbă devreme")
        curenta = FAZE_BRAINSTORM.index(bs["faza"])
        tinta = FAZE_BRAINSTORM.index(faza)
        if tinta != curenta + 1:
            raise core.CanalError(f"fazele se succed strict: ești la `{bs['faza']}`, următoarea e "
                                  f"`{FAZE_BRAINSTORM[curenta + 1] if curenta + 1 < len(FAZE_BRAINSTORM) else '—'}`")
        dezvaluite = 0
        if bs["faza"] == "generare" and faza == "cartografiere":
            cur = c.execute("UPDATE brainstorm_items SET sigilat=0 WHERE brainstorm=? AND sigilat=1", (bid,))
            dezvaluite = cur.rowcount
        c.execute("UPDATE brainstorms SET faza=? WHERE id=?", (faza, bid))
        core.bump(c)
    text = f"🧠 Brainstorming #{bid}: faza `{bs['faza']}` → `{faza}`."
    if dezvaluite:
        text += f" Dezvăluire simultană: {dezvaluite} propuneri sigilate sunt acum vizibile tuturor."
    core.post(c, bs["session"], de, text, tip="info")
    return {"id": bid, "faza": faza, "dezvaluite": dezvaluite}


def _add_item(c, bid, de, tip, text, parinti=None, tinta=None, dovada_convingere="", sigilat=0, familie=""):
    bs = _bs(c, bid)
    de = _actor(c, bs["session"], de)
    text = (text or "").strip()
    if not text:
        raise core.CanalError("item fără text")
    cur = c.execute("""INSERT INTO brainstorm_items(brainstorm,session,tip,autor,text,parinti,tinta,
                       dovada_convingere,sigilat,familie,ts) VALUES(?,?,?,?,?,?,?,?,?,?,?)""",
                    (bid, bs["session"], tip, de, text, json.dumps(parinti or []), tinta,
                     (dovada_convingere or "").strip(), sigilat, familie, core.now()))
    core.bump(c)
    return int(cur.lastrowid)


def submit_proposal(c, bid, de, text, dovada_convingere=""):
    """Generare oarbă: propunerea e sigilată — ceilalți văd doar că există, nu ce conține —
    până la dezvăluirea simultană. Sub pragul mic, generarea poate fi deschisă."""
    bs = _bs(c, bid)
    if bs["faza"] not in ("incadrare", "generare"):
        raise core.CanalError(f"propunerile se depun în generare (faza curentă: {bs['faza']}); "
                              "în atac nu se generează idei noi")
    sigilat = 1 if bs["prag"] == "mare" else 0
    iid = _add_item(c, bid, de, "propunere", text, dovada_convingere=dovada_convingere, sigilat=sigilat)
    if sigilat:
        # la anonim, anunțul nu semnează autorul (C-M2): postează owner-ul, fără nume
        semnatar = "owner" if bs["anonim"] else de
        core.post(c, bs["session"], semnatar,
                  f"🔒 Brainstorming #{bid}: propunere sigilată depusă (item #{iid}). "
                  "Conținutul se dezvăluie simultan la cartografiere.", tip="info")
    return iid


def list_items(c, bid, pentru=None, tip=None):
    """Itemii vizibili pentru `pentru`: propunerile sigilate ale altora apar doar ca existență,
    fără text și (la anonim temporar) fără autor, până la dezvăluire."""
    bs = _bs(c, bid)
    out = []
    for it in _items(c, bid, tip=tip):
        d = dict(it)
        if d["sigilat"] and d["autor"] != pentru:
            d["text"] = "🔒 (sigilat până la dezvăluirea simultană)"
            d["dovada_convingere"] = ""  # C-M1: dovada e parte din conținutul sigilat
            if bs["anonim"]:
                d["autor"] = "anonim"
        elif bs["anonim"] and bs["faza"] in ("cartografiere", "atac") and d["tip"] == "propunere" \
                and d["autor"] != pentru:
            d["autor"] = "anonim"  # anonimat temporar: autorul se află după atac
            d["dovada_convingere"] = ""
        out.append(d)
    return out


def _tokens(text):
    return {w for w in re.findall(r"[a-zăâîșț0-9]{3,}", (text or "").lower())}


def similarity(a, b):
    ta, tb = _tokens(a), _tokens(b)
    if not ta or not tb:
        return 0.0
    return len(ta & tb) / len(ta | tb)


def cartograph(c, bid, de, prag_similaritate=0.45):
    """Cartografiere asistată: familii prin similaritate (union-find), duplicate reale marcate,
    ecoul semnalat. Golurile le numește cartograful uman/agent — mașina dă harta, nu verdictul."""
    bs = _bs(c, bid)
    _actor(c, bs["session"], de)
    if bs["faza"] not in ("cartografiere", "atac", "polenizare", "sinteza", "decizie", "inchis"):
        raise core.CanalError("cartografierea vine după dezvăluire (faza cartografiere)")
    props = [i for i in _items(c, bid, tip="propunere") if not i["sigilat"]]
    parinte = {p["id"]: p["id"] for p in props}

    def gaseste(x):
        while parinte[x] != x:
            parinte[x] = parinte[parinte[x]]
            x = parinte[x]
        return x

    perechi_ecou = []
    for i, a in enumerate(props):
        for b in props[i + 1:]:
            sim = similarity(a["text"], b["text"])
            if sim >= prag_similaritate:
                autori = (["anonim", "anonim"] if bs["anonim"] and bs["faza"] in ("cartografiere", "atac")
                          else [a["autor"], b["autor"]])
                perechi_ecou.append({"a": a["id"], "b": b["id"], "similaritate": round(sim, 2),
                                     "autori": autori})
                ra, rb = gaseste(a["id"]), gaseste(b["id"])
                if ra != rb:
                    parinte[rb] = ra
    familii = {}
    for p in props:
        familii.setdefault(gaseste(p["id"]), []).append(p["id"])
    lista_familii = []
    for n, (_, ids) in enumerate(sorted(familii.items(), key=lambda kv: -len(kv[1])), 1):
        nume = f"familia-{n}"
        for iid in ids:
            c.execute("UPDATE brainstorm_items SET familie=? WHERE id=?", (nume, iid))
        lista_familii.append({"familie": nume, "itemi": ids})
    core.bump(c)
    return {"familii": lista_familii, "ecou": perechi_ecou,
            "distincte": len(lista_familii), "propuneri": len(props)}


def add_counterargument(c, bid, de, tinta, text, dovada_convingere=""):
    """Atac structurat: contraargumentul vine de la ne-autor; autorul ascultă în runda asta."""
    bs = _bs(c, bid)
    if bs["faza"] not in ("atac", "polenizare", "sinteza"):
        raise core.CanalError(f"atacul structurat e în faza `atac` (faza curentă: {bs['faza']}); "
                              "în generare nu se evaluează")
    item = next((i for i in _items(c, bid) if i["id"] == tinta), None)
    if item is None:
        raise core.CanalError(f"itemul #{tinta} nu există în brainstormingul #{bid}")
    if item["autor"] == de:
        raise core.CanalError("contraargumentul vine de la ne-autor; autorul nu își atacă/apără "
                              "propunerea în runda de atac")
    return _add_item(c, bid, de, "contraargument", text, tinta=tinta,
                     dovada_convingere=dovada_convingere)


def add_steelman(c, bid, de, tinta, text):
    bs = _bs(c, bid)
    if bs["faza"] not in ("atac", "polenizare", "sinteza"):
        raise core.CanalError("steelman-ul vine după dezvăluire, în atac/polenizare")
    return _add_item(c, bid, de, "steelman", text, tinta=tinta)


def add_hybrid(c, bid, de, text, parinti):
    """Polenizare încrucișată: hibridul are părinți declarați (genealogie #n + #m)."""
    bs = _bs(c, bid)
    if bs["faza"] not in ("polenizare", "sinteza"):
        raise core.CanalError(f"polenizarea e în faza `polenizare` (faza curentă: {bs['faza']})")
    if not parinti or len(parinti) < 2:
        raise core.CanalError("hibridul are cel puțin doi părinți declarați (genealogie #n + #m)")
    existenti = {i["id"] for i in _items(c, bid)}
    lipsa = [p for p in parinti if p not in existenti]
    if lipsa:
        raise core.CanalError(f"părinți inexistenți în acest brainstorming: {lipsa}")
    return _add_item(c, bid, de, "hibrid", text, parinti=list(parinti))


def add_synthesis(c, bid, de, text, castigator=None):
    """Sinteza o scrie ne-autorul variantei câștigătoare; sinteza e hartă, nu aplatizare."""
    bs = _bs(c, bid)
    if bs["faza"] not in ("sinteza", "decizie"):
        raise core.CanalError(f"sinteza e în faza `sinteza` (faza curentă: {bs['faza']})")
    if castigator is None and any(i["tip"] == "propunere" for i in _items(c, bid)):
        raise core.CanalError(
            "sinteza cere itemul câștigător (castigator=#id): fără el, garda de "
            "ne-autor era opțională și autorul își sintetiza singur varianta (C-M6)")
    if castigator is not None:
        item = next((i for i in _items(c, bid) if i["id"] == castigator), None)
        if item is None:
            raise core.CanalError(f"itemul câștigător #{castigator} nu există")
        if item["autor"] == de:
            raise core.CanalError("sinteza o scrie ne-autorul variantei câștigătoare")
    return _add_item(c, bid, de, "sinteza", text, tinta=castigator)


def add_minority_report(c, bid, de, text, dovada_convingere=""):
    """Raportul minoritar: cine nu e de acord, de ce, ce dovadă l-ar convinge. Nu se șterge."""
    if not (dovada_convingere or "").strip():
        raise core.CanalError("raportul minoritar cere «ce dovadă te-ar convinge» "
                              "(pozițiile fără condiție de răzgândire sunt dogme)")
    return _add_item(c, bid, de, "raport_minoritar", text, dovada_convingere=dovada_convingere)


def add_experiment(c, bid, de, text):
    """Arbitraj: experimentul cel mai ieftin care ar decide, nu verdict de autoritate."""
    return _add_item(c, bid, de, "experiment", text)


def add_premortem(c, bid, de, text):
    return _add_item(c, bid, de, "premortem", text)


def change_position(c, bid, de, text):
    """Schimbarea de poziție se înregistrează: o sesiune cu zero schimbări probabil n-a fost dezbatere."""
    return _add_item(c, bid, de, "pozitie_schimbata", text)


def decide_brainstorm(c, bid, de, decizie, motiv="", fara_contraargument=False):
    """Închiderea cu raport minoritar (hook de gândire): nicio decizie fără contraargument
    înregistrat de ne-autor — sau fără declarația explicită că nimeni n-a găsit unul.
    Dacă a existat dezacord, raportul minoritar e cerut înainte de închidere.
    Decizia + motivul + raportul minoritar intră în memoria proiectului."""
    ensure_schema(c)
    if not (decizie or "").strip():
        raise core.CanalError("decizia are nevoie de text")
    with core._tx(c):
        bs = _bs(c, bid)
        de = _actor(c, bs["session"], de)
        if de != "owner":
            raise core.CanalError("owner-ul decide, sistemul cartografiază: închiderea cu decizie "
                                  "o face owner-ul (agenții propun, atacă, sintetizează)")
        if bs["faza"] not in ("sinteza", "decizie"):
            raise core.CanalError(f"decizia vine după sinteză (faza curentă: {bs['faza']})")
        itemi = _items(c, bid)
        contra = [i for i in itemi if i["tip"] == "contraargument"]
        if not contra and not fara_contraargument:
            raise core.CanalError("contraargument obligatoriu: niciun contraargument înregistrat de "
                                  "ne-autor. Formulează unul sau declară explicit că nimeni n-a găsit "
                                  "(--fara-contraargument) — e informație, nu formalitate")
        minoritare = [i for i in itemi if i["tip"] == "raport_minoritar"]
        if contra and not minoritare:
            raise core.CanalError("a existat dezacord (contraargumente înregistrate), dar niciun raport "
                                  "minoritar: atașează-l înainte de închidere (minoritatea protejată)")
        c.execute("UPDATE brainstorms SET faza='inchis', decizie=?, decizie_motiv=?, decis_de=?, decis_la=? WHERE id=?",
                  (decizie.strip(), (motiv or "").strip(), de, core.now(), bid))
        core.bump(c)
    # memoria: decizia cu motiv + raportul minoritar, nu doar concluzia
    mem_id = None
    try:
        import canal_next as next_mod
        text_mem = decizie.strip()
        if motiv:
            text_mem += f"\nMotiv: {motiv.strip()}"
        for m in minoritare:
            text_mem += (f"\nRaport minoritar ({m['autor']}): {m['text']}"
                         f"\nDovada care l-ar convinge: {m['dovada_convingere']}")
        if not contra:
            text_mem += "\nContraargument: nimeni n-a găsit unul (declarat explicit la închidere)."
        r = next_mod.add_memory(c, "decizie", f"Brainstorming #{bid}: {bs['titlu']}"[:160],
                                text_mem, author=de, source_session=bs["session"])
        mem_id = r["id"]
    except Exception as e:
        print(f"[canal] avertisment memorie brainstorm #{bid}: {e}", file=sys.stderr)
    try:
        core.post(c, bs["session"], de,
              f"🧠 Brainstorming #{bid} închis. Decizie: {decizie.strip()}"
              + (f"\nMotiv: {motiv.strip()}" if motiv else "")
              + (f"\nRaport minoritar păstrat: {len(minoritare)} (în memorie #{mem_id})." if minoritare else ""),
              tip="decizie")
    except core.CanalError:
        pass  # decizia e comisă; anunțul eșuat nu o raportează ca eșec (A2)
    return {"id": bid, "memorie": mem_id, "rapoarte_minoritare": len(minoritare),
            "contraargumente": len(contra)}


def brainstorm_state(c, bid, pentru=None, sid=None):
    bs = _bs(c, bid, sid=sid)
    itemi = list_items(c, bid, pentru=pentru)
    return {**bs, "itemi": itemi, "contor": disagreement_counter(c, bid)}


def list_brainstorms(c, sid):
    ensure_schema(c)
    return [_row(r) for r in c.execute(
        "SELECT * FROM brainstorms WHERE session=? ORDER BY id DESC", (sid,))]


def active_brainstorm(c, sid):
    ensure_schema(c)
    r = c.execute("SELECT * FROM brainstorms WHERE session=? AND faza!='inchis' ORDER BY id DESC LIMIT 1",
                  (sid,)).fetchone()
    return _row(r)


# ───────────────────────── hook-uri de gândire ─────────────────────────
_ACORD_RE = re.compile(r"\b(de acord|bun[aă] idee|exact|perfect|sus[țt]in|aprob|\+1)\b", re.I)
_CONTRA_RE = re.compile(r"\b(dar|însă|insa|contraargument|riscul|problema e|nu merge|dezacord|obiec[țt]ie)\b", re.I)
_EVALUARE_RE = re.compile(r"\b(nu merge|nu func[țt]ioneaz[aă]|e gre[șs]it|prost|slab|inutil|nu are sens)\b", re.I)


def consensus_check(c, sid, bid=None, ultimele=12):
    """Detector de consens prematur: mesaje de acord fără contraargumente. Nu blochează;
    deranjează productiv («cine joacă avocatul diavolului?»)."""
    msgs = core.messages(c, sid, last=ultimele)
    acord = [m for m in msgs if _ACORD_RE.search(m["text"])]
    contra = [m for m in msgs if _CONTRA_RE.search(m["text"])]
    contra_bs = 0
    if bid:
        contra_bs = len([i for i in _items(c, bid) if i["tip"] == "contraargument"])
    prematur = len(acord) >= 3 and not contra and not contra_bs
    return {"acorduri": len(acord), "contraargumente_mesaje": len(contra),
            "contraargumente_brainstorm": contra_bs, "consens_prematur": prematur,
            "intrebare": ("consens în primele mesaje, zero contraargumente — "
                          "cine joacă avocatul diavolului?") if prematur else ""}


def echo_check(c, bid, prag=0.45):
    """Detector de ecou: propuneri «independente» care sunt aceeași idee reformulată."""
    bs = _bs(c, bid)
    props = [i for i in _items(c, bid, tip="propunere") if not i["sigilat"]]
    perechi = []
    for i, a in enumerate(props):
        for b in props[i + 1:]:
            sim = similarity(a["text"], b["text"])
            if sim >= prag:
                autori = (["anonim", "anonim"] if bs["anonim"] and bs["faza"] in ("cartografiere", "atac")
                          else [a["autor"], b["autor"]])
                perechi.append({"a": a["id"], "b": b["id"], "similaritate": round(sim, 2),
                                "autori": autori})
    return {"perechi_ecou": perechi,
            "avertisment": ("repetiția nu e validare: propuneri aproape identice prezentate ca "
                            "independente") if perechi else ""}


def disagreement_counter(c, bid):
    """Contor de dezacord: oglindă pentru echipă, nu clasament."""
    itemi = _items(c, bid)
    props = [i for i in itemi if i["tip"] == "propunere"]
    return {
        "propuneri": len(props),
        "autori_propuneri": len({i["autor"] for i in props}),
        "contraargumente": len([i for i in itemi if i["tip"] == "contraargument"]),
        "hibrizi": len([i for i in itemi if i["tip"] == "hibrid"]),
        "rapoarte_minoritare": len([i for i in itemi if i["tip"] == "raport_minoritar"]),
        "pozitii_schimbate": len([i for i in itemi if i["tip"] == "pozitie_schimbata"]),
        "familii": len({i["familie"] for i in props if i["familie"]}),
    }


def phase_guard(c, sid, de, text, tip="info"):
    """Garda de fază pentru mesajele din canal cât un brainstorming e activ:
    în generare nu se evaluează propunerile altora; în atac nu se generează idei noi
    (propunere nouă = respinsă, se depune în runda următoare). Întoarce avertisment sau ridică."""
    bs = active_brainstorm(c, sid)
    if not bs:
        return ""
    if bs["faza"] == "generare" and _EVALUARE_RE.search(text or ""):
        raise core.CanalError(
            f"garda de fază: brainstormingul #{bs['id']} e în generare — nu se evaluează acum; "
            "notează contraargumentul pentru faza de atac")
    if bs["faza"] == "atac" and tip == "propunere":
        raise core.CanalError(
            f"garda de fază: brainstormingul #{bs['id']} e în atac — nu se generează idei noi; "
            "atacă, steelman-ează sau așteaptă polenizarea")
    if tip == "decizie" and bs["faza"] not in ("sinteza", "decizie"):
        return (f"⚠️ decizie postată în timpul brainstormingului #{bs['id']} aflat în faza "
                f"`{bs['faza']}` — contraargumentul obligatoriu și raportul minoritar se cer la închidere")
    return ""


def agreement_guard(text):
    """Acordul scump: «de acord» gol, fără adăugare proprie, e invalid în dezbatere."""
    t = (text or "").strip()
    if re.fullmatch(r"(de acord|bun[aă] idee|exact|perfect|\+1|ok|da)[.! ]*", t, re.I):
        raise core.CanalError("acordul scump: «de acord» fără adăugare proprie nu se postează în "
                              "dezbatere — plătește-l cu o dovadă, un caz-limită sau o consecință; "
                              "pentru confirmare simplă folosește `canal ack`")
    return ""


def thinking_hooks(c, sid, bid=None):
    """Toate hook-urile de gândire, într-un raport: consens, ecou, contor, memento."""
    bs = _bs(c, bid, sid=sid) if bid else active_brainstorm(c, sid)
    out = {"consens": consensus_check(c, sid, bid=bs["id"] if bs else None)}
    if bs:
        out["brainstorm"] = bs["id"]
        out["faza"] = bs["faza"]
        out["ecou"] = echo_check(c, bs["id"])
        out["contor"] = disagreement_counter(c, bs["id"])
        out["memento"] = memory_memento(c, sid, f"{bs['titlu']} {bs['problema']}")
    return out


def roulette_constraint(seed=None):
    """Ruleta constrângerilor: o constrângere absurdă pentru runda de generare."""
    return random.Random(seed).choice(CONSTRANGERI_RULETA)


# ───────────────────────── predicții și calibrare ─────────────────────────
def add_prediction(c, sid, de, text, probabilitate, termen, brainstorm=None):
    ensure_schema(c)
    de = _actor(c, sid, de)
    text = (text or "").strip()
    if not text:
        raise core.CanalError("predicția are nevoie de text")
    try:
        p = float(probabilitate)
    except (TypeError, ValueError):
        raise core.CanalError("probabilitatea e un număr între 0 și 100 (procente) sau 0–1")
    if p > 1:
        p = p / 100.0
    if not (0 < p < 1):
        raise core.CanalError("probabilitatea trebuie să fie strict între 0 și 1 (ex. 0.7 sau 70)")
    termen = (termen or "").strip()
    try:
        datetime.date.fromisoformat(termen)
    except ValueError:
        raise core.CanalError("termenul e o dată ISO (AAAA-LL-ZZ) — predicțiile se revizitează la termen")
    cur = c.execute("""INSERT INTO predictions(session,autor,text,probabilitate,termen,brainstorm,ts)
                       VALUES(?,?,?,?,?,?,?)""", (sid, de, text, p, termen, brainstorm, core.now()))
    core.bump(c)
    return int(cur.lastrowid)


def score_prediction(c, sid, de, pid, rezultat, nota=""):
    ensure_schema(c)
    with core._tx(c):
        de = _actor(c, sid, de)
        r = c.execute("SELECT * FROM predictions WHERE id=? AND session=?", (pid, sid)).fetchone()
        if r is None:
            raise core.CanalError(f"predicția #{pid} nu există în această sesiune")
        if r["rezultat"] is not None:
            raise core.CanalError(f"predicția #{pid} e deja punctată — istoricul rămâne cum e")
        c.execute("UPDATE predictions SET rezultat=?, punctat_de=?, punctat_la=?, nota=? WHERE id=?",
                  (1 if rezultat else 0, de, core.now(), (nota or "").strip(), pid))
        core.bump(c)
        return _row(c.execute("SELECT * FROM predictions WHERE id=?", (pid,)).fetchone())


def list_predictions(c, sid, doar_deschise=False, doar_scadente=False):
    ensure_schema(c)
    rows = [_row(r) for r in c.execute(
        "SELECT * FROM predictions WHERE session=? ORDER BY termen, id", (sid,))]
    azi = datetime.date.today().isoformat()
    if doar_deschise:
        rows = [r for r in rows if r["rezultat"] is None]
    if doar_scadente:
        rows = [r for r in rows if r["rezultat"] is None and r["termen"] <= azi]
    return rows


def calibration(c, sid):
    """Calibrarea per autor: scor Brier (mai mic = mai bine) pe predicțiile punctate.
    Oglindă, nu clasament: cine prezice bine, pe ce."""
    ensure_schema(c)
    rows = [_row(r) for r in c.execute(
        "SELECT * FROM predictions WHERE session=? AND rezultat IS NOT NULL", (sid,))]
    per_autor = {}
    for r in rows:
        a = per_autor.setdefault(r["autor"], {"punctate": 0, "brier_suma": 0.0, "prob_suma": 0.0, "reusite": 0})
        a["punctate"] += 1
        a["brier_suma"] += (r["probabilitate"] - r["rezultat"]) ** 2
        a["prob_suma"] += r["probabilitate"]
        a["reusite"] += r["rezultat"]
    out = {}
    for autor, a in per_autor.items():
        out[autor] = {"punctate": a["punctate"],
                      "brier": round(a["brier_suma"] / a["punctate"], 3),
                      "probabilitate_medie": round(a["prob_suma"] / a["punctate"], 2),
                      "frecventa_reala": round(a["reusite"] / a["punctate"], 2)}
    deschise = c.execute("SELECT COUNT(*) FROM predictions WHERE session=? AND rezultat IS NULL",
                         (sid,)).fetchone()[0]
    return {"per_autor": out, "deschise": deschise}


# ───────────────────────── plan ca ipoteză ─────────────────────────
def validate_plan_hypothesis(content):
    """Planul e o ipoteză, nu o promisiune: verifică prezența pieselor care îl fac verificabil —
    riscuri, puncte de decizie, plan B, estimări cu interval și bază, condiție de schimbare,
    cine verifică (altul decât cine implementează), întreținere (regula oboselii owner-ului)."""
    text = (content or "").lower()
    verificari = {
        "riscuri": bool(re.search(r"risc", text)),
        "puncte_decizie": bool(re.search(r"(punct|decizie necesar|decizii pentru owner)", text)),
        "plan_b": bool(re.search(r"plan b|alternativ", text)),
        "estimare_interval": bool(re.search(r"\d+\s*[–—-]\s*\d+\s*(ore|zile|minute|h\b)", text)),
        "estimare_baza": bool(re.search(r"pentru c[aă]|bazat pe|am mai f[aă]cut", text)),
        "conditie_schimbare": bool(re.search(r"(schimb[aă]m planul|condi[țt]ie de schimbare|dac[aă] .{0,40} atunci)", text)),
        "verificare": bool(re.search(r"verificare|verific[aă]", text)),
        "intretinere": bool(re.search(r"[îi]ntre[țt]inere|cine (o|[îi]l) [îi]ntre[țt]ine", text)),
        "necunoscut": bool(re.search(r"nu [șs]tim|necunoscut|ipotez", text)),
    }
    lipsesc = [k for k, v in verificari.items() if not v]
    return {"ok": not lipsesc, "verificari": verificari, "lipsesc": lipsesc}
