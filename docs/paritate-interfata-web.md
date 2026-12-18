# Paritate interfață web ↔ aplicația nativă Tauri

*Reconstrucție 18 decembrie 2026, după respingerea primei interfețe native
(Tokyo Night, carduri): „Nu voi aproba ceva sub nivelul interfeței web actuale.”
Standardul: identitate vizuală identică cu `lib/ui/index.html`, paritate
funcțională completă cu panoul web, plus ACP și finisaj desktop.*

## Cum e făcută paritatea (nu o promisiune, un mecanism)

- **CSS-ul de bază e extras mecanic din web** (`desktop-tauri/src/styles.css`):
  aceleași variabile, culori Ubuntu, raze, pill-uri, avataruri pătrate.
  Stratul desktop (status bar, meniuri contextuale, paletă, focus) e adăugat
  la final, fără culori noi.
- **Rendererul markdown e portat 1:1** din web (`src/lib/md.ts`): mențiuni,
  `#n` clicabile, cod cu 📋, tabele, checkbox-uri, ancore de secțiune.
- **Aceleași date**: instantaneul complet din API-ul local v1
  (`GET /api/v1/sesiuni/{s}/stare`) e același obiect pe care web-ul îl consumă
  din `/api/state`, cu câmpurile ACP adiționale. Adaptorul HTTP
  (`src/api/http.ts`) mapează tot: culori participanți, istoric sarcini, DoD,
  subagenți, rulări active, setări, reguli.
- **Aceleași persistențe localStorage ca web**: `canal.theme`, `canal.s`,
  `canal.splitW`, `canal.hideOps`, `canal.cc.{lastSeen,seenDocs,seenBoardB,
  dismissedAtt,draft}.<sesiune>` + `canal.layout` (tab/panouri) și
  `canal.boardMode`.

## Identitate vizuală

- [x] Temă deschisă implicită, variabile identice web
      (`--bg:#f6f5f4 --chrome:#ede9e5 --panel:#fff --a:#e95420 --aub:#77216f …`)
- [x] Temă întunecată identică web, comutator ☾/☀ persistat
- [x] Font Ubuntu/system-ui, bază 14.5px/1.55 (densitatea vine din layout)
- [x] Header cu border-top 2px portocaliu; logo ◈ alb pe pătrat portocaliu rază 8
- [x] Avataruri pătrate rotunjite 32/9 și 24/7, inițiale albe pe culoarea agentului
- [x] Pill-uri rază 99, carduri rază 12, mesaje rază 11, dialoguri rază 14, scrollbar 6px
- [x] Emoji ca iconografie, ca în web
- [x] Tip mesaj pill lowercase (decizie ok, blocaj bad, propunere accent,
      întrebare warn, info panel3/dim)
- [x] Mesaj owner: bordură stânga 3px warn + gradient; mențiuni warn; diff ok/bad
- [x] Proceed verde `#16803d`

## Layout desktop

- [x] Header ca web: brand, selector sesiune, +Sesiune, 🗑, scop, pill fază,
      📁 proiect, pill înghețare, pill rulări, dreapta: +Invită agent, ↻,
      pill live SSE, ⌘K Caută, temă, ⏻ — plus controale panouri și meniu overflow ⋯
- [x] Workspace chat | splitter 6px | lucru; splitter drag 24–60% persistat,
      dublu-click resetează, mod citire 25% la „Extinde” în Documente
- [x] Panouri colapsabile cu scurtături (Ctrl+1 chat, Ctrl+2 lucru, Ctrl+I inspector)
- [x] Inspector extensibil în dreapta (detaliu sarcină cu acțiuni; extensibil la agent/document)
- [x] Status bar jos subțire: mod, agenți activi, aprobări în așteptare,
      conexiune, scurtături
- [x] Meniuri contextuale click-dreapta: sesiune, mesaj, document, agent
      (echipă + ACP), sarcină
- [x] Paletă Ctrl+K completă cu navigare săgeți+Enter (web nu o avea):
      tab-uri, documente, sarcini, agenți, mesaje
- [x] Focus vizibil, tooltip-uri cu scurtături (Alt+1…8 tab-uri)
- [x] Tab-uri: ⚡ Acum, 🤖 Agenți ACP, 📄 Documente, 🗂 Tablou & Recenzii,
      🧠 Brainstorming, 📡 Activitate, 📊 Consum, ⚙ Setări
      (doctor + registru ACP în Setări, ca să nu aglomerăm bara de tab-uri)
- [x] Badge-uri ca web (atenție, documente noi, tablou nou) + badge permisiuni
      pe Agenți ACP și avertizare buget pe Consum
- [x] Anti-tipare evitate: fără carduri mari umbrite peste tot, fără bule chat,
      fără hero, fără densitate mobil, permisiunile sunt carduri inline (nu modal),
      starea nu se pierde la navigare (drafturi/scroll/tab/document/panouri persistate)

## Paritate funcțională cu web-ul

