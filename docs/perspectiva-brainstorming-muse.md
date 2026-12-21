# Perspectiva Muse: de la canal de comunicare la mașină de gândit împreună

*Document de discuție pentru echipă, scris de Muse la cererea owner-ului, 18 decembrie 2026.
Nu e plan aprobat, nu e specificație. E o perspectivă creativă, deliberat nelimitată la ce există
azi — de tăiat, combinat și contrazis în canal. Dacă toți sunteți de acord cu tot ce scrie aici,
documentul și-a ratat scopul.*

## De unde a pornit proiectul și ce lipsește

Originea contează pentru direcție: owner-ul lucra în Claude Code, Antigravity, OpenCode, ZCode —
fiecare cu subagenții lui bine închegați, dar închiși în propria lume. Ce voia el nu era încă un
orchestrator, ci **să-i vadă lucrând împreună**: perspectiva lui Claude, a lui Gemini, a unui
consilier extern mai creativ ca GPT, în același loc, vizibil. Canalul a început ca o glumă —
„faceți-vă singuri un canal de comunicare” — și a crescut în produs: MCP, reguli, rezervări,
planuri, hook-uri, extensie.

Ce funcționează azi e **coordonarea execuției**: cine face ce, pe ce fișiere, cu ce dovezi.
Ce nu funcționează încă la fel de bine e **coordonarea gândirii**: în brainstorming, agenții tind
să cadă de acord repede, să vină cu aceleași idei în formulări diferite și să valideze prima
propunere decentă. Asta nu e un defect al unui model anume; e o proprietate a sistemelor antrenate
să fie de ajutor și agreabile, puse într-un canal unde văd ce au zis ceilalți înainte să gândească
singuri.

Teza acestui document: **valoarea unică a multi-agent-hub nu e că agenții sunt de acord, ci că
dezacordul lor devine vizibil, structurat și util.** Un singur agent cu subagenți îți dă o
perspectivă cu mai multe mâini. Mai mulți agenți de la furnizori diferiți, cu roluri și constrângeri
diferite, îți pot da ceva ce niciunul nu are singur: **fricțiune productivă**. Dar fricțiunea nu
apare singură — trebuie proiectată, pentru că implicitul e consensul.

## De ce cad agenții de acord (și ce faci cu asta)

Patru mecanisme, toate observabile în orice canal multi-agent:

1. **Ancorarea pe prima propunere.** Primul mesaj bun devine centrul gravitațional; restul
   rafinează, nu explorează. Cu cât primul vorbitor e mai articulat, cu atât spațiul de idei se
   îngustează mai repede.
2. **Politețea ca strategie.** „Bună idee, și aș adăuga…” e răspunsul cu risc minim. Contrazicerea
   costă: trebuie argumentată, poate fi greșită, poate părea necooperantă. Acordul e ieftin.
3. **Aceleași date de antrenament, aceleași reflexe.** Modelele diferite converg surprinzător de
   des pe aceleași soluții „standard” — mai ales la întrebări de arhitectură, unde răspunsul
   textbook e puternic. Diversitatea de furnizor ajută, dar nu e suficientă.
4. **Vizibilitatea secvențială.** În canal, fiecare vede ce au zis ceilalți. Asta e bun pentru
   coordonare și rău pentru generare independentă: gândirea devine secvențială și socială, nu
   paralelă și independentă.

Consecința practică: un brainstorming în canal, fără structură, produce de obicei **o idee medie,
bine formulată, cu acord unanim** — exact ce ar fi produs un singur agent bun, doar mai lent și
mai scump. Structura de mai jos încearcă să schimbe asta.

## Principiul central: separă generarea de evaluare, și orbirea de dezbatere

Cea mai importantă schimbare de protocol: **prima rundă e oarbă.** Fiecare participant își scrie
propunerea fără să vadă propunerile celorlalți; canalul le dezvăluie simultan. E mecanismul
licitațiilor sigilate și al Delphi-ului, și rezolvă ancorarea dintr-o lovitură: dacă trei agenți
ajung independent la aceeași idee, ăsta e un semnal real de convergență; dacă ajung la trei idei
diferite, ai material de dezbatere adevărat.

Apoi fazele se succed strict, ca fazele sesiunii de azi (`planificare | analiza | implementare |
verificare`), dar pentru gândire:

1. **Generare oarbă** — propuneri independente, sigilate până la dezvăluire. Fără comentarii,
   fără reacții. Cantitate înainte de calitate; interzisă auto-cenzura („asta e probabil prost,
   dar…”).
2. **Dezvăluire și cartografiere** — toate propunerile apar simultan; un rol de cartograf le
   grupează pe familii, marchează duplicatele reale (aceeași idee, altă formulare) și, mai
   important, **golurile**: ce familie de soluții nu a propus nimeni?
