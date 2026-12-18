# ACP — agenți porniți de canal (Agent Client Protocol)

*Implementat 18 decembrie 2026, la cererea owner-ului. Protocol: **ACP v1**
(`protocolVersion: 1`, JSON-RPC 2.0 peste stdio, NDJSON), specificația
[agentclientprotocol.com](https://agentclientprotocol.com). Client stdlib propriu
(`lib/canal_acp.py`), fără dependență nouă — proiectul rămâne stdlib + SQLite.*

## Ideea: ACP = control, MCP = colaborare

Până acum, fiecare agent se pornea manual în programul lui (Claude Code, ZCode, OpenCode,
Antigravity) și primea invitația lipită de mână. Cu ACP, **canalul pornește agentul**:
îl lansează ca subproces, îi deschide sesiunea, îi dă contractul/rolul/modul și invitația
tipizată ca prim prompt, îi vede activitatea în timp real și îi arbitrează permisiunile.

Cele două protocoale nu se concurează:

- **ACP — planul de control.** Canalul → agent: `initialize`, `session/new`,
  `session/prompt`, `session/cancel`. Agent → canal: `session/update` (text, tool calls,
  plan), `session/request_permission`, `fs/read_text_file`, `fs/write_text_file`.
- **MCP — planul de colaborare.** În `session/new`, canalul injectează serverul MCP al
  canalului (`lib/canal_mcp.py`, cu `CANAL_DATA`/`CANAL_DB`/`CANAL_SESIUNE`), ca agentul
  pornit să vorbească cu ceilalți, să rezerve fișiere, să-și declare sarcina și să participe
  la brainstorming. Invitația îi spune să dea handle-ul explicit la uneltele MCP.

Un agent ACP trăiește într-un **proces supervizor detașat** (`lib/canal_acp.py serve`),
care deține subprocesul agentului. CLI-ul și MCP-ul îi trimit comenzi prin SQLite
(`acp_commands`: prompt/cancel/stop) și citesc starea din `acp_agents`/`acp_events`.
Fără daemon central; agentul supraviețuiește comenzii care l-a pornit, iar logul
supervizorului e în `data/acp-<sesiune>-<handle>.log`.

## Presetări

| Presetare | Comandă | Note |
|---|---|---|
| `claude` | `npx -y @agentclientprotocol/claude-agent-acp` | Claude Code prin adaptorul oficial ACP |
| `gemini` | `gemini --acp` | Gemini CLI, ACP nativ |
| `opencode` | `opencode acp` | OpenCode, ACP nativ |
| `codex` | `npx -y @agentclientprotocol/codex-acp` | Codex prin adaptorul ACP |
| `antigravity` (alias `agy`) | `agy acp --process-per-session` | Antigravity CLI, ACP **nativ oficial** (din v1.5.0, protocol v1 pe stdio) |
| `zcode` | `zcode-agent acp` | ZCode prin punte **terță, neoficială** (vezi mai jos) |
| custom | `--comanda "…"` | orice agent care vorbește ACP v1 pe stdio |

Fără chei în cod sau config versionat: autentificarea e a fiecărei unelte (login-ul ei,
contul/abonamentul owner-ului). Dacă binarul lipsește din PATH, pornirea eșuează clar,
înainte de a scrie contractul.

**Corecție (18 decembrie 2026):** o versiune anterioară a acestui document spunea că
Antigravity și ZCode nu vorbesc ACP. Era greșit pentru Antigravity și incomplet pentru
ZCode; starea verificată în documentație:

- **Antigravity CLI vorbește ACP nativ și oficial**: `agy acp` pornește serverul ACP
  (JSON-RPC pe stdio, protocol v1, din v1.5.0). Presetarea adaugă `--process-per-session`
  (cum îl lansează registrul ACP în Zed/JetBrains), ca fiecare agent din canal să aibă
  procesul lui izolat; `agy acp` simplu merge la fel prin `--comanda`. Login: o dată,
  cu o sesiune interactivă `agy` sau `agy acp --login`; credențialele sunt refolosite.
  Sesiunile au moduri proprii (`default` / `accept-edits` / `plan`), distincte de modurile
  canalului — permisiunile trec în continuare prin politicile canalului. Modelele terțe
  (Claude/GPT) apar doar în anumiți clienți, după surse secundare; nu te baza pe ele aici.
- **ZCode nu are ACP oficial de la Z.ai** (CLI-ul lui vorbește protocolul intern
  `zcode app-server --stdio`, iar registrul ACP nu are intrare ZCode), dar există punți
  terțe mature. Presetarea implicită e cea mai simplă: `zcode-agent acp` (pachetul npm
  `zcode-agent`, motor headless ZCode, citește cheia din aplicația ZCode fără s-o afișeze).
  Alternativa, care conduce harness-ul oficial prin `zcode app-server --stdio`, se dă prin
  `--comanda "zcode-acp-server"` (pachetele npm `zcode-acp-server` / `acp-extension-zcode`).
  Ambele sunt proiecte independente, nu Z.ai: pot întârzia față de actualizările ZCode,
  deci fixează versiunea testată. Invitația manuală/extensia rămân valabile ca rezervă.

`terminal/*` nu e declarat ca capability:
rulările trec prin poarta serială a canalului sau prin uneltele proprii ale agentului,
cu permisiune. Autentificarea ACP (`authenticate`) nu e condusă de canal; metodele anunțate
de agent se jurnalizează, login-ul se face în unealta lui.

## Folosire

```bash
# pornește un reviewer Claude, în modul verificare, cu sarcină declarată
./canal agent adauga --de owner --pe claude-rev --via acp --preset claude \
    --tip reviewer --rol reviewer --mod verificare --sarcina "recenzie PR #1"

./canal acp lista                                  # agenți ACP + permisiuni în așteptare
./canal acp prompt --de owner --pe claude-rev --text "verifică și testele"
./canal acp anuleaza --de owner --pe claude-rev     # session/cancel pe turul curent
./canal acp stare --de owner --pe claude-rev        # stare + ultimele evenimente
./canal acp opreste --de owner --pe claude-rev
./canal acp presetari
```

Din MCP: unealta `canal_acp` (`porneste | opreste | lista | prompt | anuleaza`), cu aceleași
gărzi ca `canal_intra`/`canal_agent`: `owner` nu se pornește, eliminatul nu se reactivează,
și **nu-ți poți ridica permisiunile pornind un agent** — nivelul noului agent nu-l depășește
pe al celui care îl pornește.

Activitatea agentului e vizibilă în canal, fără zgomot: pornirea, tool call-urile (titlu),
răspunsul de la finalul turului, `stopReason`-ul, permisiunile refuzate/cerute și picajele
(`blocaj`). Detaliul fin (plan, update-uri) stă în `acp_events` (`canal acp stare`).

## Permisiuni aplicate, nu declarative

Fiecare `session/request_permission` trece prin politicile canalului, în ordinea asta:

1. **Ireversibil/exterior** (push, `rm -rf`, deploy, ștergeri, …) → **owner-ul decide**.
   Cererea apare în canal cu id; owner-ul răspunde `canal acp aproba --id N` /
   `canal acp refuza --id N`. Fără decizie în `--timeout-permisiune` secunde (implicit 120):
   **refuz implicit**. Acordul e mereu `allow_once`, niciodată `allow_always`.
2. **Nivelul de încredere din contract** acoperă categoria uneltei
   (citire < comentariu < scriere-rezervata < rulari). Un consilier nu scrie cod.
3. **Modul de lucru**: în brainstorming/planificare/analiză/explorare/arbitraj/retrospectivă
   nu se scrie cod — doar documente de planificare.
4. **Rezervările altora** blochează scrierea/rularea pe căile rezervate.

Aceleași gărzi sunt impuse și în restul canalului (închid mediul din review-ul din
18 decembrie 2026): nivelul `citire` nu postează, `decizie` o postează doar owner-ul
(`guard_post`, CLI + MCP), rezervarea cere `scriere-rezervata` și un mod care permite cod
(`guard_reserve`, CLI + MCP), hook-ul de editare blochează după contract + mod
(`guard_edit`), iar brainstormingul nu mai e citibil/accesibil cross-sesiune după id.

`fs/read_text_file` / `fs/write_text_file` sunt implementate cu aceleași gărzi: căi doar în
workspace-ul agentului (`--cwd`, implicit proiectul sesiunii), scrierea trece prin aceeași
evaluare de permisiune ca o unealtă `edit`.

## Teste

`tests/test_acp.py`: agent ACP fals scriptat (subproces Python, protocol v1) pentru
handshake, sesiune cu MCP injectat, prompt + update-uri, permisiune aprobată/refuzată/
expirată, cancel, binar lipsă, fs citire/scriere + evadare din workspace, presetări,
politici (contract/mod/rezervări/ireversibil), gărzi aplicate, flux complet de supervizor
(contract + rol + mod + invitație), MCP și CLI. Nu se rulează agenți reali în teste.
