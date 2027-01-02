#!/usr/bin/env python3
"""API-ul local v1 (contractul cu aplicația nativă, docs/api-local.md).

Funcții pure peste aceeași bază SQLite ca CLI-ul/MCP-ul: `handle(c, method, path,
query, body)` întoarce (cod_http, obiect_json). Serverul HTTP (canal_server) doar
montează rutele /api/v1/… aici și ține SSE-ul; toată logica e aici, testabilă fără
socket. Aceleași gărzi ca în restul canalului: legea permisiunilor (deplin vs
întreabă), rezervări, owner pentru decizii.
"""
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
if HERE not in sys.path:
    sys.path.insert(0, HERE)
import canal_acp as acp  # noqa: E402
import canal_atasamente as atasamente  # noqa: E402
import canal_sfat as sfat  # noqa: E402
import canal_conectare as conectare  # noqa: E402
import canal_asist_bs as asist_bs  # noqa: E402
import canal_rezumat as rezumat  # noqa: E402
from urllib.parse import unquote

import canal_core as core  # noqa: E402
import canal_doctor as doctor  # noqa: E402
import canal_git as git_mod  # noqa: E402
import canal_gandire as gandire  # noqa: E402
import canal_invitatie as inv  # noqa: E402
import canal_distanta as distanta  # noqa: E402
import canal_intrebari_owner as intrebari_owner  # noqa: E402
import canal_izolare as izolare  # noqa: E402
import canal_terminal as terminal  # noqa: E402
import canal_next as next_mod  # noqa: E402
import canal_plan as plan_mod  # noqa: E402
import canal_rute_noi as rute_noi  # noqa: E402
import canal_proiecte as proiecte  # noqa: E402
import canal_rulari as rulari  # noqa: E402


def _int(v, implicit=0):
    try:
        return int(v)
    except (TypeError, ValueError):
        return implicit


def _bool(v):
    return v in (True, 1, "1", "true", "da")


def browse_folders(raw_path=None):
    if raw_path is not None and not isinstance(raw_path, str):
        raise core.CanalError("«path» trebuie să fie un șir (calea folderului)")
    rawp = (raw_path or "").strip() or os.path.dirname(core.ROOT)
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
    return {"path": ap, "parent": os.path.dirname(ap), "dirs": dirs}


def _cere_owner(d, actiune):
    """Rutele sensibile cer declarația EXPLICITĂ `de: "owner"` în corp — lipsa ei
    nu mai înseamnă owner implicit. (Identitatea rămâne declarație a clientului
    local de încredere; vezi docs/api-local.md, «Model de încredere».)"""
    if (d or {}).get("de") != "owner":
        raise core.CanalError(
            f"{actiune} cere declarația explicită de: \"owner\" în corpul cererii")
    return "owner"


def _cere_de(d, actiune):
    """Controlul/pornirea agenților ACP cere `de` explicit (nu owner implicit)."""
    de = (d or {}).get("de")
    if not de:
        raise core.CanalError(f"{actiune} cere «de» explicit în corpul cererii")
    return de


def participants_view(c, sid):
    return [dict(p) for p in core.participants(c, sid)]


def session_view(c, sid):
    s = core.get_session(c, sid)
    return {"id": s["id"], "name": s["name"], "goal": s["goal"],
            "phase": s["phase"] if "phase" in s.keys() and s["phase"] else "implementare",
            "project_dir": next_mod.session_project_dir(c, sid),
            "closed": bool(s["closed_at"]), "created_at": s["created_at"],
            "secretar": core.get_secretar(c, sid),
            "consilier": core.get_consilier(c, sid)}


def snapshot(c, sid, cm=0, cb=0, cr=-1, cv=None, dsig=None):
    """Instantaneul complet pentru interfață (SSE + /stare + vechiul /api/state extins).
    Câmpurile vechi rămân neschimbate; cele noi sunt adiționale."""
    cnt = core.counts(c, sid)
    ver = core.version(c)
    docs = core.list_docs(sid)
    cur_dsig = [(d["name"], d["size"], d["mtime_ns"]) for d in docs]
    tasks, reviews = core.derive(core.board_events(c, sid))
    rc = rulari.compact(rulari.stare(c))
    bs_activ = gandire.active_brainstorm(c, sid)
    return {
        "session": session_view(c, sid),
        "participants": participants_view(c, sid),
        "owner_nume": core.get_nume_owner(c),
        "messages": rute_noi.cu_livrari(c, sid, core.messages(c, sid, after=cm, pentru="owner")),
        "events": core.board_events(c, sid, after=cb),
        "tasks": rute_noi.cu_verificare(c, sid, tasks),
        "reviews": reviews,
        "acks": core.acks(c, sid),
        "runs": core.list_runs(c, sid),
        "docs": docs,
        "docs_sig": cur_dsig,
        "plans": plan_mod.list_plans(c, sid),
        "approvals": next_mod.list_approvals(c, sid),
        "memory": next_mod.list_memory(c, sid=sid),
        "projects": next_mod.list_known_projects(c),
        "dod": next_mod.definition_of_done(c, sid),
        "progres": core.progres_sesiune(c, sid),
        "freeze": rc["inghetat"] or core.get_freeze(c),
        "ruleaza_acum": rc["ruleaza_acum"],
        "subagents": core.active_subagents(c, sid),
        "reservations": core.reservations(c, sid),
        # — extinderi v1 (adiționale) —
        "acp_agents": acp.agenti_cu_activitate(c, sid),
        "acp_presetari": acp.list_presets(c),
        "permisiuni_in_asteptare": acp.list_permissions(c, sid),
        "elicitari_in_asteptare": acp.list_elicitations(c, sid),
        "intrebari_owner": intrebari_owner.lista(c, sid),
        "brainstorming": gandire.list_brainstorms(c, sid),
        "predictii_deschise": gandire.list_predictions(c, sid, doar_deschise=True),
        "calibrare": gandire.calibration(c, sid),
        # runda oarbă rămâne sigilată în snapshot pentru ORICE client (pentru=None):
        # propunerile sigilate apar doar ca existență, fără text/autor la anonim
        "brainstorming_activ": (gandire.brainstorm_state(c, bs_activ["id"], pentru=None, sid=sid)
                                if bs_activ else None),
        "consum": acp.consum_sesiune(c, sid),
        "counts": cnt,
        "version": ver,
        "changed": (cnt["c"] != cm or cnt["b"] != cb or cnt["r"] != cr
                    or (cv is not None and ver != cv)
                    or (dsig is not None and cur_dsig != dsig)),
    }


def capabilities(c):
    return {
        "faze_sesiune": list(plan_mod.PHASES),
        "faze_brainstorm": list(gandire.FAZE_BRAINSTORM),
        "nivele_brainstorm": list(gandire.NIVELURI_BRAINSTORM),
        "tipuri_item_brainstorm": list(gandire.TIPURI_ITEM),
        "tipuri_mesaj": list(core.TIPURI),
        "stari_sarcina": list(core.STARI),
        "verdicte": sorted(set(core.VERDICTE.values())),
        "tipuri_memorie": list(next_mod.MEMORY_KINDS),
        "tipuri_acord": list(next_mod.ACTION_KINDS),
        "moduri_permisiune_acp": list(acp.MODURI_PERMISIUNE),
        "presetari_acp": [{"nume": p["nume"], "comanda": p["comanda"],
                           "descriere": p["descriere"], "aliasuri": p["aliasuri"]}
                          for p in acp.list_presets(c)],
    }


