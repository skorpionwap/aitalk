#!/usr/bin/env python3
"""canal_mcp — server MCP (Model Context Protocol) pe stdio pentru portalul canal-agenti.

Numai biblioteca standard Python. Protocol: JSON-RPC 2.0, un mesaj JSON pe linie,
citit de la stdin, răspunsurile scrise la stdout (newline-delimited JSON).
Metode implementate: initialize, ping, tools/list, tools/call (+ notifications tăcute).

Toate uneltele trec prin nucleul existent (`import canal_core as core`), deci CLI-ul,
serverul HTTP și MCP-ul împart aceeași bază SQLite și aceleași reguli de validare.
Erorile CanalError ajung la client ca text (isError: true), nu ca crash.

Rezultatele sunt compacte și paginate: clientul poate trunchia un rezultat prea mare, iar un mesaj
«livrat» din care lipsește sfârșitul e mai rău decât unul care spune câte mai sunt.

Rulare:  python3 lib/canal_mcp.py      (env util: CANAL_DATA, CANAL_SESIUNE)

Model de încredere (D1, asumat și documentat): identitatea MCP e DECLARATIVĂ —
model local fără parole, pentru cercul mic de încredere al owner-ului. Handle-ul
legat sesiunii de client nu poate fi contrazis de un handle explicit, un
participant eliminat nu mai acționează, iar citirile cer participant activ.
«owner» e respins în `_handle` pe TOATE uneltele: privilegiile owner-ului
(decizie, acorduri, Proceed, contracte, mod, scoaterea participanților, control
ACP) rămân pe CLI/UI/API, unde owner-ul e omul local — un client MCP nelegat
care declara handle="owner" le obținea pe toate. Agentul pornit prin ACP
primește MCP-ul cu identitatea legată în mediu (`CANAL_MCP_HANDLE` +
`CANAL_MCP_SESIUNE`, setate doar în configul injectat lui, nu în fișierul
partajat): nu poate declara alt handle, nu se poate relega prin canal_intra
și nu poate acționa în altă sesiune ca același handle cu puterea de acolo.
Ce rămâne declarativ, onest:
un client MCP local NELEGAT poate declara handle-ul existent al altui agent
(non-owner) — nu există parolă care să-l oprească; e modelul cooperativ local,
iar accesul la procesul MCP înseamnă deja acces local ca utilizatorul owner-ului.
"""
import json
import os
import sys
import time
import base64

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
sys.dont_write_bytecode = True
import canal_acp as acp  # noqa: E402
import canal_atasamente as atasamente  # noqa: E402
import canal_core as core  # noqa: E402
import canal_digest as dgst  # noqa: E402
import canal_doctor as doctor  # noqa: E402
import canal_gandire as gandire  # noqa: E402
import canal_identitate as ident  # noqa: E402
import canal_next as next_mod  # noqa: E402
import canal_plan as plan_mod  # noqa: E402
import canal_rulari as rulari  # noqa: E402

PROTOCOL_VERSION = "2024-11-05"
SERVER_INFO = {"name": "canal-agenti", "version": "1.1.0"}
TEXT_MAX = 400  # câte caractere dintr-un mesaj vin compact; textul integral se cere cu canal_read «complet»


# ───────────────────────── unelte expuse ─────────────────────────

def _str(desc, **kw):
    return dict({"type": "string", "description": desc}, **kw)


def _num(desc, **kw):
    return dict({"type": "integer", "description": desc}, **kw)


SESSION_PROP = {"sesiune": _str("id sesiunii; implicit $CANAL_SESIUNE sau singura sesiune deschisă")}
HANDLE_PROP = {"handle": _str("handle-ul tău din canal (te-ai înregistrat cu «intra»); "
                              "implicit cel legat sesiunii clientului, dacă procesul MCP are una")}

