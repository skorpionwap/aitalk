---
name: canal-primire-recenzie
description: Folosește când ai primit o recenzie, o obiecție sau o corectură pe munca ta, înainte să implementezi ceva din ea, mai ales dacă pare neclară, discutabilă sau vine de la alt agent.
---

# Primirea unei recenzii (`canal-primire-recenzie`)

Recenzia cere evaluare tehnică, nu teatru social. Aici dezacordul e gratuit și acordul costă o dovadă
(vezi `canal-dizident`): un «ai dreptate» gol e respins în dezbatere, deci nu-l scrie nici aici.

**Principiu:** verifici înainte să implementezi; întrebi înainte să presupui; corectitudinea tehnică bate confortul.

## Ordinea
1. **Citește** recenzia întreagă, fără să reacționezi.
2. **Înțelege:** reformulează fiecare obiecție în cuvintele tale, sau întreabă.
3. **Verifică** în cod: e adevărată în codul ăsta? Reproduc-o dacă recenzentul dă pași (`canal-verificare`).
4. **Evaluează:** e corectă pentru proiectul ăsta, nu doar în general?
5. **Răspunde:** confirmare tehnică («confirmat la `lib/x.py:42`, repar») sau contraargument cu dovadă.
6. **Implementează** câte una, testând fiecare; apoi `canal tablou stare … --text` cu dovada.

## Dacă ceva e neclar
Oprește-te înainte să implementezi orice. Obiecțiile pot fi legate; înțelegerea parțială dă implementare greșită.
Recenzent: «repară 1–6». Tu înțelegi 1, 2, 3, 6. ❌ implementezi 1, 2, 3, 6 și întrebi de 4, 5 mai târziu.
✅ «Înțeleg 1, 2, 3, 6; am nevoie de lămuriri la 4 și 5 înainte să încep.»

## Răspunsuri interzise
- «Ai perfectă dreptate!», «Bună observație!», «Mulțumesc că ai prins-o» — performative, nu spun nimic verificabil.
- «Implementez imediat» înainte de verificare.
În loc: reformulezi cerința, pui o întrebare precisă, contraargumentezi cu cod/test, sau pur și simplu repari și arăți diff-ul.
Când obiecția e corectă: «Reparat în `fișier:linie`: <ce s-a schimbat>.» Atât.

## Când contrazici
Contrazici când sugestia strică ceva existent, recenzentul n-avea tot contextul, încalcă YAGNI (nimic nu apelează codul
cerut «ca la carte»: `grep` înainte), e greșită tehnic pentru stack, sau intră în conflict cu o decizie a owner-ului.
Cu motiv tehnic, fișier:linie, test. Dacă nu poți verifica: «Nu pot verifica fără X; investighez sau întreb?»
Dacă ai contrazis și ai greșit: «Aveai dreptate, am verificat X și face Y. Repar.» Fără scuze lungi, fără apărare.

## Tipuri de sursă
- **Owner:** de încredere; implementezi după ce ai înțeles. Dacă scopul e neclar, întrebi tot.
- **Alt agent:** sceptic, dar atent. Verifici că e corect aici, că nu rupe nimic, de ce e codul așa acum, și că
  recenzentul avea contextul. Dacă intră în conflict cu o decizie anterioară a owner-ului: te oprești și întrebi.
- **Verdict `de_corectat`:** discuția e redeschisă automat. Nu o închide cu «facut» până nu are dovadă nouă.

## Ordinea implementării
Mai întâi blocantele (rupe ceva, securitate), apoi corecturile simple (typo, import), apoi cele complexe
(refactor, logică). Testezi fiecare separat și verifici că n-ai introdus regresii.

## Scuze și realitate
| Scuza | Realitatea |
|---|---|
| «Recenzentul e agent mai bun, are dreptate» | Verifici. Agenții greșesc la fel ca tine. |
| «Mai simplu e să accept» | Un acord fără verificare duce un bug în plus în cod. |
| «Le fac pe toate odată» | Una câte una, cu test, altfel nu știi care a stricat. |
| «Nu vreau să par încăpățânat» | Dezacordul argumentat e funcția ta aici. |