def _command_response(r):
    """202 dacă e în coadă, 200 dacă supervizorul a terminat în fereastra de așteptare."""
    return (202 if r.get("status") == "in_coada" else 200), r


def handle(c, method, path, query, body, port=8766):
    """O cerere API v1 -> (cod, obiect). Ridică CanalError pentru 400, KeyError-rută
    pentru 404 (serverul le traduce). `path` fără query, ÎNCĂ codificat procentual:
    se împarte pe «/» și fiecare segment se decodează o singură dată (%2F rămâne în segment)."""
    q = query or {}
    d = body or {}
    seg = [unquote(s) for s in path.split("/") if s != ""]
    if seg[:2] != ["api", "v1"]:
        raise _RutaNecunoscuta(path)
    seg = seg[2:]

    # ── meta ──
    if seg == ["sanatate"] and method == "GET":
        return 200, {"ok": True, "versiune_api": 1, "protocol_acp": acp.PROTOCOL_VERSION,
                     "port": port}
    if seg == ["capabilitati"] and method == "GET":
        return 200, capabilities(c)
    if seg == ["owner", "nume"] and method == "GET":
        return 200, {"nume": core.get_nume_owner(c)}
    if seg == ["owner", "nume"] and method == "POST":
        _cere_owner(d, "schimbarea numelui afișat")
        return 200, {"nume": core.set_nume_owner(c, d.get("nume"))}
    if seg == ["setari"] and method == "GET":
        ssid = core.resolve_session(c, q.get("s")) if q.get("s") else None
        sroot = next_mod.session_project_dir(c, ssid) if ssid else core.ROOT
        return 200, {"playbooks": next_mod.TEAM_PLAYBOOKS,
                     "role_presets": next_mod.ROLE_PRESETS,
                     "roluri_preset": core.ROLURI_PRESET,
                     "skills": next_mod.list_skills(core.ROOT),
                     "integrations": conectare.integrari(c),
                     "extension_path": os.path.join(core.ROOT, "extensions", "canal-consilier-chrome")}
    if seg == ["inghetare"] and method == "GET":
        return 200, {"freeze": core.get_freeze(c)}
    if seg == ["inghetare"] and method == "POST":
        _cere_owner(d, "înghețarea build-urilor")
        core.set_freeze(c, d.get("motiv"))
        return 200, {"freeze": core.get_freeze(c)}
    if seg == ["rulari"] and method == "GET":
        return 200, rulari.compact(rulari.stare(c))

    # ── presetări roluri și ACP (detectare + sondare) ──
    if seg == ["roluri-preset"] and method == "GET":
        return 200, core.ROLURI_PRESET
    if seg == ["acp", "presetari"] and method == "GET":
        return 200, acp.list_presets(c)
    if seg == ["acp", "presetari", "sondeaza"] and method == "POST":
        if d.get("de") != "owner":
            raise core.CanalError("sondarea presetărilor o face doar owner-ul "
                                  "(pornește procesul agentului cu contul lui)")
        cwd = d.get("cwd")
        if not cwd and d.get("s"):
            cwd = next_mod.session_project_dir(c, core.resolve_session(c, d.get("s")))
        sonda = acp.probe_preset(c, preset=d.get("preset") or "claude",
                                 comanda=d.get("comanda"), cwd=cwd, de="owner")
        return 200, {"preset": d.get("preset"), "sonda": sonda}

    if seg == ["acp", "lansatoare"] and method == "GET":
        sroot = None
        if q.get("s"):
            sroot = next_mod.session_project_dir(c, core.resolve_session(c, q.get("s")))
        return 200, {"lansatoare": acp.detect_launchers(),
                     "skill_uri_locale": acp.local_skills(sroot),
                     "presetari": acp.list_presets(c)}
    # ── răsfoire foldere + skill-uri (pentru Tauri /api/v1/*) ──
    if seg == ["rasfoieste"] and method == "GET":
        # listarea discului e a owner-ului (ca salvarea de skill): picker-ul
        # trimite de=owner; fără declarație nu listăm căi arbitrare
        if q.get("de") != "owner":
            raise core.CanalError("răsfoirea folderelor cere declarația explicită de=owner")
        return 200, browse_folders(q.get("path"))
    if seg == ["skill"] and method == "POST":
        _cere_owner(d, "salvarea unui skill")
        return 200, next_mod.save_skill(d.get("name"), d.get("text") or "", root=core.ROOT)

    # ── acces la distanță prin Tailscale + portalul la boot (Setări) ──
    if seg == ["acces-distanta"] and method == "GET":
        if _bool(q.get("scurt")):  # verificat de aplicația desktop la închidere: lasă portalul pornit?
            return 200, {"portal_permanent": distanta.boot_salvat()}
        return 200, distanta.stare()
    if seg == ["acces-distanta"] and method == "POST":
        _cere_owner(d, "schimbarea accesului la distanță")
        try:
            if "activ" in d:
                return 200, distanta.porneste_distanta() if _bool(d.get("activ")) else distanta.opreste_distanta()
            if "portal_permanent" in d:
                return 200, distanta.boot(_bool(d.get("portal_permanent")))
            if "terminal" in d:
                return 200, distanta.permite_terminal(_bool(d.get("terminal")))
        except distanta.DistantaEroare as e:
            raise core.CanalError(str(e))
        raise core.CanalError("trimite «activ» sau «portal_permanent»")

    # ── protecția memoriei (Setări) ──
    if seg == ["memorie"] and method == "GET":
        return 200, izolare.stare()
    if seg == ["memorie"] and method == "POST":
        _cere_owner(d, "schimbarea limitei de memorie")
        return 200, izolare.seteaza_limita(d.get("limita_agent_mb"))

    # ── proiecte și arhiva sesiunilor șterse ──
    if seg == ["proiecte"] and method == "GET":
        return 200, proiecte.list_projects(c)
    if seg == ["conectare"] and method == "GET":
        return 200, conectare.stare(c)
    if seg == ["conectare"] and method == "POST":
        _cere_owner(d, "conectarea clienților (hook-uri, MCP, skiluri)")
        return 200, conectare.conecteaza(c)
    if seg == ["proiecte"] and method == "POST":
        _cere_owner(d, "înregistrarea unui proiect")
        r = proiecte.register(c, d.get("dir"), d.get("nume") or "")
        conectare.porneste_in_fundal("proiect nou")  # aplicația scrie ea ce trebuie în proiect, nu utilizatorul
        return 201, r
    if seg == ["proiecte", "sterge"] and method == "POST":
        _cere_owner(d, "scoaterea unui proiect")
        proiecte.unregister(c, d.get("dir"))
        return 200, {"ok": True}
    if seg == ["arhiva"] and method == "GET":
        return 200, proiecte.list_archive(c, q.get("proiect"))
    if len(seg) == 2 and seg[0] == "arhiva" and method == "GET":
        return 200, proiecte.get_archive(c, seg[1])
    if len(seg) == 4 and seg[0] == "arhiva" and seg[2] == "documente" and method == "GET":
        nume = seg[3]
        return 200, {"name": nume, "text": proiecte.read_archive_doc(c, seg[1], nume)}
    if len(seg) == 3 and seg[0] == "arhiva" and seg[2] == "sterge" and method == "POST":
        _cere_owner(d, "ștergerea arhivei")
        proiecte.delete_archive(c, seg[1])
        return 200, {"ok": True}

    # ── sesiuni ──
    if seg == ["sesiuni"] and method == "GET":
        out = [dict(s) for s in core.list_sessions(c)]
        return 200, out
    if seg == ["sesiuni", "semnale"] and method == "GET":
        return 200, core.session_signals(c)
    if seg == ["sesiuni"] and method == "POST":
        if not str(d.get("scop") or "").strip():
            raise core.CanalError("scopul sesiunii e obligatoriu: scrie în câteva cuvinte ce vrei să iasă")
        # numele e opțional în pornirea în 3 pași: îl luăm din primele cuvinte ale scopului
        nume = str(d.get("nume") or "").strip() or " ".join(str(d["scop"]).split()[:6])[:48]
        sid = core.new_session(c, nume, d.get("scop"),
                               project_dir=d.get("project_dir") or "")
        conectare.porneste_in_fundal("sesiune nouă")
        if d.get("playbook"):
            next_mod.apply_playbook(c, sid, d.get("playbook"))
        return 201, {"id": sid}
    if len(seg) < 2 or seg[0] != "sesiuni":
        raise _RutaNecunoscuta(path)
    sid = core.resolve_session(c, seg[1])
    rest = seg[2:]

    if not rest and method == "GET":
        return 200, {"session": session_view(c, sid),
                     "participants": participants_view(c, sid),
                     "counts": core.counts(c, sid), "version": core.version(c)}
    if rest == ["stare"] and method == "GET":
        cv = _int(q["v"], None) if q.get("v") not in (None, "") else None
        r = snapshot(c, sid, _int(q.get("c")), _int(q.get("b")), _int(q.get("r"), -1), cv)
        ultimele = _int(q.get("ultimele"))
        if ultimele > 0:
            r["messages_total"] = core.counts(c, sid)["c"]
            r["messages"] = r["messages"][-ultimele:]
            r["atentie_vechi"] = core.atentie_veche(c, sid, r["messages"][0]["n"]) if r["messages"] else []
        return 200, r
    # ── căutare, fire, pagini de istoric ──
    if rest == ["cautare"] and method == "GET":
        return 200, core.search_messages(c, sid, q.get("q") or "", autor=q.get("autor") or "",
                                         tip=q.get("tip") or "", limit=_int(q.get("limita"), 50),
                                         before=_int(q.get("inainte_de")), pentru="owner")
    # ── terminalele owner-ului (accesul de la distanță e păzit în canal_server) ──
    if rest[:1] == ["terminale"]:
        if len(rest) == 1 and method == "GET":
            return 200, terminal.lista(c, sid)
        if len(rest) == 1 and method == "POST":
            _cere_owner(d, "deschiderea unui terminal")
            return 201, terminal.porneste(c, sid, d.get("client"), _int(d.get("cols"), 80), _int(d.get("rows"), 24))
        if len(rest) == 2 and method == "GET":
            return 200, terminal.ia(sid, rest[1]).citeste(_int(q.get("de_la")), float(_int(q.get("asteapta"))))
        if len(rest) == 3 and method == "POST":
            _cere_owner(d, "folosirea terminalului")
            if rest[2] == "scrie":
                text = d.get("date")
                if not isinstance(text, str) or len(text) > 100_000:
                    raise core.CanalError("«date» trebuie să fie text, cel mult 100000 de caractere")
                terminal.ia(sid, rest[1]).scrie(text)
                return 200, {"ok": True}
            if rest[2] == "marime":
                terminal.ia(sid, rest[1]).marime(_int(d.get("cols"), 80), _int(d.get("rows"), 24))
                return 200, {"ok": True}
            if rest[2] == "inchide":
                return 200, terminal.inchide(sid, rest[1])
        raise _RutaNecunoscuta("/" + "/".join(rest))
    if len(rest) == 2 and rest[0] == "fir" and method == "GET":
        return 200, {"mesaje": core.thread(c, sid, _int(rest[1]), pentru="owner")}
    # ── comentarii pe documente + review adunat ──
    if len(rest) >= 3 and rest[0] == "documente":
        doc = rest[1]
        if rest[2:] == ["comentarii"] and method == "GET":
            return 200, plan_mod.list_doc_comments(c, sid, doc)
        if rest[2:] == ["comentarii"] and method == "POST":
            return 201, plan_mod.add_doc_comment(
                c, sid, doc, _cere_de(d, "comentariul"), d.get("text"),
                section_anchor=d.get("section_anchor") or "", section_title=d.get("section_title") or "",
                quote=d.get("quote") or "")
        if len(rest) == 5 and rest[2] == "comentarii" and rest[4] == "sterge" and method == "POST":
            return 200, plan_mod.delete_doc_comment(c, sid, doc, _int(rest[3]), _cere_de(d, "ștergerea"))
        if rest[2:] == ["review"] and method == "POST":
            return 201, plan_mod.send_doc_review(c, sid, doc, _cere_de(d, "review-ul"), d.get("nota"))
    if rest == ["secretar"] and method == "POST":
        _cere_owner(d, "alegerea secretarului")
        sec = core.set_secretar(c, sid, d.get("handle"))
        out = {"secretar": sec}
        if sec and _bool(d.get("trece_ceilalti_chemat")):
            out["trecuti_pe_chemat"] = acp.trece_ceilalti_pe_chemat(c, sid, "owner", sec)
        return 200, out
    if rest == ["consilier"] and method == "POST":
        _cere_owner(d, "alegerea consilierului")
        return 200, {"consilier": core.set_consilier(c, sid, d.get("handle"))}
    if rest == ["sfat"] and method == "POST":
        _cere_owner(d, "cererea de sfat din interfață")
        return 201, sfat.cere_sfat(c, sid, "owner", d.get("intrebare"), despre=d.get("despre"),
                                   consilier=d.get("consilier"))
    if rest == ["echipa"] and method == "GET":
        return 200, sfat.echipa_salvata(c, sid)
    if rest == ["echipa"] and method == "POST":
        _cere_owner(d, "salvarea echipei")
        return 200, sfat.salveaza_echipa(c, sid)
    if rest == ["echipa", "porneste"] and method == "POST":
        _cere_owner(d, "pornirea echipei salvate")
        return 200, sfat.porneste_echipa(c, sid)
    if rest == ["echipa", "reia"] and method == "POST":
        _cere_owner(d, "reluarea echipei")
        return 200, sfat.reia_echipa(c, sid)
    if rest == ["actualizeaza"] and method == "POST":
        _cere_owner(d, "actualizarea sesiunii")
        # întâi se validează TOT (tipuri, fază, folder): o intrare greșită nu lasă efecte parțiale
        goal, pdir, faza = d.get("goal"), d.get("project_dir"), d.get("phase")
        if goal is not None and not isinstance(goal, str):
            raise core.CanalError("scopul trebuie să fie text")
        if pdir is not None and not isinstance(pdir, str):
            raise core.CanalError("project_dir trebuie să fie text (calea folderului)")
        if faza is not None and (not isinstance(faza, str) or faza.strip().lower() not in plan_mod.PHASES):
            raise core.CanalError(f"fază invalidă ({' | '.join(plan_mod.PHASES)})")
        if pdir is not None:
            core._norm_project_dir(pdir)
        if d.get("playbook") and str(d.get("playbook")).strip().lower() not in next_mod.TEAM_PLAYBOOKS:
            raise core.CanalError(f"playbook invalid: {d.get('playbook')!r} ({' | '.join(next_mod.TEAM_PLAYBOOKS)})")
        # apoi agenții: dacă unul e ocupat, nu se schimbă nimic din sesiune
        if "closed" in d and _bool(d.get("closed")):
            acp.inchide_agenti(c, sid, forteaza=_bool(d.get("forteaza")))
            terminal.inchide_toate(sid)
        if goal is not None or pdir is not None:
            core.update_session(c, sid, goal=goal, project_dir=pdir)  # atomic, ca și mesajul de sistem
        with core._tx(c):  # restul, într-un singur commit
            if faza is not None:
                plan_mod.set_phase(c, sid, faza)
            if d.get("playbook"):
                next_mod.apply_playbook(c, sid, d.get("playbook"))
            if "closed" in d:
                core.close_session(c, sid, reopen=not _bool(d.get("closed")))
        if pdir is not None:
            conectare.porneste_in_fundal("proiect schimbat")
        return 200, {"ok": True, "session": session_view(c, sid)}
    if rest == ["arhiveaza"] and method == "POST":
        _cere_owner(d, "arhivarea sesiunii")
        core.archive_session(c, sid, undo=_bool(d.get("scoate")))
        return 200, {"ok": True, "arhivata": not _bool(d.get("scoate"))}
    if rest == ["inchide"] and method == "POST":
        _cere_owner(d, "închiderea/redeschiderea sesiunii")
        opriti = []
        if not _bool(d.get("redeschide")):
            opriti = acp.inchide_agenti(c, sid, forteaza=_bool(d.get("forteaza")))
            terminal.inchide_toate(sid)
        core.close_session(c, sid, reopen=_bool(d.get("redeschide")))
        return 200, {"ok": True, "agenti_opriti": opriti}
    if rest == ["sterge"] and method == "POST":
        _cere_owner(d, "ștergerea sesiunii")
        acp.inchide_agenti(c, sid, forteaza=_bool(d.get("forteaza")))
        terminal.inchide_toate(sid)
        arhiva = core.delete_session(c, sid)
        try:
            import canal_identitate as ident
            ident.unbind_session(sid)
        except Exception:  # noqa: BLE001
            pass
        return 200, {"ok": True, "deleted": sid, "arhiva": arhiva}
    if rest == ["reguli"] and method == "GET":
        return 200, {"rules": core.get_session(c, sid)["rules"]}
    if rest == ["reguli"] and method == "POST":
        _cere_owner(d, "schimbarea regulilor sesiunii")
        core.set_rules(c, sid, str(d.get("text") or ""))
        return 200, {"ok": True}
    if rest == ["faza"] and method == "POST":
        _cere_owner(d, "schimbarea fazei sesiunii")
        return 200, {"faza": plan_mod.set_phase(c, sid, d.get("faza"))}
    if rest == ["invitatie"] and method == "GET":
        return 200, {"text": inv.build(c, sid, q.get("handle") or None,
                                       q.get("role") or None, f"http://127.0.0.1:{port}/",
                                       cu_stare=(q.get("cu_stare", "1") != "0"),
                                       preia_de=q.get("preia_de") or None,
                                       completa=_bool(q.get("completa")))}

    # ── participanți ──
    if rest == ["participanti"] and method == "GET":
        return 200, participants_view(c, sid)
    if rest == ["participanti"] and method == "POST":
        de_join = _cere_de(d, "adăugarea unui participant")
        handle_nou = core.check_handle(d.get("handle"))
        if de_join not in ("owner", handle_nou):
            raise core.CanalError("un participant nou îl adaugă owner-ul sau el însuși (de = handle)")
        existent = c.execute("SELECT status FROM participants WHERE session=? AND handle=?",
                             (sid, handle_nou)).fetchone()
        if existent and existent["status"] == "eliminat" and d.get("de") != "owner":
            raise core.CanalError(f"handle-ul «{handle_nou}» a fost eliminat — "
                                  "reactivarea o face owner-ul")
        handle = core.join(c, sid, handle_nou, role=d.get("role") or "",
                           capabilitati=d.get("capabilitati"))
        return 201, {"handle": handle}
    if len(rest) == 3 and rest[0] == "participanti" and rest[2] == "stare" and method == "POST":
        _cere_owner(d, "schimbarea stării unui participant")
        core.set_participant_status(c, sid, rest[1], d.get("status"))
        return 200, {"ok": True}
    if len(rest) == 3 and rest[0] == "participanti" and rest[2] == "iesire" and method == "POST":
        de_iesire = _cere_de(d, "ieșirea din sesiune")
        if de_iesire not in ("owner", rest[1]):
            raise core.CanalError("ieșirea o face participantul însuși sau owner-ul "
                                  "(de: \"owner\")")
        r = core.leave(c, sid, rest[1], by=de_iesire)
        try:
            import canal_identitate as ident
            ident.unbind(r["de"], sid)
        except Exception:  # noqa: BLE001
            pass
        return 200, r
    # ── canal (mesaje) ──
    if rest == ["mesaje"] and method == "GET":
        if q.get("inainte_de"):
            return 200, core.messages_before(c, sid, _int(q.get("inainte_de")), _int(q.get("limita"), 200),
                                             pentru="owner")
        return 200, rute_noi.cu_livrari(c, sid, core.messages(c, sid, after=_int(q.get("dupa")),
                                                              last=_int(q.get("ultimele")), pentru="owner"))
    if rest == ["mesaje"] and method == "POST":
        de = _cere_de(d, "operația")
        rl = d.get("raspuns_la")
        text = d.get("text")
        marcaje = []
        if d.get("atasamente"):
            if de != "owner":
                raise core.CanalError("atașamentele le trimite doar owner-ul")
            marcaje = atasamente.salveaza(c, sid, de, d.get("atasamente"))
            text = ((text or "").rstrip() + "\n" + " ".join(marcaje)).strip()
        try:
            r = acp.post_in_canal(
            c, sid, de, text, catre=d.get("catre") or "toți",
            tip=d.get("tip") or "info",
            raspuns_la=int(rl) if isinstance(rl, (int, float)) and not isinstance(rl, bool) and rl > 0 else None,
            idempotency_key=d.get("idempotency_key") or d.get("cheie_idempotenta"),
            privat=_bool(d.get("privat")),
            doar=d.get("doar") if isinstance(d.get("doar"), list) else None,
            bs=_int(d.get("brainstorm")) or 0)
        except Exception:
            atasamente.sterge_nefolosite(c, sid, marcaje)
            raise
        atasamente.sterge_nefolosite(c, sid, marcaje)  # la retrimitere cu aceeași cheie, mesajul e cel vechi
        return 201, r
    if len(rest) == 2 and rest[0] == "atasamente" and method == "GET":
        return 200, atasamente.ia(c, sid, _int(rest[1]))
    if rest == ["imagine"] and method == "GET":
        return 200, atasamente.imagine_proiect(c, sid, q.get("cale"))
    if len(rest) == 3 and rest[0] == "mesaje" and rest[2] == "livrari" and method == "GET":
        return 200, {"n": _int(rest[1]), "livrari": core.livrari_mesaj(c, sid, _int(rest[1]))}
    if len(rest) == 3 and rest[0] == "mesaje" and rest[2] == "ack" and method == "POST":
        return 201, core.ack(c, sid, _cere_de(d, "operația"), _int(rest[1]), d.get("nota"))
    if rest == ["ack"] and method == "GET":
        return 200, core.acks(c, sid, after=_int(q.get("dupa")))
    if rest == ["intrebari-deschise"] and method == "GET":
        return 200, core.open_questions(c, sid, me=q.get("pentru") or None, pentru="owner")

    # ── tablou ──
    if rest == ["tablou"] and method == "GET":
        tasks, reviews = core.derive(core.board_events(c, sid))
        return 200, {"tasks": rute_noi.cu_verificare(c, sid, tasks), "reviews": reviews,
                     "events": core.board_events(c, sid, after=_int(q.get("dupa"))),
                     "subagents": core.active_subagents(c, sid)}
    if rest == ["tablou", "sarcini"] and method == "POST":
        return 201, core.add_task(c, sid, _cere_de(d, "operația"), d.get("task"),
                                  d.get("titlu"), d.get("pista"), d.get("text"),
                                  depinde_de=d.get("depinde_de"), risc=d.get("risc"))
    if len(rest) == 4 and rest[:2] == ["tablou", "sarcini"] and method == "POST":
        task, actiune = rest[2], rest[3]
        de = _cere_de(d, "operația")
        if actiune == "stare":
            return 200, core.set_state(c, sid, de, task, d.get("stare"), d.get("text"),
                                       fara_dovada=_bool(d.get("fara_dovada")))
        if actiune == "important":
            return 200, core.set_important(c, sid, de, task, _bool(d.get("activ", True)))
        if actiune == "risc":
            return 200, core.set_risk(c, sid, de, task, d.get("risc"))
        if actiune == "nota":
            return 201, core.add_note(c, sid, de, task, d.get("text"), pas=d.get("pas"))
        if actiune == "predare":
            return 200, core.handover(c, sid, de, task, d.get("catre"), d.get("text"),
                                      functii=d.get("functii"), stare_teste=d.get("stare_teste"),
                                      buguri=d.get("buguri"), strict=_bool(d.get("strict")))
    if rest == ["tablou", "recenzii"] and method == "POST":
        return 201, core.add_review(c, sid, _cere_de(d, "operația"), d.get("despre"),
                                    d.get("verdict"), d.get("text"), d.get("task"))

    # ── rezervări ──
    if rest == ["rezervari"] and method == "GET":
        return 200, core.reservations(c, sid)
    if rest == ["rezervari"] and method == "POST":
        de = _cere_de(d, "operația")
        cai = d.get("cai") or []
        return 200, {"rezervate": core.reserve(c, sid, de, cai, d.get("scop") or "")}
    if rest == ["rezervari", "elibereaza"] and method == "POST":
        return 200, {"eliberate": core.release(c, sid, _cere_de(d, "operația"), d.get("cai"))}

    # ── agenți ACP ──
    if rest and rest[0] == "acp":
        return _acp(c, sid, rest[1:], method, q, d)

    # ── permisiuni / elicitation / acorduri ──
    if rest == ["permisiuni"] and method == "GET":
        return 200, acp.list_permissions(c, sid, doar_asteapta=not _bool(q.get("toate")))
    if len(rest) == 3 and rest[0] == "permisiuni" and rest[2] == "decide" and method == "POST":
        return 200, acp.decide_permission(c, sid, d.get("de") or "", _int(rest[1]),
                                          allow=_bool(d.get("aproba")))
    if rest == ["elicitari"] and method == "GET":
        return 200, acp.list_elicitations(c, sid, doar_asteapta=not _bool(q.get("toate")))
    if len(rest) == 3 and rest[0] == "elicitari" and rest[2] == "raspunde" and method == "POST":
        return 200, acp.answer_elicitation(c, sid, d.get("de") or "", _int(rest[1]),
                                           d.get("actiune"), continut=d.get("continut"))
    if rest == ["intrebari-owner"] and method == "GET":
        return 200, intrebari_owner.lista(c, sid, doar_asteapta=not _bool(q.get("toate")), de=q.get("de") or None)
    if rest == ["intrebari-owner"] and method == "POST":
        return 201, intrebari_owner.intreaba(
            c, sid, _cere_de(d, "întrebarea interactivă"), d.get("intrebare") or "",
            tip=d.get("tip") or "alegere", optiuni=d.get("optiuni"),
            permite_custom=True if d.get("permite_custom") is None else _bool(d.get("permite_custom")),
            detalii=d.get("detalii") or "")
    if len(rest) == 3 and rest[0] == "intrebari-owner" and rest[2] == "raspunde" and method == "POST":
        return 200, intrebari_owner.raspunde(
            c, sid, _int(rest[1]), _cere_owner(d, "răspunsul la întrebarea interactivă"),
            selectate=d.get("selectate"), custom=d.get("custom") or "",
            actiune=d.get("actiune") or "raspunde")
    if rest == ["acorduri"] and method == "GET":
        return 200, next_mod.list_approvals(c, sid,
                                            only_pending=_bool(q.get("doar_in_asteptare")))
    if rest == ["acorduri"] and method == "POST":
        return 201, next_mod.request_approval(c, sid, _cere_de(d, "operația"),
                                              d.get("tip_actiune") or "altele",
                                              d.get("scope"), d.get("motiv") or "",
                                              options=d.get("optiuni"))
    if len(rest) == 3 and rest[0] == "acorduri" and rest[2] == "decide" and method == "POST":
        return 200, next_mod.decide_approval(c, sid, _int(rest[1]),
                                             author=_cere_owner(d, "decizia unui acord"),
                                             approve=_bool(d.get("aproba")),
                                             note=d.get("nota") or "")

    # ── brainstorming ──
    if rest and rest[0] == "brainstorming":
        return _brainstorm(c, sid, rest[1:], method, q, d)
    # ── planuri ──
    # Datorie asumată (pct. 5, model identitate declarată): rutele API de plan
    # nu cer încredere «comentariu» ca MCP-ul — oricine poate declara un handle
    # local de încredere oricum. Nu redeschide fără schimbarea modelului.
    if rest == ["planuri"] and method == "GET":
        return 200, plan_mod.list_plans(c, sid)
    if rest == ["planuri"] and method == "POST":
        return 201, plan_mod.submit_plan(
            c, sid, _cere_de(d, "operația"), doc_name=d.get("doc") or d.get("doc_name"),
            title=d.get("titlu") or d.get("title"),
            content=d.get("text") if "text" in d else d.get("content"),
            announce=_bool(d.get("announce", True)),
            enter_planning=_bool(d.get("enter_planning", True)))
    if len(rest) == 4 and rest[:2] == ["planuri", "comentarii"] and rest[3] == "rezolva" \
            and method == "POST":
        return 200, plan_mod.resolve_comment(c, sid, _int(rest[2]), _cere_de(d, "operația"),
                                             note=d.get("nota"), reopen=_bool(d.get("redeschide")))
    if len(rest) == 2 and rest[0] == "planuri" and method == "GET":
        return 200, plan_mod.get_plan(c, sid, rest[1], q.get("v"))
    if len(rest) == 3 and rest[0] == "planuri" and method == "POST":
        doc, actiune = rest[1], rest[2]
        de = _cere_de(d, "operația")
        if actiune == "comentarii":
            return 201, plan_mod.add_comment(
                c, sid, doc, section_anchor=d.get("section_anchor") or "sec-general",
                section_title=d.get("section_title") or "General", author=de,
                text=d.get("text"), version=d.get("version") or d.get("v"),
                quote=d.get("quote") or "")
        if actiune == "modificari":
            return 200, plan_mod.request_changes(c, sid, doc, author=de,
                                                 version=d.get("version") or d.get("v"),
                                                 summary=d.get("rezumat") or d.get("summary"))
        if actiune == "proceed":
            return 200, plan_mod.proceed_plan(
                c, sid, doc, author=de, version=d.get("version") or d.get("v"),
                note=d.get("nota"), create_tasks=_bool(d.get("create_tasks")),
                next_phase=d.get("next_phase") or "implementare")

    # ── modificări (git) ──
    if rest and rest[0] == "git":
        if rest == ["git"] and method == "GET":
            return 200, git_mod.stare(c, sid, q.get("punct") or None)
        if rest == ["git", "rezumat"] and method == "GET":
            return 200, git_mod.rezumat(c, sid)
        if rest == ["git", "ramuri"] and method == "GET":
            return 200, git_mod.ramuri(c, sid)
        if rest == ["git", "istoric"] and method == "GET":
            return 200, git_mod.istoric(c, sid, _int(q.get("n")) or 15)
        if rest == ["git", "puncte"] and method == "GET":
            return 200, git_mod.puncte(c, sid)
        if rest == ["git", "diff"] and method == "GET":
            return 200, git_mod.diff(c, sid, q.get("cale") or "", q.get("punct") or None)
        if rest == ["git", "mesaj"] and method == "GET":
            return 200, git_mod.raspuns_mesaj(c, sid, q.get("agent") or "", _int(q.get("n")))
        if method == "POST":
            _cere_owner(d, "acțiunile git")
            if rest == ["git", "commit"]:
                return 200, git_mod.commit(c, sid, d.get("fisiere") or [], d.get("mesaj"),
                                           ignora_avertismente=_bool(d.get("ignora_avertismente")),
                                           agent=d.get("agent") or None)
            if rest == ["git", "puncte"]:
                return 200, git_mod.marcheaza(c, sid, d.get("titlu") or "")
            if rest == ["git", "puncte", "sterge"]:
                return 200, git_mod.sterge_punct(c, sid, d.get("nume") or "")
            if rest == ["git", "revino"]:
                return 200, git_mod.revino(c, sid, d.get("cale") or "", d.get("punct") or "", _bool(d.get("confirmat")))
            if rest == ["git", "ramura"]:
                return 200, git_mod.schimba_ramura(c, sid, d.get("nume") or "", _bool(d.get("confirmat")),
                                                   _bool(d.get("creeaza")))
            if rest == ["git", "aduce"]:
                return 200, git_mod.aduce(c, sid)
            if rest == ["git", "trimite"]:
                return 200, git_mod.trimite(c, sid, _bool(d.get("confirmat")))
            if rest == ["git", "anuleaza"]:
                return 200, git_mod.anuleaza(c, sid, d.get("cale") or "", _bool(d.get("confirmat")))
            if rest == ["git", "mesaj"]:
                return 200, git_mod.cere_mesaj(c, sid, d.get("agent") or "", d.get("fisiere") or [])

    # ── rutele loturilor C4, T3, V5 (canal_rute_noi) ──
    nou = rute_noi.ruta(c, sid, rest, method, q, d)
    if nou is not None:
        return nou

    # ── memorie ──
    if rest == ["memorie"] and method == "GET":
        return 200, next_mod.list_memory(c, kind=q.get("tip") or None, sid=sid)
    if rest == ["memorie"] and method == "POST":
        return 201, next_mod.add_memory(c, d.get("tip") or "decizie", d.get("titlu"),
                                        d.get("text"), author=_cere_de(d, "operația"),
                                        source_session=sid, project_dir=d.get("project_dir"))
    if rest == ["memorie", "promoveaza"] and method == "POST":
        return 201, next_mod.promote_message_to_memory(
            c, sid, d.get("mesaj"), kind=d.get("tip") or "decizie",
            title=d.get("titlu"), author=_cere_de(d, "operația"))
    if len(rest) == 3 and rest[0] == "memorie" and rest[2] == "sterge" and method == "POST":
        return 200, {"ok": next_mod.delete_memory(c, _int(rest[1]),
                                                  author=_cere_owner(d, "ștergerea din memorie"))}

    # ── harta proiectului (PROJECT_MAP.md) ──
    if rest == ["harta"] and method == "GET":
        pdir = next_mod.session_project_dir(c, sid)
        return 200, proiecte.get_harta(c, pdir)
    if rest == ["harta"] and method == "POST":
        de_h = _cere_de(d, "actualizarea hărții proiectului")
        pdir = next_mod.session_project_dir(c, sid)
        cerut = (d.get("project_dir") or "").strip()
        if cerut and os.path.realpath(os.path.expanduser(cerut)) != os.path.realpath(pdir or ""):
            raise core.CanalError("harta se scrie doar pentru folderul de proiect al sesiunii")
        scrie_f = _bool(d.get("scrie_fisier"))
        if scrie_f:
            _cere_owner(d, "scrierea în PROJECT_MAP.md")
            fisier = os.path.join(pdir or "", "PROJECT_MAP.md")
            if os.path.islink(fisier):
                raise core.CanalError("PROJECT_MAP.md e un link spre alt loc: nu scriu prin el")
            if os.path.isfile(fisier) and not _bool(d.get("suprascrie")):
                raise core.CanalError("PROJECT_MAP.md există deja în folder: confirmă suprascrierea")
        if _bool(d.get("genereaza")):
            return 200, proiecte.genereaza_harta(c, pdir, by=de_h, scrie_fisier=scrie_f,
                                                 suprascrie=_bool(d.get("suprascrie")))
        return 200, proiecte.set_harta(c, pdir, d.get("content") or "", by=de_h, scrie_fisier=scrie_f,
                                       suprascrie=_bool(d.get("suprascrie")))

    # ── consum / rulări / doctor / documente ──
    if rest == ["consum"] and method == "GET":
        return 200, acp.consum_sesiune(c, sid)
    if len(rest) == 3 and rest[0] == "rulari" and rest[2] == "log" and method == "GET":
        return 200, {"log": rulari.citeste_log(sid, _int(rest[1]))}
    if len(rest) == 4 and rest[0] == "rulari" and rest[2:] == ["log", "sterge"] and method == "POST":
        _cere_owner(d, "ștergerea logului")
        return 200, {"sterse": rulari.sterge_loguri(sid, _int(rest[1]))}
    if rest == ["rulari"] and method == "GET":
        return 200, {"jurnal": core.list_runs(c, sid, limit=_int(q.get("limita"), 10)),
                     "stare": rulari.compact(rulari.stare(c))}
    if rest == ["doctor"] and method == "GET":
        randuri, sid_verificat = doctor.raport(c, sid, q.get("de") or None,
                                               q.get("client") or None,
                                               _int(q.get("port"), port))
        return 200, {"sesiune": sid_verificat, "randuri": randuri,
                     "erori": sum(1 for r in randuri if r["stare"] == doctor.EROARE),
                     "avertismente": sum(1 for r in randuri if r["stare"] == doctor.AVERTISMENT)}
    if rest == ["documente"] and method == "GET":
        return 200, core.list_docs(sid)
    if len(rest) == 2 and rest[0] == "documente" and method == "DELETE":
        _cere_owner(d, "ștergerea unui document")
        return 200, core.delete_doc(c, sid, d.get("de"), rest[1], confirm_plan=_bool(d.get("confirm_plan")))
    if len(rest) == 3 and rest[0] == "documente" and rest[2] == "sterge" and method == "POST":
        _cere_owner(d, "ștergerea unui document")
        return 200, core.delete_doc(c, sid, d.get("de"), rest[1], confirm_plan=_bool(d.get("confirm_plan")))
    if len(rest) == 2 and rest[0] == "documente" and method == "GET":
        return 200, {"name": rest[1], "text": core.read_doc(sid, rest[1])}
    if rest == ["documente"] and method == "POST":
        de_doc = core._actor(c, sid, _cere_de(d, "salvarea unui document"))
        name = core.save_doc(c, sid, d.get("name"), d.get("text"))
        if d.get("announce"):
            core.post(c, sid, de_doc,
                      f"📄 am atașat documentul `{name}`", tip="info")
        return 201, {"ok": True, "name": name}

    raise _RutaNecunoscuta(path)


