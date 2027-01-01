"""canal_gandire — brainstorming cu dezacord productiv (decizia e a owner-ului).

Ce a rămas aici după sortarea din 18 decembrie 2026 (decizie owner): DOAR
brainstormingul structurat, cu nivele —
  * minimal  = runda oarbă sigilată + cartografiere + un contraargument
               obligatoriu + decizia; fazele opționale (atac ca fază,
               polenizare, sinteză) se sar, elementele se depun la cerere;
  * complet  = toate cele 7 faze, în ordine strictă: încadrare → generare oarbă →
               cartografiere → atac → polenizare → sinteză → decizie.
Elementele (atac/steelman/hibrid/sinteză/raport minoritar/experiment/premortem)
se pot depune în ambele nivele după dezvăluire — folosirea e după relevanță.

Contractele de intrare, modurile de lucru care blochează scrierea și rolurile
rotative fixe au fost eliminate — accesul e legea permisiunilor din canal_acp
(deplin = lege; altfel owner-ul decide). Predicțiile și hook-urile de gândire au
fost repuse (planul brainstormingului #7, R5): CLI-ul și skiluri le foloseau.
"""
import datetime
import json
import os
import random
import re
import sys

import canal_core as core

FAZE_BRAINSTORM = ("incadrare", "generare", "cartografiere", "atac", "polenizare",
                   "sinteza", "decizie", "inchis")
