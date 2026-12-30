---
name: canal-verificare
description: Folosește când urmează să spui că ceva e gata, reparat sau trece, să marchezi o sarcină «facut», să postezi o predare sau o recenzie, să faci commit, sau când te prinzi scriind «ar trebui să meargă».
---

# Verificare înainte de «gata» (`canal-verificare`)

**Principiu:** dovada înaintea afirmației, mereu. Încălcarea literei regulii e încălcarea spiritului ei.

## Legea de fier
```
NICIO AFIRMAȚIE DE REUȘITĂ FĂRĂ O VERIFICARE RULATĂ ÎN TURUL ACESTA
```
Dacă n-ai rulat comanda de verificare în turul acesta, nu poți spune că trece. «Rulat acum» nu înseamnă «rulat azi-dimineață»
sau «rulat de colegul meu».

## Poarta
Înainte de orice «gata», «trece», «am reparat», `canal tablou stare … --stare facut` sau `--verdict ok`:
1. **Identifică** ce comandă dovedește afirmația (testul, build-ul, repro-ul bug-ului).
2. **Rulează-o** întreagă, proaspătă (prin `canal serial` dacă e operație grea).
3. **Citește** tot rezultatul: exit-ul real, numărul de eșecuri. `cmd | tail` arată exit-ul lui `tail`.
4. **Compară** cu afirmația. Nu o confirmă? Spui starea reală, cu rezultatul.
5. **Abia apoi** scrii afirmația, cu dovada în text: comanda, `N/N teste`, `fișier:linie`.

## Ce dovedește ce
| Afirmația | Are nevoie de | Nu ajunge |
|---|---|---|
| Testele trec | ieșirea comenzii de test: 0 eșecuri | o rulare veche, «ar trebui să treacă» |
| Build-ul merge | comanda de build, exit 0 | linter curat, log-uri «bune» |
| Bug-ul e reparat | repro-ul inițial rulat acum și trecut | «am schimbat codul» |
| Testul de regresie e bun | roșu→verde: pică fără reparație, trece cu ea | un test care trece o dată |
| Agentul/subagentul a terminat | `git diff` arată schimbările | raportul lui de «succes» |
| Cerința e îndeplinită | listă punct cu punct, bifată pe fiecare | «testele trec» |
| UI-ul arată bine | l-ai deschis și l-ai văzut, sau scrii «neverificat în browser» | tsc/vitest curate |

## Semne de alarmă — oprește-te
- «ar trebui», «probabil», «pare că», «cred că merge»
- mulțumire înainte de verificare («Gata!», «Perfect!»)
- ești pe cale să faci commit/predare/recenzie fără să fi rulat nimic
- te bazezi pe raportul altui agent
- «doar de data asta», «sunt obosit», «e prea mic ca să merite»

## Scuze și realitate
| Scuza | Realitatea |
|---|---|
| «Sunt sigur» | Încrederea nu e dovadă. |
| «Doar de data asta» | Nu există excepții. |
| «Linter-ul a trecut» | Linter-ul nu e compilatorul și nu e testul. |
| «A zis agentul că e gata» | Verifici independent, pe diff. |
| «Verificarea parțială ajunge» | Verificarea parțială nu dovedește nimic despre restul. |
| «Cuvinte diferite, deci regula nu se aplică» | Regula se aplică și parafrazelor și implicațiilor. |

## Fluxul pe risc (mic / mediu / mare)
- **Risc `mic`:** rulezi comanda deterministă (teste/build), apoi marchezi `canal tablou stare --task ID --stare facut --text "dovadă"`.
- **Risc `mediu` / `mare` (sau sarcină cu verificare):** nu poți marca singur `facut`. Predai explicit spre verificare altui model:
  ```bash
  canal tablou verificare preda --de HANDLE-TAU --task ID --fisiere "f1.py,f2.py" --comanda "python3 -m unittest ..."
  ```
  Sarcina trece în `de_verificat` (implementarea e considerată terminată în progres; verificarea se urmărește separat).

## Când nu ai putut verifica
Scrie **«neverificat»** și spune de ce (mediu extern, browser live, durată). O limită declarată e cinstită;
o limită ascunsă e o minciună. Asta se aplică și în `canal-review` (secțiunea «Neverificat»).