class _RutaNecunoscuta(Exception):
    pass


def _acp(c, sid, rest, method, q, d):
    if rest == ["agenti"] and method == "GET":
        return 200, acp.agenti_cu_activitate(c, sid)
    if rest == ["agenti"] and method == "POST":
        de_pornire = _cere_de(d, "pornirea unui agent ACP")
        if _bool(d.get("secretar")) or _bool(d.get("trece_ceilalti_chemat")):
            _cere_owner(d, "numirea secretarului")
        r = acp.start_agent(
            c, sid, de_pornire, d.get("pe"),
            preset=d.get("preset") or "claude", comanda=d.get("comanda"),
            rol=d.get("rol"), sarcina=d.get("sarcina") or "",
            cwd=d.get("cwd"), timeout_permisiune=_int(d.get("timeout_permisiune"), 120),
            model=d.get("model"),
            config=d.get("config"), mod_acp=d.get("mod_acp"),
            mod_permisiune=d.get("mod_permisiune"), trezire=d.get("trezire"),
            rol_preset=d.get("rol_preset"),
            secretar=_bool(d.get("secretar")) if "secretar" in d else None)
        if _bool(d.get("secretar")):
            core.set_secretar(c, sid, d.get("pe"))
            if _bool(d.get("trece_ceilalti_chemat")):
                acp.trece_ceilalti_pe_chemat(c, sid, de_pornire, d.get("pe"))
        return 201, r
    if len(rest) == 2 and rest[0] == "comenzi" and method == "GET":
        return 200, acp.get_command(c, sid, _int(rest[1]))
    if rest == ["live"] and method == "GET":
        return 200, acp.live_agenti(c, sid)
    if len(rest) < 2 or rest[0] != "agenti":
        raise _RutaNecunoscuta("/acp/" + "/".join(rest))
    handle_agent = rest[1]
    sub = rest[2:]
    de = d.get("de")
    asteapta = d.get("asteapta") or 0
    if not sub and method == "GET":
        agent = acp.get_agent(c, sid, handle_agent)
        if not agent:
            raise core.CanalError(f"nu există agent ACP «{handle_agent}» în sesiune")
        return 200, {**agent,
                     "evenimente": acp.list_events(c, sid, handle_agent, limit=30),
                     "tool_calls": acp.list_tool_calls(c, sid, handle_agent),
                     "terminale": acp.list_terminals(c, sid, handle_agent),
                     "sesiuni_acp": acp.list_acp_sessions(c, sid, handle_agent),
                     "permisiuni_in_asteptare": [p for p in acp.list_permissions(c, sid)
                                                 if p["handle"] == handle_agent],
                     "elicitari_in_asteptare": [e for e in acp.list_elicitations(c, sid)
                                                if e["handle"] == handle_agent]}
    if sub == ["evenimente"] and method == "GET":
        return 200, acp.list_events(c, sid, handle_agent,
                                    limit=_int(q.get("limita"), 50), dupa=_int(q.get("dupa")))
    if sub == ["tool-calls"] and method == "GET":
        return 200, acp.list_tool_calls(c, sid, handle_agent, limit=_int(q.get("limita"), 50))
    if sub == ["terminale"] and method == "GET":
        return 200, acp.list_terminals(c, sid, handle_agent)
    if sub == ["sesiuni-acp"] and method == "GET":
        return 200, acp.list_acp_sessions(c, sid, handle_agent)
    if method != "POST":
        raise _RutaNecunoscuta("/acp/agenti/" + "/".join(rest[1:]))
    de = _cere_de(d, "controlul unui agent ACP")
    if sub == ["mod-permisiune"] and method == "POST":
        # legea permisiunilor: deplin = lege, acordat/retras live doar de owner
        # (mai strict decât proprietatea: nici proprietarul nu-și acordă singur deplin)
        return 200, acp.seteaza_mod_permisiune(
            c, sid, de, handle_agent,
            d.get("mod") or d.get("mod_permisiune") or "intreaba")
    if sub == ["rezuma"]:
        _cere_owner(d, "rezumatul la cerere")
        return 200, rezumat.rezuma_sesiunea(c, sid, handle_agent, de="owner", ultimele=d.get("ultimele"))
    if sub != ["transfer"]:
        # prompt/slash/anuleaza/opreste/config/mod-acp/optiuni/sesiuni-acp/auth:
        # owner-ul sau proprietarul agentului (pornit_de/pereche), nu oricine
        acp.verifica_control(c, sid, de, handle_agent)
    if sub == ["prompt"]:
        return _command_response(acp.prompt_agent(
            c, sid, de, handle_agent, text=d.get("text"), continut=d.get("continut"),
            asteapta=asteapta))
    if sub == ["transfer"]:
        return 201, acp.transfer_agent(
            c, sid, de, handle_agent, d.get("la"), preset=d.get("preset"),
            comanda=d.get("comanda"), model=d.get("model"),
            rol=d.get("rol"), mod_permisiune=d.get("mod_permisiune"),
            sarcina_extra=d.get("sarcina") or "", trezire=d.get("trezire"))
    if sub == ["reporneste"]:
        _cere_owner(d, "repornirea unui agent")
        return 201, acp.restart_agent(c, sid, de, handle_agent, conversatie_noua=_bool(d.get("conversatie_noua")))
    if sub == ["editeaza"]:
        _cere_owner(d, "editarea unui agent ACP oprit")
        return 200, acp.editeaza_agent(
            c, sid, de, handle_agent, model=d.get("model"), config=d.get("config"),
            mod_acp=d.get("mod_acp"), preset=d.get("preset"), comanda=d.get("comanda"),
            cwd=d.get("cwd"), rol=d.get("rol"), sarcina=d.get("sarcina"),
            mod_permisiune=d.get("mod_permisiune"), trezire=d.get("trezire"))
    if sub == ["trezire"]:
        return 200, acp.set_trezire(c, sid, de, handle_agent, d.get("trezire"))
    if sub == ["comanda-slash"]:
        return _command_response(acp.slash_agent(
            c, sid, de, handle_agent, d.get("nume"), d.get("argumente") or "",
            asteapta=asteapta))
    if sub == ["corecteaza"]:
        return _command_response(acp.corecteaza_agent(c, sid, de, handle_agent, d.get("text")))
    if sub == ["anuleaza"]:
        return _command_response(acp.cancel_agent(c, sid, de, handle_agent))
    if sub == ["opreste"]:
        if d.get("confirmat"):  # interfața: așteaptă și verifică pe PID că procesul a murit
            return 200, acp.opreste_confirmat(c, sid, de, handle_agent)
        return _command_response(acp.stop_agent(c, sid, de, handle_agent))
    if sub == ["sterge"]:
        _cere_owner(d, "ștergerea completă a unui agent")
        r = acp.sterge_agent(c, sid, de, handle_agent, forteaza=_bool(d.get("forteaza")))
        try:
            import canal_identitate as ident
            r["identitate_dezlegata"] = ident.unbind(handle_agent, sid)
        except Exception as e:  # noqa: BLE001 — agentul e deja șters; spunem ce a rămas, nu înghițim
            r["identitate_dezlegata"] = 0
            r["avertisment"] = f"legătura de identitate a lui «{handle_agent}» n-a putut fi scoasă ({e.__class__.__name__}: {e})"
        return 200, r
    if sub == ["config"]:
        return _command_response(acp.config_agent(
            c, sid, de, handle_agent, d.get("config_id"), d.get("valoare"),
            asteapta=asteapta))
    if sub == ["mod-acp"]:
        return _command_response(acp.mode_agent(c, sid, de, handle_agent,
                                                d.get("mod_id"), asteapta=asteapta))
    if sub == ["optiuni"]:
        return _command_response(acp.session_op_agent(
            c, sid, de, handle_agent, "optiuni", cwd=d.get("cwd"), asteapta=asteapta))
    if sub == ["autentifica"]:
        return _command_response(acp.auth_agent(c, sid, de, handle_agent,
                                                d.get("method_id"), asteapta=asteapta))
    if sub == ["deconecteaza"]:
        return _command_response(acp.logout_agent(c, sid, de, handle_agent,
                                                  asteapta=asteapta))
    if sub == ["auth-stare"]:
        return _command_response(acp.auth_status_agent(c, sid, de, handle_agent,
                                                       asteapta=asteapta))
    if len(sub) == 2 and sub[0] == "sesiuni-acp":
        return _command_response(acp.session_op_agent(
            c, sid, de, handle_agent, sub[1], acp_session_id=d.get("acp_session_id"),
            titlu=d.get("titlu"), cwd=d.get("cwd"), cursor=d.get("cursor"),
            asteapta=asteapta))
    raise _RutaNecunoscuta("/acp/agenti/" + "/".join(rest[1:]))


