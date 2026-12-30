"""«canal bilanț» (C5): măsurătoarea mediului din tabelele EXISTENTE — pasul «ieftin-înainte»
decis în dezbatere (#211/#214/#65): întâi raport din ce avem, contorul comun în nucleu vine
doar dacă raportul lasă întrebări deschise.

Fișa acoperirii v1 (declarată pe față, nu ascunsă):
  acoperit    → acp_tool_calls (apelurile uneltelor canalului prin MCP, agenți ACP),
                message_deliveries (livrări eșuate și răspunsuri tăcute)
  neacoperit  → agenții CLI-shell puri și extensia Chrome (nu lasă rânduri),
                caracterele livrate per tur (cer contorul comun din nucleu), rulările pe poarta serială
Uneltele de gardă (doctor, acord, verifica) cu puține apeluri sunt marcate
«rare_prin_design» — folosirea mică nu e defect (lecția Goodhart din atacul #209).
"""
import canal_core as core

RARE_PRIN_DESIGN = frozenset({"doctor", "acord", "iesi", "raport"})
# unealta canalului → numele citibil din titlurile «canal: canal_<nume> …»


def bilant(c, sid):
    """Raportul de folosire a sesiunii, din tabelele existente. Forma e contractul UI
    (BilantReport): unelte, erori, tac_pe_livrari, caractere_pe_tur, surse_acoperite, neacoperit."""
    core.get_session(c, sid)
    unelte, erori = {}, 0
    acoperite = []
    neacoperit = []
    if _exista(c, "acp_tool_calls"):
        acoperite.append("acp_tool_calls")
        for titlu, status in c.execute(
                "SELECT titlu, status FROM acp_tool_calls WHERE session=? AND titlu LIKE '%canal: canal_%'",
                (sid,)):
            nume = _nume_unelta(titlu)
            if not nume:
                continue
            unelte[nume] = unelte.get(nume, 0) + 1
            if str(status).lower() == "failed":
                erori += 1
    else:
        neacoperit.append("acp_tool_calls (bază veche)")
    esuate, tacute = 0, None
    if _exista(c, "message_deliveries"):
        acoperite.append("message_deliveries")
        esuate = c.execute("SELECT COUNT(*) FROM message_deliveries WHERE session=? AND status='esuat'",
                           (sid,)).fetchone()[0]
        if "rezultat" in {r[1] for r in c.execute("PRAGMA table_info(message_deliveries)")}:
            tacute = c.execute("SELECT COUNT(*) FROM message_deliveries WHERE session=? AND rezultat='tacut'",
                               (sid,)).fetchone()[0]
        else:
            neacoperit.append("tăcerile pe livrări (bază veche)")
    else:
        neacoperit.append("message_deliveries (bază veche)")
    randuri = [{"nume": nume, "apeluri": n, "rare_prin_design": nume in RARE_PRIN_DESIGN}
               for nume, n in sorted(unelte.items(), key=lambda x: (-x[1], x[0]))]
    return {
        "unelte": randuri,
        "erori": erori + esuate,
        "erori_unelte": erori,
        "livrari_esuate": esuate,
        "tac_pe_livrari": tacute,
        "caractere_pe_tur": None,  # cer contorul comun din nucleu (C1/C5): declarat neacoperit
        "surse_acoperite": acoperite,
        "neacoperit": neacoperit + ["agenți CLI-shell puri", "extensia Chrome",
                                    "caractere livrate per tur (cere contorul comun)"],
    }


def _exista(c, tabel):
    return bool(c.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?",
                          (tabel,)).fetchone())


def _nume_unelta(titlu):
    """«canal: canal_post …» → «post»»; rândurile de zgomot (titluri Bash care conțin
    «canal: canal_» din drum) întorc «»."""
    rest = titlu.split("canal: canal_", 1)[1] if "canal: canal_" in titlu else ""
    nume = rest.split("(", 1)[0].split()[0] if rest.strip() else ""
    return nume if re_ok(nume) else ""


def re_ok(nume):
    return bool(nume) and all(ch.isalnum() or ch == "_" for ch in nume) and not nume[0].isdigit()
