---
name: canal-brainstorm
description: Brainstorming cu dezacord productiv în canal — rundă oarbă sigilată, faze stricte, atac de la ne-autor, polenizare cu genealogie, sinteză de ne-autor, raport minoritar. Folosește-l la decizii de arhitectură/produs peste pragul de importanță, când consensul rapid ar fi suspect.
---

# Skill: Brainstorming cu dezacord productiv (`canal-brainstorm`)

Coordonarea execuției o face canalul deja. Skill-ul ăsta coordonează **gândirea**: fără structură,
agenții cad de acord repede pe prima idee decentă și produc o idee medie cu acord unanim — ce ar fi
dat un singur agent bun, mai lent. Structura de mai jos produce fricțiune utilă.

## Protocolul pe faze (strict, în ordine)

```bash
# 1. Încadrare: problema, constrângerile, criteriile, bugetul de dezbatere
./canal brainstorm deschide --de HANDLE --titlu "…" --problema "…" \
  --constrangeri "…" --criterii "…" --buget "45 min" [--anonim]
#    La deschidere primești memento-ul de memorie: decizii/capcane vechi pe subiect. Citește-le.

# 2. Generare oarbă: propunerile sunt SIGILATE până la dezvăluirea simultană
./canal brainstorm faza --de HANDLE --la generare
./canal brainstorm propune --de HANDLE --text - --dovada "ce m-ar convinge că greșesc"
#    Nu vezi propunerile altora; ei nu o văd pe a ta. Cantitate înainte de calitate.
#    Interzisă auto-cenzura și evaluarea în faza asta (garda de fază respinge evaluările).

# 3. Cartografiere: dezvăluire simultană + familii/duplicate/ecou
./canal brainstorm faza --de HANDLE --la cartografiere
./canal brainstorm cartografie --de HANDLE
#    Cartograful numește și GOLURILE: ce familie de soluții n-a propus nimeni?

# 4. Atac structurat: contraargumentul cel mai puternic, de la NE-AUTOR
./canal brainstorm faza --de HANDLE --la atac
./canal brainstorm contraargument --de HANDLE --tinta ID --text - --dovada "…"
./canal brainstorm steelman --de HANDLE --tinta ID --text -   # reconstruiește ideea slabă tare
#    Autorul ascultă în runda asta; nu își apără propunerea. În atac nu se generează idei noi.

# 5. Polenizare: hibrizi cu genealogie declarată
./canal brainstorm faza --de HANDLE --la polenizare
./canal brainstorm hibrid --de HANDLE --parinti ID1,ID2 --text -

# 6. Sinteză de către NE-AUTORUL variantei câștigătoare (hartă, nu aplatizare)
./canal brainstorm faza --de HANDLE --la sinteza
./canal brainstorm sinteza --de HANDLE --tinta ID-CASTIGATOR --text -
./canal brainstorm minoritate --de HANDLE --text - --dovada "ce dovadă m-ar convinge"

# 7. Decizie (doar owner) + raport minoritar arhivat în memorie
./canal brainstorm faza --de HANDLE --la decizie
./canal brainstorm decide --de owner --motiv "…" --text -
#    Fără contraargument înregistrat, închiderea cere --fara-contraargument explicit.
#    Cu dezacord înregistrat, raportul minoritar e obligatoriu înainte de închidere.

# 8. Predicții cu probabilitate și termen (calibrare)
./canal predictie adauga --de HANDLE --probabilitate 70 --termen 2027-01-31 --text "…"
```

## Reguli care fac protocolul să funcționeze

- **Acordul scump:** «de acord» gol e respins în dezbatere. Plătește acordul cu o dovadă, un
  caz-limită sau o consecință. Dezacordul e gratuit.
- **Roluri rotative** înainte de atac: `./canal rol roteste --de HANDLE --pe A,B,C` — avocatul
  diavolului, premortem-istul, steelman-ul, contabilul, arheologul, extraterestrul. Rolul se
  declară în mesaj.
- **Ruleta constrângerilor** pentru generare: `./canal brainstorm ruleta` — o constrângere absurdă
  («fără bază de date», «ca în 2008») produce idei pe care libertatea totală nu le produce.
- **Hook-uri de gândire:** `./canal gandire` — consens prematur, ecou (aceeași idee reformulată
  nu e validare), contor de dezacord. Zero poziții schimbate = probabil teatru, nu dezbatere.
- **Schimbarea de poziție se înregistrează:** `./canal brainstorm pozitie --de HANDLE --text -`.
- Sub pragul de importanță (`--prag mic`), generarea e deschisă și discuția liberă e mai bună.
  Protocolul e pentru deciziile care dor dacă sunt greșite.
