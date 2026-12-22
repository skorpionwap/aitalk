---
name: canal-skiluri
description: Folosește când creezi un skill nou, modifici unul existent în `.agents/skills/`, sau vezi că agenții ocolesc un skill și vrei să afli de ce.
---

# Scrierea și testarea skilurilor (`canal-skiluri`)

Un skill e un ghid de referință pentru o tehnică dovedită, nu o poveste despre cum ai rezolvat o dată o problemă.
**Principiu:** dacă n-ai văzut un agent greșind fără skill, nu știi că skill-ul îl învață ce trebuie.

## Legea de fier
```
NICIUN SKILL NOU ȘI NICIO MODIFICARE FĂRĂ SĂ FI VĂZUT ÎNTÂI EȘECUL
```
Scrii scenariul, rulezi un agent **fără** skill, notezi cuvânt cu cuvânt ce face și ce scuze folosește, abia apoi scrii
skill-ul care contracarează exact scuzele acelea. Modificarea «mică» fără test e aceeași încălcare.
Detaliile metodei, cu scenarii de presiune, sunt în `references/testare.md`.

## Când se face un skill (și când nu)
- **Da:** tehnica nu era evidentă, o vei refolosi, o pot folosi și ceilalți agenți.
- **Nu:** soluție de o singură dată; practică standard documentată altundeva; convenție doar a unui proiect (aceea merge în
  `REGULI.md` sau în fișierul de instrucțiuni); constrângere pe care o poate impune codul (o validare, un hook) —
  automatizeaz-o, iar documentația o păstrezi pentru judecată.

## Forma fișierului
- Director `.agents/skills/NUME/SKILL.md`; `NUME` doar litere mici, cifre, cratime, identic cu `name:` din frontmatter.
  Prefixul `canal-` pentru skilurile canalului. Numește după acțiune sau ideea-cheie (`canal-depanare`, nu «canal-bug-uri»).
- **Frontmatter pe o singură linie per câmp** (aplicația îl parsează linie cu linie): `name:` și `description:`.
- **`description` spune doar CÂND se folosește**, începe cu «Folosește când …», descrie situații și simptome, are sub 500 de
  caractere. **Nu rezuma procesul.** Motivul: un agent care citește un rezumat al pașilor îl urmează pe el în loc să citească
  skill-ul; un skill care zicea «recenzie între sarcini» a primit o singură recenzie, deși corpul cerea două.
- Corpul pe care îl vor citi des: sub ~500 de cuvinte. Orice skill: sub 20 000 de octeți. Peste, mută referința în
  `references/*.md` și trimite la ea cu numele fișierului (nu cu `@`, care încarcă fișierul forțat).
- Trimiterile la alte skiluri: numele lor, cu marcaj clar: «**OBLIGATORIU:** folosește `canal-verificare`».
- Conținut: principiu pe 1–2 fraze; când se aplică și când nu; pașii sau tabelul de consultat; greșelile frecvente.
  Un singur exemplu bun bate cinci mediocre. Fără narațiune («în sesiunea din martie am găsit…»).

## Alege forma după felul eșecului observat
| Ce ai văzut fără skill | Forma potrivită | Forma greșită |
|---|---|---|
| Știe regula și o încalcă sub presiune | Lege de fier + tabel scuze/realitate + semne de alarmă | Sfaturi moi («preferă», «ia în considerare») |
| Respectă regula, dar rezultatul are forma greșită | Rețetă pozitivă: ce ESTE rezultatul, părțile lui, în ordine | Listă de interdicții |
| Omite un element cerut dintr-ceva ce produce deja | Câmp OBLIGATORIU în șablon | Reamintire în proză lângă șablon |
| Comportamentul depinde de o condiție | Condiție pe un predicat observabil («dacă există X…») | Regulă generală plus excepții |

Fără clauze de nuanță («nu face X, decât dacă contează»): redeschid negocierea. O excepție reală e propria ei condiție.

## Etanșarea împotriva scuzelor (doar pentru skiluri de disciplină)
Interzice explicit ocolurile, nu doar regula: «Șterge-l. Pornește de la zero. Fără excepții: nu-l păstra ca referință, nu-l
adapta». Adaugă la început: «Încălcarea literei regulii e încălcarea spiritului ei». Fiecare scuză observată intră într-un
tabel «Scuza | Realitatea» și într-o listă de semne de alarmă. Pune în `description` și simptomele momentului în care ești pe
cale să încalci regula.

## Lista de control (o bifezi la fiecare skill, nu în lot)
- [ ] Scenariu de presiune scris și rulat fără skill; scuzele notate (disciplină) sau golurile notate (tehnică/referință)
- [ ] `name` = numele directorului; `description` începe cu «Folosește când», pe o linie, sub 500 de caractere, fără proces
- [ ] Forma aleasă după felul eșecului (tabelul de mai sus)
- [ ] Același scenariu rulat CU skill: agentul respectă regula
- [ ] Scuze noi găsite → contracarate → rulat din nou
- [ ] `python3 -m unittest tests.test_skiluri` trece (verifică structura, dimensiunea, trimiterile)
- [ ] Skill-ul nou apare în tabelul «Ce skill se potrivește» din `canal-agenti` și în lista din `lib/canal_invitatie.py`

## Semne de alarmă
- «E doar o clarificare, n-are nevoie de test»
- «Skill-ul e evident de limpede» (limpede pentru tine nu e limpede pentru alt agent)
- scrii mai multe skiluri la rând și le testezi «la sfârșit»
- păstrezi textul netestat «ca ghid» în timp ce testezi
