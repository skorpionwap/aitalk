# Plan de implementare — Redesenare UI v2 (aprobat de owner în #146)

Referință vizuală: [propunere-redesenare-completa.html](../prototipuri/propunere-redesenare-completa.html).
Constrângere de bază (owner #292, [inventar-functii.md](inventar-functii.md)): **nu se pierde nicio funcție**, în special 100% din `Documente`, `Chat`, `Brainstorming` (L2), `Sarcini` și controlul agenților ACP.
Principiu: **construim incremental peste ce a livrat `claude-agent` în `Lucru.tsx` (#143/#144)** — nu rescriem de la zero și nu stricăm testele care trec (131 UI + 3 Rust raportate de `claude-agent`).

---

## Arhitectura țintă (7 intrări în meniu, zero dubluri)

| Intrare în rail | Componentă | Rol |
| --- | --- | --- |
| **Acum & Echipa** | `views/Lucru.tsx` + `lucru.css` | O singură listă de echipă în stânga (grupată: *Te așteaptă / Lucrează / Liberi / Opriți*) + 3 taburi în dreapta: **Atenție & flux live** (implicit: cereri/aprobări/planuri + flux live unificat pentru TOȚI agenții: `thought`, plan, `toolCalls` cu `diff`, mesaje, cu filtre pe agent și tip), **Configurare agent**, **Aplicații ACP**. |
| **Sarcini** | `views/Board.tsx` | Pagină separată: Kanban pe stări / Pe agenți / Matrice recenzii + DoD + Inspector dreapta. |
| **Documente** | `views/Docs.tsx` | Intrare directă în rail (spațiu mare cu Chat alături, cuprins, diff, comentarii, `Proceed`, meniu selecție — 100% din `Docs.tsx` păstrat). Click pe `doclink` din chat poate deschide previzualizarea rapidă în dock cu buton **„Deschide mare”**. |
| **Idei** | `views/Brainstorm.tsx` | Rămâne varianta condensată (L2), aliniată vizual cu SVG monoline. |
| **Istoric** | `views/Rest.tsx` (`ActivitateView`) | Filtre rapide pe categorii, tabel curat. |
| **Bugete & context** | `views/Rest.tsx` (`ConsumView`) | Carduri KPI (cost, agenți activi, cotă 5h, cotă săptămânală) + tabel cu coloanele aliniate (`Buget sesiune` verificat) + „Gestionează” deschide **direct agentul selectat** în `Configurare agent`. |
| **Setări** | `views/Rest.tsx` (`SetariView`) | Sub-navigare pe 2 coloane (6 categorii: *Sesiune & Playbook*, *Proiecte & Arhivă*, *Fișiere rezervate*, *Memorie & Reguli*, *Skill-uri & Integrări*, *Diagnostic & ACP*). |

**Antet unic (`48px`)**: brand `◈ Canal ACP`, selector sesiuni grupat pe proiect (cu indicator de așteptare), pilulă fază (click → edit scop/fază), pilulă rulări active, **buton `Telefon` vizibil** (decizia `#127`), `Ctrl+K`, `+ Invită agent`, comutator dock lateral, temă, meniu `⋯` (*Invitație text*, *Sarcină nouă*, *Note de design*, *Oprește portalul* — **fără dubluri** cu antetul sau railul!).

---

## Împărțire în 3 loturi cu fișiere disjuncte

### Lot A — Shell, Navigare, Topbar & CSS (`App.tsx`, `styles.css`, `components/ui.tsx`)
- Unificare `bar` + `strip` într-un singur topbar `48px` (fără a pierde `Scop`, `Fază`, `Rulări`, `Înghețare`, `Telefon`).
- Rail cu cele 7 intrări clare (`Acum & Echipa`, `Sarcini`, `Documente`, `Idei`, `Istoric`, `Bugete & context`, `Setări`).
- Eliminare dubluri: `Oprește portalul` doar în `⋯`, `Setări` doar în rail, `Note de design` în `⋯`.
- Curățare referințe vechi `goTab("acum" | "agenti" | "tablou")` în `App.tsx` (`CmdK` + bannere + status bar).
- Stare `selectedAgent` în `App.tsx` (sau callback `openAgent(handle)`) ca „Gestionează” din `ConsumView` / `SetariView` / click pe agent din `Activitate` să deschidă **exact** agentul dorit în `Lucru → Configurare agent`.
- Clase CSS comune pentru `.grid-kpi`, `.set-shell`, `.feed-item`, și actualizare iconițe SVG lipsă în `SPRITE` (`bell`, `swap`, `star`, `stop`, `expand`, `phone`, `clip`, `reply`, `bookmark`).
- **Actualizare teste afectate**: `desktop-tauri/src/__tests__/`.

### Extensie Chat (#150) — Mențiune `@` cu selecție multiplă (`views/Chat.tsx`)
- La tastarea `@` în `#ptext` (sau click pe butonul `@`), apare un popover navigabil din tastatură (`↑/↓`, `Space` pentru selecție multiplă, `Enter`/`Tab` confirmă, `Esc` închide) cu participanții activi (`status !== "eliminat"`), avatar + handle + stare.
- Filtrare live după textul scris imediat după `@`.
- 1 agent selectat → setează `@handle` + `to = handle` (compatibil cu `privat`).
- Mai mulți agenți selectați → inserează `@h1 @h2 …` și trimite un singur mesaj adresat lor (fără schimbări de backend; pentru `privat` pe mai mulți, fie dezactivat clar cu tooltip, fie o copie privată per destinatar).

### Lot B — `Acum & Echipa` & Control live + Think (`views/Lucru.tsx`, `views/Agents.tsx`, `lucru.css`, `views/Acum.tsx`)
- Peste structura existentă a lui `claude-agent`:
  - Fixare listă unică de echipă în stânga în `Lucru.tsx` (vizibilă în toate cele 3 taburi, **zero dubluri**).
  - Tab **Atenție & flux live**: `PermissionCards` + `AcumView("atentie")` compact + **fluxul live unificat** (`thought`, plan, `toolCalls` + `diff`, mesaje) filtrabil prin click pe agentul din stânga sau chip-uri.
  - Tab **Configurare agent**: urcarea `configOptions` (**model**, **nivel de gândire / `effort`**), `acpModes`, `trezire`, buget, comenzi slash și `Sesiuni ACP` **la începutul** `AgentManage` (înaintea blocurilor live redundante).
  - Tab **Aplicații ACP**: `AgentsView doarAplicatii`.
  - Înlocuire emoji din butoanele `Lucru.tsx` / `Agents.tsx` / `Acum.tsx` cu `<Icon name="…" />`.
  - Actualizare `lucru.test.tsx`.

### Lot C — `Setări` pe sub-pagini, `Bugete & context`, `Documente` & `Sarcini` (`views/Rest.tsx`, `views/Docs.tsx`, `views/Board.tsx`)
- `SetariView` (`Rest.tsx`): transformare din 7 `<details>` deschise într-o sub-navigare pe 6 categorii (2 coloane), păstrând toate câmpurile și protecțiile `dirty`.
- `ConsumView` (`Rest.tsx`): adăugare 4 carduri KPI + conectare buton `Gestionează` la `openAgent(a.handle)`.
- `Docs.tsx`: reparare `Ctrl+Enter` în `DocReviewDialog` (`Docs.tsx:656`, unde `e.currentTarget.form` e `null`) + asigurare mod full-page când se intră din rail `Documente` și păstrare dock rapid cu buton „Deschide mare”. **Zero funcții eliminate din `Docs.tsx`.**
- `Board.tsx`: toolbar cu tab-uri segmentate (`Kanban pe stări` / `Pe agenți` / `Matrice recenzii`) și înlocuire emoji rămase cu `<Icon />`.
- Curățare apeluri vechi `goTab("agenti")` / `goTab("tablou")` din `Rest.tsx` și `Acum.tsx`.

---

## Criterii de verificare (Definition of Done)
1. Fiecare rând din `docs/inventar-functii.md` bifat (nimic pierdut).
2. `npm run build` / `tsc --noEmit` + toate testele Vitest (`desktop-tauri`) și testele Rust trec.
3. `git diff` revizuit + capturi vizuale light & dark pe cele 7 pagini (inclusiv `Acum & Echipa` cu flux live + `Configurare agent`, `Documente` full-page și `Setări` pe categorii).
4. **Atenție la `vite` pid 62386**: se oprește doar cu acordul owner-ului înainte de rularea testelor Python de build.
5. Note importante: `removeParticipant` rămâne cu semantica actuală (eliberează rezervări, elimină din sesiune, păstrează istoricul). O ștergere hard și a mesajelor ar fi un task separat de backend, doar dacă owner-ul o cere explicit.