NIVELURI_BRAINSTORM = ("minimal", "complet")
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
"""

_MIGRARI = [("brainstorms", "nivel", "TEXT NOT NULL DEFAULT 'complet'"),
            ("brainstorms", "auto", "INTEGER NOT NULL DEFAULT 0")]

# butonul «pasul următor»: cum i se spune fazei în care ducem dezbaterea
ETICHETE_PAS = {"generare": "Cere idei (fiecare scrie fără să vadă ce scriu ceilalți)",
                "cartografiere": "Arată ideile tuturor", "atac": "Cere obiecții",
                "polenizare": "Cere combinații între idei", "sinteza": "Cere o sinteză",
                "decizie": "Treci la decizie"}


def ensure_schema(c):
    core.ensure_schema_sigur(c, SCHEMA, ("brainstorms", "brainstorm_items", "predictions"))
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


# ───────────────────────── brainstorming ─────────────────────────
def _bs(c, bid, sid=None):
    ensure_schema(c)
    r = c.execute("SELECT * FROM brainstorms WHERE id=?", (bid,)).fetchone()
    if r is None:
        raise core.CanalError(f"brainstormingul #{bid} nu există")
    if sid is not None and r["session"] != sid:
        # brainstormingul nu e citibil cross-sesiune după id: fiecare sesiune
        # își vede doar dezbaterile ei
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
    """Memento de memorie: decizii/capcane din memoria proiectului care ating
    subiectul, căutate prin suprapunere de cuvinte-cheie."""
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
                    buget="", prag="mare", anonim=False, nivel="complet"):
    """Încadrarea: problema, constrângerile, criteriile de alegere. `nivel`:
    minimal (runda oarbă sigilată + cartografiere + contraargument obligatoriu,
    fără fazele opționale) sau complet
    (toate fazele, în ordine). La deschidere se injectează memento-ul de memorie."""
    ensure_schema(c)
    de = _actor(c, sid, de)
    titlu = (titlu or "").strip()
    if not titlu:
        raise core.CanalError("brainstormingul are nevoie de un titlu")
    if prag not in ("mic", "mare"):
        raise core.CanalError("prag invalid (mic | mare) — peste prag, runda oarbă e obligatorie")
    nivel = (nivel or "complet").strip().lower()
    if nivel not in NIVELURI_BRAINSTORM:
        raise core.CanalError(f"nivel invalid ({' | '.join(NIVELURI_BRAINSTORM)})")
    # verificarea și inserarea într-o singură tranzacție: doi agenți care deschid în același moment nu pot trece amândoi
    with core._tx(c):
        deschise = [dict(r) for r in c.execute(
            "SELECT id, titlu, faza, creat_de FROM brainstorms WHERE session=? AND faza!='inchis' ORDER BY id", (sid,))]
        if deschise and de != "owner":
            d0 = deschise[0]
            raise core.CanalError(
                f"există deja brainstormingul #{d0['id']} «{d0['titlu']}» (faza `{d0['faza']}`, deschis de {d0['creat_de']}): "
                f"continuă în el (`canal brainstorm stare`, `propune`…). Un al doilea nu se deschide; dacă pe cel vechi "
                f"trebuie închis sau înlocuit, cere owner-ului.")
        cur = c.execute("""INSERT INTO brainstorms(session,titlu,problema,constrangeri,criterii,buget,prag,
                           faza,anonim,nivel,creat_de,ts) VALUES(?,?,?,?,?,?,?,'incadrare',?,?,?,?)""",
                        (sid, titlu, (problema or "").strip(), (constrangeri or "").strip(),
                         (criterii or "").strip(), (buget or "").strip(), prag,
                         1 if anonim else 0, nivel, de, core.now()))
        bid = int(cur.lastrowid)
        core.bump(c)
    memento = memory_memento(c, sid, f"{titlu} {problema}")
    linii = [f"🧠 Brainstorming #{bid} deschis: **{titlu}** (nivel: {nivel}, prag: {prag}"
             + (f", buget: {buget}" if buget else "") + (", anonim temporar" if anonim else "") + ")"]
    if nivel == "minimal":
        linii.append("Drum: generare oarbă sigilată → cartografiere → contraargument "
                     "obligatoriu → decizie. Elementele (steelman, sinteză…) se depun la cerere, după dezvăluire.")
    else:
        linii.append("Drum complet: încadrare → generare oarbă → cartografiere → atac → "
                     "polenizare → sinteză → decizie.")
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
    if deschise:
        linii.append("⚠ Mai sunt deschise: " + ", ".join(f"#{x['id']} «{x['titlu']}»" for x in deschise)
                     + f". Agenții lucrează în cel mai nou (#{bid}) până închizi sau unifici celelalte.")
    linii.append("Faza: `incadrare`. Urmează generarea oarbă sigilată (`canal brainstorm faza --la generare`).")
    _anunta(c, sid, de, bid, "\n".join(linii))
    return {"id": bid, "memento": memento, **_bs(c, bid)}


# ce i se cere fiecărui agent la intrarea într-o fază (merge în firul brainstormingului)
DE_FACUT = {
    "generare": "Depune ideea ta: canal_brainstorm, actiune «propune». Nu o repeta în răspuns: ceilalți n-o văd încă.",
    "cartografiere": "Ideile sunt vizibile: citește-le (canal_brainstorm, actiune «stare»). Acum nu ai ce depune.",
    "atac": "Citește ideile («stare») și atacă-le constructiv pe ale celorlalți: «contraargument» sau «steelman».",
    "polenizare": "Combină cel puțin două idei într-un «hibrid».",
    "sinteza": "Dacă varianta câștigătoare nu e a ta, scrie «sinteza».",
    "decizie": "Dacă nu ești de acord cu direcția, depune raportul minoritar («minoritate»). Decide owner-ul.",
}
# fazele în care se vede cine a depus și cine lipsește
TIPURI_FAZA = {"generare": ("propunere",), "atac": ("contraargument", "steelman"), "polenizare": ("hibrid",)}


def _anunta(c, sid, de, bid, text):
    """Anunț vizibil în chat (deschidere, închidere) care îi trezește pe toți participanții."""
    core.post(c, sid, de, text, tip="info", bs=bid, bs_fel="anunt", doar=set(agenti_care_depun(c, sid)))


def _cere(c, sid, de, bid, text, cui=None):
    """Cerere în firul brainstormingului: nu apare în chat și trezește indiferent de setarea de trezire."""
    core.post(c, sid, de, text, tip="info", bs=bid, bs_fel="cerere",
              doar=set(agenti_care_depun(c, sid) if cui is None else cui))


def recheama(c, bid, de):
    """«Cere din nou»: numai celor care n-au depus încă în faza curentă."""
    bs = _bs(c, bid)
    if _actor(c, bs["session"], de) != "owner":
        raise core.CanalError("pe cei care lipsesc îi cheamă din nou doar owner-ul")
    lipsa = depuneri(c, bid)["lipsesc"]
    if bs["faza"] not in TIPURI_FAZA or not lipsa:
        raise core.CanalError("nu mai lipsește nimeni în faza asta")
    _cere(c, bs["session"], "owner", bid,
          f"🧠 Brainstorming #{bid}, faza `{bs['faza']}`: mai aștept contribuția ta. {DE_FACUT[bs['faza']]}", lipsa)
    return {"id": bid, "chemati": len(lipsa)}


def set_brainstorm_phase(c, bid, de, faza):
    """Fazele merg doar înainte. La nivel `complet` se succed strict (dezvăluirea
    simultană se întâmplă la ieșirea din generare); la `minimal` poți sări peste
    atac/polenizare/sinteză — elementele se pot depune oricum după dezvăluire."""
    ensure_schema(c)
    faza = (faza or "").strip().lower()
    if faza not in FAZE_BRAINSTORM:
        raise core.CanalError(f"fază invalidă ({' | '.join(FAZE_BRAINSTORM)})")
    if (faza or "").strip().lower() == "inchis":
        raise core.CanalError("un brainstorming se închide doar prin decizie, abandon sau contopire")
    with core._tx(c):
        bs = _bs(c, bid)
        de = _actor(c, bs["session"], de)
        if de != "owner" and de != bs["creat_de"]:
            raise core.CanalError(
                "faza brainstormingului o avansează owner-ul sau creatorul dezbaterii "
                f"(creat de «{bs['creat_de']}») — altfel oricine ar dezvălui runda oarbă devreme")
        curenta = FAZE_BRAINSTORM.index(bs["faza"])
        tinta = FAZE_BRAINSTORM.index(faza)
        if bs["faza"] == "inchis":
            raise core.CanalError("brainstormingul e închis — fazele nu mai avansează")
        if tinta <= curenta:
            raise core.CanalError(f"fazele merg doar înainte: ești deja la `{bs['faza']}`")
        if bs["nivel"] == "minimal" and bs["faza"] in ("incadrare", "generare") and tinta != curenta + 1:
            urmat = FAZE_BRAINSTORM[curenta + 1]
            raise core.CanalError(
                f"la nivel minimal nu sari peste runda oarbă/cartografiere: ești la "
                f"`{bs['faza']}`, următoarea e `{urmat}`")
        if bs["nivel"] == "complet" and tinta != curenta + 1:
            urmat = FAZE_BRAINSTORM[curenta + 1] if curenta + 1 < len(FAZE_BRAINSTORM) else "—"
            raise core.CanalError(f"la nivel complet fazele se succed strict: ești la `{bs['faza']}`, "
                                  f"următoarea e `{urmat}` (sau redeschide la nivel minimal)")
        if (bs["faza"] == "generare" and mod_sesiune(c, bs["session"]) == "decizie"
                and not _items(c, bid, tip="propunere")):
            raise core.CanalError("modul «decizie»: nu avansezi fără nicio propunere depusă")
        dezvaluite = 0
        if bs["faza"] == "generare" and tinta > curenta:
            cur = c.execute("UPDATE brainstorm_items SET sigilat=0 WHERE brainstorm=? AND sigilat=1", (bid,))
            dezvaluite = cur.rowcount
        c.execute("UPDATE brainstorms SET faza=? WHERE id=?", (faza, bid))
        core.bump(c)
    text = f"🧠 Brainstorming #{bid}: faza `{bs['faza']}` → `{faza}`."
    if dezvaluite:
        text += f" Dezvăluire simultană: {dezvaluite} propuneri sigilate sunt acum vizibile tuturor."
    if faza in DE_FACUT:
        _cere(c, bs["session"], de, bid, f"{text}\n{DE_FACUT[faza]}")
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
    # faza se verifică și propunerea se inserează în aceeași tranzacție: owner-ul nu poate dezvălui
    # runda între cele două (altfel propunerea ar rămâne sigilată pentru totdeauna)
    with core._tx(c):
        bs = _bs(c, bid)
        if bs["faza"] not in ("incadrare", "generare"):
            raise core.CanalError(f"propunerile se depun în generare (faza curentă: {bs['faza']}); "
                                  "după dezvăluire propunerea nouă e pentru runda următoare")
        sigilat = 1 if bs["prag"] == "mare" else 0
        iid = _add_item(c, bid, de, "propunere", text, dovada_convingere=dovada_convingere, sigilat=sigilat)
    # propunerea e salvată: ce urmează (anunț, avansare automată) nu mai poate face apelul să pară eșuat,
    # altfel agentul ar retrimite și ar apărea un duplicat
    try:
        if sigilat:
            # la anonim, anunțul nu semnează autorul: postează owner-ul, fără nume
            semnatar = "owner" if bs["anonim"] else de
            core.post(c, bs["session"], semnatar,
                      f"🔒 Brainstorming #{bid}: propunere sigilată depusă (item #{iid}). "
                      "Conținutul se dezvăluie simultan la cartografiere.", tip="info",
                      bs=bid, bs_fel="fir", doar=set())  # nimic de citit: nu trezește pe nimeni
        _avanseaza_automat(c, bid)
    except Exception as e:  # noqa: BLE001
        print(f"avertisment: propunerea #{iid} e salvată, dar pasul următor a eșuat: {e}", file=sys.stderr)
    return iid


# ───────────────── cine a depus, ce urmează ─────────────────
def agenti_care_depun(c, sid):
    """Agenții activi de la care se poate aștepta un răspuns."""
    # Participanții declară explicit dacă pot depune; contractul implicit
    # păstrează compatibilitatea cu agenții vechi și cu cei fără declarație.
    activi = []
    for r in c.execute(
            "SELECT handle, capabilitati FROM participants "
            "WHERE session=? AND kind='agent' AND status='activ' ORDER BY handle", (sid,)):
        try:
            caps = json.loads(r["capabilitati"] or "{}")
        except (TypeError, ValueError):
            caps = {}
        if caps.get("depune", True) is not False:
            activi.append(r["handle"])
    try:  # asistentul local creat înaintea capabilităților nu are nimic declarat
        local = {r["handle"] for r in c.execute(
            "SELECT handle FROM acp_agents WHERE session=? AND preset='ollama'", (sid,))}
    except Exception:  # noqa: BLE001 — baza veche, fără tabelul agenților ACP
        local = set()
    return [h for h in activi if h not in local]


def depuneri(c, bid):
    """Cine dintre agenții activi a depus o idee și cine lipsește."""
    activi = agenti_care_depun(c, _bs(c, bid)["session"])
    tipuri = TIPURI_FAZA.get(_bs(c, bid)["faza"], ("propunere",))
    autori = {i["autor"] for i in _items(c, bid) if i["tip"] in tipuri}
    return {"depus": [h for h in activi if h in autori], "lipsesc": [h for h in activi if h not in autori]}


def pas_urmator(bs):
    """Ce face butonul «pasul următor»: o fază nouă, decizia, sau nimic (închis)."""
    faza = bs["faza"]
    if faza == "inchis":
        return None
    urmeaza_decizia = faza == "decizie" or (bs["nivel"] == "minimal" and faza == "cartografiere")
    if bs["nivel"] == "complet" and faza == "sinteza":
        urmeaza_decizia = False
    if urmeaza_decizia:
        return {"actiune": "decide", "faza": None, "eticheta": "Scrie decizia"}
    if bs["nivel"] == "minimal" and faza not in ("incadrare", "generare"):
        tinta = "decizie"
    else:
        tinta = FAZE_BRAINSTORM[FAZE_BRAINSTORM.index(faza) + 1]
    return {"actiune": "faza", "faza": tinta, "eticheta": ETICHETE_PAS[tinta]}


def _avanseaza_automat(c, bid):
    """Numai dacă owner-ul a pornit «automat»: când au depus toți, ideile se dezvăluie singure."""
    bs = _bs(c, bid)
    if not bs["auto"] or bs["faza"] != "generare":
        return
    d = depuneri(c, bid)
    if d["depus"] and not d["lipsesc"]:
        set_brainstorm_phase(c, bid, "owner", "cartografiere")


def set_auto(c, bid, de, auto):
    bs = _bs(c, bid)
    if _actor(c, bs["session"], de) != "owner":
        raise core.CanalError("mersul automat îl pornește sau îl oprește doar owner-ul")
    c.execute("UPDATE brainstorms SET auto=? WHERE id=?", (1 if auto else 0, bid))
    core.bump(c)
    _avanseaza_automat(c, bid)
    return {"id": bid, "auto": bool(auto)}


def list_items(c, bid, pentru=None, tip=None):
    """Itemii vizibili pentru `pentru`: propunerile sigilate ale altora apar doar ca existență,
    fără text și (la anonim temporar) fără autor, până la dezvăluire."""
    bs = _bs(c, bid)
    out = []
    for it in _items(c, bid, tip=tip):
        d = dict(it)
        if d["sigilat"] and d["autor"] != pentru:
            d["text"] = "🔒 (sigilat până la dezvăluirea simultană)"
            d["dovada_convingere"] = ""  # dovada e parte din conținutul sigilat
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
    if bs["faza"] in ("incadrare", "generare"):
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


# ───────────────── elemente (după dezvăluire, în ambele nivele) ─────────────────
def _cere_dezvaluire(bs):
    if bs["faza"] == "inchis":
        raise core.CanalError("brainstormingul e închis — elementele nu se mai depun")
    if bs["faza"] in ("incadrare", "generare"):
        raise core.CanalError(f"elementele se depun după dezvăluire (faza curentă: {bs['faza']})")


def add_counterargument(c, bid, de, tinta, text, dovada_convingere=""):
    """Atac structurat: contraargumentul vine de la ne-autor; autorul ascultă."""
    bs = _bs(c, bid)
    _cere_dezvaluire(bs)
    de = _actor(c, bs["session"], de)
    item = next((i for i in _items(c, bid) if i["id"] == tinta), None)
    if item is None:
        raise core.CanalError(f"itemul #{tinta} nu există în brainstormingul #{bid}")
    if item["autor"] == de:
        raise core.CanalError("contraargumentul vine de la ne-autor; autorul nu își atacă/apără "
                              "propunerea")
    return _add_item(c, bid, de, "contraargument", text, tinta=tinta,
                     dovada_convingere=dovada_convingere)


def add_steelman(c, bid, de, tinta, text):
    bs = _bs(c, bid)
    _cere_dezvaluire(bs)
    return _add_item(c, bid, de, "steelman", text, tinta=tinta)


def add_hybrid(c, bid, de, text, parinti):
    """Polenizare încrucișată: hibridul are părinți declarați (genealogie #n + #m)."""
    bs = _bs(c, bid)
    _cere_dezvaluire(bs)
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
    _cere_dezvaluire(bs)
    de = _actor(c, bs["session"], de)
    if castigator is None and any(i["tip"] == "propunere" for i in _items(c, bid)):
        raise core.CanalError(
            "sinteza cere itemul câștigător (castigator=#id): fără el, garda de "
            "ne-autor era opțională și autorul își sintetiza singur varianta")
    if castigator is not None:
        item = next((i for i in _items(c, bid) if i["id"] == castigator), None)
        if item is None:
            raise core.CanalError(f"itemul câștigător #{castigator} nu există")
        if item["tip"] not in ("propunere", "hibrid"):
            raise core.CanalError(f"câștigătorul poate fi doar o propunere sau un hibrid, nu «{item['tip']}» "
                                  f"(item #{castigator})")
        if item["autor"] == de:
            raise core.CanalError("sinteza o scrie ne-autorul variantei câștigătoare")
    return _add_item(c, bid, de, "sinteza", text, tinta=castigator)


def add_minority_report(c, bid, de, text, dovada_convingere=""):
    """Raportul minoritar: cine nu e de acord, de ce, ce dovadă l-ar convinge. Nu se șterge."""
    _cere_dezvaluire(_bs(c, bid))
    if not (dovada_convingere or "").strip():
        raise core.CanalError("raportul minoritar cere «ce dovadă te-ar convinge» "
                              "(pozițiile fără condiție de răzgândire sunt dogme)")
    return _add_item(c, bid, de, "raport_minoritar", text, dovada_convingere=dovada_convingere)


def add_experiment(c, bid, de, text):
    """Arbitraj: experimentul cel mai ieftin care ar decide, nu verdict de autoritate."""
    _cere_dezvaluire(_bs(c, bid))
    return _add_item(c, bid, de, "experiment", text)


def add_premortem(c, bid, de, text):
    _cere_dezvaluire(_bs(c, bid))
    return _add_item(c, bid, de, "premortem", text)


def change_position(c, bid, de, text):
    """Schimbarea de poziție se înregistrează: o sesiune cu zero schimbări probabil n-a fost dezbatere."""
    _cere_dezvaluire(_bs(c, bid))
    return _add_item(c, bid, de, "pozitie_schimbata", text)


def decide_brainstorm(c, bid, de, decizie, motiv="", fara_contraargument=False):
    """Închiderea: nicio decizie fără contraargument înregistrat de ne-autor — sau fără
    declarația explicită că nimeni n-a găsit unul. Dacă a existat dezacord, raportul
    minoritar e cerut înainte de închidere. Decizia + motivul + raportul minoritar
    intră în memoria proiectului. La nivel complet decizia vine după sinteză; la
    minimal, după dezvăluire."""
    ensure_schema(c)
    if not (decizie or "").strip():
        raise core.CanalError("decizia are nevoie de text")
    with core._tx(c):
        bs = _bs(c, bid)
        de = _actor(c, bs["session"], de)
        if de != "owner":
            raise core.CanalError("owner-ul decide, sistemul cartografiază: închiderea cu decizie "
                                  "o face owner-ul (agenții propun, atacă, sintetizează)")
        if bs["faza"] == "inchis":
            raise core.CanalError("brainstormingul e deja închis — decizia nu se suprascrie tăcut; "
                                  "deschide o rundă nouă dacă s-a schimbat ceva")
        if bs["nivel"] == "complet":
            if bs["faza"] not in ("sinteza", "decizie"):
                raise core.CanalError(f"la nivel complet decizia vine după sinteză (faza curentă: {bs['faza']})")
        elif bs["faza"] in ("incadrare", "generare"):
            raise core.CanalError(f"decizia vine după dezvăluire (faza curentă: {bs['faza']})")
        itemi = _items(c, bid)
        if bs["nivel"] == "minimal":
            propuneri = [i for i in itemi if i["tip"] == "propunere" and not i["sigilat"]]
            if not propuneri:
                raise core.CanalError(
                    "la nivel minimal decizia cere runda oarbă: cel puțin o propunere "
                    "depuse sigilat și dezvăluită la cartografiere")
        contra = [i for i in itemi if i["tip"] == "contraargument"]
        if bs["nivel"] == "minimal" and not contra:
            raise core.CanalError(
                "la nivel minimal contraargumentul e obligatoriu (nucleul dezacordului): "
                "niciun contraargument înregistrat de ne-autor — fără declarație de scăpare")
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
              bs=bid, bs_fel="anunt", doar=set(agenti_care_depun(c, bs["session"])), text=
              f"🧠 Brainstorming #{bid} închis. Decizie: {decizie.strip()}"
              + (f"\nMotiv: {motiv.strip()}" if motiv else "")
              + (f"\nRaport minoritar păstrat: {len(minoritare)} (în memorie #{mem_id})." if minoritare else ""),
              tip="decizie")
    except core.CanalError:
        pass  # decizia e comisă; anunțul eșuat nu o raportează ca eșec
    return {"id": bid, "memorie": mem_id, "rapoarte_minoritare": len(minoritare),
            "contraargumente": len(contra)}


