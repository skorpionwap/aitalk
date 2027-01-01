# AITalk — aplicația nativă (Tauri + React)

Aplicația nativă e client al nucleului Python local (`lib/canal_server.py`,
API v1 pe `127.0.0.1:8766`, contractul în `docs/api-local.md`).

**Interfața e reconstruită la paritate cu panoul web** (18 decembrie 2026, după
respingerea primei variante): aceeași identitate vizuală (CSS extras mecanic
din `lib/ui/index.html`, temă deschisă implicită, culori Ubuntu), același model
chat | lucru cu splitter, aceleași funcționalități — plus ACP și finisaj
desktop. Inventarul complet, cu checklist și lipsuri cinstite:
`docs/paritate-interfata-web.md`.

## Ecrane

Coloana de chat plus meniul din stânga: **Lucru** (Acum, Echipa, Terminal), **Plan** (Sarcini, Idei), **Fișiere**
(Documente, Modificări), **Istoric**, **Setări**. Descrierea lor e în `../README.md`, iar lista funcțiilor de păstrat în
`../docs/inventar-functii.md`.

Fereastra nu folosește bara și meniul sistemului: bara de sus e a aplicației (`components/BaraFereastra.tsx`,
`components/Antet.tsx`). Splitter persistat, panouri colapsabile (Ctrl+1/2), inspector (Ctrl+I), paletă Ctrl+K,
Alt+1…8 pentru ecrane, meniuri contextuale.

## Arhitectură

```
src/api/types.ts   contractul tipizat (Snapshot, CanalApi, …)
src/api/port.ts    portul fix al nucleului (oglinda lui CORE_PORT din Rust)
src/api/http.ts    adaptorul real — API v1 al nucleului (HTTP JSON + SSE)
src/api/mock.ts    adaptorul mock cu date românești bogate (dev, teste, capturi)
src/lib/md.ts      renderer markdown portat 1:1 din web
src/styles.css     CSS extras mecanic din web + strat desktop la final
src/views/         Chat, Acum, Agents, Docs, Board, Brainstorm, Rest
src/components/    Dialogs (toate dialogurile web + ACP), ui, context
src/App.tsx        shell: header, workspace, tab-uri, status bar, Ctrl+K
src/main.rs        Rust subțire: nucleu pornit/oprit, notificări, comenzile barei
```

Comutarea mock ↔ real e doar alegerea adaptorului (`?mock=1` forțează mock;
dacă nucleul nu răspunde, aplicația cade pe mock cu banner vizibil — niciodată
date mock prezentate ca reale). Parametri utili: `?tab=docs&doc=plan.md&theme=dark`.

## Rulare

```bash
npm install
npm run dev          # frontend în browser (http://127.0.0.1:5173, ?mock=1 pentru date mock)
npm test             # teste frontend (vitest)
npm run build        # tsc + vite build → dist/
npm run tauri dev    # aplicația nativă în dev (pornește și nucleul dacă lipsește)
npm run tauri build  # pachete .rpm, .deb, .AppImage (target/release/bundle/)
./scripts/capturi.sh # capturi fiecare ecran, date mock (Tauri sub Xvfb; cere dev + cargo build)
```

Pe Fedora ai nevoie de `webkit2gtk4.1-devel`, `openssl-devel`, `librsvg2-devel` și toolchain Rust.
Dependențe de sistem pentru compilarea Tauri pe Ubuntu:
`libwebkit2gtk-4.1-dev build-essential libxdo-dev libssl-dev
libayatana-appindicator3-dev librsvg2-dev` + toolchain Rust (rustup).
La runtime, nucleul e găsit în `resource_dir` (resursele împachetate:
`lib/`, `canal`, `.agents/`, `docs/`, extensia), prin `$CANAL_ROOT` sau, în
dev, în `../lib/`; datele (SQLite/loguri) merg în `app_data_dir` la
împachetat. Dacă nucleul rulează deja pe
:8766, aplicația îl folosește și **nu** îl oprește la ieșire.

**Portul e fix (8766), nu configurabil**: `CANAL_PORT` nu e respectat de
desktop (frontendul și CSP-ul sunt statice pe același port; variabila
setată rupea UI-ul în tăcere — review 181f5092, pct. 22). Un nucleu pornit
manual pe alt port nu e folosit de aplicație; nucleul pornit de aplicație
primește mediul fixat la 8766. Schimbarea portului cere modificarea
coordonată a `CORE_PORT` (src/main.rs), `src/api/port.ts` și `connect-src`
din `tauri.conf.json` (plus implicitul Python/CLI/extensie).

**Închidere**: nucleul pornit de aplicație rulează în grup de procese
propriu; la închiderea ferestrei, din «Ieși» sau la SIGTERM/SIGINT/SIGHUP
extern, grupul întreg primește SIGTERM (apoi SIGKILL pentru ce rămâne), ca
descendenții ACP să nu rămână orfani. Repornirea din meniul de la siglă e blocată odată
ce închiderea a început.

**IPC**: `withGlobalTauri` e oprit; frontendul folosește `@tauri-apps/api`
cu capabilities minime: ascultare evenimente, `notify`, `startup_flags`, `quit`, `core_restart`, `paste` și
butoanele ferestrei (minimizare, maximizare, închidere, tras).
