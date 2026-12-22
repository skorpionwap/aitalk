---
name: canal-depanare
description: Folosește la orice bug, test care pică, build rupt sau comportament neașteptat, înainte să propui sau să aplici o reparație; mai ales sub presiune, după o reparație care n-a mers, sau când «știi» deja cauza.
---

# Depanare sistematică (`canal-depanare`)

**Principiu:** găsești cauza rădăcină înainte să repari. Reparația de simptom e eșec.

## Legea de fier
```
NICIO REPARAȚIE FĂRĂ CAUZĂ RĂDĂCINĂ INVESTIGATĂ
```
Dacă n-ai terminat faza 1, nu ai voie să propui reparații. Se aplică și «bug-urilor simple», și când ești grăbit.

## Faza 1 — Cauza
1. **Citește mesajul de eroare întreg:** stack trace, linii, coduri. De multe ori conține răspunsul.
2. **Reproduc-o consecvent.** Pași exacți, la fiecare rulare? Dacă nu e reproductibilă, adună date, nu ghici.
3. **Ce s-a schimbat?** `git diff`, commit-uri recente, configurări, mediu.
4. **La sisteme cu mai multe componente** (UI → API → bază → agent ACP): înainte de reparații adaugă observare la
   fiecare graniță (ce intră, ce iese) și rulează o dată ca să vezi UNDE se rupe, apoi cercetezi acea componentă.
5. **Urmărește datele înapoi:** de unde vine valoarea greșită? Cine a chemat cu ea? Repari la sursă, nu la simptom.

## Faza 2 — Tipare
Găsește cod asemănător care merge; compară cu cel stricat; listează fiecare diferență, oricât de mică; înțelege
dependențele (configurări, presupuneri). Nu spune «asta nu poate conta».

## Faza 3 — Ipoteză
Scrie o singură ipoteză: «Cred că X e cauza, pentru că Y.» Testeaz-o cu cea mai mică schimbare posibilă, o variabilă
odată. N-a mers? Ipoteză nouă, nu o a doua reparație peste prima. Când nu știi: spune «nu înțeleg X», nu mima.

## Faza 4 — Reparația
1. **Test care pică** (cea mai simplă reproducere). Fără el nu repari.
2. **O singură reparație** pentru cauza găsită. Fără «și cât sunt aici» și fără refactorizări amestecate.
3. **Verifică** prin `canal-verificare`: testul trece, restul nu s-a stricat, simptomul inițial a dispărut.
4. **Dacă n-a mers:** numără încercările. Sub 3: înapoi la faza 1 cu ce ai aflat. **3 sau mai multe: STOP.**
   Nu există reparația a patra fără discuție despre arhitectură: fiecare reparație a scos la iveală altă problemă în
   alt loc? Cere refactorizare masivă? Atunci problema e designul, nu bug-ul. Postează în canal (`--tip intrebare`,
   cu ce ai încercat și ce ai aflat) și treci prin `canal-plan`; nu continua singur.

## În canal
- Mai mulți agenți pe același bug: `canal-triage` (zone disjuncte, confirmat/infirmat/necunoscut).
- O capcană reprodusă sau o cauză rădăcină neevidentă se salvează pe loc:
  `canal memorie adauga --de H --tip capcana --titlu "…" --text -` (cu sursa: `fișier:linie` sau `#n`).
- Ce ai infirmat se notează pe tablou (`canal tablou nota`), ca ceilalți să nu refacă aceeași pistă.

## Semne de alarmă — oprește-te și reia faza 1
- «Încerc repede X și vedem»; «schimb mai multe lucruri și rulez»
- «Nu-l reproduc, dar cred că știu cauza»
- «Probabil e Y» fără să fi citit eroarea
- propui soluția înainte să fi urmărit datele
- «încă o încercare» după două eșecuri

## Scuze și realitate
| Scuza | Realitatea |
|---|---|
| «E simplu, nu merită proces» | Bug-urile simple au cauze rădăcină la fel ca cele complicate. |
| «Urgență, nu e timp» | Sistematic e mai rapid decât tatonarea. |
| «Încerc întâi și apoi investighez» | Prima reparație stabilește tiparul: faci bine de la început. |
| «Test după ce confirm că merge» | Fără test nu poți dovedi că merge. |
| «Mai multe reparații odată economisesc timp» | Nu poți izola ce a funcționat și creezi bug-uri noi. |
| «Văd problema, o repar direct» | A vedea simptomul nu e a înțelege cauza. |