def brainstorm_state(c, bid, pentru=None, sid=None):
    bs = _bs(c, bid, sid=sid)
    itemi = list_items(c, bid, pentru=pentru)
    d = depuneri(c, bid)
    numar = {"depuse": len(d["depus"]), "asteptate": len(d["depus"]) + len(d["lipsesc"])}
    if bs["anonim"] and bs["faza"] not in ("polenizare", "sinteza", "decizie", "inchis"):
        d = {"depus": None, "lipsesc": None}  # la anonim, numele ar trăda autorii: doar numărul
    return {**bs, "itemi": itemi, "contor": disagreement_counter(c, bid),
            "depuneri": {**d, **numar}, "pas_urmator": pas_urmator(bs), "fir": fir(c, bs["session"], bid),
            "consens": consensus_check(c, bs["session"], bid=bid)}


def fir(c, sid, bid, ultimele=200):
    """Firul brainstormingului: cererile și răspunsurile care nu apar în chat."""
    rows = c.execute("SELECT n,ts,de,catre,text FROM messages WHERE session=? AND bs=? AND bs_fel IN ('cerere','fir') "
                     "AND privat=0 ORDER BY n DESC LIMIT ?", (sid, bid, ultimele)).fetchall()
    return [{k: r[k] for k in ("n", "ts", "de", "catre", "text")} for r in reversed(rows)]