def _brainstorm(c, sid, rest, method, q, d):
    de = _cere_de(d, "operația") if method == "POST" else (d.get("de") or "owner")
    if not rest and method == "GET":
        return 200, gandire.list_brainstorms(c, sid)
    if not rest and method == "POST":
        return 201, gandire.open_brainstorm(
            c, sid, de, d.get("titlu"), nivel=d.get("nivel") or "complet",
            problema=d.get("problema") or "",
            constrangeri=d.get("constrangeri") or "", criterii=d.get("criterii") or "",
            buget=d.get("buget") or "", prag=d.get("prag") or "mare",
            anonim=_bool(d.get("anonim")))
    if rest == ["ruleta"] and method == "POST":
        return 200, {"constrangere": gandire.roulette_constraint(seed=d.get("seed"))}
    if not rest or not rest[0].isdigit():
        raise _RutaNecunoscuta("/brainstorming/" + "/".join(rest))
    bid = int(rest[0])
    gandire.check_brainstorm_session(c, bid, sid)
    sub = rest[1:]
    if not sub and method == "GET":
        pentru = q.get("pentru") or None
        if pentru not in (None, "owner"):
            # prin API nu te poți da drept autorul unei propuneri sigilate ca s-o
            # citești în runda oarbă; vederea owner păstrează sigilatele ascunse
            raise core.CanalError("prin API, brainstormingul se citește fără «pentru» "
                                  "sau cu pentru=owner (runda oarbă rămâne sigilată)")
        return 200, gandire.brainstorm_state(c, bid, pentru=pentru, sid=sid)
    if sub == ["asistent"] and method == "GET":
        return 200, asist_bs.raspuns(c, sid, bid, q.get("agent") or "", _int(q.get("n")), q.get("ce") or "")
    if method != "POST" or len(sub) != 1:
        raise _RutaNecunoscuta("/brainstorming/" + "/".join(rest))
    actiune = sub[0]
    text = d.get("text") or ""
    dovada = d.get("dovada") or ""
    if actiune == "faza":
        return 200, gandire.set_brainstorm_phase(c, bid, de, d.get("la"))
    if actiune == "auto":
        return 200, gandire.set_auto(c, bid, de, _bool(d.get("auto")))
    if actiune == "propuneri":
        return 201, {"id": gandire.submit_proposal(c, bid, de, text, dovada_convingere=dovada)}
    if actiune == "cartografie":
        return 200, gandire.cartograph(c, bid, de,
                                       prag_similaritate=float(d.get("prag") or 0.45))
    if actiune == "contraargumente":
        return 201, {"id": gandire.add_counterargument(c, bid, de, _int(d.get("tinta")),
                                                       text, dovada_convingere=dovada)}
    if actiune == "steelman":
        return 201, {"id": gandire.add_steelman(c, bid, de, _int(d.get("tinta")), text)}
    if actiune == "hibrizi":
        return 201, {"id": gandire.add_hybrid(c, bid, de, text, d.get("parinti") or [])}
    if actiune == "sinteza":
        return 201, {"id": gandire.add_synthesis(c, bid, de, text,
                                                 castigator=d.get("castigator"))}
    if actiune == "minoritate":
        return 201, {"id": gandire.add_minority_report(c, bid, de, text,
                                                       dovada_convingere=dovada)}
    if actiune == "experiment":
        return 201, {"id": gandire.add_experiment(c, bid, de, text)}
    if actiune == "asistent":
        _cere_owner(d, "cererea către asistent")
        return 200, asist_bs.cere(c, sid, bid, d.get("agent") or "", d.get("ce") or "")
    if actiune == "premortem":
        return 201, {"id": gandire.add_premortem(c, bid, de, text)}
    if actiune == "pozitie":
        return 201, {"id": gandire.change_position(c, bid, de, text)}
    if actiune == "recheama":
        _cere_owner(d, "rechemarea celor care lipsesc")
        return 200, gandire.recheama(c, bid, de)
    if actiune == "abandoneaza":
        return 200, gandire.abandon_brainstorm(c, bid, de, d.get("motiv") or "")
    if actiune == "unifica":
        _cere_owner(d, "unificarea brainstormingurilor")
        return 200, gandire.merge_brainstorm(c, sid, de, bid, _int(d.get("in")))
    if actiune == "decide":
        return 200, gandire.decide_brainstorm(
            c, bid, de, d.get("decizie"), motiv=d.get("motiv") or "",
            fara_contraargument=_bool(d.get("fara_contraargument")))
    raise _RutaNecunoscuta("/brainstorming/" + "/".join(rest))
