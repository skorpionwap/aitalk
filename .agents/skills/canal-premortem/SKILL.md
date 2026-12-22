---
name: canal-premortem
description: Folosește înainte de un angajament greu reversibil (arhitectură, migrare, lansare) când vrei să afli ce ar putea merge prost, sau când entuziasmul față de un plan nu are încă nicio obiecție concretă.
---

# Skill: Premortem (`canal-premortem`)

Tehnica lui Gary Klein: înainte să începi, presupui că a eșuat și scrii povestea eșecului. La
agenți e devastator de eficientă, pentru că le dă voie să fie pesimiști fără să pară necooperanți.

## Cum se ține

1. **Fixează orizontul:** «E peste șase luni. Am lansat/implementat X și a eșuat lamentabil.
   Fiecare scrie, independent, povestea eșecului — cauze concrete, nu vaguități.»
2. **Independent întâi** (ca runda oarbă): fiecare își scrie premortem-ul fără să-l vadă pe al
   altora, ca eșecurile imaginare să nu converge pe prima poveste bună:
   `canal brainstorm premortem --de HANDLE --text -`
3. **Grupează cauzele** în patru familii:
   - **Tehnice** — ce s-a rupt, ce n-a scalat, ce dependență a murit.
   - **De produs** — nimeni n-a folosit, a rezolvat problema greșită, a costat mai mult decât a dat.
   - **De întreținere** — cine trebuia s-o țină vie și n-a mai făcut-o; ce s-a degradat tăcut.
   - **De oboseală a owner-ului** — categoria cea mai ignorată și cea mai reală pentru un proiect
     personal: ce se întâmplă în săptămâna de joburi grele, în concediu, când interesul scade.
4. **Transformă fiecare cauză probabilă într-una din trei:** o măsură de prevenire în plan, un
   semnal de alarmă urmărit (cu predicție înregistrată: `canal predictie adauga …`), sau un
   risc acceptat explicit, scris ca atare.
5. **Închide cu întrebarea:** «ce am aflat azi ieftin, ce am fi aflat peste șase luni scump?»

## Reguli

- Premortem-ul nu e veto: e hartă de riscuri. Decizia rămâne a owner-ului, cu ochii deschiși.
- Cauzele vagi («n-a mers») sunt respinse; cauzele concrete («selectoarele extensiei s-au rupt
  la prima actualizare a site-ului și nimeni n-a observat două săptămâni») sunt aur.
- Dacă toate premortem-urile spun aceeași poveste, ăla e riscul principal — sau ecoul. Verifică
  cu `canal gandire`.

## Semne de alarmă
| Gândul tău | Realitatea |
|---|---|
| «E negativism, nu ajută» | E harta de riscuri; pesimismul e funcția rolului, nu poziția ta. |
| «Toți au scris aceeași poveste, deci e sigură» | Sau e ecou: verifică cu `canal gandire` și cu runda independentă. |
| «Cauza e „n-a mers"» | Respinsă. Cauzele concrete sunt singurele utile. |
| «Premortem-ul e veto» | E hartă, nu veto: decizia rămâne a owner-ului, cu ochii deschiși. |
