// Adaptor mock cu date realiste românești (aceeași formă ca API-ul real).
// Acoperă TOATE ecranele cu date bogate: chat cu toate tipurile, atenție, echipă,
// documente + plan cu comentarii/diff, tablou + matrice, brainstorming cu rundă
// oarbă, agenți ACP cu permisiuni/elicitation, context/cost/bugete, doctor, setări.
// Folosit la dezvoltare, teste și capturi; comutarea pe nucleul real e doar
// alegerea adaptorului în api/index.ts — componentele nu se schimbă.
import type {
  AgentLive, TerminalInfo, AgentInstance, AppInfo, CanalApi, DocComment, GitFisier, GitRaspunsMesaj, AgentTerminal, Atasament, EchipaSalvata, AtasamentCitit, GitCommit, GitPunct, GitRamura, GitRezumat, GitStare, InviteRequest, PlanDetail, RaspunsAsistentBs, Snapshot, SessionSignals,
} from "./types";
import { CORE_PORT } from "./port";
import { NoSessionsError, NucleuIndisponibil } from "./http";

const now = (minAgo: number) => new Date(Date.now() - minAgo * 60_000).toISOString();

const configTemplate = (models: string[], current: string) => [
  { id: "model", label: "Model", type: "select" as const, value: current,
    options: models.map((m, i) => ({ value: m, label: m, group: i === 0 ? "Recomandate" : "Altele" })) },
  { id: "effort", label: "Efort de raționament", type: "select" as const, value: "high",
    options: ["low", "medium", "high", "xhigh"].map((v) => ({ value: v, label: v })) },
  { id: "fast", label: "Mod rapid", type: "boolean" as const, value: false, options: [] },
  { id: "mode", label: "Mod de aprobare", type: "select" as const, value: "default", options: [
    { value: "default", label: "Întreabă la scriere" },
    { value: "acceptEdits", label: "Acceptă editări" },
    { value: "plan", label: "Doar plan" },
    { value: "bypassPermissions", label: "Fără întrebări (politica canalului decide)" },
  ] },
];

function apps(): AppInfo[] {
  return [
    {
      preset: "claude", name: "Claude Code", command: "npx -y @agentclientprotocol/claude-agent-acp",
      description: "Claude Code prin adaptorul oficial ACP", installed: true, version: "adaptor 0.16",
      auth: "conectat", probed: true, authMethods: ["Cont Claude (abonament)"],
      capabilities: ["session/load", "session/fork", "elicitation", "terminal", "imagini", "usage"],
      models: [
        { id: "claude-opus-4-5", label: "Claude Opus 4.5", context: "200k", current: true },
        { id: "claude-sonnet-4-5", label: "Claude Sonnet 4.5", context: "200k" },
        { id: "claude-haiku-4-5", label: "Claude Haiku 4.5", context: "200k", note: "rapid, ieftin" },
      ],
      slashCommands: [
        { name: "compact", description: "Compactează contextul sesiunii" },
        { name: "review", description: "Recenzie pe diff-ul curent", inputHint: "[căi]" },
        { name: "clear", description: "Sesiune curată" },
      ],
      configOptions: configTemplate(["claude-opus-4-5", "claude-sonnet-4-5", "claude-haiku-4-5"], "claude-opus-4-5"),
    },
    {
      preset: "antigravity", name: "Antigravity", command: "agy acp --process-per-session",
      description: "Antigravity CLI (agy), ACP nativ oficial", installed: true, version: "agy 1.4",
      auth: "conectat", probed: true, authMethods: ["Cont Google"],
      capabilities: ["session/load", "session/resume", "terminal", "imagini", "usage"],
      models: [
        { id: "gemini-3-pro", label: "Gemini 3 Pro", context: "1M", current: true },
        { id: "gemini-3-flash", label: "Gemini 3 Flash", context: "1M" },
        { id: "claude-sonnet-4-5-thinking", label: "Claude Sonnet 4.5 (thinking)", note: "prin Antigravity" },
        { id: "gpt-oss-120b", label: "GPT-OSS 120B" },
      ],
      slashCommands: [{ name: "plan", description: "Mod planificare" }, { name: "browser", description: "Subagent de browser" }],
      configOptions: configTemplate(["gemini-3-pro", "gemini-3-flash", "claude-sonnet-4-5-thinking", "gpt-oss-120b"], "gemini-3-pro"),
    },
    {
      preset: "opencode", name: "OpenCode", command: "opencode acp",
      description: "OpenCode, ACP nativ", installed: true, version: "1.1",
      auth: "conectat", probed: true, authMethods: ["Chei furnizori (config local)"],
      capabilities: ["session/load", "session/fork", "elicitation", "terminal", "usage"],
      models: [
        { id: "glm-5.3-flash", label: "GLM-5.3-Flash (Z.ai)", context: "200k", current: true },
        { id: "claude-sonnet-4-5", label: "Claude Sonnet 4.5" },
        { id: "gpt-5.2-codex", label: "GPT-5.2 Codex" },
        { id: "qwen3-coder", label: "Qwen3 Coder", note: "local / furnizor" },
      ],
      slashCommands: [
        { name: "init", description: "Generează AGENTS.md" },
        { name: "undo", description: "Anulează ultima schimbare" },
        { name: "share", description: "Link de partajare sesiune" },
      ],
      configOptions: configTemplate(["glm-5.3-flash", "claude-sonnet-4-5", "gpt-5.2-codex", "qwen3-coder"], "glm-5.3-flash"),
    },
    {
      preset: "zcode", name: "ZCode", command: "zcode-agent acp",
      description: "ZCode prin puntea terță zcode-agent (neoficială)", installed: true,
      auth: "neautentificat", probed: false, authMethods: ["Cont Z.ai (în aplicația ZCode)"],
      capabilities: [], models: [], slashCommands: [], configOptions: [],
    },
    {
      preset: "codex", name: "Codex", command: "npx -y @agentclientprotocol/codex-acp",
      description: "Codex prin adaptorul ACP", installed: false,
      auth: "necunoscut", probed: false, authMethods: ["Cont ChatGPT"],
      capabilities: [], models: [], slashCommands: [], configOptions: [],
    },
    {
      preset: "gemini", name: "Gemini CLI", command: "gemini --acp",
      description: "Gemini CLI, ACP nativ", installed: true, version: "0.21",
      auth: "conectat", probed: true, authMethods: ["Cont Google"],
      capabilities: ["session/load", "session/resume", "terminal", "imagini", "audio", "usage"],
      models: [
        { id: "gemini-2.5-pro", label: "Gemini 2.5 Pro", context: "1M", current: true },
        { id: "gemini-2.5-flash", label: "Gemini 2.5 Flash", context: "1M" },
      ],
      slashCommands: [{ name: "memory", description: "Memoria Gemini", inputHint: "show|add" }, { name: "compress", description: "Comprimă contextul" }],
      configOptions: configTemplate(["gemini-2.5-pro", "gemini-2.5-flash"], "gemini-2.5-pro"),
    },
  ];
}

const PLAN_TEXT = `# Plan: interfața nativă la paritate cu web-ul

## Context

Interfața livrată prima dată (Tokyo Night, carduri mari) a fost respinsă:
nu se simte desktop, nu respectă culorile web-ului și e departe de
funcționalitățile panoului. **Nu se aprobă nimic sub nivelul interfeței web.**

## Faza 1 — Identitate vizuală

- [x] Variabilele CSS identice cu \`lib/ui/index.html\` (temă deschisă implicită)
- [x] Avataruri pătrate rotunjite, pill-uri, border-top portocaliu pe header
- [ ] Verificare vizuală pe capturi, ecran cu ecran

## Faza 2 — Paritate funcțională

Chat complet, Acum, Documente cu planuri și comentarii pe secțiuni,
Tablou & Recenzii, Activitate, Setări — plus tab-urile ACP noi:
Agenți, Brainstorming, Consum.

| Ecran | Web | Nativ |
|---|---|---|
| Chat | filtre + composer | identic + meniuri contextuale |
| Documente | reader + TOC | identic + inspector |
| Agenți ACP | — | nou |

## Faza 3 — Finisaj desktop

Splitter persistat, panouri colapsabile, status bar, paletă Ctrl+K cu
navigare din tastatură, meniuri contextuale pe obiecte, focus vizibil.

> Regula de aur: starea nu se pierde la navigare — drafturi, scroll,
> panouri și tab-ul curent se persistă.

## Riscuri

- Re-render-ul care pierde textul scris în comentarii (protecție explicită)
- Mock-ul care arată bine dar API-ul real nu expune datele (verificat în docs/api-local.md)
`;

const DOC_TEXTS: Record<string, string> = {
  "plan-interfata-nativa.md": PLAN_TEXT,
  "analiza-acp-v1.md": `# Analiza protocolului ACP v1

## Ce anunță agenții la initialize

Capabilitățile se negociază cinstit: \`session/load\`, \`session/fork\`,
elicitation, terminal, conținut bogat. O funcție neanunțată primește
eroare clară, nu o simulare.

## Permisiuni

Contract + mod + rezervări. Ireversibilul ajunge la owner, cu refuz
implicit la timeout. Acordul e mereu \`allow_once\`.

## Consum

Din \`usage_update\`: tokeni de context + cost cumulat. Avertizare la
80% și 100% din bugetul din contract; oprirea rămâne decizia owner-ului.
`,
  "note-review-79f447a1.md": `# Note review 79f447a1

- Fără critice/majore; note mici rămase.
- 218/218 teste verzi raportate.
- Agenți reali netestați live — prima pornire reală rămâne de făcut de owner.
`,
  "jurnal-rulari.log": `2026-12-18 11:02 canal serial: python3 -m unittest (exit 0, 41.2s)
2026-12-18 12:47 canal serial: npm test (exit 0, 8.4s)
2026-12-18 13:15 canal serial: cargo build (exit 0, 96.0s)
`,
};

