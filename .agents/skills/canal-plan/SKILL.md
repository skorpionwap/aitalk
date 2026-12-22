---
name: canal-plan
description: Folosește când ai o cerință sau o specificație pentru o sarcină cu mai mulți pași, înainte să atingi codul, când sesiunea e în faza `planificare`, sau când owner-ul a lăsat comentarii pe un plan.
---

# Skill: Planificare, Review pe secțiuni & Proceed (`canal-plan`)

Scrii planul pentru un agent care n-a văzut codul și n-a fost în conversație. El scrie bine în limbajul proiectului, odată
ce știe interfața exactă și testul exact; ce nu poate ști e ce ai **decis** tu: ce fișiere, ce nume și semnături, ce valori
din cerință, ce teste dovedesc fiecare pas. Planul conține exact aceste decizii, nimic altceva.
Toate planurile ajung în **`📄 Documente`**, pot fi comentate de `owner` pe secțiuni (`💬 Comentează`) și ajustate în versiuni.

## 1. Regula porții (`Proceed Gate`)
```
NICIUN COD DE PRODUCȚIE ÎNAINTE DE «🚀 Proceed» AL OWNER-ULUI
```
- Cât timp sesiunea are `fază = planificare`, editezi **doar** documente/planuri (`.md`, `.txt`).
- Modificarea fișierelor de cod începe **doar** după ce `owner` aprobă planul cu **`🚀 Proceed`** (decizie care trece automat
  sesiunea din `planificare` în `implementare`).
- Cerința e neclară sau incompletă? Mai întâi lămurești cu owner-ul (întrebare în canal, `--tip intrebare`), apoi planifici.
  Nu planifica pe o cerință pe care n-ai înțeles-o.

## 2. Șablonul standard de plan

Păstrează exact aceste 4 secțiuni `##`: interfața ancorează comentariile pe ele și extrage sarcinile `[ID]` pe `🗂 Tablou`.

```markdown
# Plan: <Titlu clar și scurt>

## 1. Obiectiv & Limite
- **Ce construim:** <1-3 fraze concrete>
- **Ce NU facem în acest lot:** <limite explicite>
- **Criteriu de acceptare:** <cum demonstrăm că e gata: comanda și rezultatul care contează>
- **Cerințe globale:** <valorile exacte din cerință care se aplică tuturor sarcinilor, copiate cuvânt cu cuvânt>

## 2. Împărțire pe piste & fișiere
- `@agent-1`: `cale/fisier1`, `cale/fisier2` — <responsabilitate unică>
- `@agent-2`: `cale/fisier3` — <responsabilitate unică>

## 3. Pași executabili & criterii de verificare
- [ ] **[ID-1]** <Titlu concis sarcină> (@agent-1)
  - Fișiere: `cale/test_x.py` (test), `cale/x.py` (cod)
  - Oferă: `functie(param: Tip) -> Tip` — ce vor folosi sarcinile următoare
  - Folosește: <ce primește de la sarcini anterioare, cu semnătura exactă>
  - Pas 1: scrie testul `test_nume_comportament` cu aserțiunile: `<cod sau valori exacte>`
  - Pas 2: rulează `<comanda>`; așteptat: pică cu `<mesaj>`
  - Pas 3: implementează `functie(...)` în `cale/x.py` (<o linie despre abordare, doar dacă semnătura și testul lasă o alegere>)
  - Pas 4: rulează `<comanda>`; așteptat: trece
  - Verificare: `<comanda finală și rezultatul care înseamnă gata>`
- [ ] **[ID-2]** ...

## 4. Riscuri & Decizii pentru owner
- **Decizie necesară:** <opțiuni clare, cu recomandarea ta și motivul într-o frază>
- **Riscuri:** <conflict fișiere, migrații, dependențe>
- **Ce poate încurca un utilizator real, neacoperit de sarcini:** <maxim 5 intrări: intrarea sau condiția, comportamentul
  așteptat; pentru fiecare ai deja un test într-o sarcină>
```

> **Atenție la analizator:** o linie care începe cu `- [ ] **[ID]**` e o sarcină `[ID]`. Pașii mărunți NU încep cu paranteze
> drepte (`- [ ] [x]` ar fi luat drept sarcină). Rămân sub sarcină, ca `- Pas N:`.
> **Sfat:** păstrează aceleași titluri `##` între versiuni (`v1`, `v2`…): ancorele comentariilor rămân pe secțiune și `🔍 Diff` arată
> exact ce ai modificat.

## 2b. Cum scrii pașii
- **Un pas = o acțiune cu rezultat verificabil:** «scrie testul», «rulează-l, trebuie să pice», «implementează», «rulează-l, trebuie
  să treacă». Test înaintea codului, acolo unde există comportament de testat.
