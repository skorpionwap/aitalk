# Canal Agenți — aplicația nativă (Tauri + React)

Aplicația nativă e client al nucleului Python local (`lib/canal_server.py`,
API v1 pe `127.0.0.1:8766`, contractul în `docs/api-local.md`). Nu mai încarcă
panoul web: frontend propriu React + TypeScript + Vite, dens, tastatură întâi.

## Ecrane

- **Agenți și modele** — aplicațiile detectate (Claude Code, Antigravity,
  OpenCode, ZCode, Codex, Gemini) cu stare de instalare/sondare, modelele
  anunțate de fiecare prin ACP, selectare model + rol + mod + tip de invitație
  + încredere + buget, invitare cu un clic, gestionare completă (prompt,
  anulare tur, oprire, configurare per sesiune, comenzi slash, plan, tool
  calls cu diff-uri). Nesondat = „modele necunoscute", cinstit; sondarea e
  `initialize` fără prompt, fără consum de model.
- **Canal** — mesaje pe tipuri, fire de răspuns, ack, blocaje, permisiuni în
  așteptare (aprobare/refuz), formulare de elicitation, acorduri explicite,
  activitatea agenților în timp real (tool calls, planuri, gânduri).
- **Tablou** — kanban sarcini, recenzii încrucișate, rezervări de fișiere.
- **Brainstorming** — faze vizibile, rundă oarbă sigilată, cartografiere pe
  familii, atacuri/steelman/hibrizi, raport minoritar, predicții + calibrare Brier.
- **Documente** — planuri cu poartă Proceed + documente în panou lateral
  extensibil. **Memorie**, **Consum și bugete** (avertizări 80%/100%),
  **Doctor** (verificări, rulări, poarta serială/înghețare).
- Paletă de comenzi `Ctrl+K`, `Alt+1…8` ecrane, `t` temă, `?` ajutor;
  temă întunecată/luminoasă, densitate normală/compactă; bandă de urgențe
  (permisiuni/blocaje) deasupra oricărui ecran + notificări de sistem.

## Arhitectură

```
src/api/types.ts   contractul tipizat (Snapshot, CanalApi, …)
src/api/http.ts    adaptorul real — API v1 al nucleului (HTTP JSON + SSE)
src/api/mock.ts    adaptorul mock cu date realiste (dev, teste, capturi)
src/views/         ecranele; componentele nu văd niciodată JSON brut
src/App.tsx        coaja: navigare, sesiuni, paletă, panou document, urgențe
src/main.rs        Rust subțire: nucleu pornit/oprit, meniuri, notificări
```

Comutarea mock ↔ real e doar alegerea adaptorului (`?mock=1` forțează mock;
dacă nucleul nu răspunde, aplicația cade pe mock cu banner vizibil — niciodată
date mock prezentate ca reale).

## Rulare

```bash
npm install
npm run dev          # frontend în browser (http://127.0.0.1:5173, ?mock=1 pentru date mock)
npm test             # teste frontend (vitest)
npm run build        # tsc + vite build → dist/
npm run tauri dev    # aplicația nativă în dev (pornește și nucleul dacă lipsește)
npm run tauri build  # pachete Ubuntu: .deb + .AppImage (target/release/bundle/)
./scripts/capturi.sh # capturi cu date mock (cere Chromium; CHROME=cale)
```

Dependențe de sistem pentru compilarea Tauri pe Ubuntu:
`libwebkit2gtk-4.1-dev build-essential libxdo-dev libssl-dev
libayatana-appindicator3-dev librsvg2-dev` + toolchain Rust (rustup).
La runtime, nucleul e găsit lângă executabil (`lib/canal_server.py`),
prin `$CANAL_ROOT` sau, în dev, în `../lib/`. Dacă nucleul rulează deja pe
:8766, aplicația îl folosește și **nu** îl oprește la ieșire.