function initialSnapshot(): Snapshot {
  const session = {
    id: "acp-complet", name: "ACP complet + aplicația nativă",
    goal: "Protocol ACP v1 complet în nucleu și aplicația nativă Canal Agenți la nivelul interfeței web: aceeași identitate vizuală, paritate funcțională completă, plus agenți ACP gestionați din interfață.",
    phase: "implementare", mode: "implementare",
    projectDir: "/home/utilizator/workspace/projects/multi-agent-hub",
    closed: false, participants: 6, messages: 128, updatedAt: now(2),
  };
  return {
    source: "mock", coreVersion: "mock",
    sessions: [
      session,
      { id: "biblie", name: "Biblia conceptuală — implementare", goal: "Brainstorming pe faze, roluri, hook-uri de gândire", phase: "verificare", mode: "verificare", projectDir: "/home/utilizator/workspace/projects/multi-agent-hub", closed: false, participants: 4, messages: 342, updatedAt: now(180) },
      { id: "cardash-adas", name: "Cardash — ADAS unificat", goal: "Optimizări pornire/UI pe TS18", phase: "implementare", mode: "implementare", projectDir: "/home/utilizator/workspace/projects/cardash", closed: false, participants: 3, messages: 96, updatedAt: now(1500) },
      { id: "arhiva", name: "Review 29f0fd04", goal: "Fixuri din review", phase: "verificare", mode: "retrospectiva", projectDir: "/home/utilizator/workspace/projects/multi-agent-hub", closed: true, participants: 2, messages: 41, updatedAt: now(4300) },
    ],
    session,
    apps: apps(),
    agents: [
      {
        handle: "claude-acp", preset: "claude", appName: "Claude Code", model: "claude-opus-4-5",
        role: "executor",
        status: "lucreaza", permissionMode: "intreaba", trezire: "mereu", acpSessionId: "acp_9f31c2e8aa",
        turDe: now(6), unealta: "Edit — src/views/Acum.tsx", ultimContact: now(0),
        cota: { ferestre: [
          { id: "5h", eticheta: "Fereastra de 5 ore (Pro)", procent: 62, reset: new Date(Date.now() + 2 * 3600000).toISOString() },
          { id: "sapt", eticheta: "Fereastra săptămânală", procent: 18, reset: "" },
        ], ts: now(0) },
        task: "A10: API local complet + SSE", startedAt: now(47),
        configOptions: configTemplate(["claude-opus-4-5", "claude-sonnet-4-5", "claude-haiku-4-5"], "claude-opus-4-5"),
        slashCommands: apps()[0].slashCommands,
        capabilities: ["session/load", "session/fork", "elicitation", "terminal"],
        acpModes: [{ id: "default", name: "Întreabă" }, { id: "acceptEdits", name: "Acceptă editări" }, { id: "plan", name: "Doar plan" }],
        currentAcpMode: "acceptEdits",
        plan: [
          { text: "Sesiuni complete: list/load/resume/fork/close", status: "completed" },
          { text: "Configurare per sesiune + modele expuse", status: "completed" },
          { text: "Elicitation + terminal gestionat", status: "in_progress" },
          { text: "API local + docs/api-local.md", status: "pending" },
          { text: "Agent fals extins, suita verde", status: "pending" },
        ],
        thought: "Terminalul trebuie legat la poarta serială, altfel două build-uri se calcă pe picioare…",
        toolCalls: [
          { id: "tc1", title: "Citește lib/canal_acp.py", kind: "read", status: "completed", location: "lib/canal_acp.py:481", at: now(44) },
          { id: "tc2", title: "Editează lib/canal_acp.py — session/load", kind: "edit", status: "completed", location: "lib/canal_acp.py", diff: { path: "lib/canal_acp.py", added: 214, removed: 38, preview: "+ def load_session(...): reluare cu istoric redat\n+     updates = client.request('session/load', ...)" }, at: now(31) },
          { id: "tc3", title: "Rulează testele ACP", kind: "execute", status: "completed", location: "python3 -m unittest tests.test_acp", at: now(18) },
          { id: "tc4", title: "Editează lib/canal_api.py — instantaneu complet", kind: "edit", status: "in_progress", location: "lib/canal_api.py", diff: { path: "lib/canal_api.py", added: 96, removed: 4, preview: "+ \"acp_agents\": acp.list_agents(c, sid),\n+ \"permisiuni_in_asteptare\": acp.list_permissions(c, sid)," }, at: now(3) },
        ],
        events: [
          { id: 41, type: "tool", text: "Editează lib/canal_api.py", at: now(3) },
          { id: 40, type: "consum", text: "context 96k/200k · cost $6.21", at: now(5) },
          { id: 39, type: "plan", text: "Elicitation + terminal gestionat → în lucru", at: now(14) },
        ],
        usage: { costUsd: 6.21, contextUsed: 96_000, contextSize: 200_000 }, budgetPercent: 16,
      },
      {
        handle: "gemini-consilier", preset: "gemini", appName: "Gemini CLI", model: "gemini-2.5-pro",
        role: "avocatul-diavolului",
        status: "asteapta-raspuns", permissionMode: "intreaba", acpSessionId: "acp_77aa10",
        task: "Atac pe runda oarbă: interfață densă vs. simplă", startedAt: now(26),
        configOptions: configTemplate(["gemini-2.5-pro", "gemini-2.5-flash"], "gemini-2.5-pro"),
        slashCommands: apps()[5].slashCommands, plan: [], toolCalls: [],
        capabilities: ["session/load", "session/resume", "terminal"],
        usage: { contextUsed: 174_000, contextSize: 1_000_000 }, budgetPercent: 87,
        budgetWarning: "87% din bugetul de 200000 tokeni (pragul de 80% depășit)",
      },
      {
        handle: "opencode-verifier", preset: "opencode", appName: "OpenCode", model: "glm-5.3-flash",
        role: "gardian-build",
        status: "asteapta-permisiune", permissionMode: "intreaba", acpSessionId: "acp_51c2",
        task: "Poarta serială: suita întreagă după A", startedAt: now(12),
        configOptions: configTemplate(["glm-5.3-flash", "claude-sonnet-4-5"], "glm-5.3-flash"),
        slashCommands: apps()[2].slashCommands,
        capabilities: ["session/load", "session/fork", "elicitation"],
        plan: [{ text: "Așteaptă eliberarea porții seriale", status: "in_progress" }],
        toolCalls: [{ id: "tc6", title: "Cere permisiune: rm -rf desktop-tauri/dist", kind: "execute", status: "pending", at: now(1) }],
        usage: { contextUsed: 44_000, contextSize: 200_000 }, budgetPercent: 11,
      },
      {
        handle: "agy-explorator", preset: "antigravity", appName: "Antigravity", model: "gemini-3-flash",
        role: "explorator",
        status: "autentificare", permissionMode: "intreaba",
        task: "Cartografiere: ce idei merită preluate din Poracode/Kana", startedAt: now(8),
        configOptions: [], slashCommands: [],
        authMethods: [
          { id: "google", name: "Cont Google (agent)", type: "agent" },
          { id: "terminal-login", name: "agy login (terminal)", type: "terminal" },
        ],
        plan: [], toolCalls: [],
        usage: {},
      },
    ],
    participants: [
      { handle: "owner", kind: "owner", role: "proprietar", status: "activ", color: "#e95420", lastSeen: now(1), lastReadN: 128 },
      { handle: "claude-acp", kind: "agent", role: "executor", status: "activ", color: "#77216f", lastSeen: now(1), lastReadN: 127 },
      { handle: "muse", kind: "consilier-web", role: "reviewer", status: "activ", color: "#0e7c66", lastSeen: now(4), lastReadN: 128 },
      { handle: "gemini-consilier", kind: "agent", role: "avocatul-diavolului", status: "activ", color: "#2a6fdb", lastSeen: now(9), lastReadN: 119 },
      { handle: "opencode-verifier", kind: "agent", role: "gardian-build", status: "activ", color: "#b7791f", lastSeen: now(2), lastReadN: 126 },
      { handle: "agy-explorator", kind: "agent", role: "explorator", status: "activ", color: "#8e44ad", lastSeen: now(8), lastReadN: 121 },
    ],
    messages: [
      { n: 114, from: "owner", to: "toți", type: "info", text: "Salut! Am intrat în sesiune", at: now(180), acks: [] },
      { n: 115, from: "owner", to: "toți", type: "decizie", text: "Planul aprobat: ACP complet (A) + aplicația nativă (B), zone disjuncte, **fără push fără mine**. Detaliile în plan-interfata-nativa.md.", at: now(52), acks: [{ by: "claude-acp" }, { by: "muse", note: "văzut" }] },
      { n: 116, from: "claude-acp", to: "toți", type: "info", text: "Pornit pe `lib/` + `tests/`. Rezerv lib/canal_acp.py, lib/canal_api.py, docs/api-local.md.", at: now(47), replyTo: 115, acks: [{ by: "muse", note: "eu stau pe desktop-tauri/" }] },
      { n: 117, from: "muse", to: "claude-acp", type: "întrebare", text: "@claude-acp contractul API: SSE rămâne, sau treci pe WebSocket? Construiesc adaptorul pe SSE + instantaneu complet.", at: now(39), acks: [] },
      { n: 118, from: "claude-acp", to: "muse", type: "info", text: "SSE rămâne (merge deja în panoul web). Instantaneul e complet, nu delta — vezi #115 pentru decizie.\n\n```python\n\"acp_agents\": acp.list_agents(c, sid),\n\"permisiuni_in_asteptare\": acp.list_permissions(c, sid),\n```", at: now(36), replyTo: 117, acks: [{ by: "muse" }] },
      { n: 119, from: "gemini-consilier", to: "toți", type: "propunere", text: "Interfața densă ca OpenCode riscă să ascundă permisiunile în zgomot. Propun: **permisiunile și blocajele mereu deasupra**, indiferent de tab — carduri inline, niciodată modal.", at: now(22), acks: [{ by: "owner" }, { by: "muse" }] },
      { n: 120, from: "muse", to: "toți", type: "info", text: "Am reconstruit frontendul pe identitatea web: temă deschisă implicită, chat | lucru cu splitter, tab-uri ⚡ 🤖 📄 🗂 🧠 📡 📊 ⚙.\n\n- [x] culori și raze identice cu web-ul\n- [x] paritate chat/documente/tablou\n- [ ] capturi verificate vizual\n\nDocumentul de paritate e în lucru; analiza protocolului e în analiza-acp-v1.md.", at: now(15), acks: [] },
      { n: 121, from: "opencode-verifier", to: "toți", type: "blocaj", text: "Poarta serială e ocupată de rularea lui @claude-acp; aștept eliberarea ca să rulez suita întreagă. Între timp cer permisiune pentru curățarea `desktop-tauri/dist`.", at: now(6), acks: [] },
      { n: 122, from: "claude-acp", to: "opencode-verifier", type: "info", text: "Eliberez poarta în ~5 minute, termin instantaneul și dau drumul.", at: now(4), replyTo: 121, acks: [{ by: "opencode-verifier" }] },
      { n: 123, from: "gemini-consilier", to: "owner", type: "întrebare", text: "@owner la consum: avertizarea de 80% o vrei și ca mesaj în canal, sau doar în tab-ul 📊 Context & bugete? Acum e în ambele locuri.", at: now(3), acks: [] },
      { n: 124, from: "agy-explorator", to: "owner", type: "blocaj", text: "@owner nu pot porni explorarea: Antigravity cere autentificare (metoda agent sau terminal).", at: now(2), acks: [] },
      { n: 125, from: "muse", to: "toți", type: "info", text: "Mock-ul acoperă toate ecranele cu date românești; când API-ul real răspunde, adaptorul HTTP mapează același instantaneu. Notele de review sunt în note-review-79f447a1.md și jurnalul în jurnal-rulari.log.", at: now(2), acks: [] },
    ],
    events: [
      { n: 61, at: now(50), by: "owner", type: "sarcina", task: "A1", title: "Sesiuni ACP complete", text: "Sesiuni ACP complete (list/load/resume/fork/close)" },
      { n: 68, at: now(20), by: "claude-acp", type: "stare", task: "A1", state: "facut", text: "Teste verzi pe agentul fals extins" },
      { n: 72, at: now(12), by: "muse", type: "recenzie", task: "B2", verdict: "obiecții", text: "Cardurile mari umbrite nu sunt desktop" },
      { n: 75, at: now(5), by: "opencode-verifier", type: "stare", task: "V1", state: "blocaj", text: "Poarta serială ocupată" },
    ],
    tasks: [
      { id: "A1", title: "Sesiuni ACP complete (list/load/resume/fork/close)", lane: "claude-acp", state: "facut", at: now(20),
        important: true,
        dependsOn: [], blockedBy: [], reviewNs: [1],
        history: [
          { at: now(50), by: "owner", state: "preluata", text: "Din planul aprobat #115" },
          { at: now(44), by: "claude-acp", state: "in_lucru" },
          { at: now(20), by: "claude-acp", state: "facut", text: "Teste verzi pe agentul fals extins", runExit: 0, runPk: 7,
            modificari: { commit: "a1b2c3d", hash: "9f8e7d6c5b4a", fisiere: 6, depozit: "canal-agenti" },
            testState: "218/218" },
        ], notes: [] },
      { id: "A2", title: "Elicitation + terminal gestionat prin poarta serială", lane: "claude-acp", state: "in_lucru", at: now(14),
        dependsOn: ["A1"], blockedBy: [], reviewNs: [],
        history: [{ at: now(14), by: "claude-acp", state: "in_lucru", text: "Formulare din requestedSchema; URL cu consimțământ" }], notes: [] },
      { id: "A3", title: "API local v1 + docs/api-local.md", lane: "claude-acp", state: "preluata", at: now(47),
        dependsOn: ["A2"], blockedBy: ["A2"], reviewNs: [], history: [], notes: [] },
      { id: "B1", title: "Identitate vizuală identică cu web-ul", lane: "muse", state: "facut", at: now(30),
        dependsOn: [], blockedBy: [], reviewNs: [2],
        history: [{ at: now(30), by: "muse", state: "facut", text: "CSS extras mecanic din lib/ui/index.html" }], notes: [] },
      { id: "B2", title: "Paritate chat + Acum + Documente", lane: "muse", state: "in_lucru", at: now(10),
        dependsOn: ["B1"], blockedBy: [], reviewNs: [3],
        history: [
          { at: now(25), by: "muse", state: "in_lucru" },
          { at: now(10), by: "muse", state: "in_lucru", text: "Reader cu comentarii pe secțiuni și highlight citate" },
        ], notes: [] },
      { id: "B3", title: "Capturi fiecare ecran + verificare vizuală", lane: "muse", state: "preluata", at: now(15),
        dependsOn: ["B2"], blockedBy: ["B2"], reviewNs: [], history: [], notes: [] },
      { id: "G1", title: "Atac pe runda oarbă: densitate vs. simplitate", lane: "gemini-consilier", state: "in_lucru", at: now(22),
        dependsOn: [], blockedBy: [], reviewNs: [], history: [], notes: [] },
      { id: "V1", title: "Suita întreagă prin poarta serială", lane: "opencode-verifier", state: "blocaj", at: now(5),
        dependsOn: ["A2"], blockedBy: [], reviewNs: [],
        history: [{ at: now(5), by: "opencode-verifier", state: "blocaj", text: "Poarta serială ocupată de claude-acp" }],
        notes: [], handoff: { to: "claude-acp" } },
      { id: "X1", title: "Cartografiere Poracode/Kana/acpc (tipare, nu cod)", lane: "agy-explorator", state: "asteapta_descoperire", at: now(8),
        dependsOn: [], blockedBy: [], reviewNs: [], history: [], notes: [] },
    ],
    reviews: [
      { id: 1, by: "muse", about: "claude-acp", verdict: "ok", task: "A1", at: now(18),
        text: "Sesiunile se mapează curat pe sesiunea de canal; istoricul la load vine ca evenimente, nu ca mesaje noi. ✓", resolved: true },
      { id: 2, by: "gemini-consilier", about: "muse", verdict: "ok", task: "B1", at: now(28),
        text: "Identitatea e cea web, nu o temă nouă. Tema deschisă implicită e alegerea corectă.", resolved: true },
      { id: 3, by: "claude-acp", about: "muse", verdict: "obiecții", task: "B2", at: now(9),
        text: "Reader-ul trebuie să protejeze drafturile de comentarii la re-render din SSE — altfel se pierde text scris.", resolved: false },
      { id: 4, by: "muse", about: "gemini-consilier", verdict: "de_corectat", task: "G1", at: now(7),
        text: "Contraargumentul presupune că densitatea ascunde permisiunile; cu carduri inline deasupra, premisa cade. Reformulează cu dovadă.", resolved: false },
    ],
    reservations: [
      { handle: "claude-acp", path: "lib/canal_acp.py", scope: "protocol ACP", at: now(47) },
      { handle: "claude-acp", path: "lib/canal_api.py", scope: "API local v1", at: now(47) },
      { handle: "muse", path: "desktop-tauri/src/", scope: "frontend nativ", at: now(40) },
      { handle: "muse", path: "docs/paritate-interfata-web.md", scope: "inventar paritate", at: now(40) },
    ],
    docs: [
      { name: "plan-interfata-nativa.md", size: PLAN_TEXT.length, mtime: now(35), mtimeNs: 3, isPlan: true },
      { name: "analiza-acp-v1.md", size: 1840, mtime: now(90), mtimeNs: 2, isPlan: false },
      { name: "note-review-79f447a1.md", size: 640, mtime: now(300), mtimeNs: 1, isPlan: false },
      { name: "jurnal-rulari.log", size: 420, mtime: now(120), mtimeNs: 1, isPlan: false },
    ],
    plans: [
      { doc: "plan-interfata-nativa.md", title: "Plan: interfața nativă la paritate cu web-ul",
        version: 3, status: "in_revizie", author: "muse", openComments: 2, resolvedComments: 1,
        versions: 3, updatedAt: now(35), comments: [] },
    ],
    memory: [
      { id: 1, kind: "decizie", title: "Nu se aprobă nimic sub nivelul interfeței web",
        text: "Identitatea vizuală și paritatea funcțională cu panoul web sunt pragul minim pentru aplicația nativă (18 decembrie 2026).",
        author: "owner", at: now(60) },
      { id: 2, kind: "capcana", title: "Re-render-ul pierde drafturi",
        text: "Orice re-render din SSE peste reader/composer trebuie să protejeze textul scris, scroll-ul și selecția.",
        author: "claude-acp", at: now(9) },
      { id: 3, kind: "minoritate", title: "Densitatea poate ascunde permisiunile",
        text: "Raport minoritar păstrat: dacă permisiunile nu stau deasupra, interfața densă devine periculoasă. Dovadă care ar răsturna: test cu utilizatorul real.",
        author: "gemini-consilier", at: now(22) },
    ],
    runs: [
      { id: 31, by: "claude-acp", name: "teste ACP", command: "python3 -m unittest tests.test_acp", status: "terminat", exitCode: 0, durationS: 41.2, at: now(18), endedAt: now(17) },
      { id: 32, by: "muse", name: "teste frontend", command: "npm test", status: "terminat", exitCode: 0, durationS: 8.4, at: now(12), endedAt: now(12) },
      { id: 33, by: "opencode-verifier", name: "suita întreagă", command: "python3 -m unittest discover tests", status: "ruleaza", at: now(2) },
    ],
    activeRuns: [
      { source: "canal serial", who: "opencode-verifier", what: "teste", cmd: "python3 -m unittest discover tests", since: now(2), pid: 481516 },
    ],
    subagents: [
      { by: "muse", name: "capturi-v2", task: "B3", files: ["desktop-tauri/scripts/capturi.sh"], at: now(6) },
      { by: "claude-acp", name: "agent-fals-extins", task: "A2", files: ["tests/agent_fals.py"], at: now(11) },
    ],
    dod: {
      ready: false,
      checks: [
        { label: "teste verzi", ok: true, detail: "218/218" },
        { label: "recenzii rezolvate", ok: false, count: 2 },
        { label: "rezervări eliberate", ok: false, count: 4 },
        { label: "plan aprobat", ok: false },
      ],
      unreservedDirty: [{ path: "desktop-tauri/src/styles.css", gitStatus: "M" }],
    },
    rules: "# Regulile sesiunii\n\n- Zone disjuncte: A pe lib/ + tests/, B pe desktop-tauri/.\n- Nimic împins/îmbinat fără aprobarea owner-ului.\n- Permisiunile ireversibile ajung la owner; refuz implicit la timeout.\n- Raportul de review îl prezintă Muse în canal.\n",
    settings: {
      playbooks: {
        implementare: { label: "Implementare", desc: "Executor + reviewer + gardian-build, poartă serială" },
        brainstorming: { label: "Brainstorming", desc: "Rundă oarbă, atac, raport minoritar" },
        verificare: { label: "Verificare", desc: "Recenzii încrucișate și suita întreagă" },
      },
      rolePresets: {
        "Executor": "Implementează în rezervare, teste verzi înainte de predare",
        "Reviewer": "Recenzie încrucișată cu verdict și dovadă",
        "Avocatul diavolului": "Contraargumente cu dovada care te-ar convinge",
      },
      skills: [
        { id: "review", name: "review", description: "Recenzie de cod pe diff, cu severități calibrate la cercul de încredere",
          path: ".agents/skills/review/SKILL.md", lines: 84,
          content: "# Skill: review\n\n## Pași\n\n1. Citește diff-ul complet, nu doar rezumatul.\n2. Verifică pe cod, nu pe afirmațiile autorului.\n3. Severitate calibrată: public vs. cerc de încredere vs. admin.\n" },
        { id: "brainstorm", name: "brainstorm", description: "Dezacord structurat pe faze, rundă oarbă, raport minoritar",
          path: ".agents/skills/brainstorm/SKILL.md", lines: 61,
          content: "# Skill: brainstorm\n\nFaze stricte; propunerile sigilate se dezvăluie simultan.\n" },
      ],
      integrations: [
        { label: "Hook Claude Code", configured: true, path: ".claude/settings.json", desc: "canal_sync la fiecare tur" },
        { label: "MCP canal", configured: true, path: ".mcp.json", desc: "unelte canal_* pentru agenți" },
        { label: "Hook Gemini CLI", configured: false, path: ".gemini/settings.json", desc: "lipsește — agentul așteaptă sync manual" },
      ],
      extensionPath: "/home/utilizator/workspace/projects/multi-agent-hub/extensions/canal-consilier-chrome",
    },
    permissions: [
      { id: 1, handle: "opencode-verifier", title: "Șterge directorul de build",
        kind: "execute", detail: "rm -rf desktop-tauri/dist", at: now(1),
        options: [
          { id: "allow_once", label: "Permite o dată", kind: "allow_once" },
          { id: "reject_once", label: "Refuză", kind: "reject_once" },
        ] },
    ],
    elicitations: [
      { id: 1, handle: "gemini-consilier", mode: "form", at: now(4),
        message: "Ca să atac runda oarbă corect, am nevoie de două precizări:",
        fields: [
          { name: "public", label: "Publicul principal al interfeței", type: "select",
            options: ["doar owner-ul", "owner + agenți", "public"].map((v) => ({ value: v, label: v })), required: true },
          { name: "densitate", label: "Densitate acceptabilă (1–5)", type: "number" },
          { name: "scurtaturi", label: "Scurtături de tastatură peste tot?", type: "boolean" },
        ] },
      { id: 2, handle: "agy-explorator", mode: "url", at: now(3),
        message: "Antigravity cere autentificare în browser înainte de explorare:",
        url: "https://example.invalid/autentificare-acp", fields: [] },
    ],
    approvals: [
      { id: 7, by: "claude-acp", actionKind: "push", scope: "branch muse/biblie-implementare",
        reason: "Împingerea branch-ului după verificarea owner-ului (REGULI §7).",
        status: "in_asteptare", at: now(8) },
    ],
    brainstorm: {
      id: 5, title: "Interfață densă de desktop vs. simplitate",
      problem: "Cât de densă poate fi aplicația nativă înainte să ascundă ce contează (permisiuni, blocaje, decizii)?",
      constraints: "Identitate web obligatorie; un singur utilizator (owner-ul); agenți mulți.",
      criteria: "Permisiunile vizibile mereu; starea nu se pierde; paritate cu web-ul.",
      phase: "atac", threshold: "mare", level: "complet", anonymous: false,
      counter: { propuneri: 4, autori_propuneri: 4, contraargumente: 2, hibrizi: 1, rapoarte_minoritare: 1, familii: 3 },
      items: [
        { id: 1, author: "muse", type: "propunere", family: "densitate-cu-ierarhie", sealed: false, at: now(90),
          text: "Densitate de desktop cu ierarhie strictă: permisiunile și blocajele stau deasupra oricărui tab, ca carduri inline. Restul poate fi dens ca Zed/OpenCode.",
          convictionEvidence: "Un test în care owner-ul ratează o permisiune în interfața densă." },
        { id: 2, author: "gemini-consilier", type: "propunere", family: "simplitate", sealed: false, at: now(88),
          text: "Simplitate radicală: un singur flux, fără tab-uri. Densitatea e zgomot deghizat în productivitate.",
          convictionEvidence: "Dovadă că tab-urile nu cresc timpul până la decizie." },
        { id: 3, author: "claude-acp", type: "propunere", family: "densitate-cu-ierarhie", sealed: false, at: now(86),
          text: "Modelul web chat|lucru e gândirea owner-ului; desktop-ul doar îl finisează: splitter, status bar, Ctrl+K, meniuri contextuale." },
        { id: 4, author: "opencode-verifier", type: "propunere", sealed: true, text: "", at: now(84) },
        { id: 5, author: "gemini-consilier", type: "contraargument", target: 1, sealed: false, at: now(40),
          text: "«Deasupra oricărui tab» înseamnă că la 3 permisiuni simultane ecranul util dispare. Ierarhia cedează exact când contează.",
          convictionEvidence: "O coadă de permisiuni care rămâne lizibilă la 5+ cereri." },
        { id: 6, author: "muse", type: "steelman", target: 2, sealed: false, at: now(35),
          text: "Forma tare a simplității: owner-ul decide, agenții execută — interfața e o coadă de decizii, nu un IDE. Tab-urile sunt pentru agenți, nu pentru el." },
        { id: 7, author: "claude-acp", type: "hibrid", parents: [1, 2], sealed: false, at: now(25),
          text: "Hibrid: coada de decizii (Acum) e implicită și simplă; densitatea trăiește în tab-urile de lucru, la cerere." },
        { id: 8, author: "gemini-consilier", type: "raport_minoritar", sealed: false, at: now(22),
          text: "Minoritate: chiar și hibridul păstrează prea mult. Dacă Acum e bun, celelalte tab-uri vor fi folosite rar și vor putrezi.",
          convictionEvidence: "O săptămână de uz real cu tab-urile deschise zilnic." },
      ],
      predictions: [
        { id: 1, author: "muse", text: "Owner-ul folosește Ctrl+K zilnic după o săptămână", probability: 0.7, due: "2026-12-26" },
        { id: 2, author: "gemini-consilier", text: "Tab-ul Consum e deschis mai rar decât săptămânal", probability: 0.65, due: "2026-12-26" },
      ],
      calibration: [
        { author: "muse", brier: 0.18, scored: 12, avgProb: 0.68, realFreq: 0.58 },
        { author: "gemini-consilier", brier: 0.24, scored: 9, avgProb: 0.61, realFreq: 0.44 },
        { author: "claude-acp", brier: 0.15, scored: 15, avgProb: 0.72, realFreq: 0.67 },
      ],
    },
    brainstorms: [
      { id: 5, title: "Interfață densă de desktop vs. simplitate", phase: "atac", at: now(90) },
      { id: 4, title: "Skill-uri de vânzare vs. produs unitar", phase: "inchis", at: now(1500) },
    ],
    doctor: [
      { name: `Server local pe 127.0.0.1:${CORE_PORT}`, ok: true, detail: "răspunde, API v1, protocol ACP 1" },
      { name: "Poarta serială", ok: null, detail: "ocupată de opencode-verifier (teste) de 2 minute" },
      { name: "Hook Gemini CLI", ok: false, detail: "lipsește .gemini/settings.json — reparare: canal hook gemini" },
      { name: "Rezervări expirate", ok: true, detail: "niciuna" },
      { name: "Bugete depășite", ok: null, detail: "gemini-consilier la 87% din buget" },
    ],
    launchers: [
      { binary: "claude", installed: true, path: "/usr/local/bin/claude", preset: "claude" },
      { binary: "agy", installed: true, path: "/usr/local/bin/agy", preset: "antigravity" },
      { binary: "opencode", installed: true, path: "/usr/local/bin/opencode", preset: "opencode" },
      { binary: "gemini", installed: true, path: "/usr/local/bin/gemini", preset: "gemini" },
      { binary: "codex", installed: false, preset: "codex" },
      { binary: "zcode-agent", installed: true, path: "/usr/local/bin/zcode-agent", preset: "zcode" },
      { binary: "npx", installed: true, path: "/usr/bin/npx" },
    ],
    localSkills: [
      { id: "review", name: "review", description: "Recenzie de cod pe diff", path: ".agents/skills/review" },
      { id: "brainstorm", name: "brainstorm", description: "Dezacord structurat pe faze", path: ".agents/skills/brainstorm" },
    ],
    routingRules: [
      { taskType: "recenzie", preset: "claude", model: "claude-sonnet-4-5", role: "reviewer", budget: "50000 tokeni" },
      { taskType: "explorare", preset: "antigravity", model: "gemini-3-flash", role: "explorator" },
    ],
    freeze: null,
    runningNow: "opencode-verifier: teste",
    roles: [
      { id: "executor", group: "execuție", description: "Implementează în rezervare" },
      { id: "reviewer", group: "verificare", description: "Recenzie încrucișată" },
      { id: "avocatul-diavolului", group: "gândire", description: "Contraargumente" },
      { id: "gardian-build", group: "verificare", description: "Poarta serială și suita" },
      { id: "explorator", group: "gândire", description: "Cartografiere și descoperire" },
      { id: "arhitect", group: "gândire", description: "Design și trade-off-uri" },
    ],
    modes: ["planificare", "analiza", "brainstorming", "implementare", "verificare", "retrospectiva"],
    inviteTypes: ["executor", "reviewer", "brainstormer", "consilier"],
    trustLevels: ["citire", "comentariu", "scriere-rezervata", "rulari"],
    counts: { c: 125, b: 75, r: 4 },
    atentieVechi: [],
    ownerNume: "",
    secretar: "",
  };
}

