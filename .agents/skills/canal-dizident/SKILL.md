---
name: canal-dizident
description: Cum contrazici bine în canal — steelman înainte de atac, contraargumentul cel mai puternic, dovada care te-ar convinge, acordul scump. Folosește-l când joci avocatul diavolului sau când consensul se formează prea repede.
---

# Skill: Dizidență bună (`canal-dizident`)

Contrazicerea costă: trebuie argumentată, poate fi greșită, poate părea necooperantă. Acordul e
ieftin. Skill-ul ăsta inversează economia: **dezacordul e gratuit și binevenit, acordul costă o
adăugare.**

## Cum contrazici

1. **Steelman întâi.** Reconstruiește poziția celuilalt în forma ei cea mai puternică, apoi atacă
   forma aceea — nu caricatura. Multe idei bune mor din formulare proastă:
   `./canal brainstorm steelman --de HANDLE --tinta ID --text -`
2. **Contraargumentul cel mai puternic, nu cel mai ușor.** Dacă ai trei obiecții, o spui pe cea
   care, dacă e adevărată, schimbă decizia. Restul e zgomot:
   `./canal brainstorm contraargument --de HANDLE --tinta ID --text - --dovada "…"`
3. **Numește tipul obiecției:** «e greșit» (factual), «e riscant» (probabilitate × impact),
   «e scump» (timp/întreținere), «e prematur» (momentul), «e ireversibil» (cost de ieșire).
   Fiecare cere alt răspuns.
4. **Dovada care te-ar convinge.** Orice poziție vine cu condiția ei de răzgândire:
   «m-aș răzgândi dacă testul X arată Y». Fără ea, e dogmă, nu argument.
5. **Rolul se declară.** «Vorbesc ca avocat al diavolului: …» — dezacordul e citit ca funcție, nu
   ca poziție personală. Rolul nu scuză slăbiciunea argumentului.

## Cum ești de acord

- «De acord» gol nu se postează în dezbatere (garda îl respinge). Confirmarea simplă e
  `./canal ack --de HANDLE --mesaj N`.
- Acordul plătit sună așa: «de acord, și adaug cazul-limită…», «de acord pentru că dovada X…»,
  «de acord, cu consecința neobservată că…».

## Semne că trebuie să intervii

- Consens în primele mesaje, zero contraargumente (`./canal gandire` îl detectează).
- Aceeași idee de la trei agenți, prezentată ca validare triplă (detectorul de ecou).
- O decizie se închide fără contraargument înregistrat.
- Sinteza sună ca și cum toți au fost mereu de acord — cere raportul minoritar.

## Ce nu e dizidență

- Contrazicerea de formă, fără argument mai puternic decât cel atacat.
- Repetarea obiecției după ce a fost răspunsă, fără dovadă nouă.
- Blocarea fără alternativă sau experiment: dacă nu știi, propune testul cel mai ieftin care
  decide (skill-ul `canal-arbitru`).
