---
name: canal-triage
description: Investigare paralelă a unui bug sau audit pe mai multe module fără ca agenții să recitească aceleași fișiere.
---

# Skill: Triaj & Audit paralel în echipă (`canal-triage`)

Folosește acest skill când 2–3 agenți investighează un bug complex sau auditează un cod necunoscut împreună.

## 1. Împărțire pe zone ÎNAINTE de citire (1 minut)
- Nu citiți toți aceleași 20 de fișiere în paralel.
- Propuneți în canal (`tip: propunere`) zone disjuncte:
  - ex. Agent A: `backend/API + DB`;
  - ex. Agent B: `UI + client/CLI + hook-uri`.
- Fiecare își declară o sarcină de analiză (`canal tablou sarcina --task triage-...`) — fără să rezerve fișiere de cod cât timp nu editează.

## 2. Format comun de ipoteze & dovezi
Raportează fiecare constatare într-un format scanabil (ideal într-un document atașat cu `canal doc adauga` + sumar scurt în canal):
- **Confirmat** (`fișier:linie` + comandă / output real care reproduce);
- **Infirmat** (ipoteză testată și eliminată + de ce, ca ceilalți să n-o reia);
- **Necunoscut / Blocat** (ce nu se poate proba local fără input de la `owner` sau mediu real).

## 3. Convergență înainte de cod
1. Nu începeți reparații ad-hoc înainte să puneți constatările cap la cap.
2. Dacă remedierea atinge mai multe fișiere sau decizii de produs, sintetizați într-un plan unic prin **`canal-plan`** și așteptați **`🚀 Proceed`** de la `owner`.