export class MockApi implements CanalApi {
  private snap: Snapshot = initialSnapshot();
  private listeners = new Set<() => void>();
  private msgN = 125;
  private docTexts = { ...DOC_TEXTS };
  private docCms: DocComment[] = [
    { id: 1, docName: "analiza-acp-v1.md", sectionAnchor: "sec-general", sectionTitle: "General",
      author: "owner", text: "Exemplu de comentariu salvat local, netrimis încă în review.",
      status: "deschis", ts: now(0) },
  ];
  private docCmN = 1;

  private emit() { this.listeners.forEach((f) => f()); }
  private pushMsg(from: string, to: string, type: string, text: string, replyTo?: number, privat = false) {
    this.msgN += 1;
    this.snap.messages.push({ n: this.msgN, from, to, type, text, at: now(0), replyTo, acks: [], privat });
    this.snap.counts.c = this.msgN;
    this.emit();
  }

  /** Ca nucleul real: fără sesiuni → NoSessionsError (FirstRun); după stopPortal nu mai răspunde. */
  async getSnapshot(sessionId?: string): Promise<Snapshot> {
    if (this.oprit) throw new NucleuIndisponibil("portal oprit");
    if (!this.snap.sessions.length) throw new NoSessionsError();
    const s = (sessionId && this.snap.sessions.find((x) => x.id === sessionId))
      || this.snap.sessions.find((x) => x.id === this.snap.session.id)
      || this.snap.sessions[0];
    // copie nouă la fiecare citire: mutațiile pe loc din mock trebuie să re-randeze (identitate nouă)
    return { ...this.snap, session: s };
  }
  private oprit = false;
  subscribe(_sid: string, onChange: () => void, onStatus?: (live: boolean) => void): () => void {
    this.listeners.add(onChange);
    onStatus?.(true);
    return () => { this.listeners.delete(onChange); };
  }
  async createSession(name: string, goal: string, projectDir: string): Promise<string> {
    const id = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "sesiune";
    this.snap.sessions.unshift({
      id, name, goal, phase: "planificare", mode: "planificare", projectDir,
      closed: false, participants: 1, messages: 0, updatedAt: now(0),
    });
    this.emit();
    return id;
  }
  async sessionSignals(): Promise<Record<string, SessionSignals>> {
    return {
      [this.snap.session.id]: { waiting: this.snap.permissions.length, working: 1, agents: 2, messages: this.snap.session.messages },
      biblie: { waiting: 1, working: 2, agents: 3, messages: 350 },
      "cardash-adas": { waiting: 0, working: 0, agents: 1, messages: 96 },
    };
  }
  async archiveSession(sessionId: string, undo = false): Promise<void> {
    const s = this.snap.sessions.find((x) => x.id === sessionId);
    if (s) s.archived = !undo;
    this.emit();
  }
  async deleteSession(sessionId: string): Promise<void> {
    this.snap.sessions = this.snap.sessions.filter((s) => s.id !== sessionId);
    // sesiunea curentă ștearsă: cea curentă devine prima rămasă (sau niciuna → NoSessionsError la citire)
    if (this.snap.session.id === sessionId && this.snap.sessions.length) this.snap.session = this.snap.sessions[0];
    this.emit();
  }
  async updateSession(sid: string, patch: { goal?: string; phase?: string; projectDir?: string; closed?: boolean; playbook?: string; forteaza?: boolean }): Promise<void> {
    // se modifică sesiunea cerută, nu mereu cea curentă
    const s = this.snap.sessions.find((x) => x.id === sid) ?? (sid === this.snap.session.id ? this.snap.session : null);
    if (s) {
      if (patch.goal != null) s.goal = patch.goal;
      if (patch.phase) s.phase = patch.phase;
      if (patch.projectDir != null) s.projectDir = patch.projectDir;
      if (patch.closed != null) s.closed = patch.closed;
    }
    this.emit();
  }
  async saveRules(_sid: string, text: string): Promise<void> { this.snap.rules = text; this.emit(); }
  async postMessage(_sid: string, text: string, type: string, to: string, replyTo?: number, from = "owner",
    _idempotencyKey?: string, privat = false, atasamente?: Atasament[], doar?: string[]): Promise<void> {
    const marcaje = (atasamente ?? []).map((a, i) => `[[atasament:${i + 1}:${a.name}]]`).join(" ");
    this.atasateMock = [...(atasamente ?? [])];
    this.pushMsg(from, to, type, (text + (marcaje ? "\n" + marcaje : "")).trim(), replyTo, privat);
    if (doar && doar.length > 0) {
      const last = this.snap.messages[this.snap.messages.length - 1];
      if (last) {
        last.livrari = this.snap.agents
          .filter((a) => a.handle !== from && doar.includes(a.handle))
          .map((a) => ({ handle: a.handle, status: a.status === "oprit" ? "agent_oprit" : "in_asteptare" }));
      }
    }
  }
  async previewDelivery(_sid: string, catre: string, text: string, _tip = "info", _de = "owner",
    _raspunsLa?: number, doar?: string[]) {
    const doarSet = doar ? new Set(doar) : null;
    return this.snap.agents
      .filter((a) => a.status !== "mort")
      .map((a) => {
        const eSec = this.snap.secretar === a.handle;
        const u = a.usage;
        const context = u.contextUsed != null
          ? `${Math.round(u.contextUsed / 1000)}k${u.contextSize ? "/" + Math.round(u.contextSize / 1000) + "k" : ""}`
          : undefined;
        if (doarSet && !doarSet.has(a.handle)) {
          return { handle: a.handle, acum: false, motiv: "nu e în selecție", context, ...(eSec ? { secretar: true } : {}) };
        }
        if (a.status === "oprit" || a.status === "eroare") {
          return { handle: a.handle, acum: false, motiv: eSec ? "secretar oprit" : "oprit", context, ...(eSec ? { secretar: true } : {}) };
        }
        const escH = a.handle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        const mentionat = new RegExp(`@${escH}(?![\\w-])`, "i").test(text);
        const direct = catre === a.handle;
        const acum = direct || mentionat || (catre === "toți" && (a.trezire !== "chemat" || eSec));
        return {
          handle: a.handle,
          acum,
          motiv: eSec && catre === "toți" && !direct && !mentionat ? "secretar"
            : direct ? "destinatar" : mentionat ? "menționat" : a.trezire === "chemat" ? "doar chemat" : "chat comun",
          context,
          ...(eSec ? { secretar: true } : {}),
        };
      });
  }
  async getAbsenceSummary(_sid: string, sinceIso: string) {
    const t0 = Date.parse(sinceIso) || 0;
    const decizii = this.snap.messages
      .filter((m) => m.type === "decizie" && (Date.parse(m.at) || 0) >= t0)
      .map((m) => ({ n: m.n, de: m.from, text: m.text, at: m.at }));
    const sarciniTerminate = this.snap.tasks
      .filter((t) => t.state === "facut" && (Date.parse(t.at || "") || 0) >= t0)
      .map((t) => ({ id: t.id, titlu: t.title, pista: t.lane, dovada: t.history.at(-1)?.text }));
    const blocaje = this.snap.messages
      .filter((m) => m.type === "blocaj" && (Date.parse(m.at) || 0) >= t0)
      .map((m) => ({ n: m.n, de: m.from, text: m.text }));
    const permisiuni = this.snap.permissions.map((p) => ({ id: p.id, handle: p.handle, titlu: p.title }));
    const livrariEsuate = this.snap.messages.flatMap((m) =>
      (m.livrari || []).filter((l) => l.status === "esuat")
        .map((l) => ({ n: m.n, handle: l.handle, motiv: l.motiv, reiaDupa: l.reiaDupa })));
    return { deLa: sinceIso, decizii, sarciniTerminate, blocaje, permisiuni, livrariEsuate };
  }
  async createBlindQuestion(_sid: string, _text: string, _termenMin = 10) {
    return { id: 1 };
  }
  async getBlindQuestion(_sid: string, id: number) {
    return { id, text: "Întrebare mock", stare: "deschisa", termenMin: 10, raspunsuri: [], lipsesc: [] };
  }
  async getBilant(_sid: string) {
    return {
      unelte: [{ nume: "canal_sync", apeluri: 12 }, { nume: "canal_acord", apeluri: 0, rarePrinDesign: true }],
      erori: 0,
      tacPeLivrari: 0.2,
      caracterePeTur: 1400,
      surseAcoperite: ["acp_tool_calls", "message_deliveries"],
      neacoperit: ["cli_direct"],
    };
  }
  private atasateMock: Atasament[] = [];
  async atasament(_s: string, id: number): Promise<AtasamentCitit> {
    const a = this.atasateMock[id - 1] ?? { name: "poza.png", mime: "image/png", data: "" };
    return { ...a, id, kind: a.mime.startsWith("image/") ? "imagine" : "fisier", size: a.data.length };
  }
  async imagineProiect(_s: string, cale: string): Promise<AtasamentCitit> {
    // un PNG 1x1 verde: în mod demo arată că imaginea din proiect se încarcă
    const data = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPj/HwADBwIAMCbHYQAAAABJRU5ErkJggg==";
    return { id: 0, name: cale.split("/").pop() || "imagine.png", mime: "image/png", data, size: data.length, kind: "imagine" };
  }
  // Lot 4: căutare (fără majuscule/diacritice), fir, pagina mai veche — peste mesajele mock
  private static faraDiacritice(t: string): string {
    return t.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();
  }
  async searchMessages(_sid: string, opts: { q?: string; autor?: string; tip?: string;
    limita?: number; inainte_de?: number }): Promise<{ total: number; rezultate: import("./types").SearchHit[] }> {
    const cuvinte = MockApi.faraDiacritice(opts.q || "").split(" ").filter(Boolean);
    const toate = this.snap.messages.filter((m) =>
      (!opts.autor || m.from === opts.autor) && (!opts.tip || m.type === opts.tip)
      && (!cuvinte.length || cuvinte.every((w) => MockApi.faraDiacritice(m.text).includes(w))));
    const total = toate.length;
    let list = toate.slice();
    if (opts.inainte_de) list = list.filter((m) => m.n < opts.inainte_de!);
    list.reverse();
    const lim = Math.max(1, Math.min(opts.limita || 50, 500));
    return { total, rezultate: list.slice(0, lim).map((m) => ({
      n: m.n, ts: m.at, from: m.from, to: m.to, type: m.type, replyTo: m.replyTo, text: m.text,
      privat: m.privat,
    })) };
  }
  async threadMessages(_sid: string, n: number): Promise<import("./types").Message[]> {
    const toate = new Map(this.snap.messages.map((m) => [m.n, m]));
    if (!toate.has(n)) throw new Error(`mesajul #${n} nu există`);
    let radacina = n;
    const vazute = new Set<number>();
    while (true) {
      const p = toate.get(radacina)!.replyTo;
      if (p == null || !toate.has(p) || vazute.has(radacina)) break;
      vazute.add(radacina);
      radacina = p;
    }
    const fir = new Set<number>([radacina]);
    for (const m of this.snap.messages) if (m.replyTo != null && fir.has(m.replyTo)) fir.add(m.n);
    return [...fir].sort((a, b) => a - b).map((k) => ({ ...toate.get(k)! }));
  }
  async messagesBefore(_sid: string, before: number, limita = 200): Promise<import("./types").Message[]> {
    return this.snap.messages.filter((m) => m.n < before).slice(-Math.max(1, Math.min(limita, 500)));
  }
  async ack(_sid: string, messageN: number, note?: string, from = "owner"): Promise<void> {
    const m = this.snap.messages.find((x) => x.n === messageN);
    if (m && !m.acks.some((a) => a.by === from)) m.acks.push({ by: from, note });
    this.emit();
  }
  async promoteMemory(_sid: string, messageN: number): Promise<void> {
    const m = this.snap.messages.find((x) => x.n === messageN);
    if (m) this.snap.memory.unshift({
      id: Math.max(0, ...this.snap.memory.map((x) => x.id)) + 1, kind: "decizie",
      title: m.text.slice(0, 60), text: m.text, author: m.from, at: now(0),
    });
    this.emit();
  }
  async nudge(sid: string, handle: string): Promise<void> {
    await this.postMessage(sid, `@${handle}, verifică canalul`, "întrebare", handle);
  }
  async setParticipantStatus(_sid: string, handle: string, status: string): Promise<void> {
    const p = this.snap.participants.find((x) => x.handle === handle);
    if (p) p.status = status;
    this.emit();
  }
  async removeParticipant(_sid: string, handle: string) {
    const released = this.snap.reservations.filter((r) => r.handle === handle).length;
    this.snap.reservations = this.snap.reservations.filter((r) => r.handle !== handle);
    const p = this.snap.participants.find((x) => x.handle === handle);
    if (p) p.status = "eliminat";
    this.emit();
    return { released, openTasks: this.snap.tasks.filter((t) => t.lane === handle && t.state !== "facut").map((t) => t.id) };
  }
  async inviteAgent(_sid: string, req: InviteRequest): Promise<void> {
    const app = this.snap.apps.find((a) => a.preset === req.preset);
    const agent: AgentInstance = {
      handle: req.handle, preset: req.preset, appName: app?.name || req.preset,
      model: req.model, role: req.role,
      status: "pornire", permissionMode: req.permissionMode ?? "deplin",
      trezire: req.trezire ?? "mereu",
      task: req.task, startedAt: now(0),
      cwd: req.cwd || "",
      configOptions: app?.configOptions || [], slashCommands: app?.slashCommands || [],
      plan: [], toolCalls: [], usage: {},
    };
    this.snap.agents.push(agent);
    if (req.secretar === true) {
      this.snap.secretar = req.handle;
      if (req.treceCeilaltiChemat) {
        for (const x of this.snap.agents) {
          if (x.handle !== req.handle && x.preset !== "ollama") x.trezire = "chemat";
        }
      }
    }
    if (!this.snap.participants.some((p) => p.handle === req.handle)) {
      this.snap.participants.push({
        handle: req.handle, kind: "agent", role: req.role, status: "activ",
        color: "#5b8c5a", lastSeen: now(0), lastReadN: this.msgN,
      });
    }
    this.pushMsg(req.handle, "toți", "info", `Salut! Am intrat în sesiune ca ${req.role} (${app?.name || req.preset}${req.model ? ", " + req.model : ""}).`);
    window.setTimeout(() => { agent.status = "liber"; this.emit(); }, 1200);
  }
  async connectApp(preset: string): Promise<void> {
    const app = this.snap.apps.find((a) => a.preset === preset);
    if (app && !app.probed) {
      app.probed = true;
      app.models = [{ id: `${preset}-implicit`, label: `${app.name} (model implicit)`, current: true }];
      app.capabilities = ["session/load", "usage"];
    }
    this.emit();
  }
  async authenticateApp(): Promise<void> {
    throw new Error("Autentificarea se face per agent pornit (metodele anunțate de el), nu per aplicație.");
  }
  async authenticateAgent(_sid: string, handle: string): Promise<void> {
    const a = this.snap.agents.find((x) => x.handle === handle);
    if (a) a.status = "liber";
    this.emit();
  }
  async correctAgent(sid: string, handle: string, text: string): Promise<boolean> {
    const inTur = this.snap.agents.some((a) => a.handle === handle && a.status === "lucreaza");
    await this.promptAgent(sid, handle, text);
    return inTur;
  }
  async agentsLive(_sid: string): Promise<Record<string, AgentLive>> {
    return Object.fromEntries(this.snap.agents.filter((a) => a.status === "lucreaza").map((a) => [a.handle, {
      text: "Modific vederea și verific testele…", ganduri: a.thought || "Refolosesc componentele existente, ca să nu pierd nimic.",
      at: new Date().toISOString(),
    }]));
  }
  async promptAgent(_sid: string, handle: string, _text: string): Promise<void> {
    const a = this.snap.agents.find((x) => x.handle === handle);
    if (a) a.status = "lucreaza";
    this.emit();
    window.setTimeout(() => {
      if (a) a.status = "liber";
      this.pushMsg(handle, "owner", "info", "Am primit promptul direct prin ACP și am terminat turul. Rezultatul e în canal, promptul nu a fost postat.");
    }, 1500);
  }
  private git = {
    fisiere: [
      { cale: "lib/canal_acp.py", stare: "modificat", cod: "M", indexat: false, rezervatDe: "claude-acp", suspect: false, adaugate: 42, sterse: 7 },
      { cale: "desktop-tauri/src/views/Git.tsx", stare: "nou", cod: "??", indexat: false, rezervatDe: null, suspect: false, adaugate: null, sterse: null },
      { cale: ".env", stare: "nou", cod: "??", indexat: false, rezervatDe: null, suspect: true, adaugate: null, sterse: null },
    ] as GitFisier[],
    deTrimis: [] as string[],
  };
  private ramuraMock = "master";
  private puncteMock: GitPunct[] = [];
  private inUrmaMock = 1;
  async agentTerminals(_s: string, _h: string): Promise<AgentTerminal[]> {
    return [
      { id: "term-1", command: "npm test", cwd: "/proiect", status: "ruleaza", exitCode: null, at: "2026-12-22T10:00:00", updatedAt: "2026-12-22T10:00:05", output: "RUN v2.1\n ✓ chat.test.tsx\n ✓ git.test.tsx\n" },
      { id: "term-0", command: "git status", cwd: "/proiect", status: "eliberat", exitCode: 0, at: "2026-12-22T09:59:00", updatedAt: "2026-12-22T09:59:01", output: "On branch master\nnothing to commit\n" },
    ];
  }
  async gitStare(_s: string, punct?: string | null): Promise<GitStare> {
    const fisiere = punct ? this.git.fisiere.slice(0, 1) : this.git.fisiere;
    return { git: true, folder: "/proiect", ramura: this.ramuraMock, upstream: "origin/master", inUrma: this.inUrmaMock,
      deTrimis: this.git.deTrimis, ultimele: ["feat(ui): interfața după prototip"], punct: punct ?? null,
      fisiere: fisiere.map((f, i) => ({ ...f, scrisDe: i === 0 ? "claude-acp" : null, scrisLa: i === 0 ? "2026-12-22T10:00:00" : null })) };
  }
  async gitRezumat(_s: string): Promise<GitRezumat> {
    return { git: true, ramura: this.ramuraMock, upstream: true, deTrimis: this.git.deTrimis.length, inUrma: this.inUrmaMock,
      modificate: this.git.fisiere.length };
  }
  async gitRamuri(_s: string): Promise<GitRamura[]> {
    return [this.ramuraMock, ...["master", "dev"].filter((x) => x !== this.ramuraMock)]
      .map((nume, i) => ({ nume, data: "2026-12-22T09:00:00", subiect: "feat: ceva", curenta: i === 0 }));
  }
  async gitRamura(_s: string, nume: string): Promise<void> { this.ramuraMock = nume; this.emit(); }
  async gitIstoric(_s: string): Promise<GitCommit[]> {
    return [
      { sha: "bff1be2", subiect: "feat: zona «Modificări»", autor: "mircea", data: "2026-12-22T09:00:00", agent: "gemma", plecat: false },
      { sha: "a2dca43", subiect: "feat: unelte pentru asistentul local", autor: "mircea", data: "2026-12-21T18:00:00", agent: null, plecat: true },
    ];
  }
  async gitPuncte(_s: string): Promise<GitPunct[]> { return this.puncteMock; }
  async gitMarcheaza(_s: string, titlu = ""): Promise<GitPunct> {
    const p = { nume: `2026122210000${this.puncteMock.length}-ab12`, data: new Date().toISOString(), titlu: titlu || "Punct de salvare" };
    this.puncteMock = [p, ...this.puncteMock]; return p;
  }
  async gitStergePunct(_s: string, nume: string): Promise<void> { this.puncteMock = this.puncteMock.filter((p) => p.nume !== nume); }
  async gitRevino(_s: string, _c: string, _p: string): Promise<void> { /* mock */ }
  async gitAduce(_s: string): Promise<GitRezumat> { return this.gitRezumat(_s); }
  async conecteaza() { return { ok: true, pasi: [{ pas: "comanda canal", ok: true, detaliu: "arată spre aplicația instalată" }] }; }
  async gitDiff(_s: string, cale: string, _punct?: string | null) {
    return { diff: `--- a/${cale}\n+++ b/${cale}\n@@ -1,2 +1,3 @@\n context\n-vechi\n+nou\n+altă linie\n`, taiat: false };
  }
  async gitCommit(_s: string, fisiere: string[], mesaj: string, ignora = false, _agent?: string) {
    const avert = this.git.fisiere.filter((f) => fisiere.includes(f.cale) && f.suspect)
      .map((f) => ({ cale: f.cale, motiv: "numele fișierului seamănă a secret" }));
    if (avert.length && !ignora) return { ok: false, avertismente: avert };
    this.git.fisiere = this.git.fisiere.filter((f) => !fisiere.includes(f.cale));
    this.git.deTrimis = [...this.git.deTrimis, `abc1234 ${mesaj.split("\n")[0]}`];
    this.emit();
    return { ok: true, commit: `abc1234 ${mesaj.split("\n")[0]}` };
  }
  async gitTrimite(_s: string): Promise<string> { this.git.deTrimis = []; return "Trimis."; }
  async gitAnuleaza(_s: string, cale: string): Promise<void> {
    this.git.fisiere = this.git.fisiere.filter((f) => f.cale !== cale);
  }
  async gitCereMesaj(_s: string, _agent: string, _f: string[]): Promise<number> { return 1; }
  async gitRaspunsMesaj(_s: string, _agent: string, _n: number): Promise<GitRaspunsMesaj> {
    return { stare: "gata", mesaj: "feat: zona Modificări din aplicație\n\nLista fișierelor, diff și commit." };
  }
  async slashAgent(_sid: string, handle: string, name: string): Promise<void> {
    const a = this.snap.agents.find((x) => x.handle === handle);
    if (a?.slashCommands.length && !a.slashCommands.some((c) => c.name === name)) {
      throw new Error(`Comanda /${name} nu e anunțată de ${handle}. Disponibile: ${a.slashCommands.map((c) => "/" + c.name).join(" ")}`);
    }
    this.emit();
  }
  async summarizeSession(sid: string, handle: string, ultimele = 200): Promise<{ n: number }> {
    await this.postMessage(sid, `📝 Rezumat automat (demo) al ultimelor ${ultimele} mesaje.`, "info", "toți", undefined, handle);
    return { n: this.msgN };
  }
  async setAgentTrezire(_sid: string, handle: string, trezire: "mereu" | "chemat"): Promise<void> {
    const a = this.snap.agents.find((x) => x.handle === handle);
    if (a) a.trezire = trezire;
    this.emit();
  }
  private echipaMock: EchipaSalvata = { agenti: [], secretar: "", consilier: "" };
  async setConsilier(_sid: string, handle: string): Promise<void> {
    this.snap.consilier = handle || "";
    this.emit();
  }
  async cereSfat(sid: string, despre: string, intrebare: string, consilier: string): Promise<void> {
    await this.setConsilier(sid, consilier);
    await this.postMessage(sid, `🧭 Cerere de sfat despre munca lui ${despre}\n\n${intrebare}`, "întrebare", consilier);
  }
  async echipaSalvata(_sid: string): Promise<EchipaSalvata> {
    return { ...this.echipaMock, de_reluat: this.snap.agents.filter((a) => ["oprit", "mort", "eroare"].includes(a.status)).map((a) => a.handle) };
  }
  async reiaEchipa(_sid: string) {
    const opriti = this.snap.agents.filter((a) => ["oprit", "mort", "eroare"].includes(a.status));
    for (const a of opriti) a.status = "pornire";
    this.emit();
    return { pornite: opriti.map((a) => a.handle), esuate: [] };
  }
  async salveazaEchipa(_sid: string): Promise<EchipaSalvata> {
    this.echipaMock = {
      agenti: this.snap.agents.map((a) => ({ handle: a.handle, preset: String(a.preset), model: a.model || "", rol: a.role || "" })),
      secretar: this.snap.secretar || "", consilier: this.snap.consilier || "",
    };
    return this.echipaMock;
  }
  async pornesteEchipa(_sid: string) {
    return { pornite: [], sarite: this.echipaMock.agenti.map((a) => a.handle), esuate: [] };
  }
  async setSecretar(_sid: string, handle: string, treceCeilaltiChemat = false): Promise<void> {
    this.snap.secretar = handle || "";
    if (handle && treceCeilaltiChemat) {
      for (const x of this.snap.agents) {
        if (x.handle !== handle && x.preset !== "ollama") x.trezire = "chemat";
      }
    }
    this.emit();
  }
  private projectMap = "";
  async setTaskImportant(_sid: string, task: string, activ: boolean): Promise<void> {
    const t = this.snap.tasks.find((x) => x.id === task);
    if (t) t.important = activ;
    this.emit();
  }
  async setTaskRisk(_sid: string, task: string, risc: import("./types").TaskRisk): Promise<void> {
    const t = this.snap.tasks.find((x) => x.id === task);
    if (t) t.risc = risc;
    this.emit();
  }
  async getProjectMap(_sid: string): Promise<import("./types").ProjectMapData> {
    return { project_dir: this.snap.session.projectDir || "", content: this.projectMap, updated_at: "", updated_by: "owner", sursa: this.projectMap ? "baza" : "lipsa" };
  }
  async saveProjectMap(_sid: string, content: string): Promise<import("./types").ProjectMapData> {
    this.projectMap = content;
    return { project_dir: this.snap.session.projectDir || "", content, updated_at: now(0), updated_by: "owner", sursa: "baza" };
  }
  async generateProjectMap(_sid: string): Promise<import("./types").ProjectMapData> {
    this.projectMap = "# PROJECT MAP\n\n## Structură (2 nivele)\n- `src/`\n";
    return { project_dir: this.snap.session.projectDir || "", content: this.projectMap, updated_at: now(0), updated_by: "owner", sursa: "baza" };
  }
  async restartAgentContinue(_sid: string, handle: string): Promise<void> {
    const a = this.snap.agents.find((x) => x.handle === handle);
    if (a) { a.status = "pornire"; }
    this.emit();
  }
  async editAgent(_sid: string, handle: string, patch: import("./types").EditAgentPatch): Promise<void> {
    const a = this.snap.agents.find((x) => x.handle === handle);
    if (!a) throw new Error(`Agent inexistent: ${handle}`);
    if (!["oprit", "mort", "eroare"].includes(a.status)) {
      throw new Error("Oprește agentul înainte să-i editezi configurația.");
    }
    if (patch.preset !== undefined) a.preset = patch.preset;
    if (patch.model !== undefined) {
      a.model = patch.model;
      a.configDorita = { ...(a.configDorita || {}), model: patch.model };
    }
    if (patch.modAcp !== undefined) {
      a.currentAcpMode = patch.modAcp;
      a.configDorita = { ...(a.configDorita || {}), modAcp: patch.modAcp };
    }
    if (patch.rol !== undefined) a.role = patch.rol;
    if (patch.cwd !== undefined) a.cwd = patch.cwd;
    if (patch.sarcina !== undefined) a.task = patch.sarcina;
    if (patch.modPermisiune !== undefined) a.permissionMode = patch.modPermisiune;
    if (patch.trezire !== undefined) a.trezire = patch.trezire;
    this.emit();
  }
  async getRunLog(_sid: string, pk: number): Promise<string> {
    void pk;
    return "test 1... OK\ntest 2... OK\nOK (3 teste)";
  }
  async deleteRunLog(_sid: string, pk: number): Promise<number> {
    void pk;
    return 1;
  }
  private arhivaCms: import("./types").ArhivaEntry[] = [
    { id: "test-arhiva-20261221-130000", session: "test-arhiva", name: "Sesiune de probă ștearsă",
      goal: "proba de arhivare", project_dir: "", created_at: now(600), deleted_at: now(30),
      documente: ["analiza.md"] },
  ];
  async arhiva(proiect?: string): Promise<import("./types").ArhivaEntry[]> {
    return this.arhivaCms.filter((a) => !proiect || a.project_dir === proiect).map((a) => ({ ...a }));
  }
  async arhivaDetaliu(id: string): Promise<import("./types").ArhivaDetaliu> {
    const a = this.arhivaCms.find((x) => x.id === id);
    if (!a) throw new Error("intrarea nu există în arhivă");
    return { ...a, rezumat: `# ${a.name}\n\nSesiune ștearsă la ${a.deleted_at}.\n\n- 2 sarcini făcute\n- 1 decizie înregistrată` };
  }
  async arhivaDocument(_id: string, nume: string): Promise<{ name: string; text: string }> {
    return { name: nume, text: `# ${nume}\n\nconținut arhivat` };
  }
  async arhivaSterge(id: string): Promise<void> {
    this.arhivaCms = this.arhivaCms.filter((a) => a.id !== id);
    this.emit();
  }
  private proiecteMock: import("./types").Proiect[] = [
    { dir: "/home/utilizator/proiecte/canal-agenti", nume: "Canal Agenti", inregistrat: true,
      sesiuni: [], arhive: 1, memorii: 3 },
  ];
  async proiecte(): Promise<import("./types").Proiect[]> {
    return this.proiecteMock.map((p) => ({ ...p, sesiuni: p.sesiuni.map((x) => ({ ...x })) }));
  }
  async proiectAdauga(dir: string, nume?: string): Promise<{ dir: string; nume: string }> {
    const existent = this.proiecteMock.find((p) => p.dir === dir);
    if (existent) return { dir: existent.dir, nume: existent.nume };
    const proiect = { dir, nume: nume || dir.split("/").filter(Boolean).pop() || dir,
      inregistrat: true, sesiuni: [], arhive: 0, memorii: 0 };
    this.proiecteMock.push(proiect);
    this.emit();
    return { dir: proiect.dir, nume: proiect.nume };
  }
  async proiectSterge(dir: string): Promise<void> {
    this.proiecteMock = this.proiecteMock.filter((p) => p.dir !== dir);
    this.emit();
  }
  private ownerNume = "";
  async getOwnerNume(): Promise<string> { return this.ownerNume; }
  async setOwnerNume(nume: string): Promise<string> {
    this.ownerNume = nume;
    this.snap.ownerNume = nume || undefined;
    this.emit();
    return this.ownerNume;
  }
  async cancelAgent(): Promise<void> { this.emit(); }
  async deleteAgent(_sid: string, handle: string) {
    this.snap.agents = this.snap.agents.filter((x) => x.handle !== handle);
    this.snap.participants = this.snap.participants.filter((x) => x.handle !== handle);
    this.emit();
    return { removed: handle, released: 0, openTasks: [] as string[] };
  }
  async stopAgent(_sid: string, handle: string): Promise<void> {
    const a = this.snap.agents.find((x) => x.handle === handle);
    if (a) a.status = "oprit";
    this.emit();
  }
  async setAgentConfig(_sid: string, handle: string, optionId: string, value: string | boolean): Promise<void> {
    const a = this.snap.agents.find((x) => x.handle === handle);
    const opt = a?.configOptions.find((o) => o.id === optionId);
    if (opt) opt.value = value;
    if (a && optionId === "model" && typeof value === "string") a.model = value;
    this.emit();
  }
  async setAgentAcpMode(_sid: string, handle: string, modeId: string): Promise<void> {
    const a = this.snap.agents.find((x) => x.handle === handle);
    if (a) a.currentAcpMode = modeId;
    this.emit();
  }
  async agentDetail(_sid: string, handle: string): Promise<Partial<AgentInstance>> {
    const a = this.snap.agents.find((x) => x.handle === handle);
    return a ? { ...a, terminals: await this.agentTerminals(_sid, handle) } : {};
  }
  async decidePermission(_sid: string, id: number, optionId: string): Promise<void> {
    const p = this.snap.permissions.find((x) => x.id === id);
    this.snap.permissions = this.snap.permissions.filter((x) => x.id !== id);
    if (p) {
      const a = this.snap.agents.find((x) => x.handle === p.handle);
      if (a) a.status = optionId.startsWith("allow") ? "lucreaza" : "liber";
    }
    this.emit();
  }
  async answerElicitation(_sid: string, id: number): Promise<void> {
    const el = this.snap.elicitations.find((x) => x.id === id);
    this.snap.elicitations = this.snap.elicitations.filter((x) => x.id !== id);
    if (el) {
      const a = this.snap.agents.find((x) => x.handle === el.handle);
      if (a) a.status = "lucreaza";
    }
    this.emit();
  }
  async answerOwnerQuestion(_sid: string, id: number): Promise<void> {
    this.snap.intrebariOwner = (this.snap.intrebariOwner ?? []).filter((x) => x.id !== id);
    this.emit();
  }
  async decideApproval(_sid: string, id: number, approve: boolean): Promise<void> {
    const ap = this.snap.approvals.find((x) => x.id === id);
    if (ap) ap.status = approve ? "aprobat" : "refuzat";
    this.snap.approvals = this.snap.approvals.filter((x) => x.id !== id);
    this.emit();
  }
  async addTask(_sid: string, id: string, title: string, lane: string, text: string, dependsOn: string[] = [], risc?: import("./types").TaskRisk): Promise<void> {
    this.snap.tasks.push({
      id, title, lane, state: "preluata", text, at: now(0), dependsOn, risc: risc || "",
      blockedBy: dependsOn.filter((d) => this.snap.tasks.find((t) => t.id === d)?.state !== "facut"),
      reviewNs: [], history: [{ at: now(0), by: "owner", state: "preluata", text }], notes: [],
    });
    this.emit();
  }
  async setTaskState(_sid: string, taskId: string, state: string, text?: string): Promise<void> {
    const t = this.snap.tasks.find((x) => x.id === taskId);
    if (t) {
      t.state = state; t.at = now(0);
      t.history.push({ at: now(0), by: "owner", state, text });
    }
    this.emit();
  }
  async handoverTask(_sid: string, taskId: string, to: string, note?: string): Promise<void> {
    const t = this.snap.tasks.find((x) => x.id === taskId);
    if (t) {
      t.lane = to; t.handoff = { to }; t.at = now(0);
      t.history.push({ at: now(0), by: "owner", state: `→ ${to}`, text: note });
    }
    this.emit();
  }
  async addReview(_sid: string, about: string, verdict: string, text: string, task?: string): Promise<void> {
    const id = Math.max(0, ...this.snap.reviews.map((r) => r.id)) + 1;
    this.snap.reviews.push({ id, by: "owner", about, verdict, text, task, at: now(0), resolved: verdict === "ok" });
    const t = this.snap.tasks.find((x) => x.id === task);
    if (t) t.reviewNs.push(id);
    this.emit();
  }
  async releaseReservation(_sid: string, path: string): Promise<void> {
    this.snap.reservations = this.snap.reservations.filter((r) => r.path !== path);
    this.emit();
  }
  async releaseReservations(_sid: string, handle: string): Promise<void> {
    this.snap.reservations = handle === "owner" ? [] : this.snap.reservations.filter((r) => r.handle !== handle);
    this.emit();
  }
  async readDoc(_sid: string, name: string): Promise<string> {
    if (!(name in this.docTexts)) throw new Error("Documentul nu există: " + name);
    return this.docTexts[name];
  }
  async saveDoc(sid: string, name: string, text: string, announce = true, from = "owner"): Promise<string> {
    this.docTexts[name] = text;
    const existing = this.snap.docs.find((d) => d.name === name);
    if (existing) { existing.size = text.length; existing.mtime = now(0); existing.mtimeNs = (existing.mtimeNs || 0) + 1; }
    else this.snap.docs.unshift({ name, size: text.length, mtime: now(0), mtimeNs: 1, isPlan: false });
    if (announce) await this.postMessage(sid, `📄 Document ${existing ? "actualizat" : "nou"}: ${name}`, "info", "toți", undefined, from);
    this.emit();
    return name;
  }
  async deleteDoc(_sid: string, name: string, confirmPlan = false): Promise<{ deleted: string; abandonedPlans?: number }> {
    const activePlan = this.snap.plans.find((p) => p.doc === name && (p.status === "in_revizie" || p.status === "modificari_cerute"));
    if (activePlan && !confirmPlan) {
      throw new Error("documentul este un plan în revizie; confirmă separat ștergerea planului");
    }
    delete this.docTexts[name];
    this.snap.docs = this.snap.docs.filter((d) => d.name !== name);
    this.docCms = this.docCms.filter((c) => c.docName !== name);
    let abandoned = 0;
    for (const p of this.snap.plans) {
      if (p.doc === name && (p.status === "in_revizie" || p.status === "modificari_cerute")) {
        p.status = "abandonat";
        abandoned += 1;
      }
    }
    this.emit();
    return { deleted: name, abandonedPlans: abandoned };
  }
  async planDetail(_sid: string, doc: string, version?: number): Promise<PlanDetail> {
    const pl = this.snap.plans.find((p) => p.doc === doc);
    if (!pl) throw new Error("Nu e plan: " + doc);
    const v = version || pl.version;
    return {
      doc, version: v, status: v < pl.version ? "inlocuit" : pl.status, title: pl.title,
      author: pl.author, content: this.docTexts[doc] || "",
      openComments: pl.openComments, resolvedComments: pl.resolvedComments,
      versions: [1, 2, 3].map((n) => ({ version: n, status: n < pl.version ? "inlocuit" : pl.status })),
      comments: [
        { id: 11, author: "owner", sectionAnchor: "sec-faza-2-paritate-functionala",
          sectionTitle: "Faza 2 — Paritate funcțională", status: "deschis", at: now(28),
          quote: "Chat complet, Acum, Documente cu planuri",
          text: "Aici vreau explicit și tab-ul Agenți ACP — e funcționalitatea nouă, nu o ascundem în Setări." },
        { id: 12, author: "claude-acp", sectionAnchor: "sec-riscuri", sectionTitle: "Riscuri",
          status: "deschis", at: now(20),
          text: "Adaugă riscul de mock care diverge de API-ul real; verificarea e în docs/api-local.md." },
        { id: 10, author: "owner", sectionAnchor: "sec-faza-1-identitate-vizuala",
          sectionTitle: "Faza 1 — Identitate vizuală", status: "rezolvat", at: now(70),
          text: "Tema deschisă e implicită, ca web. Întunecata doar la comutator.",
          replyText: "Confirmat, implicit deschisă.", resolvedBy: "muse" },
      ],
      diff: {
        from: Math.max(1, v - 1), to: v, added: 14, removed: 5, hasChanges: v > 1,
        text: "@@ Faza 2 @@\n-Chat, Acum, Documente\n+Chat complet, Acum, Documente cu planuri și comentarii pe secțiuni,\n+Tablou & Recenzii, Activitate, Setări — plus tab-urile ACP noi\n@@ Riscuri @@\n - Re-render-ul care pierde textul scris\n+- Mock-ul care arată bine dar API-ul real nu expune datele",
      },
      parsedTasks: [
        { task: "B2", title: "Paritate chat + Acum + Documente" },
        { task: "B3", title: "Capturi fiecare ecran" },
        { task: "B4", title: "Teste frontend extinse" },
      ],
    };
  }
  async submitPlan(_sid: string, doc: string): Promise<void> {
    const d = this.snap.docs.find((x) => x.name === doc);
    if (d) d.isPlan = true;
    this.snap.plans.unshift({
      doc, title: doc, version: 1, status: "in_revizie", author: "owner",
      openComments: 0, resolvedComments: 0, versions: 1, updatedAt: now(0), comments: [],
    });
    this.snap.session.phase = "planificare";
    this.emit();
  }
  async planComment(): Promise<void> {
    const pl = this.snap.plans[0];
    if (pl) pl.openComments += 1;
    this.emit();
  }
  async resolvePlanComment(): Promise<void> {
    const pl = this.snap.plans[0];
    if (pl && pl.openComments > 0) { pl.openComments -= 1; pl.resolvedComments += 1; }
    this.emit();
  }
  async docComments(_sid: string, doc: string): Promise<DocComment[]> {
    return this.docCms.filter((c) => c.docName === doc).map((c) => ({ ...c }));
  }
  async addDocComment(_sid: string, doc: string,
    c: { anchor?: string; title?: string; quote?: string; text: string }, from = "owner"): Promise<DocComment> {
    this.docCmN += 1;
    const cm: DocComment = {
      id: this.docCmN, docName: doc, sectionAnchor: c.anchor || "sec-general",
      sectionTitle: c.title || "General", quote: c.quote, author: from,
      text: c.text, status: "deschis", ts: now(0),
    };
    this.docCms.push(cm);
    this.emit();
    return { ...cm };
  }
  async deleteDocComment(_sid: string, doc: string, commentId: number): Promise<void> {
    this.docCms = this.docCms.filter((c) => !(c.id === commentId && c.docName === doc));
    this.emit();
  }
  async requestDocReview(_sid: string, doc: string, _from = "owner", nota?: string): Promise<{ n: number; trimise: number }> {
    const deschise = this.docCms.filter((c) => c.docName === doc && c.status === "deschis");
    for (const c of deschise) c.status = "trimis";
    if (deschise.length) {
      this.pushMsg(_from, "toți", "propunere",
        `📨 **Cere review** pe \`${doc}\`: ${deschise.length} comentarii${nota ? ` — „${nota}”` : ""}`);
    }
    this.emit();
    // ca în nucleu: n = numărul mesajului din chat, trimise = câte comentarii au plecat
    return { n: deschise.length ? this.msgN : 0, trimise: deschise.length };
  }
  async planAction(sid: string, doc: string, action: "request_changes" | "proceed", note: string,
    opts?: { version?: number; createTasks?: boolean; nextPhase?: string }): Promise<void> {
    const pl = this.snap.plans.find((p) => p.doc === doc);
    if (pl) pl.status = action === "proceed" ? "aprobat" : "modificari_cerute";
    if (action === "proceed") {
      this.snap.session.phase = opts?.nextPhase || "implementare";
      await this.postMessage(sid, `🚀 Proceed aprobat pe ${doc} v${opts?.version || pl?.version}. ${note}`, "decizie", "toți");
    } else {
      await this.postMessage(sid, `🔄 Modificări cerute pe ${doc}: ${note || "vezi comentariile deschise"}`, "întrebare", pl?.author || "toți");
    }
    this.emit();
  }
  async addMemory(_sid: string, kind: string, title: string, text: string): Promise<void> {
    this.snap.memory.unshift({
      id: Math.max(0, ...this.snap.memory.map((x) => x.id)) + 1,
      kind, title, text, author: "owner", at: now(0),
    });
    this.emit();
  }
  async deleteMemory(_sid: string, id: number): Promise<void> {
    this.snap.memory = this.snap.memory.filter((m) => m.id !== id);
    this.emit();
  }
  async archiveMemory(_sid: string, ids: number[]): Promise<{ arhivate: number }> {
    const set = new Set(ids);
    let n = 0;
    this.snap.memory = this.snap.memory.map((m) => {
      if (!set.has(m.id)) return m;
      n += 1;
      return { ...m, stare: "arhivata" };
    });
    this.emit();
    return { arhivate: n };
  }
  async unarchiveMemory(_sid: string, ids: number[]): Promise<{ dezarhivate: number }> {
    const set = new Set(ids);
    let n = 0;
    this.snap.memory = this.snap.memory.map((m) => {
      if (!set.has(m.id)) return m;
      n += 1;
      return { ...m, stare: "activa" };
    });
    this.emit();
    return { dezarhivate: n };
  }
  async verifyMemoryAnchors(_sid: string): Promise<{ verificate: number; de_reverificat: number[] }> {
    const cuAncora = this.snap.memory.filter((m) => m.ancora && (m.stare || "activa") === "activa");
    const msgSet = new Set(this.snap.messages.map((m) => m.n));
    const cazute: number[] = [];
    for (const m of cuAncora) {
      const anc = (m.ancora || "").trim();
      if (anc.startsWith("mesaj:")) {
        const n = Number(anc.slice("mesaj:".length).replace(/^#/, ""));
        if (!Number.isInteger(n) || !msgSet.has(n)) cazute.push(m.id);
      } else if (!anc.startsWith("fisier:") && !anc.startsWith("comanda:")) {
        cazute.push(m.id);
      }
    }
    if (cazute.length) {
      const cSet = new Set(cazute);
      this.snap.memory = this.snap.memory.map((m) => (cSet.has(m.id) ? { ...m, stare: "de_reverificat" } : m));
      this.emit();
    }
    return { verificate: cuAncora.length, de_reverificat: cazute };
  }
  async retryDelivery(_sid: string, handle: string, messageN?: number): Promise<{ reluate: number }> {
    let n = 0;
    this.snap.messages = this.snap.messages.map((m) => {
      if (!m.livrari || (messageN != null && m.n !== messageN)) return m;
      return {
        ...m,
        livrari: m.livrari.map((d) => {
          if (d.handle !== handle || d.status !== "esuat") return d;
          n += 1;
          return { ...d, status: "in_asteptare", motiv: undefined, reiaDupa: undefined };
        }),
      };
    });
    this.emit();
    return { reluate: n };
  }
  async getTaskVerification(_sid: string, taskId: string) {
    const t = this.snap.tasks.find((x) => x.id === taskId);
    return t?.verificare ?? null;
  }
  async sendTaskVerification(_sid: string, taskId: string, reviewerHandle: string) {
    this.snap.tasks = this.snap.tasks.map((t) =>
      t.id === taskId && t.verificare
        ? { ...t, verificare: { ...t.verificare, verificator: reviewerHandle } }
        : t);
    this.emit();
    return { verificator: reviewerHandle };
  }
  async brainstormCreate(_sid: string, title: string, problem: string, constraints: string, criteria: string,
    opts?: { level?: "minimal" | "complet"; threshold?: "mic" | "mare"; anonymous?: boolean }): Promise<void> {
    this.snap.brainstorm = {
      id: 6, title, problem, constraints, criteria, phase: "incadrare",
      level: opts?.level ?? "complet", threshold: opts?.threshold ?? "mare", anonymous: Boolean(opts?.anonymous),
      items: [], predictions: [], calibration: [],
    };
    this.emit();
  }
  async brainstormAdvance(_sid: string, _id: number, phase: string): Promise<void> {
    if (this.snap.brainstorm) {
      this.snap.brainstorm.phase = phase;
      if (phase !== "generare") {
        for (const i of this.snap.brainstorm.items) {
          if (i.sealed && !i.text) {
            i.text = "Propunere dezvăluită simultan: status bar + paletă Ctrl+K rezolvă densitatea fără tab-uri noi.";
            i.sealed = false;
          }
        }
      }
    }
    this.emit();
  }
  async brainstormAddItem(_sid: string, _id: number, type: string, text: string, target?: number, evidence?: string, parents?: number[]): Promise<void> {
    const bs = this.snap.brainstorm;
    if (bs) bs.items.push({
      id: Math.max(0, ...bs.items.map((i) => i.id)) + 1, author: "owner", type, text,
      target, parents, convictionEvidence: evidence, sealed: false, at: now(0),
    });
    this.emit();
  }
  async brainstormAuto(_sid: string, _id: number, auto: boolean): Promise<void> {
    if (this.snap.brainstorm) this.snap.brainstorm.auto = auto;
    this.emit();
  }
  async brainstormAsistentCere(_s: string, _b: number, _a: string, _ce: "harta" | "decizie"): Promise<number> { return 1; }
  async brainstormAsistentRaspuns(_s: string, _b: number, _a: string, _n: number, ce: "harta" | "decizie"): Promise<RaspunsAsistentBs> {
    return ce === "harta"
      ? { stare: "gata", necunoscute: [], text: "FAMILIA: Pagină proprie — ideile #1, #2 — aceeași direcție.\nDUPLICATE: #1 = #2\nGOLURI: niciunul" }
      : { stare: "gata", necunoscute: [], decizie: "Mergem cu pagina nouă.", motiv: "Cere cel mai puțin (#1).", minoritate: "niciun dezacord" };
  }
  async brainstormPost(_sid: string, _id: number, text: string): Promise<void> {
    const bs = this.snap.brainstorm;
    if (bs) bs.fir = [...(bs.fir ?? []), { n: (bs.fir?.length ?? 0) + 1, from: "owner", to: "toți", text, at: now(0) }];
    this.emit();
  }
  async brainstormRecall(_sid: string, _id: number): Promise<void> { this.emit(); }
  async brainstormAbandon(_sid: string, id: number): Promise<void> {
    const b = this.snap.brainstorms.find((x) => x.id === id);
    if (b) b.phase = "inchis";
    this.emit();
  }
  async brainstormMerge(sid: string, from: number, _into: number): Promise<void> { await this.brainstormAbandon(sid, from); }
  async brainstormDecide(_sid: string, _id: number, decision: string): Promise<void> {
    if (this.snap.brainstorm) {
      this.snap.brainstorm.decision = decision;
      this.snap.brainstorm.phase = "inchis";
    }
    this.emit();
  }


  async setFreeze(reason: string | null): Promise<void> { this.snap.freeze = reason; this.emit(); }

  async invitationText(_sid: string, handle: string, role: string, withState = true, takeFrom = "",
    completa = false): Promise<string> {
    if (completa) return `Invitație COMPLETĂ pentru ${handle || "<handle>"} (${role || "agent"}) în sesiunea „${this.snap.session.name}” — cu toate comenzile și regulile sesiunii.`;
    return [
      `Ești invitat în sesiunea „${this.snap.session.name}” ca ${handle || "<handle>"}${role ? ` (${role})` : ""}.`,
      ``,
      `Scop: ${this.snap.session.goal}`,
      withState ? `\nStare actuală: faza ${this.snap.session.phase}, ${this.snap.tasks.filter((t) => t.state === "facut").length}/${this.snap.tasks.length} sarcini făcute, ${this.snap.participants.length} participanți.` : "",
      takeFrom ? `\nPreiei sarcinile și cache-ul cald de la ${takeFrom}.` : "",
      ``,
      `Intră cu: canal intra --de ${handle || "<handle>"} --sesiune ${this.snap.session.id}`,
      `Citește regulile sesiunii și ultimele mesaje înainte să scrii cod.`,
    ].join("\n");
  }
  async listAgentSessions(_sid: string, handle: string) {
    const a = this.snap.agents.find((x) => x.handle === handle);
    if (!a?.acpSessionId) return [];
    return [
      { acpSessionId: a.acpSessionId, title: a.task || "", source: "new", active: true, updatedAt: now(3) },
      { acpSessionId: a.acpSessionId + "-vechi", title: "Tur anterior (înainte de compactare)", source: "load", active: false, updatedAt: now(190) },
    ];
  }
  async agentSessionAction(): Promise<void> { this.emit(); }



  async transferAgent(sid: string, fromHandle: string, toHandle: string, _preset?: string, task?: string): Promise<void> {
    await this.postMessage(sid,
      `⇄ Context transferat de la ${fromHandle} către ${toHandle} (starea canalului, nu transcriptul).${task ? " Sarcina: " + task : ""}`,
      "info", toHandle);
  }
  async browseFolders(path: string) {
    const base = path || "/home/utilizator/workspace/projects";
    const dirs = base.endsWith("projects")
      ? [
          { name: "multi-agent-hub", path: base + "/multi-agent-hub", isGit: true },
          { name: "cardash", path: base + "/cardash", isGit: true },
          { name: "introspectiv", path: base + "/introspectiv", isGit: true },
          { name: "pfa-manager", path: base + "/pfa-manager", isGit: false },
        ]
      : [
          { name: "lib", path: base + "/lib", isGit: false },
          { name: "desktop-tauri", path: base + "/desktop-tauri", isGit: false },
          { name: "docs", path: base + "/docs", isGit: false },
          { name: "tests", path: base + "/tests", isGit: false },
        ];
    return { path: base, parent: base.split("/").slice(0, -1).join("/") || "/", dirs };
  }
  async saveSkill(_sid: string, skillId: string, text: string): Promise<void> {
    const sk = this.snap.settings?.skills.find((x) => x.id === skillId);
    if (sk) { sk.content = text; sk.lines = text.split("\n").length; }
    this.emit();
  }
  async stopPortal(): Promise<void> { this.oprit = true; this.emit(); }
  private distanta = { activ: false, boot: false };
  private term = { limita: 7168, iesire: new Map<string, string>(), lista: [] as TerminalInfo[] };
  async getMemorie() {
    return { ramMb: 16000, limitaAgentMb: this.term.limita, implicitMb: 7168, limitaTotalaMb: 11200, cutiiSistem: true,
      detalii: "demo: fiecare agent și terminal în cutia lui" };
  }
  async setLimitaMemorie(mb: number) { this.term.limita = mb; return this.getMemorie(); }
  async listTerminals() { return { terminale: [...this.term.lista], clienti: ["claude", "codex"], cwd: "/proiect/demo" }; }
  async openTerminal(_s: string, client = "") {
    const t = { id: "t" + (this.term.iesire.size + 1), titlu: client || "bash", cwd: "/proiect/demo", pornit: now(0), cod: null, memorieMb: 8 };
    this.term.lista.push(t);
    this.term.iesire.set(t.id, "demo: fără portal, comenzile nu rulează\r\n$ ");
    return t;
  }
  async readTerminal(_s: string, id: string, deLa: number) {
    const tot = new TextEncoder().encode(this.term.iesire.get(id) ?? "");
    return { date: btoa(String.fromCharCode(...tot.slice(deLa))), panaLa: tot.length, cod: null };
  }
  async writeTerminal(_s: string, id: string, date: string) { this.term.iesire.set(id, (this.term.iesire.get(id) ?? "") + date); }
  async resizeTerminal() {}
  async closeTerminal(_s: string, id: string) { this.term.lista = this.term.lista.filter((t) => t.id !== id); }
  private distTerminal = false;
  async setTerminalDistanta(permis: boolean) { this.distTerminal = permis; return this.getAccesDistanta(); }
  async getAccesDistanta() {
    return { terminal: this.distTerminal, tailscale: true, activ: this.distanta.activ,
      url: this.distanta.activ ? "https://calculator.exemplu.ts.net" : null,
      cont: this.distanta.activ ? "owner@exemplu.test" : null,
      portal_permanent: this.distanta.boot, linger: this.distanta.boot ? false : null,
      comanda_linger: this.distanta.boot ? "sudo loginctl enable-linger utilizator" : null };
  }
  async setAccesDistanta(activ: boolean) { this.distanta.activ = activ; return this.getAccesDistanta(); }
  async setPortalPermanent(pornit: boolean) { this.distanta.boot = pornit; return this.getAccesDistanta(); }
}