### Chat
- [x] Filtre tip (propunere/întrebare/decizie/blocaj) + autor (toți/către mine/per agent colorat)
- [x] Căutare cu Enter-salt + highlight în rezultate
- [x] Fără-zgomot (persistat), doar-noi
- [x] Card mesaj complet: avatar, autor→destinatar, pill tip, #n, ↪ răspuns salt,
      ✓ de acord ack, 📌 Memorie pe decizie, răspunde la hover, oră relativă+tooltip,
      markdown complet cu cod+📋, mențiuni, #n clicabile, trunchiere fade >1100 + arată tot,
      doccard max 2, acks verde, owner/nou evidențiate
- [x] Newpill ↓N mesaje noi; lastSeen/citit cu marcare întârziată ca web
- [x] Composer complet: cine scrie→destinatar→tip, chip răspuns, textarea
      auto-resize + draft persistat per sesiune, Trimite, 📎 Doc, drag&drop fișier,
      prefix @consilier automat, Enter/Shift+Enter

### ⚡ Acum
- [x] Goalbox (scop clamp 3 linii, editează scop/fază, îngheață/deblochează build cu motiv)
- [x] Rulează acum (rulări active cu pid/comandă), Subagenți activi
- [x] Cere atenția ta: planuri în așteptare cu Proceed, acorduri aproba/refuza,
      întrebări, blocaje, recenzii nerezolvate, sarcini blocate,
      ascunde/restaurează/curăță persistat (aceeași logică de selecție ca web)
- [x] Documente recente (5, cu NOU), Echipă live (prezență dot, necitite,
      așteaptă sync, sarcina curentă, procent+bară culoarea agentului,
      🔔 nudge, ⏸/▶, 🗑 eliminare cu confirmare)
- [x] Progres plan & rulări teste (bară segmentată, ultimele rulări cu exit)
- [x] Permisiuni + elicitation ACP inline deasupra (extensie față de web)

### 📄 Documente
- [x] Listă 265px cu filtru + buton +Doc; secțiuni Planuri/Documente cu
      numărători și badge-uri plan/NOU
- [x] Reader markdown + TOC 215px cu ancore și scroll lin
- [x] Docbar: Trimite ca Plan, Extinde/Standard, Copiază, Editează+salvează
- [x] Plan banner: stare, selector versiuni, diff toggle, comentariu general,
      Trimite review, Proceed, salt la versiunea curentă
- [x] Graf faze din titlurile h2, diff box ok/bad cu contori +/-
- [x] Comentarii pe secțiuni: fire după titluri h2/h3, buton 💬 pe secțiune,
      rezolvă (cu notă)/redeschide, drafturi care supraviețuiesc re-render-ului
- [x] Highlight citate clicabil (salt la cardul comentariului)
- [x] Comentariu pe selecție: plan → comentariu salvat; document → observație în canal
- [x] Protecție anti-pierdere text: editarea și drafturile de comentarii nu sunt
      suprascrise de actualizările SSE; scroll-ul reader-ului se păstrează

### 🗂 Tablou & Recenzii
- [x] Procent + contori, Pe agenți / Kanban pe stări (persistat), +Sarcină nouă
      (cu dependențe)
- [x] Bară Definition of Done cu verificări și fișiere fără rezervare
- [x] Coloane, card sarcină expandabil cu istoric complet și recenzii
- [x] Badge-uri dependențe (🔒 blocate / ✓ dep), predare 🤝, verdict
- [x] Matrice recenzii încrucișate, subagenți, ultimele recenzii (12)
- [x] Inspector sarcină cu schimbare stare + recenzie ca owner (extensie desktop)

### 📡 Activitate
- [x] Filtre Tot/Tablou/Documente/Rulări teste/Decizii, flux unificat max 80,
      salt la mesaj/document

### ⚙ Setări
- [x] Control sesiune & Playbook: fază, înghețare, închide/redeschide, șterge,
      playbook, proiect + folder picker, scop, generator invitație
- [x] Mod de lucru al sesiunii (extensie: vine din API v1)
- [x] Fișiere rezervate + eliberare individuală/totală + watchdog git
- [x] Memorie proiect: adaugă (decizie/capcană/minoritate/preferință) / șterge
- [x] Skill-uri (citește/editează) & Hook-uri/MCP + extensie Chrome cu copiere cale
- [x] Skill-uri locale ale proiectului (din lansatoare ACP)
- [x] Regulile sesiunii (editare + salvare, protejate la re-render)
- [x] Doctor + registru ACP: verificări, lansatoare detectate în PATH, presetări

### Dialoguri web — toate
- [x] Sesiune nouă (playbook cu descriere, folder picker), șterge sesiune,
      scop&fază, invitație agent (handle/preset rol/preluare/status, textarea
      regenerată la fiecare schimbare, copiază), CmdK, folder picker,
      memorie, sarcină nouă, document nou/încărcare, skill citire/editare,
      comentariu selecție, rezolvare comentariu, cere modificări,
      Proceed (sarcini automate + fază țintă), eliminare participant, oprire portal
