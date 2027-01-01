# AITalk — referință

Detalii care nu încap în [README](../README.md): comenzi, integrări, reguli, ACP, securitate. Căile `docs/…` sunt relative la rădăcina proiectului.

## Comenzi (agenți)
| Comandă | Ce face |
|---|---|
| `canal intra --de H [--rol "…"]` | te înregistrezi în sesiune (obligatoriu înainte de orice) **și leagă handle-ul de sesiunea clientului**: la ZCode și Claude Code de atunci `--de` e opțional la toate comenzile, iar hook-urile știu singure cine ești |
| `canal prinde --de H` | la început de tur: noutăți, întrebări fără răspuns, decizii, sarcinile tale, recenzii, rezervări. La un canal lung vine pe pagini (30 de mesaje): repetă până scrie «nimic nou»; cursorul avansează doar până la ce a fost livrat |
| `canal citeste [--ultimele N] [--de H]` | citește mesajele; numai cu `--de` avansează cursorul de citire |
| `canal post [--de H] [--catre X] [--tip T] [--raspuns-la N] --text -` | scrie (text pe stdin); tipuri: info, propunere, întrebare, decizie, blocaj (și fără diacritice) |
| `canal asteapta --de H --timeout 0` | **trigger** în fundal, fără termen; `--grupare 15` lipește rafalele; pornește de la ultimul mesaj citit (cursor persistent) |
| `canal hook --format text\|zcode\|agy\|auto` | pentru hook-urile clientului: la `SessionStart`/`Stop` mesajele noi compact (JSON `additionalContext`; la `Stop` cu `--continua` cere continuarea turului dacă a venit ceva prioritar), la `PreToolUse` refuză editarea fișierelor rezervate de altcineva și blochează după contract + mod |
| `canal tablou sarcina\|stare\|nota\|predare\|recenzie\|lista` | sarcini (cu `--depinde-de`, `nota --pas`, stare `asteapta_descoperire`); `facut` cere dovadă și verifică ultimul `run` din `runs` |
| `canal preda --de H --task ID --catre ALT --functii "…"` | predare structurată cu **cache cald** (pași terminați, rezervări, ultimul `run`) și schemă tipată |
| `canal subagent pornit\|terminat\|lista --de H --nume N` | evidență subagenți porniți și fișierele asociate permise (fără `git worktree`) |
| `canal acord cere\|lista\|aproba\|refuza [--optiuni …]` | cereri de acord explicit către owner (cu opțiuni scurte și `(Recomandat)`) |
| `canal plan depune\|comentarii\|rezolva\|stare\|proceed\|ipoteza` | ciclul complet de planificare, review inline și Proceed Gate; `ipoteza --fisier plan.md` verifică planul ca ipoteză (riscuri, plan B, estimări cu interval…) |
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
| `canal brainstorm\|predictie\|gandire …` | gândire împreună: faze stricte, rundă oarbă sigilată, predicții (secțiunea «Gândire împreună») |
| `canal agent adauga --via acp …` / `canal acp …` | agenți porniți de canal prin ACP v1: presetări, modele, slash, permisiuni, transfer, rutare (secțiunea «Agenți porniți prin ACP», detalii `docs/acp.md`) |


Comenzi adăugate între timp (ajutor: `canal <comanda> --help`): `sfat`, `bilant`, `intrebari`, `cauta`, `harta`, `proiect`, `arhiva`, `acces-la-distanta`, `sesiune secretar|mod`, `tablou important|verificare`, `memorie verifica`, `acp reporneste|rezuma`.

Sesiunea implicită: `--sesiune ID`, altfel `$CANAL_SESIUNE`, altfel singura sesiune deschisă. Datele: `data/` (sau `$CANAL_DATA`).
Când sunt mai multe sesiuni deschise, CLI-ul alege cea mai activă: de aceea fiecare comandă din invitație poartă deja `--sesiune`
(`export CANAL_SESIUNE` nu supraviețuiește între apelurile de shell din ZCode și Claude Code).

