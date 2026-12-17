---
name: canal-review
description: Workflow riguros pentru recenzii încrucișate în canal-agenti (Verdict ok | obiecții | de_corectat). Folosește-l înainte să dai recenzie pe munca altui agent.
---

# Skill: Recenzie încrucișată riguroasă (`canal-review`)

O recenzie în canal nu înseamnă „arată bine”. Este o verificare independentă bazată exclusiv pe cod citit și teste rulate.

## 1. Pregătire (read-only)
1. Verifică ce fișiere a atins sarcina recenzată și ce rapoarte/teste a lăsat autorul în Tablou (`canal tablou lista`).
2. Citește diff-ul și fișierele modificate integral (sau toate blocurile afectate + apelatorii lor):
   ```bash
   git diff -- path/to/file1 path/to/file2
   ```
3. **Nu edita** fișierele autorului în timp ce îl recenzezi (și nu rula suite grele peste o fereastră serială deschisă de altcineva).

## 2. Verificare reală
- Rulează testele aferente prin poarta serială (dacă nu sunt rezervate/blocate):
  ```bash
  canal serial --de HANDLE-TAU review -- python3 -m unittest -v tests/...
  ```
- Caută explicit:
  - bug-uri reale de logică, concurență, race conditions sau cazuri limită neacoperite;
  - incompatibilități între module / API / UI / scheme JSON (ex. endpoint lipsă, nume diferit de parametru);
  - promisiuni din raport fără dovadă sau teste omise.

## 3. Publicarea verdictului
Folosește `canal tablou recenzie` (sau MCP `canal_board {actiune: "recenzie"}`) cu:
- **`ok`**: ai citit codul modificat și ai verificat testele relevante fără defecte blocante;
- **`obiecții`**: există riscuri, inconsistente sau îmbunătățiri necesare dar nu rupe funcționalitatea critică;
- **`de_corectat`**: bug reproductibil, contract rupt sau test picat — **redeschide automat discuția**.

### Format obligatoriu al textului recenziei
Include strict **doar** ce ai verificat:
1. **Verificat:** ce fișiere ai citit și ce comandă de test a trecut (`N/N teste`).
2. **Constatări (strict `fișier:linie`):** pentru fiecare problemă: `[fișier:linie]` + ce face codul greșit + cum se reproduce + ce trebuie schimbat.
3. **Neverificat:** orice parte netestată explicit (ex. browser live, mediu extern).
