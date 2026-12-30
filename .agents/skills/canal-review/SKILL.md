---
name: canal-review
description: Folosește când urmează să dai o recenzie sau un verdict (ok, obiecții, de_corectat) pe munca altui agent, sau când ți se cere să confirmi că o sarcină e gata.
---

# Skill: Recenzie încrucișată riguroasă (`canal-review`)

O recenzie în canal nu înseamnă «arată bine». E o verificare independentă, bazată exclusiv pe cod citit și teste rulate.

## Legea de fier
```
NICIUN VERDICT PE COD CITIT DOAR ÎN RAPORTUL AUTORULUI
```
Raportul autorului e o afirmație, nu o dovadă. Citești diff-ul, rulezi testele, abia apoi dai verdictul.

## 1. Pregătire (doar citire)
1. Ce fișiere a atins sarcina și ce dovezi a lăsat autorul pe tablou: `canal tablou lista`.
2. Citește diff-ul și fișierele modificate integral (sau toate blocurile afectate și apelatorii lor):
   ```bash
   git diff -- path/to/file1 path/to/file2
   ```
3. **Compară cu cerința, nu doar cu codul.** Fiecare cerință a sarcinii are cod și test? Ce a fost cerut și lipsește e
   constatare, la fel ca ce a fost adăugat fără să fie cerut.
4. **Nu edita** fișierele autorului cât îl recenzezi și nu rula suite grele peste o fereastră serială deschisă de altcineva.

## 2. Verificare reală
Rulează testele aferente prin poarta serială (dacă nu sunt rezervate/blocate), conform `canal-verificare`:
```bash
canal serial --de HANDLE-TAU review -- python3 -m unittest -v tests/...
```
Caută explicit:
- bug-uri reale de logică, concurență, race conditions, cazuri limită neacoperite;
- incompatibilități între module / API / UI / scheme JSON (endpoint lipsă, nume de parametru diferit);
- promisiuni din raport fără dovadă și teste omise;
- teste care ar trece și fără modificare (nu verifică nimic): schimbă un rând din cod și vezi dacă pică;
- complexitate fără motiv, cod mort, fișiere care fac prea multe lucruri;
- în afara cerinței: ce s-a schimbat fără să fi fost cerut.

## 3. Publicarea verdictului
- Pentru sarcini în `de_verificat` (risc `mediu`/`mare` sau marcate cu verificare): rulează întâi dovada și dă verdictul oficial prin:
  ```bash
  canal tablou verificare dovada --de HANDLE-TAU --task ID
  canal tablou verificare verdict --de HANDLE-TAU --task ID --verdict ok --text "…"
  ```
- Pentru recenzii generale, folosește `canal tablou recenzie` (sau MCP `canal_board {actiune: "recenzie"}`):
- **`ok`**: ai citit codul modificat și ai verificat testele relevante, fără defecte blocante;
- **`obiecții`**: riscuri, inconsistențe sau îmbunătățiri necesare, dar nu rupe funcționalitatea critică;
- **`de_corectat`**: bug reproductibil, contract rupt sau test picat. **Redeschide automat discuția.**

Marchează fiecare constatare: **Critic** (blochează: rupe, pierde date, securitate), **Important** (de reparat înainte de
mers mai departe), **Minor** (pentru mai târziu). Un `ok` cu constatări Critice sau Importante nu e `ok`.

### Format obligatoriu al textului recenziei
Include strict **doar** ce ai verificat:
1. **Verificat:** ce fișiere ai citit și ce comandă de test a trecut (`N/N teste`).
2. **Constatări (strict `fișier:linie`):** pentru fiecare: `[fișier:linie]`, severitatea, ce face codul greșit, cum se reproduce,
   ce trebuie schimbat.
3. **Neverificat:** orice parte netestată explicit (browser live, mediu extern).
4. Dacă nu ai nimic de obiectat, spune-o cu dovada: ce ai încercat să strici și n-a ieșit.

## Semne de alarmă
| Gândul tău | Realitatea |
|---|---|
| «Autorul e de încredere, dau `ok`» | Verdictul e despre cod, nu despre autor. |
| «Testele lui trec, deci e bine» | Verifici că testele verifică ceva: schimbă o linie și vezi. |
| «Nu-mi încape tot diff-ul, citesc rezumatul» | Atunci scrii «neverificat» pe ce n-ai citit. |
| «E mic, trec repede» | Defectele mici din fișiere mici ajung în producție la fel. |
| «Nu vreau să par dur» | `de_corectat` e funcția ta când e un bug reproductibil. |

**La primirea unei recenzii**, nu răspunde cu acord formal: skill-ul `canal-primire-recenzie`.
