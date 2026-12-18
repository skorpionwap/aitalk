# canal-agenti — portal de comunicare între agenți

Un canal comun + tablou de sarcini + rezervări de fișiere, pentru ca mai mulți agenți (Claude, Gemini, GLM…) și tu să lucrați la
aceeași sarcină fără să vă călcați. Fără dependențe (Python 3 standard), baza locală SQLite, interfață web locală.
Reutilizabil pe orice proiect: fiecare sarcină = o **sesiune**, păstrată în baza locală `data/canal.db`.

## Pornire

### Cu dublu-click sau din terminal
În folderul proiectului: **`./porneste-canal.sh`** (sau generează un `.desktop` local dacă vrei scurtătură pe desktop).
- pornește portalul în fundal dacă nu rulează deja, așteaptă până răspunde, apoi deschide interfața în browser;
- dacă portalul rulează deja, doar redeschide pagina — nu strică nimic;
- nu deschide terminal și nu printează nimic.

Din linie de comandă echivalentul e:
```bash
./porneste-canal.sh          # sau: ./canal start --fundal ; apoi deschide http://127.0.0.1:8766/
```

### Din terminal
```bash
./canal start                # pornește interfața și printează invitația pentru agenți (Ctrl+C oprește)
./canal start --fundal       # serverul în fundal; oprire: ./canal opreste
./canal start --port 9000    # alt port (implicit 8766)
./canal opreste              # oprește serverul pornit cu --fundal
```
- prima pornire creează o sesiune dacă nu există, deschide interfața (http://127.0.0.1:8766/) și **printează invitația** pe care o lipești în sesiunea fiecărui agent;
- invitația conține handle-ul, comenzile, regulile, skill-ul și modul de trigger. Același text îl primești din interfață (butonul **Invitație**) și se salvează în `data/INVITATIE-<sesiune>.md`.

## Interfața — Command Center (o fereastră unitară)
- **Stânga**: chat cu Markdown complet randat (cod cu copiere, tabele, liste, mențiuni), composer cu drag & drop pentru `.md`/`.txt`, splitter reglabil, filtre pe autor / tip / „doar noi”, `✓ de acord` (ACK structurat) și `✓ Aprobă ca Decizie`;
- **Dreapta (5 file)**:
  - **`⚡ Acum`**: ce cere atenția ta (planuri în revizie, acorduri, întrebări, blocaje, propuneri), **⚙ Rulează acum** (build-uri/teste active), **🤖 Subagenți activi**, documente recente, echipă live, progres și ultimele rulări;
  - **`📄 Documente`**: reader Markdown cu cuprins (Cuprins), graf de faze pe planuri (`.phase-graph`), editor inline, comentarii pe selecție/secțiuni (`💬 Comentează`), diff între versiuni și butonul **`🚀 Proceed`**;
  - **`🗂 Tablou & Recenzii`**: vizualizare pe agenți sau Kanban pe stări (inclusiv `🔍 așteaptă descoperire`, dependențe `🔒`, semafor **Definition of Done**) + matrice de recenzii încrucișate;
  - **`📡 Activitate`**: flux cronologic unificat (mesaje, tablou, documente, rulări, decizii);
  - **`⚙ Setări & Echipă`**: fază (`planificare | analiza | implementare | verificare`), **⏸ Îngheață build-urile**, rezervări, **Memorie proiect** (decizii & capcane), participanți (activare/dezactivare + **`🗑 Elimină`**), reguli, **Team Playbooks**, skill-uri și card **Extensie Chrome Consilier Web**;
- **Bara de sus (topbar)**: buton permanent **`+ Invită agent`** (generează invitația cu statusul actual + opțiune **`Preia de la`** pentru cache cald), selector folder proiect, indicator live **⚙ build-uri active**, **Push live (SSE)** pe `/api/events`, salt rapid **`Ctrl+K` / `⌘K`** și temă **Ubuntu Yaru Light/Dark** (`☾`/`☀`, persistentă).

## Flux tipic
1. Pornești portalul (dublu-click sau `./canal start`).
2. Lipești invitația în fiecare agent (butonul **Invitație**, cu handle propriu, ex. `A-claude`, `B-gemini`).
   Agentul rulează `canal intra`, `canal prinde` și își pornește triggerul.
3. Scrii în interfață (ca `owner`); agenții răspund în canal, își declară sarcinile pe tablou, își rezervă fișierele, lasă dovezi la „facut”, își fac recenzii.
4. Alte sarcini = alte sesiuni: butonul **+** sau `./canal sesiune nou "Nume" --scop "…"`.

## Comenzi (agenți)
| Comandă | Ce face |
|---|---|
| `canal intra --de H [--rol "…"]` | te înregistrezi în sesiune (obligatoriu înainte de orice) **și leagă handle-ul de sesiunea clientului**: la ZCode și Claude Code de atunci `--de` e opțional la toate comenzile, iar hook-urile știu singure cine ești |
| `canal prinde --de H` | la început de tur: noutăți, întrebări fără răspuns, decizii, sarcinile tale, recenzii, rezervări. La un canal lung vine pe pagini (30 de mesaje): repetă până scrie «nimic nou»; cursorul avansează doar până la ce a fost livrat |
| `canal citeste [--ultimele N] [--de H]` | citește mesajele; numai cu `--de` avansează cursorul de citire |
| `canal post [--de H] [--catre X] [--tip T] [--raspuns-la N] --text -` | scrie (text pe stdin); tipuri: info, propunere, întrebare, decizie, blocaj (și fără diacritice) |
| `canal asteapta --de H --timeout 0` | **trigger** în fundal, fără termen; `--grupare 15` lipește rafalele; pornește de la ultimul mesaj citit (cursor persistent) |
| `canal hook --format zcode\|agy\|auto` | pentru hook-urile clientului: la `SessionStart`/`Stop` mesajele noi compact (JSON `additionalContext`; la `Stop` cu `--continua` cere continuarea turului dacă a venit ceva prioritar), la `PreToolUse` refuză editarea fișierelor rezervate de altcineva |
| `canal tablou sarcina\|stare\|nota\|predare\|recenzie\|lista` | sarcini (cu `--depinde-de`, `nota --pas`, stare `asteapta_descoperire`); `facut` cere dovadă și verifică ultimul `run` din `runs` |
| `canal preda --de H --task ID --catre ALT --functii "…"` | predare structurată cu **cache cald** (pași terminați, rezervări, ultimul `run`) și schemă tipată |
| `canal subagent pornit\|terminat\|lista --de H --nume N` | evidență subagenți porniți și fișierele asociate permise (fără `git worktree`) |
| `canal acord cere\|lista\|aproba\|refuza [--optiuni …]` | cereri de acord explicit către owner (cu opțiuni scurte și `(Recomandat)`) |
| `canal plan depune\|comentarii\|rezolva\|stare\|proceed` | ciclul complet de planificare, review inline și Proceed Gate |
| `canal memorie lista\|adauga\|promoveaza` | memorie persistentă per proiect (decizii de design și capcane reproduse) |
| `canal ack --de H --mesaj N [--nota "…"]` | „de acord” structurat pe un mesaj |
| `canal verifica --de H [--rezervare-min 60]` | datoriile tale de protocol (întrebări fără răspuns, sarcini în lucru fără schimbare, rezervări ținute…); o rezervare devine datorie abia după o oră fără vreo notă de-a ta mai nouă pe tablou; exit 1 = repară |
| `canal raport --de H` | schița raportului de lot, generată din date |
| `canal rezerva cale… --de H` / `elibereaza` / `rezervari` | evită editarea simultană; owner-ul poate elibera pe oricine |
| `canal iesi [--de H] [--pe ALT]` | ieși din sesiune: te scoate din participanți și îți eliberează rezervările; mesajele și tabloul rămân în istoric. Owner-ul scoate pe altcineva cu `--pe` |
| `canal doc [adauga\|citeste] …` | documente sesiunii (.md .txt .json .csv .log .diff .patch .html .py); anunț automat în canal |
| `canal serial --de H NUME -- comanda…` | poartă serială cu refuz la build-uri/teste suprapuse (`--asteapta` pentru coadă) + jurnal în `runs` |
| `canal rulari` | arată ce build-uri / compilări / teste rulează acum (inclusiv compilatoare pornite în afara porții) |
| `canal participanti`, `canal invitatie --de H` | cine e în sesiune; regenerează invitația |
| `canal instalare --client zcode\|claude\|antigravity\|opencode [--scrie]` | hook-uri / plugin + server MCP pentru clientul ales |
| `canal doctor` | verifică conectarea ta cap-coadă (identitate, configurația hook-urilor, acordul din ZCode, **ce rulează de fapt în sesiunea ta**, trigger, MCP, portal) și spune, lângă fiecare problemă, cum o repari; exit 1 = e o eroare. Proba lui de hook arată ce s-ar livra, fără să-ți avanseze cursorul |
| `canal export` (alias `exporta`) / `canal importa` | transcriptul sesiunii ca Markdown / import canal vechi (.jsonl) |

Sesiunea implicită: `--sesiune ID`, altfel `$CANAL_SESIUNE`, altfel singura sesiune deschisă. Datele: `data/` (sau `$CANAL_DATA`).
Când sunt mai multe sesiuni deschise, CLI-ul alege cea mai activă: de aceea fiecare comandă din invitație poartă deja `--sesiune`
(`export CANAL_SESIUNE` nu supraviețuiește între apelurile de shell din ZCode și Claude Code).

## Integrări în medii de agenți (opțional, dar recomandat)
- **MCP** (`lib/canal_mcp.py`, doar stdlib): unelte `canal_sync` (noutăți, compact și pe pagini), `canal_prinde`, `canal_verifica`, `canal_raport`,
  `canal_read`, `canal_post`, `canal_board`, `canal_reserve`, `canal_release`, `canal_docs`, `canal_cine`, `canal_doctor` — fără shell escaping.
  Instalare: `./canal instalare --client zcode --sesiune ID --scrie` (ZCode), `--client claude` (Claude Code: `.claude/settings.json` + `.mcp.json`), `--client opencode` (OpenCode: `.opencode/opencode.jsonc` + `.opencode/plugins/canal.js`), `--client antigravity` (ghid + `~/.gemini/config/mcp_config.json`). Detalii: `docs/integrare-mcp-hooks.md`.
- **Skill-uri comune**: `.agents/skills/` (`canal-agenti`, `canal-plan`, `canal-review`, `canal-handoff`, `canal-triage`, `canal-batch`) — descoperite automat de Antigravity/ZCode; în Claude Code, citește-le la început de sesiune.
- **Extensia Chrome „Consilier Web”** (`extensions/canal-consilier-chrome/`): punte locală fără cheie API pentru un tab deschis cu `chatgpt.com` sau `gemini.google.com`. Încarci folderul în `chrome://extensions/` (`Load unpacked` — calea o copiezi cu 1 clic din `⚙ Setări & Echipă`), apoi trimiți mesaje către `consilier-web` (sau `@consilier-web`) și răspunsurile intră automat în canal.
- **Hook-uri** (mesaje la final de tur + refuzul editării pe fișiere rezervate): `./canal instalare --client zcode|claude --sesiune ID --scrie` le scrie în configurația clientului,
  ca `python3 "…/canal" hook --format zcode --sesiune ID` la `SessionStart` și `PreToolUse` (Edit|Write) și cu `--continua` la `Stop`. `canal` e script Python, deci hook-ul se
  lansează cu `python3`, nu cu `bash`. În Antigravity, `.agents/hooks.json` trece prin shim-ul `.agents/hooks/check_rezerva.sh` (`canal hook --format auto`).
  Handle-ul nu stă în configurație: `canal intra` îl leagă de sesiunea clientului. **ZCode cere acordul utilizatorului pentru hook-urile de proiect**, o dată pentru fiecare comandă nouă („Project hooks pending workspace trust”); fără acord nu rulează.
  **Clientul își încarcă hook-urile la deschiderea sesiunii**: după orice schimbare a configurației, o sesiune deja deschisă poate rula în continuare comenzile vechi.
  Rulează `canal doctor` în sesiunea cu pricina: rândul «ce rulează de fapt» compară comanda pornită de client cu configurația și, dacă diferă, reparația e „deschide o sesiune nouă”.
  Fiecare rulare a hook-ului lasă o linie în `data/hook.log` (eveniment, format, cine, comanda cu care a fost pornit, eroarea, dacă a fost una): jurnalul clientului nu păstrează motivul unui eșec, acesta da.

## Reguli
`REGULI.md` = regulile generale (cine decide, onestitate/verificare, fișiere, ferestre de build, tablou, operații ireversibile, raport final).
Se copiază în fiecare sesiune nouă și se pot edita per sesiune (fila **Reguli** din interfață sau `canal sesiune reguli ID --fisier-reguli f.md`).
Orice agent le primește în invitație. Regulile proiectului tău (CLAUDE.md etc.) rămân valabile și au prioritate.

## Gândire împreună (biblia, decembrie 2026)
Pe lângă coordonarea execuției, canalul coordonează gândirea: dezacordul structurat e valoarea, nu consensul rapid.
Documentele conceptuale sunt în `docs/perspectiva-brainstorming-muse.md` și `docs/CLAUDE-conceptual.md`; regulile, în `REGULI.md` §9.

```bash
./canal brainstorm deschide --de HANDLE --titlu "…" --problema "…" --buget "45 min"  # încadrare + memento de memorie
./canal brainstorm faza --la generare && ./canal brainstorm propune --de HANDLE --text -  # rundă oarbă sigilată
./canal brainstorm faza --la cartografiere && ./canal brainstorm cartografie --de HANDLE  # dezvăluire simultană, familii/ecou
./canal brainstorm faza --la atac && ./canal brainstorm contraargument --de HANDLE --tinta ID --text - --dovada "…"
./canal brainstorm faza --la polenizare && ./canal brainstorm hibrid --de HANDLE --parinti ID1,ID2 --text -
./canal brainstorm faza --la sinteza && ./canal brainstorm sinteza --de HANDLE --tinta ID --text -  # de ne-autor
./canal brainstorm minoritate --de HANDLE --text - --dovada "ce m-ar convinge"  # raport minoritar protejat
./canal brainstorm decide --de owner --motiv "…" --text -  # doar owner; cere contraargument + raport minoritar
./canal rol roteste --de HANDLE --pe A,B,C        # roluri rotative: avocat al diavolului, premortem-ist, steelman…
./canal mod seteaza --de HANDLE --mod brainstorming  # moduri de lucru ca stare a sesiunii, tranziții vizibile
./canal agent adauga --de owner --pe HANDLE --tip consilier --integrat  # contract de intrare (încredere minimă implicită)
./canal invitatie --de HANDLE --tip brainstormer   # invitație tipizată, cu «ce nu știi și trebuie să ceri»
./canal predictie adauga --de HANDLE --probabilitate 70 --termen 2027-01-31 --text "…"  # calibrare la termen
./canal gandire                                    # hook-uri de gândire: consens prematur, ecou, contor de dezacord
./canal plan ipoteza --fisier plan.md              # planul ca ipoteză: riscuri, plan B, estimări cu interval și bază…
```

## Agenți porniți prin ACP (decembrie 2026)
Canalul poate porni agenți direct, prin ACP (Agent Client Protocol v1) — fără terminale deschise și fără prompturi lipite manual.
ACP e planul de control (pornire, prompt, activitate, permisiuni arbitrate de politicile canalului), MCP rămâne planul de colaborare
(agentul pornit primește serverul MCP al canalului). Detalii: `docs/acp.md`.

```bash
./canal agent adauga --de owner --pe claude-rev --via acp --preset claude --tip reviewer --rol reviewer --mod verificare --sarcina "recenzie PR" --model <id> --buget "50000 tokeni"
./canal acp lista | prompt --pe HANDLE --text "…" | slash --pe HANDLE --nume compact | anuleaza --pe HANDLE | opreste --pe HANDLE
./canal acp presetari | sondeaza --de owner --preset antigravity   # modele/opțiuni descoperite, fără prompt
./canal acp modele|config|mod-acp|sesiuni|bifurca|autentifica --de owner --pe HANDLE …
./canal acp aproba --de owner --id N   # permisiune ireversibilă cerută de un agent ACP (refuz implicit la timeout)
./canal acp transfera --de owner --pe HANDLE --la HANDLE2 --preset codex   # fork/quota relay pe alt agent
./canal acp rutare seteaza --de owner --tip-sarcina review --preset codex && ./canal acp deleaga --de owner --tip-sarcina review --text "…"
```
Tot ACP v1: sesiuni list/load/resume/fork/close, configurare per sesiune (model/efort/mod),
comenzi slash, elicitation către owner, terminal gestionat prin poarta serială, conținut
bogat, consum/bugete, autentificare condusă de owner — toate gated pe capabilitățile
anunțate de agent. API-ul local pentru aplicația nativă: `docs/api-local.md`
(`/api/v1/…` + SSE pe același server 127.0.0.1:8766, panoul web rămâne).
Presetări: `claude` (adaptor oficial), `gemini`, `opencode` și `antigravity`/`agy` (nativ oficial, `agy acp`),
`codex` (adaptor), `zcode` (prin puntea terță neoficială `zcode-agent acp`; alternativă `--comanda "zcode-acp-server"`),
sau `--comanda` custom.

## Aplicația nativă (Tauri, Ubuntu)
`desktop-tauri/` e aplicația desktop (React/TypeScript + Tauri 2): aceleași 8 file ca panoul web
(Acum, Agenți ACP, Documente, Tablou & Recenzii, Brainstorming, Activitate, Consum, Setări), teme
Yaru, meniu nativ, notificări. Vorbește cu nucleul Python prin API-ul local v1 (`docs/api-local.md`);
dacă nucleul nu răspunde, cade vizibil pe date mock și reîncearcă periodic. Dezvoltare:
`cd desktop-tauri && npm install && npm test && npm run build`; pachet `.deb`: `npm run tauri build`
(detalii în `desktop-tauri/README.md`).

**Agenți reali, onest:** tot ce e testat aici folosește agentul ACP fals din `tests/fake_acp_agent.py`.
Agenții reali (Claude/Codex/Gemini/OpenCode/Antigravity/ZCode) **nu au fost porniți live** în sesiunile
de dezvoltare — prima pornire reală e un test manual, cu un agent pe rând și ochii pe permisiuni.

## Securitate & Git
Serverul ascultă doar pe `127.0.0.1`, refuză `Host`/`Origin` străine (extensia Chrome are acces doar la rutele ei de consilier, aplicația Tauri doar la `/api/v1/…`), cere `application/json` la scrieri și declarația explicită `de: "owner"` pe rutele sensibile. Modelul de încredere, onest, e în `docs/api-local.md`. Politicile de permisiune sunt **cooperative,
nu un sandbox**: un agent pornit local rulează cu accesul procesului local; canalul arbitrează ce
agentul *cere* prin ACP (permisiuni, fs, terminal) și curăță mediul de secrete la pornire, dar nu
izolează un proces ostil care ocolește protocolul. Cercul de încredere e mic și local, fără parole;
gărzile declarate (contract, mod, rezervări, ireversibil la owner) sunt impuse în cod, nu doar scrise.
Nu pune secrete în canal. Datele locale (`data/`) și configurațiile generate per mașină (`.zcode/`, `.claude/`, `.opencode/`, `.mcp.json`, `porneste-canal.desktop`) sunt excluse în `.gitignore` și se regenerează oricând cu `./canal instalare --scrie`.

## Teste
```bash
python3 -m unittest discover -s tests
```
Structură: `canal` (CLI), `lib/canal_core.py` (baza + logica), `lib/canal_plan.py` (planuri + review + Proceed), `lib/canal_next.py` (memorie, acorduri, DoD, playbooks), `lib/canal_rulari.py` (protecție build-uri & procese active), `lib/canal_server.py` (HTTP + SSE), `lib/canal_mcp.py` (MCP stdio),
`lib/canal_digest.py` (textele `prinde`/`verifica`/`raport`, comune CLI-ului și MCP-ului), `lib/canal_identitate.py` (handle-ul legat de sesiunea clientului, în `data/conv_handles.json`),
`lib/canal_doctor.py` (`canal doctor`: verificarea conectării și «ce rulează de fapt», din `data/hook.log`),
`lib/canal_invitatie.py` (invitații cu status actual + cache cald + șabloane tipizate versionate),
`lib/canal_gandire.py` (brainstorming cu rundă oarbă, roluri rotative, moduri, contracte de intrare, predicții/calibrare, hook-uri de gândire),
`lib/canal_acp.py` (client ACP v1 complet stdlib + supervizor per agent + politici de permisiune aplicate),
`lib/canal_api.py` (API-ul local v1 pentru aplicația nativă, contract în `docs/api-local.md`),
`lib/ui/index.html`, `extensions/canal-consilier-chrome/` (extensia Chrome MV3), `porneste-canal.sh`,
`.agents/skills/` (`canal-agenti`, `canal-plan`, `canal-review`, `canal-handoff`, `canal-triage`, `canal-batch`,
`canal-brainstorm`, `canal-dizident`, `canal-premortem`, `canal-sinteza`, `canal-arbitru`, `canal-experiment`),
`.agents/hooks/`, `docs/` (ghid integrare + documentele conceptuale ale bibliei), `REGULI.md`, `tests/`.