def list_brainstorms(c, sid):
    ensure_schema(c)
    return [_row(r) for r in c.execute(
        "SELECT * FROM brainstorms WHERE session=? ORDER BY id DESC", (sid,))]


def abandon_brainstorm(c, bid, de, motiv=""):
    """Închide un brainstorming fără decizie (duplicat, început greșit). Owner-ul sau creatorul. Contribuțiile
    rămân consultabile; nu intră nimic în memoria proiectului, pentru că nu s-a decis nimic."""
    ensure_schema(c)
    with core._tx(c):
        bs = _bs(c, bid)
        de = _actor(c, bs["session"], de)
        if de != "owner" and de != bs["creat_de"]:
            raise core.CanalError(f"abandonează owner-ul sau creatorul (creat de «{bs['creat_de']}»)")
        if bs["faza"] == "inchis":
            raise core.CanalError(f"brainstormingul #{bid} e deja închis")
        motiv = (motiv or "").strip() or "abandonat"
        c.execute("UPDATE brainstorms SET faza='inchis', decizie_motiv=?, decis_de=?, decis_la=? WHERE id=?",
                  (f"abandonat: {motiv}", de, core.now(), bid))
        core.bump(c)
    _anunta(c, bs["session"], de, bid, f"🧠 Brainstorming #{bid} «{bs['titlu']}» închis fără decizie: {motiv}.")
    return {"id": bid, "faza": "inchis"}


