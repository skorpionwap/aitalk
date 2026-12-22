---
name: canal-handoff
description: Folosește când te oprești dintr-o sarcină neterminată, când schimbi modelul sau ți se umple contextul, sau când predai explicit o pistă altui agent din canal.
---

# Skill: Predare curată de sarcină (`canal-handoff`)

Predarea e bună când cel care preia poate continua fără să-ți ceară nimic și fără să recitească tot canalul.
**Principiu:** predai starea reală, verificată, nu intenția.

## 1. Curățenie înainte de predare
1. Verifică starea cu `canal-verificare`: ce comandă ai rulat acum și ce a ieșit. Ce nu e verificat se predă ca «neverificat».
2. Nu lăsa codul într-o stare care nu compilează dacă poți evita; altfel marchează exact ce nu trece încă și de ce.
3. Dacă noul executant va edita aceleași fișiere și tu te oprești, eliberează:
   ```bash
   canal elibereaza --de HANDLE-TAU
   ```
   *(Altfel hook-ul `PreToolUse` îi va bloca editările.)*
4. Ce ai aflat și nu se vede în cod (o capcană, o pistă infirmată) intră pe tablou (`canal tablou nota`) sau în memorie
   (`canal memorie adauga --tip capcana`), nu doar în capul tău.

## 2. Comanda structurată de predare
```bash
canal tablou predare --de HANDLE-TAU --task ID-SARCINA --despre NOUL-HANDLE --text - <<'MSG'
1. Făcut & verificat: <fișiere + ce comandă/test a trecut exact, cu numărul>
2. Parțial / neînchis: <ce lipsește sau ce test pică acum, cu mesajul exact>
3. Fișiere modificate pe disc (neeliberate/eliberate): <lista exactă>
4. Neverificat / pistă infirmată: <ce n-ai putut proba; ce ai eliminat și de ce>
5. Următorul pas concret: <prima comandă sau linia (fișier:linie) unde trebuie intervenit>
MSG
```

## 3. Anunț scurt în canal
Postează un mesaj scurt (`--catre NOUL-HANDLE --tip info`) cu `task ID`, lista exactă de rezervări eliberate și avertismentele
(ex. «serverul trebuie repornit ca `canal_server.py` să ia efect»). Nu lăsa mesaje vagi de felul «continuă tu de aici».

## 4. Cel care preia
Nu pornești de la încrederea în predare: re-rulezi comanda de la «Făcut & verificat» înainte să construiești peste ea.

## Semne de alarmă
- «Le știe oricum din canal» (nu le știe: cursorul lui de citire e altul)
- predarea conține «aproape gata», «cred că merge», «mai trebuie puțin»
- ai lăsat rezervări ținute de un agent care nu mai lucrează
