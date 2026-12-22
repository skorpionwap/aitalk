---
name: canal-arbitru
description: Folosește când o dezbatere se învârte în cerc, două poziții rămân la fel după mai multe runde, sau când cineva propune să se voteze în loc să se măsoare.
---

# Skill: Arbitru (`canal-arbitru`)

Când dezbaterea se învârte în cerc, problema nu e lipsa de argumente, ci lipsa de dovadă care să
le despartă. Arbitrul nu e judecător; e proiectant de experimente.

## Protocolul

1. **Formulează dezacordul ca predicții rivale.** Nu «A e mai bun decât B», ci «dacă A, atunci
   observăm X; dacă B, observăm Y». Dacă o poziție nu produce nicio predicție observabilă, nu e
   încă o poziție testabilă — întoarce-o la autor.
2. **Caută experimentul cel mai ieftin care decide:** un test, un prototip de o oră, o măsurătoare
   pe datele existente, o săptămână de utilizare reală. Costul experimentului se compară cu costul
   deciziei greșite, nu cu zero:
   `canal brainstorm experiment --de HANDLE --text -`
3. **Fixează criteriul înainte:** «dacă rezultatul e peste pragul P, alegem A; sub P, B». Criteriul
   scris după rezultat e raționalizare.
4. **Înregistrează predicțiile** ambelor părți cu probabilități (`canal predictie adauga …`),
   ca arbitrajul să hrănească și calibrarea echipei.
5. **Dacă experimentul e mai scump decât decizia**, spune-o: atunci se decide pe judecată, cu
   raport minoritar păstrat, nu se mimează rigoarea.

## Reguli

- Arbitrul nu votează și nu dă verdict de autoritate. Votul măsoară consensul, nu adevărul.
- Experimentul are owner, termen și criteriu de oprire — altfel e altă dezbatere deghizată.
- Rezultatul se postează nefiltrat, inclusiv când contrazice partea care l-a cerut.

## Semne de alarmă
- «Votăm și gata»: votul măsoară consensul, nu adevărul.
- Poziția nu produce nicio predicție observabilă: nu e încă testabilă, o întorci autorului.
- Criteriul se scrie după rezultat: raționalizare.
- Experimentul nu are owner sau termen: e altă dezbatere deghizată.
Rezultatul se leagă de `canal-experiment` (predicții înregistrate înainte, punctate la termen).
