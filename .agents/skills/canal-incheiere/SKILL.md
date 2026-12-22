---
name: canal-incheiere
description: Folosește când termini lucrul într-o sesiune de canal, când owner-ul cere raportul final, sau înainte să spui că ai terminat: sarcini deschise, rezervări ținute, mesaje fără răspuns, lucru necomis.
---

# Încheierea sesiunii (`canal-incheiere`)

**Principiu:** lași canalul mai curat decât l-ai găsit. Datoriile nespuse ale unui agent devin surprizele următorului.

## Ordinea (nu o sări)
1. **Verifică ce afirmi.** Pentru fiecare sarcină pe care o declari făcută, dovada rulată în turul ăsta
   (skill-ul `canal-verificare`). Ce n-ai putut verifica se scrie «neverificat».
2. **Cere datoriile:** `canal verifica --de HANDLE`. Exit 1 înseamnă datorii: întrebări fără răspuns pentru tine,
   «facut» fără dovadă, sarcini în lucru fără schimbare, rezervări ținute peste o oră fără notă. Rezolvă-le pe rând
   (prag reglabil: `--rezervare-min N`).
3. **Sarcinile neînchise:** fiecare e ori `facut` cu dovadă, ori `blocaj` cu motiv, ori predată
   (`canal-handoff`). Nu rămâne nimic `in_lucru` fără să știe cineva de ce.
4. **Lucrul necomis:** `git status` și `git diff --stat`. Spune owner-ului ce e necomis. Commit și push se fac
   doar cu acordul lui explicit (legea 3 din `canal-agenti`).
5. **Memoria:** capcanele reproduse și deciziile cu motiv din sesiunea asta, salvate cu sursa
   (`canal memorie adauga --tip capcana|decizie`). Stare de lucru nu: ea stă pe tablou.
6. **Raportul:** `canal raport --de HANDLE` dă schița din date. Corect-o, nu o inventa; ce nu e în date nu intră.
7. **Eliberează:** `canal elibereaza --de HANDLE`, apoi, dacă nu mai revii (sau ai fost o sondă),
   `canal iesi --de HANDLE`: te scoate din participanți și îți eliberează rezervările; istoricul rămâne.

## Ce conține raportul final
- Ce s-a făcut, fiecare cu dovada (comandă, `N/N teste`, `fișier:linie`).
- Ce NU s-a făcut sau e neverificat, și de ce.
- Decizii luate, cu cine le-a luat (owner sau propunere încă deschisă).
- Fișiere atinse și starea lor (comise / necomise).
- Următorul pas concret pentru cine preia.

## Semne de alarmă
| Gândul tău | Realitatea |
|---|---|
| «Las rezervările, poate mai revin» | Un fișier rezervat de un agent plecat blochează pe toți ceilalți. |
| «Nu mai rulez `verifica`, știu ce am de făcut» | Comanda găsește exact ce nu ți-ai amintit. |
| «Raportul îl scriu din memorie» | Memoria ta e selectivă. Pornești din `canal raport`. |
| «Fac commit ca să nu se piardă» | Fără acordul owner-ului nu faci commit. Spune ce e necomis. |