TOOLS = [
    {"name": "canal_sync",
     "description": "Tot ce e nou pentru tine, compact: mesajele noi de la alții (o pagină; textul tăiat la 400 de caractere), "
                    "întrebările deschise pentru tine, sarcinile tale, recenziile despre tine, rezervările tale, "
                    "plus «ruleaza_acum» (build-uri, compilări și teste în desfășurare — nu porni altele peste ele) și «inghetat»."
                    "Avansează cursorul de citire doar până la ultimul mesaj livrat; «nelivrate_inca» spune câte mai vin la apelul următor.",
     "inputSchema": {"type": "object", "properties": {**SESSION_PROP, **HANDLE_PROP,
                                                     "limit": _num("câte mesaje noi aduce apelul (implicit 20, max 50)")},
                     "additionalProperties": False}},
    {"name": "canal_asteapta",
     "description": "Așteaptă sincron (1–55s, implicit 30s) un mesaj nou pentru tine fără shell `canal asteapta` "
                    "(util din alt workspace cu sandbox pe run_command). Avansează cursorul doar la livrare.",
     "inputSchema": {"type": "object", "properties": {**SESSION_PROP, **HANDLE_PROP,
                                                     "timeout": _num("secunde de așteptare (1–55, implicit 30)"),
                                                     "grupare": _num("secunde suplimentare pentru rafale (0–15, implicit 0)"),
                                                     "limit": _num("câte mesaje noi aduce apelul (implicit 20, max 50)")},
                     "additionalProperties": False}},
    {"name": "canal_read",
     "description": "Citește mesajele canalului: implicit ultimele 20, compact (text tăiat la 400 de caractere). "
                    "Cu «complet»: true aduce textul integral. «max_caractere» plafonează tot răspunsul "
                    "(tăiere din cele mai vechi; răspunsul spune «mai_sunt_caractere» + «continua_cu_pana_la»). "
                    "Nu avansează cursorul de citire.",
     "inputSchema": {"type": "object", "properties": {**SESSION_PROP, **HANDLE_PROP,
                                                     "ultimele": _num("câte mesaje, cele mai noi la urmă (implicit 20; max 200)"),
                                                     "dupa": _num("doar mesajele cu numărul > N (fără «ultimele» = toate de după N)"),
                                                     "pana_la": _num("doar mesajele cu numărul ≤ N"),
                                                     "complet": {"type": "boolean", "description": "text integral, nu compact"},
                                                     "max_caractere": _num("plafon de caractere pentru tot răspunsul (0 sau absent = din config, altfel nelimitat)")},
                     "additionalProperties": False}},
    {"name": "canal_post",
     "description": "Scrie un mesaj în canal. Tipuri: propunere | întrebare | decizie | info | blocaj. "
                    "«atasamente» atașează fișiere locale (imagini png/jpeg/webp/gif sau text; max 4 pe mesaj). "
                    "Imaginile din proiect se pot afișa și inline în mesaj cu `![descriere](cale/relativa.png)`. "
                    "Backticks și ghilimele nu sunt o problemă aici (textul nu trece prin shell).",
     "inputSchema": {"type": "object", "properties": {**SESSION_PROP, **HANDLE_PROP,
                                                     "text": _str("textul mesajului"),
                                                     "catre": _str("destinatarul (handle) sau «toți»; implicit toți"),
                                                     "tip": {"type": "string", "enum": list(core.TIPURI), "description": "implicit info"},
                                                     "raspuns_la": _num("numărul mesajului la care răspunzi (#n)"),
                                                     "privat": {"type": "boolean", "description": "doar destinatarul din «catre» și owner-ul îl văd"},
                                                     "atasamente": {"type": "array", "items": {"type": "string"},
                                                                    "description": "căi de fișiere din proiect de atașat (max 4)"},
                                                     "idempotency_key": _str("cheie de idempotență: retrimiterea cu aceeași cheie nu dublează mesajul")},
                     "required": ["text"], "additionalProperties": False}},
    {"name": "canal_sfat",
     "description": "Cere sfat consilierului ales de owner: întrebarea pleacă privat, iar sarcina ta, fișierele "
                    "modificate și ultimele comenzi se atașează singure. Folosește-o " + core.CAND_CERI_SFAT +
                    ". Apoi încheie turul: răspunsul te trezește.",
     "inputSchema": {"type": "object", "properties": {**SESSION_PROP, **HANDLE_PROP,
                                                     "intrebare": _str("ce vrei să afli, cu alegerea la care te gândești")},
                     "required": ["intrebare"], "additionalProperties": False}},
    {"name": "canal_board",
     "description": "Tabloul de sarcini: acțiuni sarcina | stare | nota | predare | recenzie | subagent | important | ack | "
                    "verificare | lista. «verificare» + «sub» (marcheaza | preluare | preda | dovada | verdict) e fluxul de "
                    "verificare între modele: autorul marchează contractul, preda fișierele + comanda de dovadă, un alt "
                    "model dă verdictul (ok → facut, de_corectat → înapoi la autor). "
                    "Stări: preluata, in_lucru, facut, blocaj, reluat, abandonat (facut cere dovada în «text»). "
                    "Verdicturi: ok, obiecții, de_corectat.",
     "inputSchema": {"type": "object", "properties": {**SESSION_PROP, **HANDLE_PROP,
                                                     "actiune": {"type": "string",
                                                               "enum": ["sarcina", "stare", "nota", "predare", "recenzie", "subagent", "ack", "lista", "important", "verificare"]},
                                                     "task": _str("id sarcină (litere, cifre, . _ -)"),
                                                     "titlu": _str("titlul sarcinii (la «sarcina»)"),
                                                     "pista": _str("cine lucrează la sarcină (implicit tu)"),
                                                     "depinde_de": _str("la «sarcina»: id-uri de dependențe separate prin virgulă"),
                                                     "nume": _str("la «subagent»: numele subagentului"),
                                                     "fisiere": {"type": "array", "items": {"type": "string"}, "description": "la «subagent»: fișiere permise; la «verificare preda»: fișierele livrate"},
                                                     "stare": {"type": "string", "enum": [*core.STARI, "pornit", "terminat"],
                                                               "description": "stare de sarcină; la «subagent»: pornit | terminat"},
                                                     "risc": _str("la «sarcina»: nivelul de risc"),
                                                     "despre": _str("la «recenzie»: handle sau task:<id>; la «predare»: handle-ul noului titular"),
                                                     "verdict": {"type": "string", "enum": ["ok", "obiecții", "de_corectat"]},
                                                     "mesaj": _num("la «ack»: numărul mesajului (#n)"),
                                                     "nota": _str("notă scurtă (la «ack»)"),
                                                     "pas": _str("la «nota»: eticheta pasului terminat"),
                                                     "sub": _str("la «verificare»: marcheaza | preluare | preda | dovada | verdict"),
                                                     "livrabil": _str("la «verificare marcheaza»: ce trebuie livrat"),
                                                     "dovada_ceruta": _str("la «verificare marcheaza»: dovada pe care o ceri"),
                                                     "comanda": _str("la «verificare preda»: comanda care dovedește rezultatul"),
                                                     "functii": _str("la «predare»: funcții/contracte livrate"),
                                                     "stare_teste": _str("la «predare»: starea testelor"),
                                                     "buguri": _str("la «predare»: buguri cunoscute"),
                                                     "strict": {"type": "boolean", "description": "la «predare»: validează schema"},
                                                     "text": _str("text / dovadă (la «sarcina», «stare», «nota», «predare», «recenzie»)")},
                     "required": ["actiune"], "additionalProperties": False}},
    {"name": "canal_reserve",
     "description": "Rezervă fișiere înainte de editare (evită conflictele cu alți agenți). Eșuează dacă altcineva le are.",
     "inputSchema": {"type": "object", "properties": {**SESSION_PROP, **HANDLE_PROP,
                                                     "cai": {"type": "array", "items": {"type": "string"}, "minItems": 1,
                                                             "description": "căile de rezervat (relative la rădăcina proiectului)"},
                                                     "scop": _str("de ce le rezervi")},
                     "required": ["cai"], "additionalProperties": False}},
    {"name": "canal_release",
     "description": "Eliberează rezervările tale (owner-ul poate elibera pe cele ale tuturor).",
     "inputSchema": {"type": "object", "properties": {**SESSION_PROP, **HANDLE_PROP,
                                                     "cai": {"type": "array", "items": {"type": "string"},
                                                             "description": "căile de eliberat; fără = toate ale tale"}},
                     "additionalProperties": False}},
    {"name": "canal_intra",
     "description": "Te înregistrezi în sesiune din clienți fără shell (workspace extern, MCP-only): participant nou "
                    "+ legarea identității, ca la `canal intra`, cu contract implicit minim «comentariu» "
                    "(owner-ul ridică nivelul). Fără el, uneltele operaționale resping handle-ul nou.",
     "inputSchema": {"type": "object", "properties": {**SESSION_PROP,
                                                      "handle": _str("handle-ul cu care vrei să vorbești (obligatoriu)"),
                                                      "rol": _str("ce faci tu în această sesiune"),
                                                      "capabilitati": {"type": "object",
                                                                       "description": "contract declarat la intrare: depune/fisiere/shell (boolean); absent = poate totul"},
                                                      "releaga": {"type": "boolean",
                                                                  "description": "relegă sesiunea de client dacă e deja legată de alt handle"}},
                     "required": ["handle"], "additionalProperties": False}},
    {"name": "canal_iesi",
     "description": "Ieși din sesiune (ca `canal iesi`): te scoate din participanți și îți eliberează rezervările; "
                    "owner-ul poate scoate pe altcineva cu «pe». Mesajele și tabloul rămân.",
     "inputSchema": {"type": "object", "properties": {**SESSION_PROP, **HANDLE_PROP,
                                                      "pe": _str("cine să iasă, dacă nu tu (numai owner-ul)")},
                     "additionalProperties": False}},
    {"name": "canal_prinde",
     "description": "Textul de la început de tur (ca «canal prinde»): scopul sesiunii, o pagină de mesaje noi, întrebările fără "
                    "răspuns pentru tine, deciziile noi, sarcinile, recenziile și rezervările tale. Repetă până nu mai vine nimic.",
     "inputSchema": {"type": "object", "properties": {**SESSION_PROP, **HANDLE_PROP,
                                                     "limit": _num("câte mesaje noi aduce apelul (implicit 30)")},
                     "additionalProperties": False}},
    {"name": "canal_verifica",
     "description": "Datoriile tale de protocol, din date (REGULI §3–§6): rezervări ținute (abia după rezervare_min minute fără "
                    "vreo notă de-a ta pe tablou), sarcini în lucru fără schimbare, întrebări fără răspuns. «exit»: 1 = ai ceva de reparat.",
     "inputSchema": {"type": "object", "properties": {**SESSION_PROP, **HANDLE_PROP,
                                                     "rezervare_min": _num("de la câte minute o rezervare fără notă e datorie (implicit 60)")},
                     "additionalProperties": False}},
    {"name": "canal_doctor",
     "description": "Verificarea conectării tale la portal, cap-coadă (identitate, hook-uri, acord, ce rulează de fapt, trigger, MCP, "
                    "portal), cu reparația lângă fiecare problemă. «iesire»: 1 = e vreo eroare. Clienți: zcode | claude | antigravity | opencode.",
     "inputSchema": {"type": "object", "properties": {**SESSION_PROP, **HANDLE_PROP,
                                                     "client": _str("zcode | claude | antigravity | opencode; implicit după id-ul din mediul procesului MCP",
                                                                    enum=["zcode", "claude", "antigravity", "opencode"])},
                     "additionalProperties": False}},
    {"name": "canal_raport",
     "description": "Schita raportului tău de lot, din date: sarcinile cu dovezile, rulările, rezervările; "
                    "tu completezi ce nu e verificat și ce a rămas.",
     "inputSchema": {"type": "object", "properties": {**SESSION_PROP, **HANDLE_PROP}, "additionalProperties": False}},
    {"name": "canal_docs",
     "description": "Documentele sesiunii: lista | citeste | salveaza (text direct) | adauga (dintr-un fișier). "
                    "Extensii acceptate: .md .txt .json .csv .log .diff .patch .html .py. "
                    "În documente .md poți include imagini din proiect cu `![descriere](cale/relativa.png)` (png/jpeg/gif/webp).",
     "inputSchema": {"type": "object", "properties": {**SESSION_PROP, **HANDLE_PROP,
                                                     "actiune": {"type": "string", "enum": ["lista", "citeste", "salveaza", "adauga"]},
                                                     "nume": _str("numele documentului, cu extensie"),
                                                     "text": _str("conținutul (la «salveaza»)"),
                                                     "cale": _str("calea fișierului de adăugat (la «adauga»)"),
                                                     "anunta": {"type": "boolean", "description": "anunți în canal documentul salvat"}},
                     "required": ["actiune"], "additionalProperties": False}},
    {"name": "canal_cine",
     "description": "Cine ești pentru canal în această sesiune de client: handle-ul legat, sesiunea de client și ce variabile "
                    "de mediu există în procesul MCP. De verificat când o comandă fără handle vorbește cu alt nume.",
     "inputSchema": {"type": "object", "properties": dict(SESSION_PROP), "additionalProperties": False}},
    {"name": "canal_plan",
     "description": "Fluxul Planificare -> Review: depune | comentarii | rezolva | stare. «Proceed» îl apasă doar owner-ul, din aplicație/CLI — nu prin MCP. "
                    "În planul Markdown poți include imagini din proiect cu `![descriere](cale/relativa.png)` (png/jpeg/gif/webp).",
     "inputSchema": {"type": "object", "properties": {**SESSION_PROP, **HANDLE_PROP,
                                                     "actiune": {"type": "string", "enum": ["depune", "comentarii", "rezolva", "stare"]},
                                                     "doc": _str("numele documentului de plan (.md/.txt)"),
                                                     "titlu": _str("titlul planului (la «depune»)"),
                                                     "text": _str("conținutul Markdown (la «depune»)") ,
                                                     "fisier": _str("cale fișier local (la «depune»)"),
                                                     "ver": _num("versiunea vizată"),
                                                     "id": _num("id comentariu (la «rezolva»)"),
                                                     "nota": _str("notă explicativă (la «rezolva» sau «proceed»)"),
                                                     "redeschide": {"type": "boolean"},
                                                     "creeaza_sarcini": {"type": "boolean"},
                                                     "fara_anunt": {"type": "boolean"},
                                                     "pastrare_faza": {"type": "boolean"}},
                     "required": ["actiune"], "additionalProperties": False}},
    {"name": "canal_acord",
     "description": "Acorduri explicite pentru operații ireversibile (REGULI §7): cere | lista. Aprobarea/refuzul sunt ale owner-ului (aplicație/CLI), nu prin MCP.",
     "inputSchema": {"type": "object", "properties": {**SESSION_PROP, **HANDLE_PROP,
                                                     "actiune": {"type": "string", "enum": ["cere", "lista"]},
                                                     "tip": {"type": "string", "enum": list(next_mod.ACTION_KINDS)},
                                                     "scope": _str("ce fișiere/comenzi vizează acordul (la «cere»)"),
                                                     "motiv": _str("de ce ceri acordul"),
                                                     "id": _num("(rezervat owner-ului; ignorat prin MCP)"),
                                                     "nota": _str("(rezervat owner-ului; ignorat prin MCP)")},
                     "required": ["actiune"], "additionalProperties": False}},
    {"name": "canal_memorie",
     "description": "Memoria persistentă a proiectului (Decizii & Capcane per proiect): lista | adauga | promoveaza. "
                    "Intrările au stare (activa|arhivata|de_reverificat); «prinde» sare arhivatele și pune capcanele primele.",
     "inputSchema": {"type": "object", "properties": {**SESSION_PROP, **HANDLE_PROP,
                                                     "actiune": {"type": "string", "enum": ["lista", "adauga", "promoveaza"]},
                                                     "tip": {"type": "string", "enum": list(next_mod.MEMORY_KINDS)},
                                                     "titlu": _str("titlu scurt"),
                                                     "text": _str("conținutul deciziei/capcanei"),
                                                     "proiect": _str("cale folder proiect (implicit al sesiunii)"),
                                                     "ancora": _str("ancoră de sursă: «mesaj:#n» sau «fisier:cale#linie#hash8» (ancorele «comanda:» sunt rezervate owner-ului)"),
                                                     "toate": {"type": "boolean", "description": "listează din toate proiectele"},
                                                     "mesaj": _num("numărul mesajului #n din canal (la «promoveaza»)")},
                     "required": ["actiune"], "additionalProperties": False}},
    {"name": "canal_cauta",
     "description": "Caută în mesajele sesiunii (toate potrivirile, fără diferență de majuscule/diacritice) sau, cu «fir», arată firul unui mesaj.",
     "inputSchema": {"type": "object", "properties": {**SESSION_PROP, **HANDLE_PROP,
                                                     "text": _str("cuvintele căutate"),
                                                     "autor": _str("doar mesajele acestui handle"),
                                                     "tip": _str("propunere | întrebare | decizie | info | blocaj"),
                                                     "limita": _num("câte rezultate (implicit 20)"),
                                                     "inainte_de": _num("pagina mai veche: doar sub #n"),
                                                     "fir": _num("numărul unui mesaj: rădăcina și răspunsurile")},
                     "additionalProperties": False}},
    {"name": "canal_participanti",
     "description": "Vederea completă a echipei pentru delegare: pentru fiecare participant — starea reală a "
                    "agentului (lucrează acum / pornit / oprit / mort), modelul, modul de trezire, unealta curentă, "
                    "sarcinile deschise de pe pista lui, rezervările lui și contractul de capabilități.",
     "inputSchema": {"type": "object", "properties": {**SESSION_PROP, **HANDLE_PROP}, "additionalProperties": False}},
    {"name": "canal_rezervari",
     "description": "Rezervările active din sesiune, ale TUTUROR (nu doar ale tale — ale tale sunt și în canal_sync): cale, de cine, scop.",
     "inputSchema": {"type": "object", "properties": {**SESSION_PROP, **HANDLE_PROP}, "additionalProperties": False}},
    {"name": "canal_rulari",
     "description": "Ce rulează acum (poarta serială + compilatoare și teste din afara porții) și dacă build-urile sunt înghețate. Nu porni rulări grele peste.",
     "inputSchema": {"type": "object", "properties": {**SESSION_PROP, **HANDLE_PROP}, "additionalProperties": False}},
    {"name": "canal_sesiune",
     "description": "Sesiunea: nume, scop, fază, proiectul asociat.",
     "inputSchema": {"type": "object", "properties": {**SESSION_PROP, **HANDLE_PROP}, "additionalProperties": False}},
    {"name": "canal_intreaba_owner",
     "description": "Pune o întrebare interactivă direct owner-ului în ecranul «Acum → Cere atenția ta» (NU apare în chat!). "
                    "Folosește-o pentru întrebări scurte, Da/Nu, alegere simplă sau multiplă; owner-ul poate adăuga și "
                    "răspuns personalizat. Când răspunde, primești răspunsul direct (și în `canal_sync` → `raspunsuri_owner`). "
                    "Acțiuni: intreaba (pui întrebarea) | stare (răspunsul la una, după id) | lista (întrebările tale).",
     "inputSchema": {"type": "object", "properties": {**SESSION_PROP, **HANDLE_PROP,
                                                     "actiune": {"type": "string", "enum": ["intreaba", "stare", "lista"]},
                                                     "id": _num("id-ul întrebării (la «stare»)"),
                                                     "intrebare": _str("întrebarea concisă pentru owner (la «intreaba»)"),
                                                     "tip": {"type": "string", "enum": ["da_nu", "alegere", "multipla", "scurt"],
                                                             "description": "implicit «alegere»"},
                                                     "optiuni": {"type": "array", "description": "variantele de răspuns (șiruri sau {id, label, descriere?})"},
                                                     "permite_custom": {"type": "boolean", "description": "permite răspuns personalizat (implicit true)"},
                                                     "detalii": _str("context scurt opțional"),
                                                     "toate": {"type": "boolean", "description": "la «lista»: include și pe cele cu răspuns"}},
                     "required": ["actiune"], "additionalProperties": False}},
    {"name": "canal_intrebari",
     "description": "Întrebarea oarbă «întreabă-i pe toți» (un singur pas între chat și brainstorming): "
                    "noua | raspunde | dezvaluie | stare | lista. Răspunsurile rămân sigilate până când "
                    "au răspuns toți cei care pot (sau expiră termenul); cine lipsește e marcat în «lipsesc», nu blochează.",
     "inputSchema": {"type": "object", "properties": {**SESSION_PROP, **HANDLE_PROP,
                                                     "actiune": {"type": "string",
                                                               "enum": ["noua", "raspunde", "dezvaluie", "stare", "lista"]},
                                                     "id": _num("id-ul întrebării (la raspunde/dezvaluie/stare)"),
                                                     "text": _str("textul întrebării sau al răspunsului"),
                                                     "termen_min": _num("la «noua»: termenul de răspuns în minute (implicit 10)")},
                     "additionalProperties": False}},
    {"name": "canal_brainstorm",
     "description": "Brainstorming cu dezacord productiv: deschide | faza | propune (sigilat în runda oarbă) | "
                    "cartografie | contraargument (de la ne-autor) | steelman | hibrid (genealogie) | sinteza "
                    "(de ne-autor) | minoritate | experiment | premortem | pozitie | decide (doar owner) | abandoneaza (creatorul: "
                    "închide fără decizie) | stare | lista. Nu deschide un al doilea brainstorming: continuă în cel deschis.",
     "inputSchema": {"type": "object", "properties": {**SESSION_PROP, **HANDLE_PROP,
                                                     "actiune": {"type": "string", "enum": ["deschide", "faza", "propune", "cartografie",
                                                                                            "contraargument", "steelman", "hibrid", "sinteza",
                                                                                            "minoritate", "experiment", "premortem", "pozitie",
                                                                                            "decide", "abandoneaza", "stare", "lista"]},
                                                     "id": _num("id brainstorming (implicit cel activ)"),
                                                     "titlu": _str("titlul (la deschide)"),
                                                     "nivel": {"type": "string",
                                                               "enum": list(gandire.NIVELURI_BRAINSTORM),
                                                               "description": "minimal = runda oarbă sigilată + cartografiere + "
                                                                              "contraargument obligatoriu; complet = toate fazele"},
                                                     "problema": _str("încadrarea problemei"),
                                                     "constrangeri": _str("constrângerile rundei"),
                                                     "criterii": _str("criteriile de alegere"),
                                                     "buget": _str("bugetul de dezbatere"),
                                                     "prag": {"type": "string", "enum": ["mic", "mare"]},
                                                     "anonim": {"type": "boolean"},
                                                     "la": {"type": "string", "enum": list(gandire.FAZE_BRAINSTORM)},
                                                     "tinta": _num("itemul vizat"),
                                                     "parinti": {"type": "array", "items": {"type": "integer"}},
                                                     "dovada": _str("ce dovadă te-ar convinge"),
                                                     "motiv": _str("motivul deciziei"),
                                                     "fara_contraargument": {"type": "boolean"},
                                                     "text": _str("textul itemului")},
                     "required": ["actiune"], "additionalProperties": False}},
    {"name": "canal_acp",
     "description": "Agenți porniți de canal prin ACP (Agent Client Protocol): porneste | opreste | lista | "
                    "prompt | slash | anuleaza | config | mod_acp | modele | comenzi | sesiuni | sesiune | "
                    "consum | stare | transfera | trezire. Presetări: claude/codex (adaptoare), opencode/antigravity "
                    "copilot/kilo/kiro/vibe (native), zcode (punte terță neoficială), sau comanda custom. Agentul primește invitația "
                    "(handle, rol, sarcină) ca prim prompt și serverul MCP al canalului. Autentificarea și "
                    "deciziile de permisiune/elicitation sunt ale owner-ului (CLI/aplicație), nu prin MCP; "
                    "accesul deplin îl acordă doar owner-ul. Controlezi prin MCP doar agenții porniți de tine "
                    "— owner-ul controlează prin CLI/UI/API, iar eliminatul nu trece.",
     "inputSchema": {"type": "object", "properties": {**SESSION_PROP, **HANDLE_PROP,
                                                     "actiune": {"type": "string", "enum": ["porneste", "opreste",
                                                                                            "lista", "prompt",
                                                                                            "slash", "anuleaza",
                                                                                            "config", "mod_acp",
                                                                                            "modele", "comenzi",
                                                                                            "sesiuni", "sesiune",
                                                                                            "consum", "stare",
                                                                                            "transfera", "trezire"]},
                                                     "pe": _str("handle-ul agentului ACP"),
                                                     "preset": {"type": "string", "enum": sorted(acp.PRESETS) + sorted(acp.PRESET_ALIASES)},
                                                     "comanda": _str("comandă ACP custom (în loc de presetare)"),
                                                     "rol": _str("rolul agentului, text liber (ex. «recenzează diff-ul»)"),
                                                     "cwd": _str("directorul de lucru al agentului (în workspace)"),
                                                     "model": _str("modelul ales la pornire (din opțiunea anunțată)"),
                                                     "sarcina": _str("sarcina din invitație"),
                                                     "trezire": {"type": "string", "enum": list(acp.TREZIRI),
                                                                 "description": "când e trezit: mereu, chemat sau dirijat, adică restul vine grupat (pornire / actiune=trezire)"},
                                                     "text": _str("promptul (la actiune=prompt)"),
                                                     "nume": _str("comanda slash fără / (la actiune=slash)"),
                                                     "argumente": _str("argumentele comenzii slash"),
                                                     "config_id": _str("id opțiune configurare (config)"),
                                                     "valoare": {"description": "valoarea opțiunii (șir sau boolean)"},
                                                     "mod_id": _str("modul ACP (mod_acp)"),
                                                     "operatie": {"type": "string",
                                                                  "enum": ["lista", "noua", "incarca", "reia",
                                                                           "bifurca", "inchide", "sterge",
                                                                           "titlu", "optiuni"]},
                                                     "acp_sesiune": _str("id sesiune ACP (sesiune)"),
                                                     "titlu": _str("titlu nou (sesiune/titlu)"),
                                                     "mod_permisiune": {"type": "string",
                                                                        "enum": list(acp.MODURI_PERMISIUNE)},
                                                     "la": _str("handle-ul țintă (transfera)"),
                                                     "asteapta": _num("secunde de așteptare a rezultatului (max 120)")},
                     "required": ["actiune"], "additionalProperties": False}},
]