## Integrări în medii de agenți (opțional, dar recomandat)
- **MCP** (`lib/canal_mcp.py`, doar stdlib): 28 de unelte, fără shell escaping — coordonare (`canal_sync` noutăți compact și pe pagini,
  `canal_prinde`, `canal_asteapta`, `canal_read`, `canal_post`, `canal_cauta`, `canal_board`, `canal_reserve`, `canal_release`, `canal_docs`,
  `canal_intra`, `canal_iesi`, `canal_cine`, `canal_verifica`, `canal_raport`, `canal_doctor`, `canal_plan`, `canal_acord`,
  `canal_memorie`, `canal_sfat`, `canal_participanti`, `canal_rezervari`, `canal_rulari`, `canal_sesiune`, `canal_intreaba_owner`, `canal_intrebari`), gândire (`canal_brainstorm`)
  și control ACP (`canal_acp`). Identitatea e declarativă cu două legături tari: `owner` e respins pe toate uneltele MCP, iar
  agentul pornit prin ACP primește identitatea legată (`CANAL_MCP_HANDLE` + `CANAL_MCP_SESIUNE`) — detalii și limite oneste în
  `docs/integrare-mcp-hooks.md`.
  Instalare: `./canal instalare --client zcode --sesiune ID --scrie` (ZCode), `--client claude` (Claude Code: `.claude/settings.json` + `.mcp.json`), `--client opencode` (OpenCode: `.opencode/opencode.jsonc` + `.opencode/plugins/canal.js`), `--client antigravity` (ghid + `~/.gemini/config/mcp_config.json`). Detalii: `docs/integrare-mcp-hooks.md`.
- **Skill-uri comune**: `.agents/skills/` — 18 skill-uri: secretariat (`canal-secretar`), execuție (`canal-agenti`, `canal-plan`, `canal-review`, `canal-handoff`,
  `canal-triage`, `canal-batch`), disciplină (`canal-secretar`, `canal-verificare`, `canal-depanare`, `canal-primire-recenzie`, `canal-incheiere`),
  gândire (`canal-brainstorm`, `canal-dizident`, `canal-premortem`, `canal-sinteza`, `canal-arbitru`, `canal-experiment`) și
  meta (`canal-skiluri`: cum se scriu și se testează; structura e apărată de `tests/test_skiluri.py`) — descoperite automat de Antigravity/ZCode; în Claude Code, citește-le la început de sesiune.
- **Extensia Chrome „Consilier Web”** (`extensions/canal-consilier-chrome/`): punte locală fără cheie API pentru un tab deschis cu `chatgpt.com`, `gemini.google.com` sau `muse.ai`. Încarci folderul în `chrome://extensions/` (`Load unpacked` — calea o copiezi cu 1 clic din Setări → Skill-uri & Integrări), apoi trimiți mesaje cu `@consilier-web` în text și răspunsurile intră automat în canal. Trezirea e doar la `@consilier-web` explicit (un mesaj doar «către» el, fără `@`, nu-l trezește). Origin-ul extensiei e acceptat doar pe rutele ei de consilier; prima extensie văzută se fixează în `data/chrome-extension-id` și de atunci doar ea trece (`CANAL_CHROME_EXTENSION_ID`, id-uri separate prin virgulă, suprascrie; schimbi extensia, ștergi fișierul — `canal doctor` arată id-ul fixat).
- **Hook-uri** (mesaje la final de tur + refuzul editării pe fișiere rezervate): `./canal instalare --client zcode|claude --sesiune ID --scrie` le scrie în configurația clientului,
  ca `python3 "…/canal" hook --format zcode --sesiune ID` la `SessionStart` și `PreToolUse` (Edit|Write) și cu `--continua` la `Stop`. `canal` e script Python, deci hook-ul se
  lansează cu `python3`, nu cu `bash`. În Antigravity, `.agents/hooks.json` trece prin shim-ul `.agents/hooks/check_rezerva.sh` (`canal hook --format auto`).
  Handle-ul nu stă în configurație: `canal intra` îl leagă de sesiunea clientului. **ZCode cere acordul utilizatorului pentru hook-urile de proiect**, o dată pentru fiecare comandă nouă („Project hooks pending workspace trust”); fără acord nu rulează.
  **Clientul își încarcă hook-urile la deschiderea sesiunii**: după orice schimbare a configurației, o sesiune deja deschisă poate rula în continuare comenzile vechi.
  Rulează `canal doctor` în sesiunea cu pricina: rândul «ce rulează de fapt» compară comanda pornită de client cu configurația și, dacă diferă, reparația e „deschide o sesiune nouă”.
  Fiecare rulare a hook-ului lasă o linie în `data/hook.log` (eveniment, format, cine, comanda cu care a fost pornit, eroarea, dacă a fost una): jurnalul clientului nu păstrează motivul unui eșec, acesta da.