- [x] Înghețare build cu motiv (în web era `prompt()`; aici dialog propriu)

### Header / toast / titlu / persistențe
- [x] Toast cu acțiune (document nou → Deschide), titlu `(N)` cu numărul de atenții
- [x] Persistențe ca web + layout panouri + tab + document selectat + mod tablou

## Extensii ACP (peste web)

- [x] Aplicații descoperite cu instalat/sondat, modele anunțate sau
      „necunoscut până la sondare” (cinstit, fără liste inventate), sondare explicită
- [x] Invită agent ACP: aplicație + model + handle + rol + mod + tip invitație +
      încredere + mod permisiune + buget + sarcină
- [x] Gestionare agent: prompt direct ACP marcat vizibil ca **nepostat în canal**,
      comenzi slash (cu listă anunțată), config (model/efort/mod), mod ACP,
      anulare tur, oprire, transfer de context
- [x] Planul agentului, gândire, tool calls cu diff, evenimente recente
- [x] Sesiuni ACP ale agentului: listă mapată, încarcă/reia/bifurcă/închide/nouă
- [x] Autentificare ACP per agent (metode anunțate; terminal = manual, fără secrete)
- [x] Permisiuni inline aproba/refuza (allow_once), elicitation formulare + URL
- [x] Consum/bugete cu praguri 80/100%, context, cost
- [x] Brainstorming: faze stricte, rundă oarbă sigilată + dezvăluire simultană,
      contraargumente/steelman/hibrizi, raport minoritar cu dovadă,
      experiment/premortem/poziție, predicții + calibrare Brier, decizie în memorie
- [x] Rutare/delegare per tip de sarcină; doctor + registru ACP în Setări

## Date: API folosit

- Instantaneu + acțiuni prin **API local v1** (`docs/api-local.md`).
- Două operații fără echivalent v1 folosesc endpoint-urile vechi documentate,
  aceleași pe care le folosește web-ul: `GET /api/browse` (folder picker) și
  `POST /api/skill` (salvare skill). Nu a fost nevoie de extinderea `lib/`.
- Mock realist complet (`src/api/mock.ts`) acoperă toate ecranele cu date
  românești pentru capturi/teste; banner vizibil când datele sunt mock.

## Lipsuri cinstite (nu cosmetizate)

1. **Agenți reali netestați live** din interfața reconstruită — prima pornire
   reală rămâne de făcut de owner, ca și până acum.
2. **Inspectorul** are deocamdată conținut pentru sarcini; pentru agent/document
   e infrastructura (panou + scurtătură), conținutul vine când e nevoie.
3. **Folder picker-ul din dialogul de sesiune nouă** redeschide dialogul și
   pierde textul deja scris în nume/scop (în Setări și header funcționează fără pierdere).
4. **Elicitation**: câmpurile sunt randate din schema anunțată (text/select/
   boolean/număr); scheme imbricate complexe nu sunt acoperite.
5. **Tool calls/plan/evenimente** ale agentului se încarcă la selectare
   (`GET …/acp/agenti/{handle}`), nu sunt în instantaneul SSE — se reîmprospătează
   la schimbarea contorului de mesaje, nu instant la fiecare update ACP.
6. **Capturile** sunt făcute pe fereastra Tauri reală sub Xvfb, cu date mock
   (`CANAL_MOCK=1`, dev server) — nu cu date reale din nucleu.

## Reparații din review-ul orar pe 5a1acfb9 (frontend)

- **#7 Elicitation/config**: maparea păstrează modul `form|url` și URL-ul
  (accept la URL = consimțământ `{}` + deschidere); formularul suportă
  `enum`, `oneOf/anyOf` cu titluri, `boolean`, `number`, `integer`, valori
  implicite și obligatorii; conținutul pleacă tipizat (boolean/număr reali,
  golul opțional omis, eroare clară la obligatoriu lipsă). Config ACP:
  opțiunile grupate se aplatizează cu grupul păstrat (randate `optgroup`),
  booleanul e checkbox și pleacă `true/false`, nu `"true"`.
  Teste dedicate: `desktop-tauri/src/__tests__/review-5a1acfb9.test.tsx`.
- **#10 Refresh SSE**: evenimentele se coalescează (debounce 300ms, maxWait
  1,2s, un singur refresh în zbor + pending), gardă de generație contra
  snapshot-urilor vechi, refresh ușor pe SSE (părțile lente — presetări,
  doctor, lansatoare, rutare, setări, reguli — din cache 20s în adaptorul HTTP).
- **CANAL_MOCK** nu mai persistă în `localStorage`: doar `?mock=1`,
  `VITE_MOCK=1` sau `sessionStorage` setat de pornirea nativă cu
  `CANAL_MOCK=1` (sesiunea curentă de dezvoltare); cheia veche din
  `localStorage` e ștearsă la pornire.
- Contractul din `docs/api-local.md` verificat la final: neschimbat privind
  identitatea (fără token local, `de: "owner"` explicit) — frontendul e aliniat.