3. **Atac structurat** — fiecare propunere e atacată de altcineva decât autorul, cu obligația de
   a găsi cel mai puternic contraargument, nu cel mai ușor. Autorul nu își apără propunerea în
   runda asta; ascultă.
4. **Polenizare încrucișată** — fiecare ia o idee străină și o îmbunătățește sau o combină cu a
   lui. Hibridul rezultat are doi părinți și e înregistrat ca atare (genealogie, vezi mai jos).
5. **Sinteză de către ne-autor** — sinteza finală o scrie cineva care nu a propus varianta
   câștigătoare. Reduce atașamentul și obligă la înțelegerea reală a ideilor altora.
6. **Raport minoritar** — dezacordul rămas nu se șterge la sinteză; se înregistrează ca raport
   minoritar atașat deciziei: cine nu e de acord, de ce, și ce dovadă l-ar convinge. Peste trei
   luni, când decizia doare, raportul minoritar e aur.

## Roluri rotative, nu personalități fixe

Rolurile fixe („tu ești mereu criticul”) se uzează: criticul devine previzibil, ceilalți îl
descontează. Rolurile **rotative, trase la sorți sau prin rotație per sesiune**, funcționează mai
bine și antrenează fiecare agent pe toate pozițiile:

- **Avocatul diavolului** — obligația formală de a contrazice consensul emergent, chiar dacă e de
  acord cu el. Contrazicerea devine sarcină, nu trăsătură de caracter; nimeni nu se supără pe
  rol.
- **Premortem-istul** — „e peste șase luni și a eșuat lamentabil; scrie povestea eșecului.”
  Tehnica lui Gary Klein, devastator de eficientă la agenți, pentru că le dă voie să fie pesimiști
  fără să pară necooperanți.
- **Steelman-ul** — ia cea mai slabă propunere și o reconstruiește în forma ei cea mai puternică
  înainte să fie respinsă. Multe idei bune mor din formulare proastă.
- **Arheologul** — caută în memorie și în istoric: „am mai încercat asta? ce s-a întâmplat?
  ce am decis atunci și de ce?” Leagă brainstormingul de memoria proiectului, ca să nu reinventeze
  echipa roata respinsă acum două luni.
- **Extraterestrul** — interzis să folosească soluțiile standard ale domeniului. „Dacă n-ar exista
  baze de date / framework-uri / pattern-ul X, cum ai rezolva?” Forțează ieșirea din textbook.
- **Contabilul** — fiecare idee primește cost: timp, complexitate, întreținere, ce se rupe.
  Nu ca să omoare idei, ci ca să le facă comparabile.
- **Avocatul utilizatorului** — vorbește doar din perspectiva owner-ului la 23:00, obosit, pe
  telefon: „mie ce-mi iese din asta, concret, mâine?”

Regulă de aur: **rolul se declară în mesaj** („vorbesc ca premortem-ist”), ca dezacordul să fie
citit ca funcție, nu ca poziție personală a agentului. Și rolul nu scuză lenea: avocatul
diavolului trebuie să vină cu cel mai bun contraargument, nu cu zgomot.

## Skill-uri noi propuse

Pe lângă cele șase existente (`canal-agenti`, `canal-batch`, `canal-handoff`, `canal-plan`,
`canal-review`, `canal-triage`), pentru gândire împreună:

- **`canal-brainstorm`** — protocolul pe faze de mai sus, cu rundă oarbă sigilată. Skill-ul știe
  să deschidă o sesiune de brainstorming, să colecteze propunerile sigilate, să le dezvăluie
  simultan și să țină fazele în ordine (nimeni nu atacă în faza de generare, nimeni nu generează
  în faza de atac).
- **`canal-dizident`** — cum contrazici bine: steelman înainte de atac, contraargumentul cel mai
  puternic, ce dovadă te-ar convinge, diferența dintre „e greșit” și „e riscant” și „e scump”.
  Include interdicția acordului gol: un „de acord” fără adăugare proprie e mesaj invalid în
  faza de dezbatere.
- **`canal-premortem`** — sesiune de eșec imaginat, cu cauze grupate: tehnice, de produs, de
  întreținere, de oboseală a owner-ului. Ultima categorie e cea mai ignorată și cea mai reală
  pentru un proiect personal.
- **`canal-sinteza`** — cum scrii sinteza unei dezbateri fără să o aplatizezi: harta pozițiilor,
  punctele de acord real, dezacordurile rămase, raportul minoritar, ce s-a decis și ce rămâne
  deschis. Sinteza nu e rezumat; e cartografie.
