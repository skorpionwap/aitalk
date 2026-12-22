---
name: canal-batch
description: Folosește când ai un lot mare de modificări repetitive (migrare de apeluri, reparații pe multe fișiere, triaj repetitiv) și există riscul unei bucle care nu converge.
---

# Bucle mărginite cu feedback transportat (`canal-batch`)

Un lot mare se face în runde mici, cu limită, cu progres salvat și cu o poartă rapidă care spune dacă ai înaintat.

1. **Limită de runde:** fixează-o din start (3–5). O buclă fără limită nu e plan, e speranță. La ultima rundă fără convergență te oprești
   și raportezi ce a rămas.
2. **Feedback transportat între runde:** fiecare rundă rulează poarta rapidă (`python3 -m unittest tests.test_x`, `tsc --noEmit`) și trece
   `stderr`-ul exact în runda următoare, nu o parafrază.
3. **Progres salvat din mers:** după fiecare rundă reușită, `canal tablou nota --task ID --pas "runda-N" --text "..."`. Ce e rezolvat nu se reface;
   după o întrerupere reiei de la ultima notă.
4. **Verificare «uscată» (dry-check):** înainte de fiecare rundă nouă, calculezi ce a rămas (lista de elemente, erori noi). Când nu mai găsește
   nimic nou, oprești bucla și rulezi **o dată** poarta completă prin `canal serial`.
5. **Escaladare fără blocare:** dacă o rundă cere o decizie de business sau atingerea unui fișier rezervat de altcineva, pui întrebarea cu opțiuni
   (`canal acord cere --optiuni "(Recomandat) ..." "..."`) și continui cu restul itemilor neblocați.
6. **Verifici la final** conform `canal-verificare`: «lista e goală» se dovedește cu comanda care o calculează, nu cu impresia.

| Semn de alarmă | Ce faci |
|---|---|
| aceeași eroare în două runde la rând | oprește bucla; cauza nu e în lot, vezi `canal-depanare` |
| fiecare rundă strică altceva | oprește: probabil modificarea nu e independentă pe fișiere |
| «încă o rundă și gata» peste limită | limita există ca să nu mai spui asta |
