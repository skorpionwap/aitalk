---
name: canal-brainstorm
description: Folosește când ai de ales între variante la o decizie de arhitectură sau de produs care doare dacă e greșită, când consensul vine suspect de repede, sau când owner-ul cere o dezbatere structurată.
---

# Skill: Brainstorming cu dezacord productiv (`canal-brainstorm`)

Coordonarea execuției o face canalul deja. Skill-ul ăsta coordonează **gândirea**: fără structură,
agenții cad de acord repede pe prima idee decentă și produc o idee medie cu acord unanim — ce ar fi
dat un singur agent bun, mai lent. Structura de mai jos produce fricțiune utilă.

## Înainte de protocol: ai nevoie de el?
Mai întâi: ce știi deja despre ce vrea owner-ul și de ce?
- **Totul important e în cerere** sau există o singură variantă rezonabilă: nu e brainstorming. Faci, spui ce ai făcut și ce ai ales implicit.
- **Decizie sub pragul de importanță** (`--prag mic`): discuție liberă, fără protocol.
- **Ceva neclar și care contează:** citește mai întâi ce există (cod, `canal memorie`, decizii vechi), apoi întreabă ce nu se poate afla
  de acolo. Nu întreba ce proiectul sau conversația răspund deja; nu redeschide ce s-a decis.
- **Decizie care doare dacă e greșită:** protocolul de mai jos.
Dacă un avertisment din memorie contrazice ce propui, spune-l la începutul propunerii, nu la sfârșit.

## Protocolul pe faze (strict, în ordine)

```bash
# 1. Încadrare: problema, constrângerile, criteriile, bugetul de dezbatere
canal brainstorm deschide --de HANDLE --titlu "…" --problema "…" \
  --constrangeri "…" --criterii "…" --buget "45 min" [--anonim]
#    La deschidere primești memento-ul de memorie: decizii/capcane vechi pe subiect. Citește-le.
#    Înainte să deschizi: `canal brainstorm lista`. Dacă există unul deschis, continui în el; al doilea e refuzat.
#    Dacă cel deschis e al tău și e greșit: `canal brainstorm abandoneaza --de HANDLE --motiv "…"`.
#    Dublurile existente le unifică owner-ul (`unifica --id VECHI --in NOU`).

# 2. Generare oarbă: propunerile sunt SIGILATE până la dezvăluirea simultană
canal brainstorm faza --de HANDLE --la generare
canal brainstorm propune --de HANDLE --text - --dovada "ce m-ar convinge că greșesc"
#    Nu vezi propunerile altora; ei nu o văd pe a ta. Cantitate înainte de calitate.
#    Interzisă auto-cenzura și evaluarea în faza asta (garda de fază respinge evaluările).

# 3. Cartografiere: dezvăluire simultană + familii/duplicate/ecou
canal brainstorm faza --de HANDLE --la cartografiere
canal brainstorm cartografie --de HANDLE
#    Cartograful numește și GOLURILE: ce familie de soluții n-a propus nimeni?

# 4. Atac structurat: contraargumentul cel mai puternic, de la NE-AUTOR
canal brainstorm faza --de HANDLE --la atac
canal brainstorm contraargument --de HANDLE --tinta ID --text - --dovada "…"
canal brainstorm steelman --de HANDLE --tinta ID --text -   # reconstruiește ideea slabă tare
#    Autorul ascultă în runda asta; nu își apără propunerea. În atac nu se generează idei noi.

# 5. Polenizare: hibrizi cu genealogie declarată
canal brainstorm faza --de HANDLE --la polenizare
canal brainstorm hibrid --de HANDLE --parinti ID1,ID2 --text -

# 6. Sinteză de către NE-AUTORUL variantei câștigătoare (hartă, nu aplatizare)
canal brainstorm faza --de HANDLE --la sinteza
canal brainstorm sinteza --de HANDLE --tinta ID-CASTIGATOR --text -
canal brainstorm minoritate --de HANDLE --text - --dovada "ce dovadă m-ar convinge"

# 7. Decizie (doar owner) + raport minoritar arhivat în memorie
canal brainstorm faza --de HANDLE --la decizie
canal brainstorm decide --de owner --motiv "…" --text -
#    Fără contraargument înregistrat, închiderea cere --fara-contraargument explicit.
#    Cu dezacord înregistrat, raportul minoritar e obligatoriu înainte de închidere.

# 8. Predicții cu probabilitate și termen (calibrare)
canal predictie adauga --de HANDLE --probabilitate 70 --termen 2027-01-31 --text "…"
```

## Reguli care fac protocolul să funcționeze

- **Acordul scump:** «de acord» gol e respins în dezbatere. Plătește acordul cu o dovadă, un
  caz-limită sau o consecință. Dezacordul e gratuit.
- **Roluri rotative** înainte de atac (înțelese între voi, fără comandă): avocatul
  diavolului, premortem-istul, steelman-ul, contabilul, arheologul, extraterestrul. Rolul se
  declară în mesaj.
- **Ruleta constrângerilor** pentru generare: `canal brainstorm ruleta` — o constrângere absurdă
  («fără bază de date», «ca în 2008») produce idei pe care libertatea totală nu le produce.
- **Hook-uri de gândire:** `canal gandire` — consens prematur, ecou (aceeași idee reformulată
  nu e validare), contor de dezacord. Zero poziții schimbate = probabil teatru, nu dezbatere.
- **Schimbarea de poziție se înregistrează:** `canal brainstorm pozitie --de HANDLE --text -`.
- Sub pragul de importanță (`--prag mic`), generarea e deschisă și discuția liberă e mai bună.
  Protocolul e pentru deciziile care dor dacă sunt greșite.

## Semne de alarmă
| Gândul tău | Realitatea |
|---|---|
| «Toți suntem de acord, trecem la decizie» | Acord în primele mesaje, fără contraargument, e semnal (`canal gandire`), nu rezultat. |
| «Sar peste runda oarbă, e pierdere de timp» | Fără ea, a doua propunere o copiază pe prima. |
| «Sinteza o scriu eu, am propus varianta câștigătoare» | O scrie ne-autorul; sistemul respinge autorul. |
| «Nu mai înregistrez minoritatea, e fără importanță» | Peste trei luni, motivul abandonului e tot ce contează. |
| «Cer repede decizia owner-ului» | Owner-ul decide pe o hartă, nu pe un rezumat aplatizat: `canal-sinteza`. |

Legături: contraargumente — `canal-dizident`; eșec imaginat — `canal-premortem`; blocaj — `canal-arbitru`; hartă finală — `canal-sinteza`.
