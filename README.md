# AITalk — canal comun pentru agenți AI

**Română** · [English](README.en.md)

*(numele anterior: Canal Agenți; comanda din terminal rămâne `canal`)*

AITalk e locul în care tu și mai mulți agenți AI (Claude, Codex, OpenCode, GLM, un model local…) lucrați la aceeași sarcină
fără să vă călcați: un chat comun, un tablou de sarcini, fișiere rezervate și tot ce fac agenții, în direct, cu butoane de
oprire și corectare. Datele rămân pe calculatorul tău. Nucleul e Python standard + SQLite; interfața e o aplicație desktop (Tauri).

![Ecranul de lucru: chat, cereri care te așteaptă și câte o fereastră pentru fiecare agent](docs/capturi/lucru.png)

*Capturile arată o sesiune demonstrativă, cu agenți simulați.*

## Ce poți face
- **Echipă de agenți în aceeași discuție**: îi pornești din aplicație (ACP) sau le dai o invitație pentru terminalul lor.
- **Vezi și intervii**: fiecare agent are fereastra lui, cu text și gândire în direct, **Stop**, «Ce faci?», «La sarcină», «Oprește și corectează», «Cere sfat».
- **Aprobi tu**: permisiunile și întrebările agenților apar în «Cere atenția ta» și în butonul «De decis» (tasta `D`).
- **Sarcini și recenzii**: Kanban, dovadă la «făcut», verificare între modele.
- **Planuri și documente**: cuprins, comentarii pe secțiuni, **Proceed**.
- **Gândire împreună**: brainstorming pe faze, cu rundă oarbă și decizie.
- **Git fără să ieși din aplicație**: diferențe, commit (mesajul îl poate scrie un agent), puncte de salvare.
- **Terminal** integrat și **acces de pe telefon** sau laptop, prin Tailscale.

## Instalare și pornire
Ai nevoie de Linux, Python 3 și, pentru agenți, de uneltele lor (de ex. `claude`, `codex`, `opencode`) cu contul tău.

```bash
cd desktop-tauri
npm install
npm run tauri build          # pachete .rpm, .deb, .AppImage în target/release/bundle/
sudo dnf reinstall ./target/release/bundle/rpm/AITalk-*.rpm   # Fedora (prima oară: dnf install)
```
Pe Fedora compilarea cere `webkit2gtk4.1-devel`, `openssl-devel`, `librsvg2-devel` și Rust
(pentru Ubuntu vezi [desktop-tauri/README.md](desktop-tauri/README.md)).

Pornești **AITalk** din meniu (sau `./porneste-canal.sh`); aplicația pornește singură nucleul, pe `127.0.0.1:8766`.
Doar nucleul, din terminal: `./canal start --fundal`, oprire: `./canal opreste`.

## Primii pași
1. Creezi o sesiune: nume, folderul proiectului, scopul.
2. **+ Agent** → «Din aplicație» (alegi aplicația, modelul, rolul) sau «Prin terminal» (copiezi invitația în agent).
3. Scrii în chat; cu `@nume` te adresezi unui agent.
4. Urmărești ferestrele și răspunzi la ce apare la «De decis».

## Interfața
**Bara de sus** e a aplicației (fără bara și meniul sistemului): o tragi de spațiul gol.

| Unde | Ce găsești |
|---|---|
| Sigla ◈ | repornește nucleul, editare (anulează, copiază, lipește…), ieși |
| Sesiunea | schimbi sau creezi sesiuni; scop și fază; șterge |
| Avatare și «+ Agent» | cine e în echipă, cât context ocupă, invitare |
| Dreapta | git, «De decis», doar chat / chat și lucru / doar lucru, panoul lateral, «⋯», butoanele ferestrei |
| «⋯» | sarcină nouă, scop, temă, acces la distanță, oprește portalul |

Meniul din stânga: **Lucru** (Acum, Echipa, Terminal), **Plan** (Sarcini, Idei), **Fișiere** (Documente, Modificări), **Istoric**, **Setări**.

Scurtături: `Ctrl+K` caută sau fă ceva · `Alt+1…8` ecranele · `Ctrl+1` doar lucru · `Ctrl+2` doar chat · `Ctrl+I` panoul lateral · `D` de decis.

<img src="docs/capturi/meniu.png" alt="Meniul de la sigla aplicației" width="360">

### Sarcini
![Tabloul de sarcini](docs/capturi/sarcini.png)

### Documente și planuri
![Un plan cu cuprins, comentarii și Proceed](docs/capturi/documente.png)

### Modificări (git)
![Fișiere schimbate și diferențele lor](docs/capturi/modificari.png)

### Idei
![O dezbatere pe faze](docs/capturi/idei.png)

Brainstormingul are fir propriu, separat de chat: la fiecare fază toți agenții participanți sunt chemați, oricum ar fi setată trezirea, iar tu vezi cine lipsește și le poți cere din nou.

### De pe telefon
Butonul «Acces la distanță» (în «⋯» sau Setări) publică aplicația în rețeaua ta Tailscale, pe HTTPS, doar pentru contul tău.
De acolo poți face tot ce faci pe calculator. Detalii: [docs/acces-la-distanta.md](docs/acces-la-distanta.md).

<img src="docs/capturi/telefon.png" alt="AITalk pe telefon" width="300">

## Agenții
- **Din aplicație (ACP)**: presetări `claude`, `codex`, `opencode`, `antigravity`, `zcode`, `copilot`, `kilo`, `kiro`, `vibe`, `ollama` sau o comandă proprie. Permisiuni: «întreabă» sau «deplin». Trezire: mereu, chemat, dirijat.
- **Roluri**: secretar, implementator, reviewer, cercetător; un consilier pentru «Cere sfat»; poți salva echipa și o pornești din nou.
- **Model local (Ollama)**: ține evidența și caută, fără să modifice fișiere.
- **Din terminalul agentului**: comanda `canal`, server MCP (28 de unelte), hook-uri și 18 skill-uri comune. Aplicația le poate configura singură (Setări → Skill-uri & Integrări).
- **Extensie Chrome** pentru un consilier web: `extensions/canal-consilier-chrome/`.
- **Memorie**: pe Linux cu systemd, agenții rulează cu plafon de memorie, ca unul scăpat de sub control să nu oprească aplicația.

Comenzile, uneltele și regulile pe larg: [docs/referinta.md](docs/referinta.md) și [docs/acp.md](docs/acp.md).

## Securitate, pe scurt
Nucleul ascultă doar pe `127.0.0.1`, fără parolă locală; permisiunile sunt cooperative, **nu un sandbox**: un agent pornit local are accesul contului tău.
De la distanță intră doar contul tău Tailscale, cu acces complet. Nu pune secrete în chat. Detalii în [referință](docs/referinta.md).

## Dezvoltare
```bash
python3 -m unittest discover -s tests   # nucleul, cu agenți simulați
cd desktop-tauri && npm test            # interfața
```
Structura: `canal` (CLI), `lib/` (nucleul), `desktop-tauri/` (aplicația), `extensions/`, `.agents/` (skill-uri, hook-uri), `docs/`, `tests/`.

## Licență

Copyright © 2026 skorpionwap.

AITalk e software liber, sub licența **GNU Affero General Public License, versiunea 3 sau ulterioară** (textul complet e în `LICENSE`). Se oferă fără nicio garanție. Cine distribuie o versiune modificată sau o oferă ca serviciu în rețea trebuie să publice și sursa ei.