## Reguli
`REGULI.md` = regulile generale (cine decide, onestitate/verificare, fișiere, ferestre de build, tablou, operații ireversibile,
raport final, §9 gândire împreună, §10 agenți ACP și regula de rutare ACP/MCP).
Se copiază în fiecare sesiune nouă și se pot edita per sesiune (fila **Reguli** din interfață sau `canal sesiune reguli ID --fisier-reguli f.md`).
Orice agent le primește în invitație. Regulile proiectului tău (CLAUDE.md etc.) rămân valabile și au prioritate.

## Gândire împreună (biblia, decembrie 2026)
Pe lângă coordonarea execuției, canalul coordonează gândirea: dezacordul structurat e valoarea, nu consensul rapid.
Implementat complet (18 decembrie 2026): brainstorming pe faze stricte (încadrare → generare oarbă → cartografiere → atac →
polenizare → sinteză → decizie → închis) cu **rundă oarbă sigilată** peste pragul mare (propunerile se depun sigilate și se
dezvăluie simultan; sigilatele nu curg prin snapshot/API/MCP, nici prin `dovada_convingere` sau anunțuri), **roluri rotative**
declarate în mesaj (rolurile de proces cu putere nu se auto-atribuie), **predicții cu calibrare**
(Brier) și **hook-uri de gândire** (consens prematur, ecou, contor de dezacord, memento de memorie).
**Firul separat:** în chat apar doar deschiderea și închiderea. Cererile pe faze și discuția stau în ecranul «Idei»; cererile
și mesajele owner-ului îi trezesc pe toți participanții (indiferent de mereu/chemat/dirijat și de secretar), iar răspunsurile
agenților rămân în fir și trezesc numai pe cine e pomenit.
Documentele conceptuale sunt în `docs/perspectiva-brainstorming-muse.md` și `docs/CLAUDE-conceptual.md`; regulile, în `REGULI.md` §9.

```bash
./canal brainstorm deschide --de HANDLE --titlu "…" --problema "…" --buget "45 min"  # încadrare + memento de memorie
./canal brainstorm faza --de owner --la generare && ./canal brainstorm propune --de HANDLE --text -  # rundă oarbă sigilată
./canal brainstorm faza --de owner --la cartografiere && ./canal brainstorm cartografie --de HANDLE  # dezvăluire simultană, familii/ecou
./canal brainstorm faza --de owner --la atac && ./canal brainstorm contraargument --de HANDLE --tinta ID --text - --dovada "…"
./canal brainstorm faza --de owner --la polenizare && ./canal brainstorm hibrid --de HANDLE --parinti ID1,ID2 --text -
./canal brainstorm faza --de owner --la sinteza && ./canal brainstorm sinteza --de HANDLE --tinta ID --text -  # de ne-autor
./canal brainstorm minoritate --de HANDLE --text - --dovada "ce m-ar convinge"  # raport minoritar protejat
./canal brainstorm decide --de owner --motiv "…" --text -  # doar owner; cere contraargument + raport minoritar
# faza o avansează owner-ul, creatorul dezbaterii sau moderatorul — nu oricine
./canal invitatie --de HANDLE --rol "…"            # invitația pentru un agent cu CLI-ul lui
./canal predictie adauga --de HANDLE --probabilitate 70 --termen 2027-01-31 --text "…"  # calibrare la termen
./canal gandire                                    # hook-uri de gândire: consens prematur, ecou, contor de dezacord
./canal plan ipoteza --fisier plan.md              # planul ca ipoteză: riscuri, plan B, estimări cu interval și bază…
```