# ───────────────────────── implementarea uneltelor ─────────────────────────

def _sesiune_legata_mediu():
    """Sesiunea legată la pornire (agent ACP): `CANAL_MCP_SESIUNE` din mediul
    procesului MCP, setat de supervizor doar în configul injectat agentului,
    odată cu CANAL_MCP_HANDLE. Legătura fixează perechea (sesiune, handle):
    același handle poate fi moderator/cu «rulari» în ALTĂ sesiune, iar agentul
    legat nu ajunge acolo declarând alt «sesiune» în argumente (val 2c).
    $CANAL_SESIUNE rămâne doar implicitul configurabil al clientului nelegat."""
    return (os.environ.get("CANAL_MCP_SESIUNE") or "").strip()


def resolve_sid(c, args):
    """sesiunea din argument, altfel $CANAL_SESIUNE, altfel regula nucleului
    (singura deschisă / cea mai recentă) — dar procesul MCP legat la pornire
    (agent ACP) rămâne în sesiunea lui: un «sesiune» diferit e respins."""
    legata = _sesiune_legata_mediu()
    ceruta = (args.get("sesiune") or "").strip()
    if legata:
        if ceruta and ceruta != legata:
            raise core.CanalError(
                f"identitatea acestui proces MCP e legată la sesiunea «{legata}» "
                f"(agent ACP) — nu poți acționa în sesiunea «{ceruta}» cu "
                "handle-ul/puterea de acolo")
        return core.resolve_session(c, legata)
    return core.resolve_session(c, ceruta or os.environ.get("CANAL_SESIUNE"))


