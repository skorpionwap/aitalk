---
name: canal-batch
description: Pattern de bucle mărginite cu feedback transportat (stderr/erori) și dry-check pentru migrări sau loturi mari în canal-agenti.
---

# Bucle mărginite cu feedback transportat (`W8`)

Folosește acest pattern când ai un lot mare (ex. migrare de call-site-uri, reparații pe multe fișiere, triaj repetitiv):

1. **Limită explicită de runde (`round cap`):** fixează din start un maxim (ex. `3–5` runde). Nu lăsa o buclă să meargă la infinit dacă nu converge.
2. **Feedback transportat între runde:** fiecare rundă rulează poarta rapidă (ex. `python3 -m unittest tests.test_x` sau `tsc --noEmit`) și transmite `stderr` / erorile exacte în runda următoare.
3. **Salvare progres din mers (`W2`):** după fiecare pas/rundă reușită, salvează `canal tablou nota --task ID --pas "runda-N" --text "..."` (ce e deja rezolvat nu se reface).
4. **Criteriu de oprire (`dry-check`):** înainte de fiecare rundă nouă, verifică dacă lista de elemente rămase / erori noi s-a golit; când `dry-check` nu mai găsește nimic nou, oprește bucla și rulează o dată poarta completă prin `canal serial`.
5. **Escaladare ne-blocantă (`W6`):** dacă o rundă cere o decizie de business sau atingerea altui fișier de către un subagent, pune întrebarea cu opțiuni (`canal acord cere --optiuni "(Recomandat) ..." "..."`) și continuă cu restul itemilor neblocați.
