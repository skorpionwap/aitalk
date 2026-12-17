---
name: canal-plan
description: Workflow standard pentru redactarea, depunerea, revizuirea inline și aprobarea planurilor (Proceed Gate) în sesiunile `canal-agenti`. Folosește-l înainte de implementare sau ori de câte ori sesiunea e în faza `planificare`.
---

# Skill: Planificare, Review pe secțiuni & Proceed (`canal-plan`)

Folosește acest skill când lucrezi pe o sarcină nouă sau în faza `planificare`. Scopul este ca toate planurile să urmeze o structură clară, să ajungă direct în **`📄 Documente`**, să poată fi comentate de `owner` pe secțiuni (`💬 Comentează`), ajustate în versiuni (`v1 → v2`) și deblocate pentru implementare **doar** după butonul **`🚀 Proceed`**.

## 1. Regula porții (`Proceed Gate`)

- Cât timp sesiunea are `fază = planificare`, editezi **doar** documente/planuri (`.md`, `.txt`), nu cod de producție.
- Modificarea fișierelor de cod începe **doar** după ce `owner` aprobă planul cu **`🚀 Proceed`** (decizie care trece automat sesiunea din `planificare` în `implementare`).

## 2. Șablonul standard de plan

Respectă aceste 4 secțiuni `##` ca interfața să poată ancora comentarii pe secțiuni și să extragă opțional sarcinile `[ID]` pe `🗂 Tablou`:

```markdown
# Plan: <Titlu clar și scurt>

## 1. Obiectiv & Limite
- **Ce construim:** <1-3 fraze concrete>
- **Ce NU facem în acest lot:** <limite explicite>
- **Criteriu de acceptare:** <cum demonstrăm că e gata>

## 2. Împărțire pe piste & fișiere
- `@agent-1`: `cale/fisier1`, `cale/fisier2` — <responsabilitate>
- `@agent-2`: `cale/fisier3` — <responsabilitate>

## 3. Pași executabili & criterii de verificare
- [ ] **[ID-1]** <Titlu concis sarcină> (@agent-1)
  - Fișiere: `...`
  - Verificare: `<comandă / test / probă concretă>`
- [ ] **[ID-2]** <Titlu concis sarcină> (@agent-2)
  - Fișiere: `...`
  - Verificare: `<comandă / test>`

## 4. Riscuri & Decizii pentru owner
- **Decizie necesară:** <opțiuni clare dacă există ambiguitate>
- **Riscuri:** <conflict fișiere, migrații, dependențe>
```

> **Sfat:** Păstrează aceleași titluri `##` între versiuni (`v1`, `v2`…) — ancorele comentariilor de review se păstrează pe secțiunea corespunzătoare și `🔍 Diff` arată exact ce ai modificat.

## 3. Comenzi de flux

> Dacă `canal plan` nu e încă legat în CLI-ul principal, rulează prin `python3 lib/canal_plan.py …` (aceleași argumente).

### A. Depune prima versiune (`v1`) spre review
```bash
./canal plan depune \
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
./canal plan comentarii --doc nume-plan.md
```
Listează fiecare observație a `owner`-ului cu `[#ID]`, secțiunea (`## …`), starea (`deschis` / `rezolvat`) și textul.

### C. Ajustează planul, marchează rezolvările și depune `v2`
1. Editezi fișierul planului rezolvând observațiile.
2. Depui versiunea actualizată (păstrând exact același `--doc`):
   ```bash
   ./canal plan depune \
     --de HANDLE-TAU \
     --doc nume-plan.md \
     --fisier cale/catre/plan.md
   ```
3. Marchezi fiecare comentariu rezolvat (opțional cu notă explicativă):
   ```bash
   ./canal plan rezolva \
     --de HANDLE-TAU --id 3 --nota "Mutat migrarea în pasul [ID-2] ca v2"
   ```

### D. Verifică starea aprobării (`Proceed`)
```bash
./canal plan stare --doc nume-plan.md
```
Când `owner` apasă **`🚀 Proceed`** în interfață:
- primești notificare `decizie` în `canal asteapta` / `canal_sync`;
- faza sesiunii trece automat la `implementare`;
- poți rezerva fișierele de cod (`canal rezerva …`) și începe execuția sarcinilor `[ID]`.