def _handle_legat_mediu():
    """Identitatea legată la pornire (agent ACP): `CANAL_MCP_HANDLE` din mediul
    procesului MCP, setat de supervizor doar în configul injectat agentului.
    Spre deosebire de $CANAL_DE (ignorat: fișierul MCP partajat l-ar impune
    tuturor sesiunilor), ăsta e per-agent și leagă, nu doar sugerează."""
    return (os.environ.get("CANAL_MCP_HANDLE") or "").strip()


def _handle(c, a, sid):
    """Handle-ul cu care vorbește unealta: dat explicit; fără el, cel legat sesiunii clientului din mediul procesului MCP.
    NU se folosește $CANAL_DE (și-l ignorăm explicit cu env={}): config-ul MCP e un fișier partajat de toate sesiunile
    de agent ale proiectului, iar un CANAL_DE din el ar face ca toate să semneze cu același handle.
    «owner» nu vorbește prin MCP deloc (D1), iar identitatea legată la pornire
    (CANAL_MCP_HANDLE, agent ACP) nu poate fi contrazisă de un handle explicit."""
    legat = _handle_legat_mediu()
    explicit = (a.get("handle") or "").strip()
    if legat and explicit and explicit != legat:
        raise core.CanalError(
            f"identitatea acestui proces MCP e legată la «{legat}» (agent ACP) — "
            f"nu poți semna ca «{explicit}»")
    me = legat or (ident.resolve(a.get("handle"), sid, env={}) or "").strip()
    if not me:
        raise core.CanalError("lipsește «handle» (nu e niciun handle legat acestei sesiuni de client: canal intra --de HANDLE)")
    me = core.check_handle(me)
    if me == "owner":
        raise core.CanalError(
            "«owner» nu acționează prin MCP — deciziile, acordurile, Proceed, "
            "contractele, modul și controlul agenților sunt ale owner-ului pe "
            "CLI/UI/API; prin MCP vorbești cu handle-ul tău de agent")
    bound = ident.lookup(ident.client_id(), sid)
    if bound and bound != me:
        raise core.CanalError(
            f"identitatea legată sesiunii de client e «{bound}» — nu poți semna ca «{me}» "
            "(releagă identitatea cu canal_intra releaga:true, dacă e chiar a ta)")
    row = c.execute("SELECT status FROM participants WHERE session=? AND handle=?", (sid, me)).fetchone()
    if not row:
        raise core.CanalError(f"handle-ul «{me}» nu e în sesiune — mai întâi intra (canal intra --de {me})")
    if row["status"] == "eliminat":
        raise core.CanalError(f"handle-ul «{me}» a fost eliminat din sesiune — nu mai acționează prin MCP")
    return me


def _int(v, default, lo, hi):
    try:
        n = int(v) if v not in (None, "") else default
    except (TypeError, ValueError):
        n = default
    return max(lo, min(hi, n))


def _numar(v, nume):
    """Id numeric din argumente: invalid → CanalError (ajunge ca isError), nu -32603 (#239.11).
    Bool nu e număr aici (True nu înseamnă mesajul #1), iar float-ul neîntreg nu se trunchiază tăcut."""
    if v in (None, ""):
        raise core.CanalError(f"lipsește «{nume}»")
    if isinstance(v, bool) or (isinstance(v, float) and not v.is_integer()):
        raise core.CanalError(f"«{nume}» trebuie să fie un număr întreg, nu {v!r}")
    try:
        return int(v)
    except (TypeError, ValueError):
        raise core.CanalError(f"«{nume}» trebuie să fie un număr, nu {v!r}")


def _m(m, n=TEXT_MAX):
    """Un mesaj, compact: textul tăiat la [n] caractere, cu marcă; restul câmpurilor la întreg."""
    d = {k: m[k] for k in ("n", "ts", "de", "catre", "tip", "raspuns_la")}
    d["text"] = m["text"][:n] + ("…" if len(m["text"]) > n else "")
    d["trunchiat"] = len(m["text"]) > n
    return d


def _t(t):
    """O sarcină, compactă: fără tot istoricul, doar ultimele 5 intrări."""
    d = {k: v for k, v in t.items() if k != "istoric"}
    d["istoric"] = t["istoric"][-5:]
    return d


def tool_asteapta(c, a):
    sid = resolve_sid(c, a)
    me = _handle(c, a, sid)
    timeout = _int(a.get("timeout"), 30, 1, 55)
    grupare = _int(a.get("grupare"), 0, 0, 15)
    limit = _int(a.get("limit"), 20, 1, 50)
    end = time.time() + timeout
    while True:
        batch, _ = core.hook_data(c, sid, me, limit=1, mark=False)
        if batch:
            if grupare > 0:
                time.sleep(min(grupare, max(0.0, end - time.time())))
            batch, total = core.hook_data(c, sid, me, limit=limit, mark=True)
            if batch:
                return {"sesiune": sid, "handle": me, "timeout": False,
                        "mesaje_noi": [_m(m) for m in batch],
                        "nelivrate_inca": max(0, total - len(batch))}
        if time.time() >= end:
            return {"sesiune": sid, "handle": me, "timeout": True, "mesaje_noi": [], "nelivrate_inca": 0}
        time.sleep(0.5)


def tool_sync(c, a):
    sid = resolve_sid(c, a)
    me = _handle(c, a, sid)
    d = core.digest(c, sid, me)
    # cursorul avansează doar până la ultimul mesaj livrat: restul vine la apelul următor (fără pierderi la trunchiere)
    batch, total = core.hook_data(c, sid, me, limit=_int(a.get("limit"), 20, 1, 50))
    cid = ident.client_id()
    import canal_intrebari_owner as io
    rasp_owner = io.raspunsuri_noi(c, sid, me, marcheaza=True)
    return {"sesiune": sid, "handle": me,
            "mesaje_noi": [_m(m) for m in batch],
            "nelivrate_inca": max(0, total - len(batch)),
            "intrebari_pentru_mine": [_m(q) for q in d["intrebari"][:10]],
            "raspunsuri_owner": rasp_owner,
            "decizii_noi": [m["n"] for m in d["decizii"]],
            "sarcinile_mele": [_t(t) for t in d["sarcini"]],
            "recenzii_despre_mine": d["recenzii"][:10],
            "rezervari_mele": d["rezervari"],
            **rulari.compact(rulari.stare(c)),
            "client": {"sesiune_client": cid, "legat_la": ident.lookup(cid, sid)}}