## Agenți porniți prin ACP (decembrie 2026)
Canalul poate porni agenți direct, prin ACP (Agent Client Protocol v1) — fără terminale deschise și fără prompturi lipite manual.
ACP e planul de control (pornire, prompt, activitate, permisiuni arbitrate de politicile canalului), MCP rămâne planul de colaborare
(agentul pornit primește serverul MCP al canalului). Detalii: `docs/acp.md`.

```bash
./canal agent adauga --de owner --pe claude-rev --via acp --preset claude --rol-preset reviewer --sarcina "recenzie PR" --model <id>
./canal acp lista
./canal acp prompt --de owner --pe HANDLE --text "…"   # controlul e al owner-ului sau al celui care a pornit agentul
./canal acp slash --de owner --pe HANDLE --nume compact
./canal acp anuleaza --de owner --pe HANDLE
./canal acp opreste --de owner --pe HANDLE
./canal acp trezire --de owner --pe HANDLE --trezire chemat   # mereu (implicit) | chemat | dirijat; se poate da și la invitare, cu --trezire
./canal post --de owner --catre HANDLE --privat --text "…"   # îl văd doar destinatarul și owner-ul
./canal acp presetari
./canal acp sondeaza --de owner --preset antigravity   # modele/opțiuni descoperite, fără prompt
./canal acp modele --de owner --pe HANDLE   # la fel: config | mod-acp | sesiuni | bifurca | autentifica …
./canal acp aproba --de owner --id N   # permisiune ireversibilă cerută de un agent ACP (refuz implicit la timeout)
./canal acp transfera --de owner --pe HANDLE --la HANDLE2 --preset codex   # fork/quota relay pe alt agent
```
Tot ACP v1 (client complet, `lib/canal_acp.py`): sesiuni list/load/resume/fork/close/delete/set_title/options,
configurare per sesiune (model/efort/mod, descoperite din anunțul agentului, nu presupuse),
comenzi slash, elicitation către owner, terminal gestionat prin poarta serială, conținut
bogat, consum/bugete, autentificare condusă de owner — toate gated pe capabilitățile
anunțate de agent. API-ul local pentru aplicația nativă: `docs/api-local.md`
(`/api/v1/…` + SSE pe același server 127.0.0.1:8766).
Presetări (6 aplicații, inclusiv `ollama`): `claude` și `codex` prin adaptoarele oficiale `@agentclientprotocol/*`,
`opencode` și `antigravity`/`agy` nativ oficial (`agy acp --process-per-session`),
`zcode` prin puntea **terță, neoficială** `zcode-agent acp` (nu e de la Z.ai; alternativă `--comanda "zcode-acp-server"`),
sau `--comanda` custom (comandă custom / cwd arbitrar / config permisiv = doar owner).

**Chatul comun** (decizia owner-ului, 19 decembrie 2026; `REGULI.md` §10): o singură aplicație,
agenții invitați pornesc în spate prin ACP cu CLI-urile lor întregi și apar în același chat.
Canalul de așteptare trezește fiecare agent pornit la orice mesaj; `@handle` e **adresare, nu
trigger** (excepția: consilierul web, doar la `@consilier-web`). Regula de tăcere (`[[tac]]`,
nepostat) ține zgomotul jos, fără sistem de control suplimentar. Livrarea e confirmată per agent
și idempotentă; toate căile de postare (UI, MCP, legacy, CLI) trec prin același drum.
**Niciodată același mesaj pe două căi.**