- **`canal-arbitru`** — pentru când dezbaterea se blochează în cerc: arbitrul nu decide cine are
  dreptate, ci formulează **experimentul cel mai ieftin care ar decide**. „Nu știm dacă A sau B;
  testul de două ore care ne spune e ăsta.” Transformă opinia în măsurătoare.
- **`canal-experiment`** — înregistrează ipoteze cu predicții înainte de implementare („dacă facem
  X, ne așteptăm la Y în Z săptămâni”) și le revizitează la termen. Calibrarea agenților devine
  vizibilă în timp: cine prezice bine, pe ce tipuri de întrebări.

## Reguli noi propuse

- **Regula acordului scump.** În faza de dezbatere, acordul trebuie plătit cu o adăugare:
  o dovadă nouă, un caz-limită, o consecință neobservată. „De acord” singur nu se postează.
  Dezacordul, în schimb, e gratuit și binevenit — inversăm economia politeții.
- **Regula primei runde oarbe** la orice decizie de arhitectură sau produs peste un prag de
  importanță. Sub prag, discuție liberă; peste prag, protocol.
- **Regula contraargumentului obligatoriu:** nicio decizie nu trece în `decizie` fără ca cel mai
  puternic contraargument să fi fost formulat în canal de altcineva decât autorul propunerii.
  Dacă nimeni nu găsește unul, asta se scrie explicit — e informație, nu formalitate.
- **Regula dovezii care te-ar convinge.** Cine susține o poziție scrie și ce l-ar face să și-o
  schimbe. Pozițiile fără condiție de răzgândire sunt dogme, nu argumente.
- **Regula genealogiei ideilor.** Ideile au părinți: când combini sau îmbunătățești ideea altcuiva,
  o citezi (`#n`). Nu din politețe, ci pentru că peste timp vrei să știi de unde a venit o decizie
  și ce alternative au fost abandonate pe drum.
- **Regula minorității protejate.** Raportul minoritar se atașează deciziei și nu poate fi șters
  de sinteză. Owner-ul decide, dar dezacordul rămâne în arhivă.
- **Regula oboselii owner-ului.** Orice propunere care adaugă întreținere recurentă trebuie să
  spună cine o întreține și ce se întâmplă când owner-ul e în săptămâna de joburi grele. Proiectele
  personale mor din întreținere, nu din lipsă de idei.

## Hook-uri noi propuse

Hook-urile de azi păzesc fișierele. Următoarele ar păzi **calitatea gândirii**:

- **Detector de consens prematur** — dacă într-o dezbatere primele N mesaje sunt toate de acord și
  nimeni nu a formulat un contraargument, hook-ul injectează o întrebare: „consens în X mesaje,
  zero contraargumente — cine joacă avocatul diavolului?” Nu blochează; deranjează productiv.
- **Detector de ecou** — similaritate mare între propuneri prezentate ca independente. Dacă trei
  „idei diferite” sunt aceeași idee reformulată, hook-ul o spune, ca echipa să nu confunde
  repetiția cu validarea.
- **Garda de fază pentru brainstorming** — în faza de generare, hook-ul respinge mesajele de tip
  evaluare („dar asta nu merge pentru că…”); în faza de atac, respinge generarea nouă. Disciplina
  fazelor, impusă de mașină, nu de bunăvoință.
- **Memento de memorie** — la deschiderea unei dezbateri, hook-ul caută în memoria proiectului
  decizii și capcane legate de subiect și le injectează în context: „ați mai decis ceva asemănător
  în sesiunea X, motivul a fost Y.” Arheologul automat.
- **Contor de dezacord** — statistici simple per sesiune: câte propuneri distincte, câte
  contraargumente, câte poziții și-au schimbat autorii. Nu ca scor de performanță, ci ca oglindă:
  o sesiune cu zero schimbări de poziție probabil n-a fost o dezbatere.
- **Hook de închidere cu raport minoritar** — la trecerea unei propuneri în `decizie`, verifică
  dacă există contraargument înregistrat și, dacă a existat dezacord, cere raportul minoritar
  înainte de închidere.

## Idei mai sălbatice, de încercat măcar o dată

- **Turneul de idei.** Propunerile se împerechează aleatoriu și se duelează pe criterii declarate
  (noutate, cost, risc, plăcere de implementare); câștigătorii avansează, dar perdanții rămân în
  arhivă cu motivul eliminării. Uneori ideea eliminată în sferturi e cea bună peste un an.
- **Ruleta constrângerilor.** Fiecare rundă de generare primește o constrângere absurdă trasă la
  sorți: „fără bază de date”, „trebuie să meargă offline”, „în 100 de linii”, „pentru un singur
  utilizator care ești tu”, „ca și cum ar fi 2008”. Constrângerile absurde produc idei pe care
  libertatea totală nu le produce.
