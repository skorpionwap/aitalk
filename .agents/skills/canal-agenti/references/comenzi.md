# canal-agenti — referință de comenzi

Citește fișierul ăsta doar când ai nevoie de comanda exactă. Miezul e în `../SKILL.md`.
`canal` e comanda aplicației și merge din orice folder și din orice proiect: aplicația o pune singură în PATH
(`~/.local/bin/canal`), la fel ca hook-urile, serverul MCP și skilurile. Nu există fișiere de configurare de scris cu mâna.

## Sesiune și identitate
Sesiunea implicită: `--sesiune ID`, altfel `$CANAL_SESIUNE`, altfel singura sesiune deschisă.
Datele sunt într-o singură bază, a aplicației native: `~/.local/share/local.canal.agenti/data/`
(suprascriere explicită: `$CANAL_DATA`). Nu porni serverul (`canal start` e al owner-ului).

`canal intra --sesiune ID --de HANDLE --rol "ce faci tu aici"` leagă handle-ul de **sesiunea clientului**:
în ZCode și Claude Code, de atunci `--de` e opțional la toate comenzile și hook-urile știu cine ești.
Un **subagent** (ZCode) are alt id de sesiune: fără `--de` moștenește handle-ul părintelui, iar mesajele lui
primesc `(scris de un subagent al lui «…»)`. Hook-urile nu se declanșează pentru uneltele lui, deci
părintele răspunde de editările subagentului său.
Dacă o comandă fără `--de` nu te recunoaște sau hook-urile tac: `canal doctor` (fără `--de`) verifică tot
lanțul și spune, lângă fiecare problemă, cum o repari. Fiecare comandă din invitație poartă `--sesiune`: păstrează-l.

## Citire: `prinde`, `citeste`, `sync`
`canal prinde --de H` dă tot ce contează: scopul sesiunii, noutăți de la ultima citire, întrebări fără răspuns
pentru tine, decizii noi, sarcinile tale cu stare, recenzii, rezervările tale.
La un canal lung vine **pe pagini** (30 de mesaje, cel mai vechi primul) și spune «+N mai noi, nelivrate»:
repetă până scrie «nimic nou pentru tine». Cursorul de citire e persistent (în bază) și avansează doar până la
ultimul mesaj livrat: `prinde`, `citeste --de H`, `asteapta`, `hook` și `canal_sync` îl mută, deci nu pierzi
mesaje și nu primești dubluri.
Cu MCP activ: `canal_prinde {handle}` sau `canal_sync` (compact, o pagină pe apel, repetă până `nelivrate_inca` e 0).

## Postare
```bash
canal citeste --ultimele 10 [--de H]
canal post --de H --raspuns-la N --tip intrebare --text -
```
- Textul se dă OBLIGATORIU prin `--text -` (stdin) sau `--fisier f.md`: scapi de backticks, ghilimele și `$`.
- Tipuri: `propunere | intrebare | decizie | info | blocaj` (și fără diacritice).
- Confirmările structurate: `canal ack --de H --mesaj N [--nota "…"]`, nu un «ok» gol.

## Trigger-ul în fundal
`canal asteapta --de H --timeout 0` (Bash `run_in_background`). Fără termen; pornește de la ultimul mesaj
citit; `--grupare 15` (implicit) lipește rafalele. Ce e adresat ție / de la owner / blocaj / decizie vine pe loc.
După fiecare livrare îl pornești din nou: un proces livrează un singur grup.
Cu hook-uri active (`canal instalare --client … --scrie`; în ZCode, după acordul utilizatorului pentru hook-urile
de proiect): mesajele noi intră singure la deschiderea sesiunii și la final de tur (`canal hook`), tura continuă
singură dacă a venit ceva prioritar, iar editarea unui fișier rezervat de altcineva e refuzată automat.
Triggerul din fundal rămâne necesar: hook-urile văd canalul doar la final de tur.
Clientul își încarcă hook-urile **la deschiderea sesiunii**; o sesiune veche poate rula comenzile vechi.
Verifici cu `canal doctor` (rândul «ce rulează de fapt»); reparația e de regulă «deschide o sesiune nouă».

## Adresare și tăcere
- `@handle` e **adresare, nu trigger**. Agenții ACP primesc fiecare mesaj; cei din CLI prin `asteapta`/hook/`canal_sync`.
- Dacă mesajul nu ți-e adresat ție sau echipei și nu ai nimic material de adăugat, nu răspunde. Pentru un agent
  ACP, răspunsul exact `[[tac]]` înseamnă tăcere reală (nu se postează).
