# HANDOFF — Implementarea redesignului «Canal agenți» (prototip aprobat de owner)

**Citește documentul ăsta înainte să atingi orice fișier din `desktop-tauri/`.**
Owner-ul a aprobat prototipul ca direcție vizuală finală. Nu e o schiță — e specificația.
Implementarea e pentru **aplicația nativă React (desktop-tauri)**; backend-ul (lib/, canal,
MCP) **nu se atinge**.

---

## 1. Unde găsești totul

| Artefact | Cale | Ce e |
|---|---|---|
| **Prototipul aprobat** | `prototipuri/canal-agenti-redesign.html` | aplicația întreagă, funcțională, într-un singur fișier HTML standalone (deschide-l direct din browser, `file://` merge; sau `python3 -m http.server` în `prototipuri/`) |
| **Capturi ZCode (referință vizuală)** | `prototipuri/.ref/*.png` | conversation-light/dark, collapsed-light/dark, settings-light, search-light — UI-ul real ZCode de care ownerul e îndrăgostit |
| **Design system sursă** | github.com/jungenius-stack/dsh-zcode-ui | reverse-engineering al ZCode 4.1.2: `docs/ZCODE-DESIGN.md`, `docs/baselines/zcode-4.1.2.json` |
| **Codul real de modificat** | `desktop-tauri/src/` | App.tsx (shell), styles.css (identitate web extrasă), views/*.tsx, components/Dialogs.tsx, components/ui.tsx, lib/md.ts |
| **Ce NU se atinge** | `lib/`, `canal*`, `data/`, `tests/` | backend, portal, nucleu |

**Regula de aur a ownerului (din planul istoric):** nu se aprobă nimic sub nivelul
interfeței web; starea nu se pierde la navigare; și acum: **identitatea Ubuntu se păstrează**.

---

## 2. Identitatea care SE PĂSTREAZĂ (nelipsit)

- Mark-ul **◈** pe fundal portocaliu, fontul **Ubuntu** (400/500/600 — niciodată 700), tot UI-ul în **română**
- Accentul **#e95420** (dark: #ff6a33) — dar **raționat**: max 2 utilizări vizibile per ecran
  (navigarea activă + acțiunea primară / send). Restul semanticii merge pe ok/warn/bad.
- Temele deschisă (implicită) și întunecată; `data-theme` pe `<html>`
- Toate funcționalitățile existente și testele din `desktop-tauri/src/__tests__/` verzi
- Persistențele existente (theme, sesiune, split, layout panouri, seenDocs, drafturi)

## 3. Ce se SCHIMBĂ (rezumat — detaliile mai jos)

| Acum | Propunerea aprobată |
|---|---|
| 8 tab-uri text cu emoji în `nav.wtabs` | rail de iconițe stânga (72px restrâns / 232px extins), **puncte de stare, zero cifre** |
| Inspector = panou fix în worksplit | dock dreapta cu **tab-uri: Documente / Inspector** |
| Documente = vedere în tab | **dock de documente în dreapta**: se deschide din link-uri în chat sau din butonul de panou din antet; resize prin drag 340–760px, persistat |
| Antet cu ~12 controale | antet slim (46px): brand, sesiune (meniu), fază, folder, apoi doar: căutare, Invită agent, temă, ⋯, oprire, **panou** |
| Zona de lucru aglomerată | **doar ce e relevant: atenție + progres + echipă**; restul rămân în rail |
| Dialoguri în stilul vechi | același conținut, înfățișare ZCode: 448px, radius 16, zoom-in 150ms, distructiv = roșu solid |
| Emoji ca iconițe | **SVG monoline 1.7px, currentColor** — sprite-ul e gata în prototip, copiază-l |

---

## 4. Sistemul de design — valori exacte

### 4.1 Tokenuri suprafețe (light / dark)

```css
:root{
  color-scheme:light;
  --chrome:#eeebe6;      /* rail, antet, status bar */
  --dock-t:#f1ede7;      /* dock de documente — nuanță proprie */
  --bg:#f6f4f1;          /* corp */
  --panel:#ffffff;       /* carduri, popovers */
  --panel2:#f6f3ef;      /* inset-uri */
  --panel3:#eae6e0;
  --line:#e4dfd8;        /* hairline DOAR pe conținut; chrome e fără borduri */
  --line2:#c9c2b9;
  --txt:#24292b; --dim:#575e61; --dim2:#6f7578;   /* dim2 ține 4.5:1 pe panouri */
  --a:#e95420; --a-hover:#d1481a; --a-text:#b54310; --a-soft:rgba(233,84,32,.10);
  --aub:#77216f; --aub-soft:rgba(119,33,111,.10);  /* elicitation */
  --ok:#1e8a3e; --ok-text:#176c31;   /* RAMPĂ DUALĂ: fill vs text (AA pe fundal real) */
  --warn:#96560a; --bad:#c31f1f;
  --bub:rgba(36,41,43,.055);         /* bula owner */
  --sel:rgba(36,41,43,.05);          /* hover/select — gri neutru, nu accent */
  --veil:rgba(30,32,34,.42);
  --sh1:0 1px 2px rgba(36,41,43,.05);             /* carduri */
  --sh2:0 4px 14px rgba(36,41,43,.08),0 16px 44px rgba(36,41,43,.14); /* doar floating */
  --r-s:7px; --r-m:10px; --r-l:14px;
}
html[data-theme="dark"]{
  color-scheme:dark;
  --chrome:#1a1a19; --dock-t:#242423; --bg:#202020;
  --panel:#282827; --panel2:#2d2d2c; --panel3:#333331;
  --line:rgba(255,255,255,.08); --line2:rgba(255,255,255,.16);
  --txt:#eceae7; --dim:#b4b0aa; --dim2:#9a968f;
  --a:#ff6a33; --a-hover:#ff7c49; --a-text:#ff8a5c; --a-soft:rgba(255,106,51,.13);
  --aub:#c07ab8; --aub-soft:rgba(192,122,184,.14);
  --ok:#46bf72; --ok-text:#46bf72; --warn:#e3a84e; --bad:#f08a8a;
  --bub:rgba(255,255,255,.08); --sel:rgba(255,255,255,.09);
  --veil:rgba(0,0,0,.55);
  --sh2:0 6px 18px rgba(0,0,0,.4),0 20px 52px rgba(0,0,0,.5);
}
```

⚠️ **Capcană de contrast:** unele scule de calcul nu parsează `color-mix()` — pentru culorile
de text critice scrie hex literal (așa am rezolvat `.ackbtn`).

### 4.2 Motion — 5 intenții (niciodată altfel)

```css
--m-feedback:150ms cubic-bezier(.4,0,.2,1);  /* hover, culoare, borduri */
--m-move:200ms cubic-bezier(0,0,.2,1);       /* rail, dock, drawer — mișcări unidirecționale: ÉASE-OUT, nu ease-in-out! */
--m-collapse:300ms cubic-bezier(.42,0,.58,1);/* pliuri (bubble max-height) */
--m-enter:150ms cubic-bezier(.2,0,0,1);      /* popovers, dialoguri, vederi */
--m-exit:150ms cubic-bezier(.4,0,1,1);       /* ieșiri */
--m-press:90ms cubic-bezier(.2,0,0,1);       /* translateY(1px) la apăsare */
@media (prefers-reduced-motion:reduce){ *{transition-duration:0ms!important;animation:none!important} }
html[data-document-hidden] *{transition:none!important;animation:none!important}
```

Lecția documentată în dsh-zcode-ui: `cubic-bezier(.4,0,.2,1)` pe mișcări unidirecționale
dă „nu urmează mâna". Mișcare = ease-out `(0,0,.2,1)`. Pauză integrală când fereastra
e ascunsă (memory leak real la streaming în background).

### 4.3 Tipografie

- Font: `'Ubuntu',system-ui,…`; mono: `'Ubuntu Mono',ui-monospace,…`
- Greutăți: **400 / 500 / 600** — 700 interzis
- Etichete CAPS: 12px, weight 600, `letter-spacing:.06–.08em`
- Corp chat: 14px/1.62 cu `letter-spacing:.015em` + `text-wrap:pretty`
- Reader documente: 14px/1.7, max 72ch; `time,.cnt,.sbar,.tid`: `font-variant-numeric:tabular-nums`
- Titlu Setări: 24px/32px/600/-0.02em, coloană de conținut **max-width:864px**

### 4.4 Iconițe

Sprite-ul SVG monoline e în prototip (`<svg style="display:none">` cu `<symbol id="i-*">`) —
**copiază-l 1:1** în `ui.tsx` ca `<Icon name="…"/>`. 33 simboluri: bolt, bot, file, kanban,
bulb, pulse, pie, sliders, chat, pl, pr, search, sun, moon, plus, trash, shield, help, alert,
x, check, send, chd, chr, chvs-l, chvs-r, lock, folder, clock, dots, refresh, power, users,
branch, inbox, terminal, flag, info, edit, filter, at, up, copy. Stroke 1.7, round caps,
currentColor. **Zero emoji.**

---

## 5. Anatomia shell-ului

Grila `.main` (5 coloane, totul prin re-layout — **niciodată overlay peste conținut**):

```
rail(auto: 72⇄232px) │ chat(var --chat-w, 24–60%) │ split(5px) │ work(1fr) │ dock(--dock-w: 0/408/620, drag 340–760)
```

### Antet (46px, chrome, FĂRĂ bordură)
brand(◈ 26px + „Canal agenți" + sub-label „portal ACP") · buton sesiune(→ meniu) · tag fază ·
tag folder · spacer · [căutare Ctrl+K] [Invită agent — primary] [temă] [⋯] [oprire] │ [panou]
Butonul **Panou** (i-pr) e în **colțul din dreapta-sus**, `aria-pressed` sincron cu dock-ul.

### Rail (chrome, fără bordură dreaptă)
- Rânduri: **32px h / radius 8 / margin 2px 8px**; item = iconiță 17px + etichetă 13px/500
- Activ: fundal panel + bară accent 3px la stânga; hover/focus = `--sel` (gri, nu accent)
- **Badge-uri = puncte 6px** (`--a` atenție, `--bad` permisiuni, `--warn` buget) la `right:8px`,
  centrate vertical; FĂRĂ cifre
- Extins: 232px, capuri de grup „Spațiu de lucru"/„Observare" (12px CAPS 600 tracking .08em)
- Restrâns: 72px, iconiță la stânga cu `padding-left:10px`, punct rămâne la dreapta
- ⚠️ **Bug evitat:** lățimea rândului = `calc(100% - 16px)` (100% + margini = overflow 8px
  și `overflow:hidden` tăia badge-urile la granița cu chatul)
- Footer fix: Setări + Note de design. **FĂRĂ item Documente** — documentele se deschid din chat.
- Toggle: buton în vârful railului (chevrons + „Extinde panourile"/„Restrânge"), persistat

### Dock de documente (dreapta, `--dock-t`)
- Header 40px: **tab-uri segmentate `Documente | Inspector`** (container 30px, panel2, activ =
  panel + shadow sm) + spacer + extinde-lectură (doar pe Documente) + închide
- **Documente**: chips de documente (mono 12px, activ = a-soft) → banner plan cu **Proceed** →
  reader (max-width none, 14px/1.7) → listă comentarii (max-height 235px, sticky head, citat +
  autor + stare deschis/rezolvat)
- **Inspector**: sarcina selectată din Tablou + rezervări active + scurtături
- **Resize**: mâner 10px pe muchia stângă (linia accent la hover), drag 340–760px, persistat
  `canal.dockw`, dublu-click resetează, `body.dock-resizing` dezactivează tranziția pe durata
  zborului; conținutul (`--dock-user`) cu lățime fixă în timpul animației
- Selectarea textului în reader → **popup** (panel, radius 12, shadow): Subliniază (mark
  portocaliu) / Comentează (mark violet + card în listă; click pe mark → sare la comentariu) /
  Copiază / **Întreabă agenții** (citează în composer). Popup-ul se ascunde la scroll — dar
  scrollIntoView programatic ÎL ASCUNDE GREȘIT în demo; în React folosește anchor poziționat
  la selection rect recalculat pe scroll
- Marchelul semănat din plan: `plan.hly.hlc[data-cid]` legat la card

### Chat (corp, nu chrome)
- Header: „Canal #n" + filtre (Toți/Decizii/Întrebări/Propuneri/Blocaje) + collapse «
- **Mesaje fără chenare**: grid 30px avatar + conținut; hover = panel; gap 5px între ture
- **Bule owner** (data own): dreapta, fundal `--bub`, radius 20, **pliabile la click**
  (max-height 480⇄42px, `--m-collapse`), cursor pointer
- Tipuri: pill mic cu punct colorat lângă nume (decizie/întrebare/propunere/blocaj/info)
- Acțiuni la hover: Răspunde (chip „răspunzi lui @x" în composer + mențiune la send) ·
  Sari la #n; **Recunosc** (ackbtn) pe decizii → devine „✓ owner"
- **Link-uri de document** în text (mono 12.5px, a-soft, iconiță fișier) → deschid dock-ul
- **Composer** = card ridicat: rând context (tip + destinatar + hint „↑↓ istoric · @ mențiuni")
  pe fundal 4% cu colțuri rotunjite care **fuzionează cu cardul** (margin-bottom:-13px);
  textarea; rând de jos: `@`, `+`, **send circular 32px accent, disabled până scrii**;
  `↑/↓` = istoric; **turn navigator**: rail de tick-uri 8×2px la stânga logului, click sare
  la mesaj cu flash `--sel`

### Strip de context (top work)
Scop (editable → dialog) · stepper faze (done ✓ / cur panel+shadow / next dim) · „N rulări în
curs" (warn, dot pulsând) — **fără inspector aici** (el e în dock).

### Vederi (rail → work)
- **Acum**: „Cere atenția ta" (carduri inline: permisiune warn / elicitație violet / întrebare /
  blocaj, cu acțiuni care se înregistrează vizibil + toast; niciodată modal), „Progres & rulări"
  (seg bar + legende + teste), „Echipă live" (rânduri 32px: avatar, nume colorat, rol,
  rezervări mono, bară context tabular-nums)
- **Agenți ACP / Tablou / Brainstorm / Activitate / Consum / Setări**: conținutul există deja
  în prototip, copiază structura + datele; Tablou: click pe sarcină → card detaliu în
  Inspector (dock); Setări: coloană 864px + titlu 24px + doctor + zonă sensibilă
- **Brainstorm**: „Atacă constructiv" → dialog (steelman-first în descriere) → card copil
  indentat

### Status bar (28px)
mod · N agenți activi · ⚡N în așteptare (click → Acum) · mesaje noi · spacer · live ·SSE ·
scurtături: `Ctrl K · Alt 1–7 · Ctrl 1 chat · Ctrl 2 lucru · Ctrl I inspector`

### Dialoguri (sistem, model ZCode)
Scrim `--veil` · dialog `min(448px,92vw)` padding 20 radius 16 shadow
`0 25px 50px -12px rgba(0,0,0,.35)` · intrare `--m-enter` fade+scale(.95) · titlu 16/26·600 ·
desc 13.5 dim · corp: label CAPS 11px + control 32px radius 8 · footer: Anulează (ghost) +
OK (34px, padding 0 14). **Distructiv = roșu solid + alb** (`danger-solid`). Escape/scrim
închid. Dialoguri de transpus cu CONȚINUTUL din `components/Dialogs.tsx`: Invită agent
(aplicație/model/handle/rol/mod/încredere/buget/sarcină), Invitație text (cu copy), Editează
scopul, Sesiune nouă, Sarcină nouă, Proceed, Oprește portalul (+ ecran „◈ Portal oprit" cu
restart). Câmpurile exacte le iei din Dialogs.tsx — nu inventa.

### Meniu sesiuni, toast, paletă
- **Meniu sesiuni**: panel radius 14, rânduri 30px, curent = check + bold, faza dreapta,
  închisă dim, „Sesiune nouă…" accent; comutarea actualizează antet + fază + mod cu toast
- **Toast**: dreapta-jos, panel radius 12, acțiune opțională, 2.6s/6s
- **Paletă Ctrl+K**: grupată cu cotă (Vederi/Documente/Agenți/Mesaje/Acțiuni; minim 2 per
  grup, backfill până la 10), footer kbd; acțiuni rapide incluse
- **Confirmare distructivă în doi pași** (arhivare): click 1 → roșu „Confirmă…", Escape/
  outside anulează, click 2 execută

### Persistențe (chei noi, prefixul existent)
`canal.theme` · `canal.rail` · `canal.dock` · `canal.dockwide` · `canal.dockw` (px) —
restaurate la boot în această ordine, ca în prototip (vezi blocul de final din script).

---

## 6. Mapare pe codul real

| În prototip | În desktop-tauri |
|---|---|
| antet aglomerat | `App.tsx` header → slim + btnPanou |
| `nav.wtabs` + TABS | → componentă `Rail` (puncte, fără Documente) |
| `.chatcol` | → `.chat` nou (mesaje fără chenare, bule own, composer 3 rânduri) |
| vederea Documente | → componentă `Dock` (tab-uri Documente/Inspector, resize) |
| `aside.inspector` | → pane Inspector în dock (Ctrl+I → openDock('insp')) |
| `.strip` nou | goal/phase/runs ies din header în strip |
| `Dialogs.tsx` | conținutul rămâne; învelișul nou (.dlg 448px) prin `openDlg()` |
| `ui.tsx` (Avatar, VCLS…) | culorile participanților rămân; adaugă `<Icon>` + sprite |
| `styles.css` | tokenurile + secțiunile noi; secțiunile moarte se șterg pe măsură |
| state-ul nou | `dockOpen/dockWide/dockFree/dockCat/railOpen/workHidden` + persistențe de mai sus |

**API/transport neatins**: `api/*` (Snapshot, SSE, mock) rămân; prototipul consumă aceleași
date mock — numele din Snapshot se potrivesc.

---

## 7. Faze (reversibile, câte un PR fiecare)

**Faza A — fundație (risc zero)**
- [ ] sprite `<Icon>` + înlocuirea tuturor emoji din TABS/labeluri
- [ ] tokenuri motion + reduced-motion + pauză la document hidden
- [ ] rampă duală ok fill/text; tabular-nums; 400/500/600 (elimină 700)
- [ ] CAPS labels cu tracking; body chat 14px + .015em
- DoD: zero emoji în UI, testele verzi, screenshot-urile ecran cu ecran

**Faza B — cochilie**
- [ ] Rail (puncte, fără cifre, fără Documente; footer Setări/Note)
- [ ] Antet slim + buton Panou colț dreapta-sus
- [ ] Dock: tab-uri Documente/Inspector, resize drag + persistențe
- [ ] Chat: bule owner, composer 3 rânduri + send circular + istoric, doc-link-uri,
      turn navigator, Răspunde/Ack
- [ ] Strip de context; Ctrl+2; work-hidden
- DoD: paritate funcțională cu vechiul layout (tot ce era accesibil e accesibil), Capturi la
  1440 & 1024

**Faza C — interacțiuni & finisaj**
- [ ] Dialogurile în stilul nou (conținut din Dialogs.tsx, nu inventat)
- [ ] Meniu sesiuni + switch; toast-uri cu acțiune; confirmări în doi pași; ecran „Portal oprit"
- [ ] Selpop cu 4 acțiuni + comentarii la marcaje; Proceed cu avans de fază
- [ ] Paletă grupată cu cotă; brainstorm contraargument; Setări coloană 864px
- DoD: fiecare flux din §5 operabil cap-coadă; ownerul recunoaște „desktop", nu „pagină web"

---

## 8. Capcane documentate (evită-le exact aici)

1. **Nu anima `grid-template-columns`** pentru rail/dock — pe conversații mari cade la frame.
   Schimbă track-urile doar la capete; în zbor, lățime fixă pe conținut (schema din prototip).
2. **Variabilele pentru portaluri** (dialoguri, meniuri, toast) pe `:root`, nu în scope-ul
   componentei — altfel `var()` moare silențios.
3. **`width:100%` + margin = overflow** — rândurile railului tăiate de `overflow:hidden`
   (bug-ul „taiat de chat"). Folosește `calc(100% - 16px)`.
4. **Meniuri opace** (`--panel`), nu semi-transparent + blur = „ceață gri".
5. **Fill ≠ text** pentru semantic (rampa duală); contrastul se calculează pe fundalul real.
6. Focus vizibil peste tot (`outline 2px var(--a)`), ținte ≥24px, `aria-label` pe icon-only,
   aria-selected/pressed pe tab-uri/panouri, IME-guard pe Enter în composer.
7. Timeout-urile de decizie, acordurile „permite o dată", refuzul implicit — logica există,
   nu o simplifica.

## 9. Verificare finală (listă de fluxuri)

Deschide sesiunea din meniu → alt canal actualizat · click doc-link în chat → dock la docul
corect · selectează text → subliniază → comentează → click marchel → sare la comentariu ·
Invită agent → toast cu acțiune · Proceed → stepper + banner · Oprește portalul → ecran ◈ ·
Ctrl+K → grupuri cu cotă · Ctrl+1/2/I · drag dock 340–760 · dublu-click reset · reload →
temă/rail/dock/lățime restaurate · toate testele din `__tests__` verzi.

*Dacă ceva din document contrazice codul real, codul real câștigă — întreabă ownerul în
canal înainte de a „repara" prototipul.*