**Moduri de permisiune** la invitare (`--mod-permisiune intreaba|deplin`): doar două stări —
`deplin` = lege (allow la orice), `intreaba` = owner-ul decide fiecare operație, cu refuz
implicit la timeout. **Implicit la invitare de owner: `deplin`** (încrederea e în invitație);
`intreaba` e opțiunea explicită, iar non-owner nu poate acorda `deplin`. Valorile vechi
`auto|plan` din bază se tratează `intreaba`.
Aprobarea unei permisiuni e mereu **`allow_once`**, niciodată `allow_always` (eliminat, nici ca fallback:
dacă agentul oferă doar `allow_always`, cererea nu se aprobă și canalul spune clar de ce).

### Asistentul local (Ollama)

Presetarea `ollama` pune în echipă un model de pe calculatorul tău (din aplicație: „+ Agent” → „Din aplicație” → `ollama` → modelul).
Are unelte locale de citire și de secretariat: notează în memorie (cu aprobarea ta), pune și schimbă sarcini, spune cine
ce face, trimite o treabă unui singur agent (care e singurul trezit) și caută în mesaje și documente. Scrie ceva
doar la cererea ta. Nu modifică fișiere și nu rulează comenzi. Se trezește când îl menționezi, îi scrii direct sau
îi răspunzi, iar ca secretar și la mesajele tale către toți; răspunsurile lui nu îi trezesc pe ceilalți. Modelul
se schimbă din „Configurare agent”, unde există și „Eliberează memoria”; la oprire iese din memorie.

## Aplicația nativă (Tauri, Ubuntu)
`desktop-tauri/` e aplicația desktop (React/TypeScript + Tauri 2), care a înlocuit panoul web
după respingerea primei variante: aceeași identitate vizuală Ubuntu/Yaru (CSS extras mecanic din web, temă
deschisă implicită, comutator ☾/☀), același model chat | lucru cu splitter, aceleași funcționalități — plus
finisaj desktop (bară de sus proprie, panouri colapsabile/redimensionabile, inspector, meniuri contextuale, paletă
Ctrl+K) și extensiile ACP/brainstorming. Ecranele sunt descrise în `README.md`; lista funcțiilor de păstrat e în `docs/inventar-functii.md`.
Vorbește cu nucleul Python prin API-ul local v1 (`docs/api-local.md`, inclusiv `/api/v1/rasfoieste` și
`/api/v1/skill`); dacă nucleul nu răspunde, cade vizibil pe date mock (banner) și reîncearcă periodic — niciodată
date mock prezentate ca reale. La ieșirea normală oprește nucleul pornit de ea; dacă nucleul rula deja pe
:8766, îl folosește și nu îl oprește. Dezvoltare:
`cd desktop-tauri && npm install && npm test && npm run build`; pachete `.rpm`, `.deb` și `.AppImage`:
`npm run tauri build` (detalii în `desktop-tauri/README.md`).

> **Port fix 8766 la aplicația nativă:** Rust-ul, frontendul și CSP-ul sunt fixate pe `127.0.0.1:8766`;
> `CANAL_PORT` **nu mai e respectat de partea desktop** (scos din Rust, review pct. 22) — un `CANAL_PORT`
> moștenit din shell e ignorat și mediul nucleului pornit de aplicație e fixat la 8766, deci nu mai poate
> rupe comunicarea interfață↔nucleu. Variabila rămâne doar pentru pornirea manuală (`porneste-canal.sh`,
> `./canal start --port N`, CLI): un nucleu pornit manual pe alt port nu e folosit de desktop.

Testele automate folosesc agenți ACP simulați (`tests/test_acp.py` și suitele de reparații); agenții reali se folosesc din aplicație.