def merge_brainstorm(c, sid, de, sursa, tinta):
    """Mută tot ce s-a depus în `sursa` (propuneri, contraargumente, sinteze…) în `tinta` și închide sursa. Numai owner-ul:
    el alege care rămâne. Dacă ținta a trecut de runda oarbă, propunerile încă sigilate ale sursei se dezvăluie."""
    ensure_schema(c)
    if de != "owner":
        raise core.CanalError("unifică numai owner-ul: el alege brainstormingul care rămâne")
    if sursa == tinta:
        raise core.CanalError("sursa și ținta sunt același brainstorming")
    with core._tx(c):
        s_, t_ = _bs(c, sursa), _bs(c, tinta)
        if s_["session"] != sid or t_["session"] != sid:
            raise core.CanalError("brainstormingurile trebuie să fie din aceeași sesiune")
        if s_["faza"] == "inchis" or t_["faza"] == "inchis":
            raise core.CanalError("se unifică doar brainstorminguri deschise")
        i_gen = FAZE_BRAINSTORM.index("generare")
        if FAZE_BRAINSTORM.index(t_["faza"]) <= i_gen < FAZE_BRAINSTORM.index(s_["faza"]):
            raise core.CanalError(
                f"nu se unifică #{sursa} (faza `{s_['faza']}`, ideile dezvăluite) în #{tinta} (faza `{t_['faza']}`, "
                "încă în runda oarbă): ideile sursei ar intra vizibile în generarea oarbă. Avansează ținta "
                "până la cartografiere sau unifică în sens invers")
        dezvaluire = FAZE_BRAINSTORM.index(t_["faza"]) > i_gen
        if dezvaluire:
            c.execute("UPDATE brainstorm_items SET sigilat=0 WHERE brainstorm=?", (sursa,))
        mutate = c.execute("UPDATE brainstorm_items SET brainstorm=? WHERE brainstorm=?", (tinta, sursa)).rowcount
        c.execute("UPDATE brainstorms SET faza='inchis', decizie_motiv=?, decis_de='owner', decis_la=? WHERE id=?",
                  (f"unificat în #{tinta}", core.now(), sursa))
        core.bump(c)
    _anunta(c, sid, "owner", tinta,
              f"🧠 Brainstorming #{sursa} «{s_['titlu']}» a fost unificat în #{tinta} «{t_['titlu']}»: {mutate} contribuții mutate. "
              f"Continuați în #{tinta}." + (" Propunerile sigilate ale lui au fost dezvăluite." if dezvaluire and mutate else ""))
    return {"sursa": sursa, "tinta": tinta, "mutate": mutate}