- **Un pas e bun** când cititorul poate scrie exact un lucru rezonabil din el. Nu complet, ci neambiguu:
  - pas de test: numele și aserțiunile, ca cod, cu valorile exacte din cerință;
  - pas de cod: fișierul, semnătura (nume, parametri, tip întors) și valorile fixate de cerință; corpul îl scrie executantul,
    cu excepția unui algoritm pe care semnătura și testele nu-l determină;
  - pas de verificare: comanda și rezultatul care înseamnă trecut;
  - trimitere la altă sarcină: ce «Oferă» ea, nu repeți codul ei.
- **Dimensiunea sarcinii:** cea mai mică unitate care are propriul ciclu de test și merită propriul recenzent. Configurările,
  scheletul și documentația intră în sarcina care le cere. Împarți doar acolo unde un recenzent ar putea respinge una și aproba
  vecina. Fiecare sarcină se termină cu ceva testabil independent.
- **Fișierele:** înainte de sarcini, hotărăște ce fișier face ce. Fișiere mici, cu o responsabilitate, care se schimbă
  împreună, locuiesc împreună. În cod existent, urmezi tiparul existent.
- **Fără umpluturi.** Interzise: «TBD», «tratează cazurile limită», «adaugă validările potrivite», «scrie teste pentru cele de mai
  sus», «la fel ca la sarcina 3», un tip sau o funcție pe care nicio sarcină nu le definește. O linie care nu decide nimic e un gol.
- **Un plan mai lung decât codul pe care îl descrie a scris codul în loc de plan.** Înlocuiește corpurile cu semnături, teste și
  aserțiuni, și verifică că fiecare pas e încă neambiguu.

## 2c. Autorevizuire înainte de depunere
Rulezi singur lista asta, cu ochi proaspeți, în ordine:
1. **Acoperire:** fiecare cerință are o sarcină? Listează golurile și adaugă sarcini.
2. **Pașii:** fiecare pas lasă un singur lucru rezonabil de scris? Nu golurile (decid nimic), nu transcrierile (codul întreg).
3. **Consecvența numelor:** `curata()` în sarcina 3 și `curata_tot()` în sarcina 7 e un bug de plan.
4. **Cazuri care pot încurca:** secțiunea 4 e completată sau explicit goală după ce ai verificat? Fiecare intrare are test.
5. **Proporția:** planul e de câteva ori mai lung decât cerința? Atunci e transcriere. Taie.
Ce găsești, repari pe loc și mergi mai departe; nu depui un plan despre care știi că are goluri.

## 2d. Semne de alarmă
| Gândul tău | Realitatea |
|---|---|
| «E mic, încep direct și scriu planul după» | Planul de după e raționalizare. Sub prag scrii un plan scurt, nu niciunul. |
| «Detaliile le descoperim pe parcurs» | Decizia pe care n-o iei acum o ia executantul fără context. |
| «Pun cod complet în plan, să fie sigur» | Un plan-transcriere ascunde deciziile reale și se învechește. |
| «Owner-ul n-a răspuns, încep» | Fără `🚀 Proceed` nu începi, indiferent cât aștepți. |

## 3. Comenzi de flux

> Dacă `canal plan` nu e încă legat în CLI-ul principal, rulează prin `python3 lib/canal_plan.py …` (aceleași argumente).

### A. Depune prima versiune (`v1`) spre review
```bash
canal plan depune \
  --de HANDLE-TAU \
  --titlu "Plan implementare X" \
  --fisier cale/catre/plan.md
```
Ce face:
- Salvează documentul în `📄 Documente` (`plan-<slug>.md` sau `--doc nume.md`).
- Creează versiunea `v1` cu stare `in_revizie`.
- Setează sesiunea în `planificare` (dacă nu e deja) și anunță în canal ca propunere spre review.

### B. Citește comentariile de review de pe secțiuni
```bash
canal plan comentarii --doc nume-plan.md
```
Listează fiecare observație a `owner`-ului cu `[#ID]`, secțiunea (`## …`), starea (`deschis` / `rezolvat`) și textul.

### C. Ajustează planul, marchează rezolvările și depune `v2`
1. Editezi fișierul planului rezolvând observațiile.
2. Depui versiunea actualizată (păstrând exact același `--doc`):
   ```bash
   canal plan depune \
     --de HANDLE-TAU \
     --doc nume-plan.md \
     --fisier cale/catre/plan.md
   ```
3. Marchezi fiecare comentariu rezolvat (opțional cu notă explicativă):
   ```bash
   canal plan rezolva \
     --de HANDLE-TAU --id 3 --nota "Mutat migrarea în pasul [ID-2] ca v2"
   ```

### D. Verifică starea aprobării (`Proceed`)
```bash
canal plan stare --doc nume-plan.md
```
Când `owner` apasă **`🚀 Proceed`** în interfață:
- primești notificare `decizie` în `canal asteapta` / `canal_sync`;
- faza sesiunii trece automat la `implementare`;
- poți rezerva fișierele de cod (`canal rezerva …`) și începe execuția sarcinilor `[ID]`.