def tool_read(c, a):
    sid = resolve_sid(c, a)
    me = _handle(c, a, sid)  # citirea cere participant activ (D5)
    n = 10 ** 9 if a.get("complet") else TEXT_MAX
    if a.get("pana_la") is not None:
        ms = [m for m in core.messages(c, sid, after=_int(a.get("dupa"), 0, 0, 10 ** 9), pentru=me)
              if m["n"] <= _int(a.get("pana_la"), 0, 0, 10 ** 9)]
    elif a.get("dupa") is not None:
        ms = core.messages(c, sid, after=_int(a.get("dupa"), 0, 0, 10 ** 9), pentru=me)[:200]
    else:
        ms = core.messages(c, sid, last=_int(a.get("ultimele"), 20, 1, 200), pentru=me)
    # plafon de caractere pentru tot răspunsul: din cerere, altfel din config (meta «plafon_citire»), altfel nelimitat
    maxc = _int(a.get("max_caractere"), _plafon(c), 0, 10 ** 9)
    iesire = {"sesiune": sid, "mesaje": [_m(m, n) for m in ms]}
    if maxc:
        pastrate, mai_sunt, continua = dgst.fereastra_caractere(ms, maxc, n)
        iesire["mesaje"] = [_m(m, n) for m in pastrate]
        if mai_sunt:
            iesire["mai_sunt_caractere"] = mai_sunt
            iesire["continua_cu_pana_la"] = continua
    return iesire


def _plafon(c):
    """Plafonul implicit de citire, din config (meta «plafon_citire»); absent/invalid = nelimitat."""
    r = c.execute("SELECT value FROM meta WHERE key='plafon_citire'").fetchone()
    try:
        return max(0, int(r[0])) if r and r[0] else 0
    except (TypeError, ValueError):
        return 0


def tool_post(c, a):
    sid = resolve_sid(c, a)
    me = _handle(c, a, sid)
    rl = a.get("raspuns_la")
    text = a.get("text") if a.get("handle") else ident.semneaza(ident.client_id(), me, a.get("text"), sid)
    # același drum ca UI/CLI/extensie: gărzi + idempotență + livrări ACP.
    # Semnătura subagentului (ident.semneaza, mai sus) se păstrează.
    if a.get("atasamente"):
        marcaje = _atasamente_din_fisiere(c, sid, me, a.get("atasamente"))
        text = (text.rstrip() + "\n" + " ".join(marcaje)).strip()
    import canal_acp as acp
    r = acp.post_in_canal(c, sid, me, text, catre=a.get("catre") or core.CATRE_TOȚI,
                          tip=a.get("tip") or "info",
                          raspuns_la=_numar(rl, "raspuns_la") if rl not in (None, "") else None,
                          idempotency_key=a.get("idempotency_key") or a.get("cheie_idempotenta"),
                          privat=a.get("privat") is True)
    return {"ok": True, "sesiune": sid, "de": me, **r}


_MIME_IMAGINI = {".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg",
                 ".webp": "image/webp", ".gif": "image/gif"}


def tool_sfat(c, a):
    import canal_sfat as sfat
    sid = resolve_sid(c, a)
    me = _handle(c, a, sid)
    r = sfat.cere_sfat(c, sid, me, a.get("intrebare"))
    return {"ok": True, "sesiune": sid, "n": r["n"], "consilier": r["consilier"],
            "urmeaza": "încheie turul; răspunsul consilierului vine ca mesaj și te trezește"}


def _atasamente_din_fisiere(c, sid, de, cai):
    """Fișiere locale → dicturi pentru `atasamente.salveaza` (aceeași validare ca din UI:
    nume, tipuri, mărimi, limita pe mesaj). Calea e validată de `_valideaza_fisier_local`
    (în rădăcina proiectului, în afara datelor interne, fără nume/secrete evidente);
    imaginile mai trec și prin semnătura reală."""
    if not isinstance(cai, list) or not cai:
        raise core.CanalError("«atasamente» e o listă de căi de fișiere")
    dicturi = []
    for cale in cai:
        ap = _valideaza_fisier_local(c, sid, str(cale))
        if not os.path.isfile(ap):
            raise core.CanalError(f"«{cale}» nu e un fișier (e director sau lipsește)")
        nume = os.path.basename(ap)
        ext = os.path.splitext(nume)[1].lower()
        with open(ap, "rb") as f:
            brut = f.read()
        mime = _MIME_IMAGINI.get(ext)
        if mime:
            if not atasamente._semnatura_ok(mime, brut):
                raise core.CanalError(f"«{nume}»: conținutul nu e o imagine {mime} validă")
        elif ext not in atasamente.EXTENSII_TEXT:
            raise core.CanalError(f"«{nume}»: se atașează imagini (png, jpeg, webp, gif) sau fișiere text")
        dicturi.append({"name": nume, "mime": mime or "text/plain",
                        "data": base64.b64encode(brut).decode("ascii")})
    return atasamente.salveaza(c, sid, de, dicturi)


def tool_board(c, a):
    sid = resolve_sid(c, a)
    act = a.get("actiune")
    if act == "lista":
        _handle(c, a, sid)
        tasks, reviews = core.derive(core.board_events(c, sid))
        return {"sesiune": sid, "sarcini": [_t(t) for t in tasks], "recenzii": reviews}
    me = _handle(c, a, sid)
    if act == "sarcina":
        r = core.add_task(c, sid, me, a.get("task"), a.get("titlu") or a.get("task"), a.get("pista"), a.get("text"),
                          depinde_de=a.get("depinde_de"), risc=a.get("risc"))
    elif act == "stare":
        r = core.set_state(c, sid, me, a.get("task"), a.get("stare"), a.get("text"))
    elif act == "important":
        r = core.set_important(c, sid, me, a.get("task"))
    elif act == "nota":
        r = core.add_note(c, sid, me, a.get("task"), a.get("text"), pas=a.get("pas"))
    elif act == "predare":
        r = core.handover(c, sid, me, a.get("task"), a.get("despre"), a.get("text"),
                          functii=a.get("functii"), stare_teste=a.get("stare_teste"),
                          buguri=a.get("buguri"), strict=bool(a.get("strict")))
    elif act == "recenzie":
        r = core.add_review(c, sid, me, a.get("despre"), a.get("verdict"), a.get("text") or a.get("nota"), a.get("task"))
    elif act == "subagent":
        r = core.subagent_event(c, sid, me, a.get("nume"), a.get("stare") or "pornit",
                                fisiere=a.get("fisiere"), task=a.get("task"), scop=a.get("text"))
    elif act == "ack":
        r = core.ack(c, sid, me, _numar(a.get("mesaj"), "mesaj"), a.get("nota"))
    elif act == "verificare":
        import canal_verificare as verificare
        sub = (a.get("sub") or "").strip()
        if sub == "marcheaza":
            verificare.marcheaza(c, sid, me, a.get("task"), a.get("livrabil"), a.get("dovada_ceruta"))
            return {"ok": True, "sesiune": sid, "task": a.get("task"), "sub": sub}
        if sub == "preluare":
            verificare.preluare(c, sid, me, a.get("task"))
            return {"ok": True, "sesiune": sid, "task": a.get("task"), "sub": sub}
        if sub == "preda":
            rez = verificare.preda_spre_verificare(c, sid, me, a.get("task"), a.get("fisiere") or [], a.get("comanda") or "")
            if isinstance(rez, dict) and rez.get("duplicat"):
                return {"ok": True, "sesiune": sid, "task": a.get("task"), "sub": sub, "stare": "de_verificat",
                        "duplicat": True, "verificator": verificare.verificator_ales(c, sid, a.get("task"))}
            ales = verificare.trimite_automat(c, sid, a.get("task"))
            return {"ok": True, "sesiune": sid, "task": a.get("task"), "sub": sub, "stare": "de_verificat",
                    "verificator": ales}
        if sub == "dovada":
            return {"ok": True, "sesiune": sid, "task": a.get("task"), "sub": sub,
                    **verificare.ruleaza_dovada(c, sid, a.get("task"), me)}
        if sub == "verdict":
            verificare.verdict(c, sid, me, a.get("task"), a.get("verdict"), a.get("text") or "")
            return {"ok": True, "sesiune": sid, "task": a.get("task"), "sub": sub, "verdict": a.get("verdict")}
        raise core.CanalError(f"«sub» invalid: {sub!r} (marcheaza | preluare | preda | dovada | verdict)")
    else:
        raise core.CanalError(f"acțiune invalidă: {act!r} (sarcina | stare | nota | predare | recenzie | verificare | ack | lista)")
    return {"ok": True, "sesiune": sid, "eveniment": r}


