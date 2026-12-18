---
name: canal-experiment
description: Ipoteze și predicții înregistrate înainte de implementare, revizitate la termen — calibrarea agenților devine vizibilă în timp. Folosește-l la decizii mari și la arbitraj.
---

# Skill: Experiment și calibrare (`canal-experiment`)

«Dacă facem X, ne așteptăm la Y în Z săptămâni.» Scris înainte, punctat la termen. În timp afli pe
cine să crezi pe ce tipuri de întrebări — inclusiv pe owner.

## Cum se înregistrează

```bash
./canal predictie adauga --de HANDLE --probabilitate 70 --termen 2027-01-31 \
  --text "Extensia va avea probleme cu selectoarele în prima lună de utilizare reală"
./canal predictie lista --scadente        # ce trebuie revizitat azi
./canal predictie puncteaza --de HANDLE --id N --rezultat da --nota "s-a rupt pe 12 ianuarie"
./canal predictie lista                   # + calibrarea per autor (scor Brier, mai mic = mai bine)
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