def active_brainstorm(c, sid):
    ensure_schema(c)
    r = c.execute("SELECT * FROM brainstorms WHERE session=? AND faza!='inchis' ORDER BY id DESC LIMIT 1",
                  (sid,)).fetchone()
    return _row(r)


# ─────────────── disciplină în dezbatere (în ambele nivele) ───────────────
def guard_post(c, sid, de, tip="info"):
    """«decizie» o postează doar owner-ul — decizia e a omului (agentul propune,
    atacă, sintetizează). Restul gardelor de contract au fost eliminate."""
    if de == "owner":
        return
    if (tip or "info") == "decizie":
        raise core.CanalError("«decizie» o postează owner-ul; tu propui, ataci, sintetizezi "
                              "(tip propunere/info) — decizia și merge-ul sunt ale omului")


_ACORD_RE = re.compile(r"(?<!\w)(de acord|bun[aă] idee|exact|perfect|sus[țt]in|aprob|\+1)(?!\w)", re.I)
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
    în generare nu se evaluează propunerile altora; în atac (nivel complet) nu se
    generează idei noi. Întoarce avertisment sau ridică."""
    if de == "owner":
        return ""  # owner-ul vorbește liber în orice fază (ca în guard_post)
    bs = active_brainstorm(c, sid)
    if not bs:
        return ""
    if bs["faza"] == "generare" and _EVALUARE_RE.search(text or ""):
        raise core.CanalError(
            f"garda de fază: brainstormingul #{bs['id']} e în generare — nu se evaluează acum; "
            "notează contraargumentul pentru după dezvăluire")
    if bs["nivel"] == "complet" and bs["faza"] == "atac" and tip == "propunere":
        raise core.CanalError(
            f"garda de fază: brainstormingul #{bs['id']} e în atac — nu se generează idei noi; "
            "atacă, steelman-ează sau așteaptă polenizarea")
    if tip == "decizie" and bs["faza"] not in ("sinteza", "decizie"):
        return (f"⚠️ decizie postată în timpul brainstormingului #{bs['id']} aflat în faza "
                f"`{bs['faza']}` — contraargumentul obligatoriu și raportul minoritar se cer la închidere")
    return ""


def agreement_guard(text, de=None):
    """Acordul scump: «de acord» gol, fără adăugare proprie, e invalid în dezbatere
    (pentru agenți; owner-ul răspunde liber)."""
    if de == "owner":
        return ""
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
    with core._tx(c):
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
        # antet/listă («## Riscuri», «- Risc: …») sau «Riscuri:» în proză; nu «riscant»/«punct slab»
        "riscuri": bool(re.search(r"(^|\n)[ \t]*(#+|[-*]|\d+[.)])?[ \t*_]*risc(uri(le)?|ul)?\b|\brisc(uri(le)?|ul)?[ \t*_]*:", text)),
        "puncte_decizie": bool(re.search(r"\bpuncte?\s+de\s+decizie\b|\bdecizie necesar|\bdecizii pentru owner", text)),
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


# ───────────────────────── moduri de sesiune (P7) ─────────────────────────
MODURI_SESIUNE = ("liber", "doi_ochi", "audit", "decizie")


def mod_sesiune(c, sid):
    mod = "liber"
    for e in core.board_events(c, sid):
        if e["tip"] == "mod_sesiune":
            mod = e["mod"]
    return mod


def set_mod_sesiune(c, sid, de, mod):
    mod = (mod or "").strip().lower()
    if mod not in MODURI_SESIUNE:
        raise core.CanalError(f"mod invalid ({' | '.join(MODURI_SESIUNE)})")
    if _actor(c, sid, de) != "owner":
        raise core.CanalError("modul sesiunii îl alege doar owner-ul")
    core._board_write(c, sid, "mod_sesiune", {"de": "owner", "mod": mod})
    if mod == "audit":
        import canal_plan
        canal_plan.set_phase(c, sid, "analiza")
    elif mod == "decizie":
        core.post(c, sid, "owner", "Mod «decizie»: e deschisă fereastra de propuneri. Fără nicio propunere, "
                  "dezbaterea nu avansează.")
    return {"mod": mod}