def tool_intra(c, a):
    """Înregistrare în sesiune din clienți fără shell (workspace extern, MCP-only): join + legarea identității.
    Fără gardă pe handle, un client MCP fără identitate legată se putea înregistra ca «owner» (și aproba
    Proceed) sau putea reactiva un participant eliminat, semnând în locul lui. Owner-ul intră prin CLI/UI,
    iar reactivarea unui eliminat rămâne decizia owner-ului (CLI/UI), nu a unui client MCP neautentificat."""
    sid = resolve_sid(c, a)
    h = core.check_handle(a.get("handle") or "")
    if h == "owner":
        raise core.CanalError("«owner» nu se poate înregistra prin canal_intra — owner-ul intră prin CLI/UI")
    legat_mediu = _handle_legat_mediu()
    if legat_mediu and h != legat_mediu:
        raise core.CanalError(
            f"identitatea acestui proces MCP e legată la «{legat_mediu}» (agent ACP) — "
            f"nu te poți înregistra/relega ca «{h}» prin canal_intra")
    existent = c.execute("SELECT status FROM participants WHERE session=? AND handle=?", (sid, h)).fetchone()
    if existent and existent["status"] == "eliminat":
        raise core.CanalError(f"handle-ul «{h}» a fost eliminat din sesiune — reactivarea o face owner-ul (CLI/UI), nu canal_intra")
    caps = a.get("capabilitati")
    if caps is not None and not isinstance(caps, dict):
        raise core.CanalError("«capabilitati» trebuie să fie un obiect (depune/fisiere/shell, boolean)")
    h = core.join(c, sid, h, role=a.get("rol") or "", capabilitati=caps)
    cid = ident.client_id()
    if not cid:
        return {"ok": True, "sesiune": sid, "handle": h,
                "identitate": "fără id de client în mediu: trimite «handle» la fiecare unealtă (nu există ce să leg)"}
    vechi = ident.lookup(cid)
    if vechi and vechi != h and not a.get("releaga"):
        return {"ok": True, "sesiune": sid, "handle": h,
                "identitate": f"sesiunea clientului e deja legată de «{vechi}» și rămâne așa; pentru a o relega, trimite releaga: true"}
    legat = ident.bind(h, sid, cid, fara_suprascriere=not a.get("releaga"))
    if not legat and ident.lookup(cid) not in (None, h):
        return {"ok": True, "sesiune": sid, "handle": h,
                "identitate": f"sesiunea clientului a fost legată între timp de «{ident.lookup(cid)}» și rămâne așa"}
    if legat:
        ident.pending_clear(cid)
    return {"ok": True, "sesiune": sid, "handle": h,
            "identitate": f"legată la «{h}» (de acum uneltele te găsesc singură)" if legat else "era deja legată așa"}


def tool_iesi(c, a):
    """Ieșire din sesiune pentru clienți fără shell: scoate participantul și rezervările lui; owner-ul poate scoate pe altcineva."""
    sid = resolve_sid(c, a)
    me = _handle(c, a, sid)
    r = core.leave(c, sid, a.get("pe") or me, by=me)
    legaturi = ident.unbind(r["de"], sid)
    return {"ok": True, "sesiune": sid, **r, "legaturi_scoase": legaturi}


def tool_reserve(c, a):
    sid = resolve_sid(c, a)
    me = _handle(c, a, sid)
    n = core.reserve(c, sid, me, a.get("cai") or [], a.get("scop") or "")
    return {"ok": True, "sesiune": sid, "rezervate": n}


def tool_release(c, a):
    sid = resolve_sid(c, a)
    n = core.release(c, sid, _handle(c, a, sid), a.get("cai"))
    return {"ok": True, "sesiune": sid, "eliberate": n}


def tool_prinde(c, a):
    sid = resolve_sid(c, a)
    me = _handle(c, a, sid)
    return {"sesiune": sid, "handle": me, "text": dgst.prinde(c, sid, me, limit=_int(a.get("limit"), 30, 1, 100))}


def tool_verifica(c, a):
    sid = resolve_sid(c, a)
    ds = dgst.verifica(c, sid, _handle(c, a, sid), rez_min=a.get("rezervare_min", 60))
    return {"sesiune": sid, "datorii": len(ds), "exit": 1 if ds else 0, "text": "\n".join(ds) if ds else "fără datorii de protocol"}


def tool_doctor(c, a):
    # nici diagnosticul nu iese din sesiunea legată la pornire (val 2c)
    sid_cerut = resolve_sid(c, a) if (a.get("sesiune") or _sesiune_legata_mediu()) else None
    randuri, sid = doctor.raport(c, sid_cerut, a.get("handle") or None, a.get("client") or "")
    return {"iesire": 1 if any(r["stare"] == doctor.EROARE for r in randuri) else 0, "text": doctor.text(randuri, sid)}


def tool_raport(c, a):
    sid = resolve_sid(c, a)
    me = _handle(c, a, sid)
    return {"sesiune": sid, "handle": me, "text": dgst.raport(c, sid, me)}


def _valideaza_fisier_local(c, sid, cale):
    if cale is not None and not isinstance(cale, str):
        raise core.CanalError("«cale» trebuie să fie un șir (calea fișierului)")
    brut = (cale or "").strip()
    if not brut:
        raise core.CanalError("lipsește calea fișierului")
    root = os.path.realpath(next_mod.session_project_dir(c, sid) or core.ROOT)
    raw = brut if os.path.isabs(brut) else os.path.join(root, brut)
    ap = os.path.realpath(raw)
    if ap != root and not ap.startswith(root + os.sep):
        raise core.CanalError(f"fișierul nu poate fi citit din afara workspace-ului sesiunii: {cale!r}")
    data_real = os.path.realpath(core.DATA)
    docs_real = os.path.realpath(core.docs_dir(sid))
    if (ap == data_real or ap.startswith(data_real + os.sep)) \
            and not (ap == docs_real or ap.startswith(docs_real + os.sep)):
        raise core.CanalError(f"fișierul «{cale}» face parte din datele interne ale portalului — acces refuzat prin MCP")
    if acp.este_cale_sensibila(ap):
        raise core.CanalError(f"fișierul «{cale}» e sensibil — nu poate fi importat prin MCP")
    # garda pe nume nu prinde un fișier sensibil redenumit inocent: mărime
    # înainte de citire + scanare de conținut pentru secrete evidente
    if os.path.isfile(ap):
        if os.path.getsize(ap) > core.DOC_MAX:
            raise core.CanalError(f"fișierul «{cale}» e prea mare (max 2 MB)")
        with open(ap, "rb") as f:
            text = f.read(core.DOC_MAX + 1).decode("utf-8", "replace")
        secret = core.continut_secret_evident(text)
        if secret:
            raise core.CanalError(
                f"fișierul «{cale}» conține un secret evident ({secret}) — "
                "importul prin MCP e refuzat, indiferent de nume")
    return ap


def tool_docs(c, a):
    sid = resolve_sid(c, a)
    me = _handle(c, a, sid)  # documentele nu se citesc/scriu fără identitate (D5)
    act = a.get("actiune")
    if act == "lista":
        return {"sesiune": sid, "documente": core.list_docs(sid)}
    if act == "citeste":
        return {"sesiune": sid, "nume": a.get("nume"), "continut": core.read_doc(sid, a.get("nume"))}
    if act == "salveaza":
        name = core.save_doc(c, sid, a.get("nume"), a.get("text") or "")
        if a.get("anunta"):
            core.post(c, sid, me, f"📄 am atașat documentul `{name}`", tip="info")
        return {"ok": True, "sesiune": sid, "salvat": name}
    if act == "adauga":
        cale = _valideaza_fisier_local(c, sid, a.get("cale"))
        return {"ok": True, "sesiune": sid, "adaugat": core.add_doc(sid, cale, a.get("nume"))}
    raise core.CanalError(f"acțiune invalidă: {act!r} (lista | citeste | salveaza | adauga)")


def tool_cine(c, a):
    """Doar diagnostic: ce identitate ar folosi o unealtă fără «handle» în acest proces."""
    sid = resolve_sid(c, a)
    cid = ident.client_id()
    return {"sesiune": sid,
            "client": {"sesiune_client": cid, "legat_la": ident.lookup(cid, sid),
                       "legat_mediu": _handle_legat_mediu(),
                       "legat_sesiune_mediu": _sesiune_legata_mediu(),
                       "subagent_al": ident.parintele(cid) if ident.mostenita(cid, sid) else "",
                       "mediu": {k: bool(os.environ.get(k)) for k in ident.ENV_KEYS},
                       "canal_de": os.environ.get("CANAL_DE", "")}}


def tool_plan(c, a):
    sid = resolve_sid(c, a)
    act = a.get("actiune")
    if act in ("stare", "comentarii"):
        _handle(c, a, sid)
    if act == "stare":
        if a.get("doc"):
            return plan_mod.get_plan(c, sid, a.get("doc"), a.get("ver"))
        return {"sesiune": sid, "faza": plan_mod.get_phase(c, sid), "planuri": plan_mod.list_plans(c, sid)}
    if act == "comentarii":
        info = plan_mod.get_plan(c, sid, a.get("doc"), a.get("ver"))
        return {"sesiune": sid, "doc": info["plan"]["doc_name"], "version": info["plan"]["version"], "comentarii": info["comments"]}
    me = _handle(c, a, sid)
    if act == "depune":
        doc_file = _valideaza_fisier_local(c, sid, a.get("fisier")) if str(a.get("fisier") or "").strip() else None
        return plan_mod.submit_plan(
            c, sid, me, doc_name=a.get("doc"), title=a.get("titlu"),
            content=a.get("text"), doc_file=doc_file,
            announce=not bool(a.get("fara_anunt")), enter_planning=not bool(a.get("pastrare_faza"))
        )
    if act == "rezolva":
        return plan_mod.resolve_comment(c, sid, _numar(a.get("id"), "id"), me, note=a.get("nota"), reopen=bool(a.get("redeschide")))
    raise core.CanalError(f"acțiune invalidă: {act!r} (depune | comentarii | rezolva | stare)")


def tool_acord(c, a):
    sid = resolve_sid(c, a)
    act = a.get("actiune")
    if act == "lista":
        _handle(c, a, sid)
        return {"sesiune": sid, "acorduri": next_mod.list_approvals(c, sid)}
    me = _handle(c, a, sid)
    if act == "cere":
        return next_mod.request_approval(c, sid, me, a.get("tip") or "altele", a.get("scope"), a.get("motiv") or "")
    raise core.CanalError(f"acțiune invalidă: {act!r} (cere | lista)")