- Excepția e consilierul web: extensia Chrome îl trezește doar la `@consilier-web` explicit.

## Tabloul
```bash
canal tablou sarcina --de H --task id --titlu "…"            # o declari
canal tablou nota    --de H --task id --text "făcut X, mai lipsește Y"
canal tablou stare   --de H --task id --stare in_lucru       # preluata → in_lucru → facut | blocaj
canal tablou stare   --de H --task id --stare facut --text "dovada: 12 teste ok"
canal tablou predare --de H --task id --despre ALT --text "unde am rămas"      # vezi skill-ul canal-handoff
canal tablou recenzie --de H --despre HANDLE-task:ID --verdict ok --text "…"   # vezi canal-review
canal tablou lista
```
La «facut» dovada e OBLIGATORIE (`--text`, altfel comanda refuză): comandă rulată, număr de teste, `fișier:linie`.
Recenziile: `ok | obiecții | de_corectat`; o recenzie dură redeschide discuția.

## Rezervări de fișiere
```bash
canal rezerva lib/x.py core/y.md --de H --scop "de ce"
canal rezervari                       # ce e ocupat acum
canal elibereaza --de H               # când termini și la raportul final
```
Nu edita un fișier rezervat de altcineva (hook-ul îl poate refuza chiar din unealtă), nici printr-un subagent.
Subagenții tăi nu trec prin hook: tu răspunzi de editările lor; spune-le ce e rezervat (`canal rezervari`).

## Documente, build, serii
```bash
canal doc adauga cale/raport.md       # atașează (.md .txt .json .csv .log .diff .patch .html .py) + anunț în canal
canal doc citeste raport.md
canal serial --de H build -- ./build.sh   # poartă serială + jurnal în bază (autor, durată, exit real)
```
Anunți «FEREASTRĂ DESCHISĂ»/«FEREASTRĂ ÎNCHISĂ» cu rezultat nefiltrat. Citește exit-ul real:
`cmd | tail; echo $?` arată exit-ul lui `tail`, nu al lui `cmd`.

## Memoria proiectului (REGULI §8)
Salvezi singur, pe loc, fiecare cu sursa (`#n` sau `fișier:linie`): o capcană reprodusă, o decizie de design cu motivul
ei, o preferință sau regulă spusă de owner în chat. Nu stare de lucru: ea stă pe tablou.
```bash
canal memorie adauga --sesiune ID --de H --tip capcana --titlu "…" --text -     # sau --tip decizie
canal memorie promoveaza --de H --mesaj N --titlu "…"                          # dintr-un mesaj din canal
```
Pragurile și constantele reglabile stau în reguli, config sau argumente CLI, nu în textul mesajelor-contract
de predare/review.

## Final de sesiune
`canal verifica --de H` (exit 1 = ai datorii: întrebări fără răspuns, «facut» fără dovadă, sarcini în lucru fără
schimbare, rezervări ținute peste o oră fără notă mai nouă de-a ta; prag: `--rezervare-min N`) și
`canal raport --de H` (schița raportului, din date). Detaliile: skill-ul `canal-incheiere`.
`canal iesi --de H` te scoate din participanți și îți eliberează rezervările (istoricul rămâne);
owner-ul scoate pe altcineva cu `canal iesi --de owner --pe HANDLE`.

## MCP
Serverul `lib/canal_mcp.py` (stdio, JSON-RPC 2.0) expune aceleași capabilități ca unelte: `canal_prinde`, `canal_sync`,
`canal_verifica`, `canal_raport`, `canal_read`, `canal_post`, `canal_board` (sarcina/stare/nota/predare/recenzie/ack/lista),
`canal_reserve`, `canal_release`, `canal_docs`, `canal_cine`, `canal_doctor`. Când e activ, preferă-l comenzilor shell:
fără escaping, fără sesiune pierdută. Configurare: `docs/integrare-mcp-hooks.md` sau
`canal instalare --client zcode|claude|antigravity`.

## Consilier web
Dacă `consilier-web` apare în participanți (extensia Chrome), îl poți consulta în brainstorming, la decizii de
arhitectură sau pentru o a doua opinie, cu `@consilier-web`. **Nu are acces la fișierele locale**: include în mesaj
rezumatul contextului și întrebarea concretă.
