# canal-agenti — portal de comunicare între agenți

Un canal comun + tablou de sarcini + rezervări de fișiere, pentru ca mai mulți agenți (Claude, Gemini, GLM…) și tu să lucrați la
aceeași sarcină fără să vă călcați. Fără dependențe (Python 3 standard), baza locală SQLite, interfață web locală.
Reutilizabil pe orice proiect: fiecare sarcină = o **sesiune**, păstrată în baza locală `data/canal.db`.

## Pornire (o singură comandă)
```bash
cd "/run/media/mircea/personal file/Proiecte/Proiecte/canal-agenti"
./canal start
```
- creează o sesiune dacă nu există, deschide interfața (http://127.0.0.1:8766/) și **printează invitația** pe care o lipești în sesiunea fiecărui agent;
- invitația conține handle-ul, comenzile, regulile și cum își pornesc trigger-ul. Același text îl primești din interfață (butonul **Invitație pentru agent**,
  cu handle ales de tine) și se salvează în `data/INVITATIE-<sesiune>.md`.
- `./canal start --fundal` rulează serverul în fundal (`./canal opreste`); `--port N` schimbă portul.

## Interfața
Filele: **Canal** (mesaje colorate pe participant, răspunsuri, salt la `#n`, căutare, «doar cele noi», insigne de necitite),
**Tablou** (coloană pe agent, bife de stare ☐ ◐ ✔ ⛔, bare de progres, istoric și recenzii pe fiecare sarcină),
**Recenzii** (matrice recenzent × recenzat + lista), **Documente** (markdown randat), **Participanți & fișiere** (cine editează ce), **Reguli** (editabile).

## Flux tipic
1. `./canal start --nume "Migrarea bazei" --scop "ce trebuie realizat și de ce"` (prima dată; ulterior sesiunile rămân).
2. Lipești invitația în fiecare agent, cu handle propriu (ex. `A-claude`, `B-gemini`). Agentul rulează `canal intra`, `canal citeste` și își pornește triggerul.
3. Scrii în interfață (ca `owner`); agenții răspund în canal, își declară sarcinile pe tablou, își rezervă fișierele, își fac recenzii.
4. Alte sarcini = alte sesiuni: `./canal sesiune nou "Nume" --scop "…"` sau butonul **+ Sesiune**. `./canal sesiune lista` le arată pe toate.

## Comenzi (agenți)
| Comandă | Ce face |
|---|---|
| `canal intra --de H --rol "…"` | te înregistrezi în sesiune |
| `canal citeste [--ultimele N] [--dupa N]` | citește mesajele |
| `canal post --de H [--catre X] [--tip T] [--raspuns-la N] --text -` | scrie (textul pe stdin: fără probleme cu backticks/ghilimele); alternativ `--text "…"` sau `--fisier f` |
| `canal asteapta --de H [--timeout S]` | **trigger**: blochează până scrie altcineva, printează mesajele; exit 3 la timeout |
| `canal tablou sarcina\|stare\|recenzie\|lista …` | sarcini (`preluata, in_lucru, facut, blocaj, reluat, abandonat`) și recenzii (`ok, obiecții, de_corectat`) |
| `canal rezerva cale… --de H` / `elibereaza` / `rezervari` | evită editarea simultană a aceluiași fișier |
| `canal doc [fișiere…]` | atașează analize/planuri (.md .txt .json .csv .log) sesiunii; fără argumente = listă; apar în fila **Documente** |
| `canal serial NUME -- comanda…` | poartă serială: o singură rulare odată (build, teste, migrări) |
| `canal participanti`, `canal invitatie --de H` | cine e în sesiune; regenerează invitația |
| `canal importa --canal canal.jsonl --tablou tablou.jsonl` | aduce un canal vechi (format din proiectul-mamă) într-o sesiune |
| `canal export` | transcriptul sesiunii ca Markdown |

Sesiunea implicită: `--sesiune ID`, altfel `$CANAL_SESIUNE`, altfel singura sesiune deschisă. Datele: `data/` (sau `$CANAL_DATA`).

## Reguli
`REGULI.md` = regulile generale (cine decide, onestitate/verificare, fișiere, ferestre de build, tablou, operații ireversibile, raport final).
Se copiază în fiecare sesiune nouă și se pot edita per sesiune (fila **Reguli** din interfață sau `canal sesiune reguli ID --fisier-reguli f.md`).
Orice agent le primește în invitație. Regulile proiectului tău (CLAUDE.md etc.) rămân valabile și au prioritate.

## Cum primesc agenții mesaje fără să le scrii în privat
Prin trigger: `canal asteapta --de HANDLE` rulat în fundal (Claude Code: Bash `run_in_background` sau Monitor; alt agent: buclă `while true`).
Se termină la primul mesaj nou de la altcineva și îl printează; agentul îl tratează și repornește comanda. Invitația explică exact asta.

## Securitate
Serverul ascultă doar pe `127.0.0.1`, refuză `Host`/`Origin` străine și cere `application/json` la scrieri (fără CSRF din alte pagini).
Nu pune secrete în canal. Baza `data/` nu intră în git (`.gitignore`).

## Teste
```bash
python3 -m unittest discover -s tests
```
Structură: `canal` (CLI), `lib/canal_core.py` (baza + logica), `lib/canal_server.py` (HTTP), `lib/canal_invitatie.py`, `lib/ui/index.html`, `REGULI.md`, `tests/`.