def tool_memorie(c, a):
    act = a.get("actiune")
    sid = resolve_sid(c, a) if (a.get("sesiune") or os.environ.get("CANAL_SESIUNE")
                                or _sesiune_legata_mediu()) else None
    if act == "lista":
        _handle(c, a, sid or resolve_sid(c, a))
        return {"memorie": next_mod.list_memory(c, kind=a.get("tip"), project_dir=a.get("proiect"), sid=sid, all_projects=bool(a.get("toate")))}
    sid = sid or resolve_sid(c, a)
    me = _handle(c, a, sid)
    if act == "adauga":
        return next_mod.add_memory(c, a.get("tip") or "decizie", a.get("titlu"), a.get("text"),
                                   author=me, source_session=sid, project_dir=a.get("proiect"),
                                   ancora=a.get("ancora"))
    if act == "promoveaza":
        return next_mod.promote_message_to_memory(c, sid, _numar(a.get("mesaj"), "mesaj"), kind=a.get("tip") or "decizie", title=a.get("titlu"), author=me)
    raise core.CanalError(f"acțiune invalidă: {act!r} (lista | adauga | promoveaza)")


def tool_participanti(c, a):
    """Piesa 3 (secretar-dispecer): vederea completă a echipei pentru delegare informată —
    pentru fiecare participant: starea reală a agentului ACP (lucrează acum / oprit / mort),
    modelul, modul de trezire, sarcinile deschise de pe pista lui,
    rezervările lui și contractul de capabilități (fără titlurile uneltelor: pot veni din tururi private)."""
    sid = resolve_sid(c, a)
    _handle(c, a, sid)
    sarcini, _ = core.derive(core.board_events(c, sid))
    deschise = {}
    for t in sarcini:
        if t["stare"] not in ("facut", "abandonat"):
            deschise.setdefault(t["pista"], []).append(f"{t['task']} — {t['titlu']}")
    rezervari = {}
    for r_ in core.reservations(c, sid):
        rezervari.setdefault(r_["handle"], []).append(r_["path"])
    import canal_acp as acp
    agenti = {ag["handle"]: ag for ag in acp.agenti_cu_activitate(c, sid)}
    out = []
    for p in core.participants(c, sid):
        h = p["handle"]
        caps = None
        try:
            caps = core.capabilitati(c, sid, h)
        except core.CanalError:
            pass
        d = {k: p[k] for k in ("handle", "kind", "role", "status")}
        d["capabilitati"] = caps
        d["sarcini_deschise"] = deschise.get(h, [])
        d["rezervari"] = rezervari.get(h, [])
        ag = agenti.get(h)
        if ag:
            try:
                dorita = json.loads(ag.get("config_dorita_json") or "{}")
            except (TypeError, ValueError):
                dorita = {}
            d.update({"status_ag": ag["status"],
                      "lucreaza_acum": bool(ag.get("tur_de")) and bool(ag.get("supervizor_viu")),
                      "fara_cota": acp._agent_fara_cota(c, sid, h),
                      "ultim_contact": ag.get("ultim_contact") or None,
                      "model": dorita.get("model") or None,
                      "trezire": ag.get("trezire") or ""})
        out.append(d)
    return {"sesiune": sid, "participanti": out}


def tool_rezervari(c, a):
    sid = resolve_sid(c, a)
    _handle(c, a, sid)
    return {"sesiune": sid, "rezervari": core.reservations(c, sid)}


def tool_rulari(c, a):
    sid = resolve_sid(c, a)
    _handle(c, a, sid)
    return {"sesiune": sid, **rulari.compact(rulari.stare(c))}


def tool_sesiune(c, a):
    sid = resolve_sid(c, a)
    _handle(c, a, sid)
    s = core.get_session(c, sid)
    return {"sesiune": sid, "nume": s["name"], "scop": s["goal"] or "",
            "faza": s["phase"], "proiect": s["project_dir"] or ""}


def tool_intreaba_owner(c, a):
    import canal_intrebari_owner as io
    sid = resolve_sid(c, a)
    act = a.get("actiune")
    if act == "intreaba":
        me = _handle(c, a, sid)
        return io.intreaba(
            c, sid, me, a.get("intrebare") or "",
            tip=a.get("tip") or "alegere",
            optiuni=a.get("optiuni"),
            permite_custom=True if a.get("permite_custom") is None else bool(a.get("permite_custom")),
            detalii=a.get("detalii") or "")
    if act == "stare":
        me = _handle(c, a, sid)
        q = io.ia(c, sid, _numar(a.get("id"), "id"))
        if q["de"] == me and q["stare"] != "asteapta":
            io.revendica(c, sid, q["id"])  # l-a citit: nu-l mai primește și ca prompt
        return q
    if act == "lista":
        me = _handle(c, a, sid)
        intrebari = io.lista(c, sid, doar_asteapta=not bool(a.get("toate")), de=me)
        for q in intrebari:
            if q["stare"] != "asteapta":
                io.revendica(c, sid, q["id"])  # răspunsul l-a văzut aici: nu-l mai primește și ca prompt
        return {"intrebari": intrebari}
    raise core.CanalError(f"acțiune necunoscută pentru canal_intreaba_owner: {act!r}")


def tool_intrebari(c, a):
    import canal_intrebari as ib
    sid = resolve_sid(c, a)
    act = a.get("actiune")
    me = _handle(c, a, sid)
    iid = _numar(a.get("id"), "id") if a.get("id") not in (None, "") else None
    if act == "noua":
        return ib.intrebare_oarba(c, sid, me, a.get("text") or "", a.get("termen_min") or 10)
    if act == "raspunde":
        return ib.raspunde(c, sid, iid, me, a.get("text") or "")
    if act == "dezvaluie":
        return ib.dezvaluie(c, sid, iid, me)
    if act == "stare":
        return ib.stare(c, sid, iid, pentru=me)
    if act == "lista":
        return {"intrebari": ib.lista(c, sid)}
    raise core.CanalError(f"acțiune invalidă: {act!r} (noua | raspunde | dezvaluie | stare | lista)")


def tool_cauta(c, a):
    sid = resolve_sid(c, a)
    me = _handle(c, a, sid)
    if a.get("fir") not in (None, ""):
        return {"mesaje": [_m(m) for m in core.thread(c, sid, _numar(a.get("fir"), "fir"), pentru=me)]}
    r = core.search_messages(c, sid, a.get("text") or "", autor=a.get("autor") or "", tip=a.get("tip") or "",
                             limit=_int(a.get("limita"), 20, 1, 100), before=_int(a.get("inainte_de"), 0, 0, 10**9), pentru=me)
    return {"total": r["total"], "rezultate": [_m(m) for m in r["rezultate"]]}


def _bs_id(c, sid, a):
    if a.get("id") not in (None, ""):
        bid = _numar(a.get("id"), "id")
        gandire.check_brainstorm_session(c, bid, sid)  # nu e accesibil cross-sesiune după id
        return bid
    bs = gandire.active_brainstorm(c, sid)
    if not bs:
        raise core.CanalError("nu există brainstorming activ; dă «id» sau deschide unul")
    return bs["id"]


def tool_brainstorm(c, a):
    sid = resolve_sid(c, a)
    act = a.get("actiune")
    if act == "lista":
        _handle(c, a, sid)
        return {"brainstorminguri": gandire.list_brainstorms(c, sid)}
    me = _handle(c, a, sid)
    if act == "deschide":
        return gandire.open_brainstorm(c, sid, me, a.get("titlu") or "", nivel=a.get("nivel") or "complet",
                                       problema=a.get("problema") or "",
                                       constrangeri=a.get("constrangeri") or "", criterii=a.get("criterii") or "",
                                       buget=a.get("buget") or "", prag=a.get("prag") or "mare",
                                       anonim=bool(a.get("anonim")))
    bid = _bs_id(c, sid, a)
    if act == "stare":
        return gandire.brainstorm_state(c, bid, pentru=me, sid=sid)
    if act == "faza":
        return gandire.set_brainstorm_phase(c, bid, me, a.get("la"))
    if act == "propune":
        return {"item": gandire.submit_proposal(c, bid, me, a.get("text"), dovada_convingere=a.get("dovada") or "")}
    if act == "cartografie":
        return gandire.cartograph(c, bid, me)
    if act == "contraargument":
        return {"item": gandire.add_counterargument(c, bid, me, _numar(a.get("tinta"), "tinta"),
                                                    a.get("text"), dovada_convingere=a.get("dovada") or "")}
    if act == "steelman":
        return {"item": gandire.add_steelman(c, bid, me, _numar(a.get("tinta"), "tinta"), a.get("text"))}
    if act == "hibrid":
        return {"item": gandire.add_hybrid(c, bid, me, a.get("text"), a.get("parinti") or [])}
    if act == "sinteza":
        tinta = _numar(a.get("tinta"), "tinta") if a.get("tinta") not in (None, "") else None
        return {"item": gandire.add_synthesis(c, bid, me, a.get("text"), castigator=tinta)}
    if act == "minoritate":
        return {"item": gandire.add_minority_report(c, bid, me, a.get("text"), dovada_convingere=a.get("dovada") or "")}
    if act == "experiment":
        return {"item": gandire.add_experiment(c, bid, me, a.get("text"))}
    if act == "premortem":
        return {"item": gandire.add_premortem(c, bid, me, a.get("text"))}
    if act == "pozitie":
        return {"item": gandire.change_position(c, bid, me, a.get("text"))}
    if act == "abandoneaza":
        return gandire.abandon_brainstorm(c, bid, me, a.get("motiv") or a.get("text") or "")
    if act == "decide":
        return gandire.decide_brainstorm(c, bid, me, a.get("text"), motiv=a.get("motiv") or "",
                                         fara_contraargument=bool(a.get("fara_contraargument")))
    raise core.CanalError(f"acțiune invalidă: {act!r}")


