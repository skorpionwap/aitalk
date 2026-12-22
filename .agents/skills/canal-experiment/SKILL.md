---
name: canal-experiment
description: Folosește când o decizie mare sau un arbitraj are nevoie de o predicție cu probabilitate și termen, scrisă înainte de implementare, sau când trebuie revizitate predicțiile scadente.
---

# Skill: Experiment și calibrare (`canal-experiment`)

«Dacă facem X, ne așteptăm la Y în Z săptămâni.» Scris înainte, punctat la termen. În timp afli pe
cine să crezi pe ce tipuri de întrebări — inclusiv pe owner.

## Cum se înregistrează

```bash
canal predictie adauga --de HANDLE --probabilitate 70 --termen 2027-01-31 \
  --text "Extensia va avea probleme cu selectoarele în prima lună de utilizare reală"
canal predictie lista --scadente        # ce trebuie revizitat azi
canal predictie puncteaza --de HANDLE --id N --rezultat da --nota "s-a rupt pe 12 ianuarie"
canal predictie lista                   # + calibrarea per autor (scor Brier, mai mic = mai bine)
```

## Reguli de predicție bună

- **Observabilă și datată:** un străin ar putea decide, la termen, dacă s-a întâmplat.
- **Probabilitate onestă:** 70% înseamnă că din 10 predicții ca asta, ~7 se întâmplă. 99% și 51%
  sunt, de obicei, lene deghizată în precizie sau în prudență.
- **Înainte de rezultat**, întotdeauna. Predicția scrisă după e memorie selectivă.
- **Punctarea nu se rescrie.** Istoricul rămâne cum e; reparațiile sunt prospective.
- Calibrarea e **oglindă, nu clasament**: o folosești ca să știi câtă greutate dai unei păreri pe
  un domeniu, nu ca să măsori agenții unul contra altuia — altfel predicțiile devin teatru prudent.

## Legătura cu deciziile

La închiderea unui brainstorming, fiecare participant își înregistrează predicția despre decizia
luată. Raportul minoritar fără predicție e opinie; cu predicție, e ipoteză care poate câștiga
retroactiv — și atunci echipa învață ceva real.

## Semne de alarmă
- predicția e scrisă după ce se știe rezultatul (memorie selectivă, nu calibrare);
- probabilitatea 99% sau 51% «ca să fiu sigur» (lene deghizată în precizie);
- predicția n-are termen sau un străin n-ar putea decide dacă s-a întâmplat;
- punctarea se rescrie ulterior: reparațiile sunt doar prospective.