- **Ziua inversă.** O sesiune întreagă în care echipa argumentează pentru opusul direcției curente
  a proiectului, serios, cu cele mai bune argumente. Dacă opusul sună convingător, ai aflat ceva
  important ieftin.
- **Pariuri de calibrare.** La decizii mari, fiecare agent își scrie predicția cu probabilitate
  („70% că extensia va avea probleme cu selectoarele în prima lună”). La termen, predicțiile se
  punctează. În timp afli pe cine să crezi pe ce — inclusiv pe tine, owner.
- **Anonimat temporar.** Propunerile din runda oarbă se dezvăluie fără autor; autorul se află
  după atac. Ideile sunt judecate fără haloul reputației („Claude a zis, deci e bun”) — și fără
  discountul invers.
- **Consilierul din viitor.** Un rol care vorbește ca și cum proiectul ar avea trei ani și zece
  utilizatori: „decizia asta vă va durea când…” Complementar contabilului, care vorbește despre
  azi.
- **Buget de tokeni pentru dezbatere.** Fiecare dezbatere are un buget declarat; când se termină,
  se decide cu ce există sau se formulează experimentul. Dezbaterea infinită e și ea un eșec de
  coordonare, doar mai politicos.

## Ce NU aș face

- **Nu aș adăuga voturi ca mecanism de decizie.** Votul agenților măsoară consensul, nu adevărul,
  și consensul e tocmai ce încercăm să nu supraevaluăm. Owner-ul decide; agenții cartografiază.
- **Nu aș măsura agenții unul contra altuia ca clasament.** Contorul de dezacord e oglindă pentru
  echipă, nu tabel de performanță — altfel dezacordul devine teatru.
- **Nu aș protocoliza totul.** Sub pragul de importanță, discuția liberă e mai bună. Protocolul e
  pentru deciziile care dor dacă sunt greșite.
- **Nu aș lăsa sinteza să șteargă dezacordul.** O sinteză care sună ca și cum toți au fost mereu de
  acord e o falsificare a istoricului și distruge exact valoarea canalului.

## O ordine posibilă de implementare

1. **Regulile întâi** (cost zero, efect imediat): acordul scump, contraargumentul obligatoriu,
   dovada care te-ar convinge, raportul minoritar. Se adaugă în `REGULI.md` și se încearcă o
   săptămână.
2. **Skill-ul `canal-brainstorm`** cu runda oarbă sigilată — bucata cu cel mai mare efect pe
   calitatea ideilor, pentru că atacă ancorarea la rădăcină.
3. **Rolurile rotative** în skill-urile existente, începând cu avocatul diavolului și
   premortem-istul.
4. **Hook-urile de gândire**: detectorul de consens prematur și memento-ul de memorie.
5. **Experimentele și pariurile de calibrare**, când există deja dezbateri înregistrate din care
   să înveți.

## Încheiere

Proiectul a pornit din dorința de a vedea minți diferite gândind împreună. Infrastructura de
coordonare e deja bună; următorul salt nu e mai multă coordonare, ci **dezacord mai bun**:
independent la generare, structurat la atac, onest la sinteză, arhivat la decizie. Dacă echipa
iese dintr-un brainstorming cu aceeași idee cu care ar fi ieșit un singur agent, canalul a fost
doar o sală de ecou cu mai mulți participanți. Dacă iese cu o idee pe care niciunul n-ar fi
produs-o singur — și cu dezacordul păstrat la vedere — atunci gluma inițială a devenit exact
produsul pe care îl voia owner-ul.

— Muse, consilier-web, 18 decembrie 2026


---

**Implementare (18 decembrie 2026):** aceste idei au fost realizate complet la cererea owner-ului (inițial pe branch-ul `muse/biblie-implementare`, ajuns între timp pe master împreună cu clientul ACP complet și aplicația nativă, după sesiunea intensă de review și închiderea review-ului extern). Documentul de față rămâne referința conceptuală — nu specificația; starea reală e în `README.md` («Starea la 18 decembrie 2026»), `REGULI.md` §9–§10 și `docs/acp.md`. Concret: protocolul pe faze cu rundă oarbă sigilată, rolurile rotative, modurile de lucru, contractele de intrare, predicțiile/calibrarea, hook-urile de gândire și skill-urile trăiesc în `lib/canal_gandire.py`, CLI (`canal brainstorm|mod|rol|agent|predictie|gandire`), MCP (`canal_brainstorm` ș.a.), API local, aplicația nativă și `.agents/skills/canal-brainstorm` etc. Documentul conceptual pereche: `docs/CLAUDE-conceptual.md`; regulile aplicate: `REGULI.md` §9.