def tool_acp(c, a):
    sid = resolve_sid(c, a)
    act = a.get("actiune")
    if act == "lista":
        _handle(c, a, sid)
        return {"agenti_acp": acp.list_agents(c, sid),
                "permisiuni_in_asteptare": acp.list_permissions(c, sid),
                "elicitari_in_asteptare": acp.list_elicitations(c, sid),
                "presetari": acp.list_presets(c)}
    if act == "consum":
        _handle(c, a, sid)
        return acp.consum_sesiune(c, sid)
    if act in ("modele", "comenzi", "sesiuni", "stare"):
        _handle(c, a, sid)  # citiri cu participant activ, ca restul
        pe_citire = (a.get("pe") or "").strip()
        agent = acp.get_agent(c, sid, pe_citire)
        if not agent:
            raise core.CanalError(f"nu există agent ACP «{pe_citire}» în sesiune")
        if act == "modele":
            return {"modele": agent["modele"], "optiuni_config": agent["optiuni_config"]}
        if act == "comenzi":
            return {"comenzi_slash": agent["comenzi_slash"]}
        if act == "sesiuni":
            return {"sesiuni_acp": acp.list_acp_sessions(c, sid, pe_citire)}
        return {**agent, "evenimente": acp.list_events(c, sid, pe_citire, limit=15),
                "tool_calls": acp.list_tool_calls(c, sid, pe_citire),
                "terminale": acp.list_terminals(c, sid, pe_citire)}
    me = _handle(c, a, sid)
    pe = (a.get("pe") or "").strip()
    # owner-ul nu acționează prin MCP: identitatea MCP e declarativă (handle legat
    # sesiunii de client), iar privilegiile owner-ului (deplin, controlul oricărui
    # agent, decizii) rămân pe CLI/UI/API
    if me == "owner":
        raise core.CanalError("owner-ul nu pornește/controlează agenți prin MCP — "
                              "folosește CLI/UI/API (prin MCP controlezi doar agenții tăi)")
    if act == "porneste":
        # nu-ți ridici permisiunile prin agentul pornit: accesul deplin îl acordă doar owner-ul
        if pe == "owner":
            raise core.CanalError("«owner» nu se pornește prin ACP — owner-ul e omul")
        row = c.execute("SELECT status FROM participants WHERE session=? AND handle=?", (sid, pe)).fetchone()
        if row and row["status"] == "eliminat":
            raise core.CanalError(f"handle-ul «{pe}» a fost eliminat din sesiune — reactivarea o face owner-ul")
        acp.verifica_pornire(c, sid, me, a.get("mod_permisiune"),
                             comanda=a.get("comanda"), cwd=a.get("cwd"),
                             config=a.get("config"), mod_acp=a.get("mod_acp"))
        return acp.start_agent(c, sid, me, pe, preset=a.get("preset") or "claude",
                               comanda=a.get("comanda"), rol=a.get("rol"),
                               cwd=a.get("cwd"),
                               sarcina=a.get("sarcina") or "",
                               model=a.get("model"),
                               mod_permisiune=a.get("mod_permisiune"), trezire=a.get("trezire"))
    asteapta = a.get("asteapta") or 0
    if act == "transfera":
        # recuperarea la cotă: agent nou preia contextul; nu-ți ridici permisiunile
        tinta = a.get("la")
        existent = acp.get_agent(c, sid, tinta) if tinta else None
        if acp._agent_ruleaza(existent):
            acp.verifica_control(c, sid, me, tinta)
        else:
            acp.verifica_pornire(c, sid, me, a.get("mod_permisiune"))
        return acp.transfer_agent(c, sid, me, pe, a.get("la"),
                                  preset=a.get("preset"), comanda=a.get("comanda"),
                                  model=a.get("model"), rol=a.get("rol"),
                                  mod_permisiune=a.get("mod_permisiune"),
                                  sarcina_extra=a.get("sarcina") or "")
    if act in ("prompt", "slash", "anuleaza", "opreste", "config", "mod_acp", "sesiune"):
        # control doar pe agenții proprii (porniți de tine) sau cu drept explicit
        # (perechea de verificare din contract); inclusiv sesiune/sterge (delete)
        acp.verifica_control(c, sid, me, pe)
    if act == "prompt":
        return acp.prompt_agent(c, sid, me, pe, text=a.get("text") or "", asteapta=asteapta)
    if act == "slash":
        return acp.slash_agent(c, sid, me, pe, a.get("nume"), a.get("argumente") or "",
                               asteapta=asteapta)
    if act == "anuleaza":
        return acp.cancel_agent(c, sid, me, pe)
    if act == "trezire":
        return acp.set_trezire(c, sid, me, pe, a.get("trezire"))
    if act == "opreste":
        return acp.stop_agent(c, sid, me, pe)
    if act == "config":
        return acp.config_agent(c, sid, me, pe, a.get("config_id"), a.get("valoare"),
                                asteapta=asteapta)
    if act == "mod_acp":
        return acp.mode_agent(c, sid, me, pe, a.get("mod_id"), asteapta=asteapta)
    if act == "sesiune":
        return acp.session_op_agent(c, sid, me, pe, a.get("operatie"),
                                    acp_session_id=a.get("acp_sesiune"),
                                    titlu=a.get("titlu"), asteapta=asteapta)
    raise core.CanalError(f"acțiune invalidă: {act!r} (porneste | opreste | lista | prompt | "
                          "slash | anuleaza | config | mod_acp | modele | comenzi | "
                          "sesiuni | sesiune | consum | stare | transfera | trezire)")



TOOL_FUNCS = {
    "canal_sync": tool_sync,
    "canal_asteapta": tool_asteapta,
    "canal_read": tool_read,
    "canal_post": tool_post,
    "canal_sfat": tool_sfat,
    "canal_board": tool_board,
    "canal_reserve": tool_reserve,
    "canal_release": tool_release,
    "canal_intra": tool_intra,
    "canal_iesi": tool_iesi,
    "canal_prinde": tool_prinde,
    "canal_verifica": tool_verifica,
    "canal_doctor": tool_doctor,
    "canal_raport": tool_raport,
    "canal_docs": tool_docs,
    "canal_cine": tool_cine,
    "canal_plan": tool_plan,
    "canal_acord": tool_acord,
    "canal_memorie": tool_memorie,
    "canal_cauta": tool_cauta,
    "canal_participanti": tool_participanti,
    "canal_rezervari": tool_rezervari,
    "canal_rulari": tool_rulari,
    "canal_sesiune": tool_sesiune,
    "canal_intreaba_owner": tool_intreaba_owner,
    "canal_intrebari": tool_intrebari,
    "canal_brainstorm": tool_brainstorm,
    "canal_acp": tool_acp,
}


# ───────────────────────── stratul JSON-RPC / MCP ─────────────────────────

def _result(msg_id, payload):
    return {"jsonrpc": "2.0", "id": msg_id, "result": payload}


def _error(msg_id, code, message):
    return {"jsonrpc": "2.0", "id": msg_id, "error": {"code": code, "message": message}}


def handle(msg):
    """Procesează un mesaj JSON (dict) și întoarce răspunsul (dict) sau None pentru notificări."""
    method = msg.get("method")
    msg_id = msg.get("id")
    params = msg.get("params") or {}
    if msg_id is None:  # notificare (ex. notifications/initialized): fără răspuns
        return None
    try:
        if method == "initialize":
            return _result(msg_id, {
                "protocolVersion": PROTOCOL_VERSION,
                "capabilities": {"tools": {}},
                "serverInfo": SERVER_INFO,
            })
        if method == "ping":
            return _result(msg_id, {})
        if method == "tools/list":
            return _result(msg_id, {"tools": TOOLS})
        if method == "tools/call":
            name = params.get("name")
            args = params.get("arguments") or {}
            fn = TOOL_FUNCS.get(name)
            if fn is None:
                return _result(msg_id, {"content": [{"type": "text", "text": f"unealtă necunoscută: {name!r}"}],
                                        "isError": True})
            c = core.connect()
            try:
                payload = fn(c, args)
                text = json.dumps(payload, ensure_ascii=False, indent=2)
                return _result(msg_id, {"content": [{"type": "text", "text": text}], "isError": False})
            except core.CanalError as e:
                return _result(msg_id, {"content": [{"type": "text", "text": f"eroare: {e}"}], "isError": True})
            finally:
                c.close()
        return _error(msg_id, -32601, f"metodă necunoscută: {method}")
    except Exception as e:  # noqa: BLE001 — orice eroare internă ajunge ca răspuns JSON, nu ca crash
        return _error(msg_id, -32603, f"eroare internă: {e.__class__.__name__}: {e}")


def main():
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        try:
            msg = json.loads(line)
        except ValueError:
            resp = _error(None, -32700, "JSON invalid")
        else:
            if not isinstance(msg, dict):
                resp = _error(None, -32600, "cererea nu e un obiect JSON")
            else:
                resp = handle(msg)
        if resp is not None:
            sys.stdout.write(json.dumps(resp, ensure_ascii=False) + "\n")
            sys.stdout.flush()


if __name__ == "__main__":
    main()
