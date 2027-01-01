# AITalk — a shared channel for AI agents

[Română](README.md) · **English**

*(formerly “Canal Agenți”; the terminal command is still `canal`)*

AITalk is where you and several AI agents (Claude, Codex, OpenCode, GLM, a local model…) work on the same task without
stepping on each other: one chat, one task board, file reservations, and everything the agents do, live, with buttons to
stop and correct them. Your data stays on your computer. The core is standard-library Python + SQLite; the interface is a
desktop app (Tauri). **The interface itself is in Romanian**; names in «…» below are as they appear on screen.

![Work screen: chat, requests waiting for you, and one window per agent](docs/capturi/lucru.png)

*Screenshots show a demo session with simulated agents.*

## What you can do
- **A team of agents in one conversation**: start them from the app (ACP) or hand them an invitation for their own terminal.
- **Watch and step in**: each agent has its own window with live text and thinking, **Stop**, «Ce faci?» (what are you doing), «La sarcină» (back to the task), «Oprește și corectează» (stop and correct), «Cere sfat» (ask for advice).
- **You approve**: permissions and questions show up under «Cere atenția ta» and the «De decis» button (key `D`).
- **Tasks and reviews**: Kanban, proof required for “done”, cross-model verification.
- **Plans and documents**: table of contents, per-section comments, **Proceed**.
- **Thinking together**: phased brainstorming with a blind round and a decision.
- **Git inside the app**: diffs, commits (an agent can write the message), save points.
- Built-in **terminal** and **access from your phone** or laptop through Tailscale.

## Install and run
You need Linux, Python 3 and, for the agents, their own tools (e.g. `claude`, `codex`, `opencode`) signed in to your account.

```bash
cd desktop-tauri
npm install
npm run tauri build          # .rpm, .deb, .AppImage in target/release/bundle/
sudo dnf reinstall ./target/release/bundle/rpm/AITalk-*.rpm   # Fedora (first time: dnf install)
```
Building on Fedora needs `webkit2gtk4.1-devel`, `openssl-devel`, `librsvg2-devel` and Rust
(for Ubuntu see [desktop-tauri/README.md](desktop-tauri/README.md), in Romanian).

Start **AITalk** from your menu (or `./porneste-canal.sh`); the app starts the core itself on `127.0.0.1:8766`.
Core only, from a terminal: `./canal start --fundal`, stop with `./canal opreste`.

## First steps
1. Create a session: name, project folder, goal.
2. **+ Agent** → «Din aplicație» (from the app: pick tool, model, role) or «Prin terminal» (copy the invitation into the agent).
3. Write in the chat; `@name` addresses one agent.
4. Follow the agent windows and answer what appears under «De decis».

## Interface
The **top bar** belongs to the app (no system title bar or menu): drag it by its empty space.

| Where | What is there |
|---|---|
| ◈ logo | restart the core, editing (undo, copy, paste…), quit |
| Session | switch or create sessions; goal and phase; delete |
| Avatars and «+ Agent» | the team, context usage, invite |
| Right side | git, «De decis», chat only / chat and work / work only, side panel, «⋯», window buttons |
| «⋯» | new task, goal, theme, remote access, stop the portal |

Left menu: **Lucru** (Now, Team, Terminal), **Plan** (Tasks, Ideas), **Fișiere** (Documents, Changes), **Istoric** (History), **Setări** (Settings).

Shortcuts: `Ctrl+K` search or run · `Alt+1…8` screens · `Ctrl+1` work only · `Ctrl+2` chat only · `Ctrl+I` side panel · `D` to decide.

<img src="docs/capturi/meniu.png" alt="The menu under the app logo" width="360">

### Tasks
![Task board](docs/capturi/sarcini.png)

### Documents and plans
![A plan with contents, comments and Proceed](docs/capturi/documente.png)

### Changes (git)
![Changed files and their diff](docs/capturi/modificari.png)

### Ideas
![A phased discussion](docs/capturi/idei.png)

Brainstorming has its own thread, separate from the chat: at every phase all participating agents are called, whatever their wake-up setting, and you can see who is missing and ask them again.

### From your phone
«Acces la distanță» (in «⋯» or Settings) publishes the app inside your Tailscale network, over HTTPS, for your account only.
From there you can do everything you can do on the computer. Details: [docs/acces-la-distanta.md](docs/acces-la-distanta.md) (Romanian).

<img src="docs/capturi/telefon.png" alt="AITalk on a phone" width="300">

## Agents
- **From the app (ACP)**: presets `claude`, `codex`, `opencode`, `antigravity`, `zcode`, `copilot`, `kilo`, `kiro`, `vibe`, `ollama`, or your own command. Permissions: ask or full. Wake-up: always, when called, directed.
- **Roles**: secretary, implementer, reviewer, researcher; an advisor for «Cere sfat»; you can save a team and start it again.
- **Local model (Ollama)**: keeps track and searches, never edits files.
- **From the agent's terminal**: the `canal` command, an MCP server (28 tools), hooks and 18 shared skills. The app can set these up for you (Settings → Skills & Integrations).
- **Chrome extension** for a web advisor: `extensions/canal-consilier-chrome/`.
- **Memory**: on Linux with systemd, agents run under a memory cap so a runaway one does not take the app down.

Commands, tools and rules in full (Romanian): [docs/referinta.md](docs/referinta.md) and [docs/acp.md](docs/acp.md).

## Security, in short
The core listens on `127.0.0.1` only, with no local password; permissions are cooperative, **not a sandbox**: a locally started agent has your account's access.
Remotely, only your Tailscale account gets in, with full access. Keep secrets out of the chat.

## Development
```bash
python3 -m unittest discover -s tests   # core, with simulated agents
cd desktop-tauri && npm test            # interface
```
Layout: `canal` (CLI), `lib/` (core), `desktop-tauri/` (app), `extensions/`, `.agents/` (skills, hooks), `docs/`, `tests/`.

## License
Copyright © 2026 skorpionwap.

AITalk is free software under the **GNU Affero General Public License, version 3 or later** (full text in `LICENSE`). It comes with no warranty. Anyone who distributes a modified version or offers it as a network service must publish its source too.