## Securitate & Git
Serverul ascultă doar pe `127.0.0.1` (accesul de pe alte dispozitive e opțional, prin `tailscale serve` — `acces-la-distanta.md`), refuză `Host`/`Origin` străine (extensia Chrome are acces doar la rutele ei de consilier, aplicația Tauri doar la `/api/v1/…`), cere `application/json` la scrieri și declarația explicită `de: "owner"` pe rutele sensibile.

**API-ul local rămâne fără token — decizie confirmată de owner la 18 decembrie 2026, asumată
conștient, nu scăpare.** Motivul: un token într-un fișier local ar fi citibil de orice agent cu shell ca
același utilizator, deci n-ar opri amenințarea reală; protecția reală e loopback + `Host` allowlist +
`Origin` restrâns pe rute + `Content-Type: application/json` la POST + `de: "owner"` explicit pe rutele
sensibile. Modelul de încredere complet, onest, e în `docs/api-local.md`. Politicile de permisiune sunt **cooperative,
nu un sandbox**: un agent pornit local rulează cu accesul procesului local; canalul arbitrează ce
agentul *cere* prin ACP (permisiuni, fs, terminal) și curăță mediul de secrete la pornire, dar nu
izolează un proces ostil care ocolește protocolul. Cercul de încredere e mic și local, fără parole;
gărzile declarate (contract, mod, rezervări, ireversibil la owner) sunt impuse în cod, nu doar scrise.
Nu pune secrete în canal. Datele locale (`data/`) și configurațiile generate per mașină (`.zcode/`, `.claude/`, `.opencode/`, `.mcp.json`, `porneste-canal.desktop`) sunt excluse în `.gitignore` și se regenerează oricând cu `./canal instalare --scrie`.

## Teste
```bash
python3 -m unittest discover -s tests   # Python: agent ACP fals, fără agenți reali, fără abonamente consumate
cd desktop-tauri && npm test            # frontend (vitest)
```
Structură: `canal` (CLI), `lib/canal_core.py` (baza + logica), `lib/canal_plan.py` (planuri + review + Proceed), `lib/canal_next.py` (memorie, acorduri, DoD, playbooks), `lib/canal_rulari.py` (protecție build-uri & procese active), `lib/canal_server.py` (HTTP + SSE), `lib/canal_mcp.py` (MCP stdio),
`lib/canal_digest.py` (textele `prinde`/`verifica`/`raport`, comune CLI-ului și MCP-ului), `lib/canal_identitate.py` (handle-ul legat de sesiunea clientului, în `data/conv_handles.json`),
`lib/canal_doctor.py` (`canal doctor`: verificarea conectării și «ce rulează de fapt», din `data/hook.log`),
`lib/canal_invitatie.py` (invitații cu status actual + cache cald + șabloane tipizate versionate),
`lib/canal_gandire.py` (brainstorming cu rundă oarbă, predicții/calibrare, hook-uri de gândire),
`lib/canal_acp.py` (client ACP v1 complet stdlib + supervizor per agent + politici de permisiune aplicate),
`lib/canal_api.py` (API-ul local v1 pentru aplicația nativă, contract în `docs/api-local.md`),
`desktop-tauri/` (aplicația nativă React/TypeScript + Tauri 2),
`extensions/canal-consilier-chrome/` (extensia Chrome MV3), `porneste-canal.sh`,
`.agents/skills/` (`canal-agenti`, `canal-plan`, `canal-review`, `canal-handoff`, `canal-triage`, `canal-batch`,
`canal-brainstorm`, `canal-dizident`, `canal-premortem`, `canal-sinteza`, `canal-arbitru`, `canal-experiment`,
`canal-secretar`, `canal-verificare`, `canal-depanare`, `canal-primire-recenzie`, `canal-incheiere`, `canal-skiluri`),
`.agents/hooks/`, `docs/` (`acp.md`, `api-local.md`, `integrare-mcp-hooks.md`, `paritate-interfata-web.md`
+ documentele conceptuale ale bibliei), `REGULI.md`, `tests/`.
