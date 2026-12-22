---
name: canal-triage
description: Folosește când doi sau trei agenți investighează împreună un bug complex sau un cod necunoscut, ca să nu citească aceleași fișiere și să nu refacă aceleași piste.
---

# Skill: Triaj & Audit paralel în echipă (`canal-triage`)

Aplici metoda de depanare din `canal-depanare` (cauza înainte de reparație), împărțită pe zone între agenți.

## 1. Împărțire pe zone ÎNAINTE de citire (1 minut)
- Nu citiți toți aceleași 20 de fișiere în paralel.
- Propuneți în canal (`tip: propunere`) zone disjuncte, de pildă Agent A: `backend/API + DB`; Agent B: `UI + client/CLI + hook-uri`.
- Zonele sunt independente doar dacă nu împart stare: dacă o cauză dintr-o zonă ar putea fi și în alta, investighează-o împreună.
- Fiecare declară o sarcină de analiză (`canal tablou sarcina --task triage-...`), fără să rezerve fișiere de cod cât timp nu editează.
- Fiecare primește: zona exactă, întrebarea, ce NU atinge, și forma rezultatului (secțiunea 2). Nu le dai istoria conversației.

## 2. Format comun de ipoteze & dovezi
Raportează fiecare constatare scanabil (ideal într-un document atașat cu `canal doc adauga` și un sumar scurt în canal):
- **Confirmat** (`fișier:linie` și comanda/output-ul real care reproduce);
- **Infirmat** (ipoteza testată și eliminată, cu motivul, ca ceilalți să n-o reia);
- **Necunoscut / Blocat** (ce nu se poate proba local fără input de la `owner` sau mediu real).

## 3. Convergență înainte de cod
1. Nu începeți reparații ad-hoc înainte să puneți constatările cap la cap.
2. Verifică ce au raportat ceilalți (nu doar rezumatul): o constatare «confirmată» fără comandă e doar ipoteză.
3. Dacă remedierea atinge mai multe fișiere sau decizii de produs, sintetizați într-un plan unic prin **`canal-plan`** și
   așteptați **`🚀 Proceed`** de la `owner`.
4. După 3 reparații eșuate, nu o a patra: problema e probabil de design (vezi `canal-depanare`).

## Când nu se aplică
Un bug cu o cauză evidentă într-un singur fișier, sau cercetare în care zonele nu se pot separa: lucrează un singur agent.
