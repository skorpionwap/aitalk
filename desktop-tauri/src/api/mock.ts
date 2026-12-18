// Adaptor mock cu date realiste (aceeași formă ca API-ul real).
// Folosit la dezvoltare, teste și capturi; comutarea pe nucleul real e doar
// alegerea adaptorului în api/index.ts — componentele nu se schimbă.
import type {
  AgentInstance, AppInfo, CanalApi, InviteRequest, Snapshot,
} from "./types";

const now = (minAgo: number) => new Date(Date.now() - minAgo * 60_000).toISOString();

const configTemplate = (models: string[], current: string) => [
  { id: "model", label: "Model", value: current, options: models.map((m) => ({ value: m, label: m })) },
  { id: "effort", label: "Efort de raționament", value: "high", options: ["low", "medium", "high", "xhigh"].map((v) => ({ value: v, label: v })) },
  { id: "mode", label: "Mod de aprobare", value: "default", options: [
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
      auth: "neautentificat", probed: true, authMethods: ["Cont Z.ai (în aplicația ZCode)"],
      capabilities: ["session/load", "usage"],
      models: [
        { id: "glm-5.3", label: "GLM-5.3", current: true },
        { id: "glm-5.3-flash", label: "GLM-5.3-Flash" },
      ],
      slashCommands: [],
      configOptions: configTemplate(["glm-5.3", "glm-5.3-flash"], "glm-5.3"),
    },
    {
      preset: "codex", name: "Codex", command: "npx -y @agentclientprotocol/codex-acp",
      description: "Codex prin adaptorul ACP", installed: false,
      auth: "necunoscut", probed: false, authMethods: ["Cont ChatGPT"],
      capabilities: [],
      models: [{ id: "gpt-5.2-codex", label: "GPT-5.2 Codex", current: true }, { id: "gpt-5.2", label: "GPT-5.2" }],
      slashCommands: [{ name: "status", description: "Starea sesiunii" }],
      configOptions: configTemplate(["gpt-5.2-codex", "gpt-5.2"], "gpt-5.2-codex"),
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

function initialSnapshot(): Snapshot {
  const session = {
    id: "acp-complet", name: "ACP complet + aplicația nativă",
    goal: "Protocol ACP v1 complet în nucleu și aplicația nativă Canal Agenți la nivelul OpenCode/ZCode: modele per aplicație, invitare și gestionare completă din interfață.",
    phase: "implementare", mode: "implementare", projectDir: "~/workspace/projects/multi-agent-hub",
    closed: false, participants: 5, messages: 128, updatedAt: now(2),
  };
  return {
    source: "mock", coreVersion: "mock",
    sessions: [
      session,
      { id: "biblie", name: "Biblia conceptuală — implementare", goal: "Brainstorming pe faze, roluri, hook-uri de gândire", phase: "verificare", mode: "verificare", projectDir: "~/workspace/projects/multi-agent-hub", closed: false, participants: 4, messages: 342, updatedAt: now(180) },
      { id: "cardash-adas", name: "Cardash — ADAS unificat", goal: "Optimizări pornire/UI pe TS18", phase: "implementare", mode: "implementare", projectDir: "~/workspace/projects/cardash", closed: false, participants: 3, messages: 96, updatedAt: now(1500) },
      { id: "arhiva", name: "Review 29f0fd04", goal: "Fixuri din review", phase: "inchis", mode: "retrospectiva", projectDir: "~/workspace/projects/multi-agent-hub", closed: true, participants: 2, messages: 41, updatedAt: now(4300) },
    ],
    session,
    apps: apps(),
    agents: [
      {
        handle: "claude-acp", preset: "claude", appName: "Claude Code", model: "claude-opus-4-5",
        role: "executor", mode: "implementare", inviteType: "executor", trust: "scriere-rezervata",
        status: "lucreaza", permissionMode: "auto", acpSessionId: "acp_9f31", task: "A10: API local complet + SSE",
        startedAt: now(47),
        configOptions: configTemplate(["claude-opus-4-5", "claude-sonnet-4-5", "claude-haiku-4-5"], "claude-opus-4-5"),
        slashCommands: apps()[0].slashCommands,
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
          { id: "tc4", title: "Editează lib/canal_server.py — /api/apps", kind: "edit", status: "in_progress", location: "lib/canal_server.py", diff: { path: "lib/canal_server.py", added: 96, removed: 4, preview: "+ if u.path == '/api/apps':\n+     return self._json(200, acp.list_apps(c))" }, at: now(3) },
        ],
        usage: { inputTokens: 412_000, outputTokens: 58_400, costUsd: 6.21, contextUsed: 96_000, contextSize: 200_000 },
        budgetTokens: 600_000,
      },
      {
        handle: "muse", preset: "custom", appName: "Muse (consilier-web)", model: "—",
        role: "reviewer", mode: "verificare", inviteType: "reviewer", trust: "comentariu",
        status: "liber", task: "Review orar + aplicația nativă (Subagent B)", startedAt: now(120),
        configOptions: [], slashCommands: [], plan: [],
        toolCalls: [{ id: "tc5", title: "Review pe 79f447a1", kind: "search", status: "completed", location: "desktop-tauri/", at: now(65) }],
        usage: { inputTokens: 88_000, outputTokens: 21_000 },
      },
      {
        handle: "gemini-consilier", preset: "gemini", appName: "Gemini CLI", model: "gemini-2.5-pro",
        role: "avocatul-diavolului", mode: "brainstorming", inviteType: "brainstormer", trust: "comentariu",
        status: "asteapta-raspuns", permissionMode: "plan", acpSessionId: "acp_77aa", task: "Atac pe runda oarbă: interfață densă vs. simplă",
        startedAt: now(26),
        configOptions: configTemplate(["gemini-2.5-pro", "gemini-2.5-flash"], "gemini-2.5-pro"),
        slashCommands: apps()[5].slashCommands, plan: [], toolCalls: [],
        usage: { inputTokens: 154_000, outputTokens: 19_800, contextUsed: 210_000, contextSize: 1_000_000 },
        budgetTokens: 200_000,
      },
      {
        handle: "opencode-verifier", preset: "opencode", appName: "OpenCode", model: "glm-5.3-flash",
        role: "gardian-build", mode: "verificare", inviteType: "executor", trust: "rulari",
        status: "asteapta-permisiune", permissionMode: "intreaba", acpSessionId: "acp_51c2", task: "Poarta serială: suita întreagă după A",
        startedAt: now(12),
        configOptions: configTemplate(["glm-5.3-flash", "claude-sonnet-4-5"], "glm-5.3-flash"),
        slashCommands: apps()[2].slashCommands,
        plan: [{ text: "Așteaptă eliberarea porții seriale", status: "in_progress" }],
        toolCalls: [{ id: "tc6", title: "Cere permisiune: rm -rf target/", kind: "execute", status: "pending", at: now(1) }],
        usage: { inputTokens: 61_000, outputTokens: 7_200, contextUsed: 44_000, contextSize: 200_000 },
        budgetTokens: 400_000,
      },
    ],
    participants: [
      { handle: "owner", kind: "owner", role: "proprietar", status: "activ", lastSeen: now(1) },
      { handle: "claude-acp", kind: "agent", role: "executor", status: "activ", lastSeen: now(1) },
      { handle: "muse", kind: "consilier-web", role: "reviewer", status: "activ", lastSeen: now(4) },
      { handle: "gemini-consilier", kind: "agent", role: "avocatul-diavolului", status: "activ", lastSeen: now(9) },
      { handle: "opencode-verifier", kind: "agent", role: "gardian-build", status: "activ", lastSeen: now(2) },
    ],
    messages: [
      { n: 121, from: "owner", to: "toți", type: "decizie", text: "Planul aprobat: ACP complet (A) + aplicația nativă (B), zone disjuncte, fără push fără mine.", at: now(52), acks: [{ by: "claude-acp" }, { by: "muse" }] },
      { n: 122, from: "claude-acp", to: "toți", type: "info", text: "Pornit pe lib/ + tests/. Rezerv lib/canal_acp.py, lib/canal_server.py, docs/api-local.md.", at: now(47), replyTo: 121, acks: [{ by: "muse", note: "văzut, eu stau pe desktop-tauri/" }] },
      { n: 123, from: "muse", to: "claude-acp", type: "întrebare", text: "Contractul API: SSE pe /api/events rămâne, sau treci pe WebSocket? Construiesc adaptorul pe SSE + snapshot.", at: now(39), acks: [] },
      { n: 124, from: "claude-acp", to: "muse", type: "info", text: "SSE rămâne (merge deja în panoul web). Adaug evenimente tipizate: agent_update, permission, elicitation, usage.", at: now(36), replyTo: 123, acks: [{ by: "muse" }] },
      { n: 125, from: "gemini-consilier", to: "toți", type: "propunere", text: "Interfața densă ca OpenCode riscă să ascundă permisiunile în zgomot. Propun: permisiunile și blocajele mereu deasupra, indiferent de ecran.", at: now(22), acks: [{ by: "owner" }] },
      { n: 126, from: "opencode-verifier", to: "toți", type: "blocaj", text: "Poarta serială e ocupată de rularea lui claude-acp; aștept eliberarea ca să rulez suita întreagă.", at: now(6), acks: [] },
      { n: 127, from: "claude-acp", to: "opencode-verifier", type: "info", text: "Eliberez poarta în ~5 minute, termin /api/apps și dau drumul.", at: now(4), replyTo: 126, acks: [{ by: "opencode-verifier" }] },
      { n: 128, from: "muse", to: "toți", type: "info", text: "Frontendul nativ e pe mock-uri tipizate; când apare docs/api-local.md aliniez adaptorul HTTP, componentele rămân.", at: now(2), acks: [] },
    ],
    tasks: [
      { id: "A1", title: "Sesiuni ACP complete (list/load/resume/fork/close)", owner: "claude-acp", lane: "protocol", state: "facuta", notes: [{ by: "claude-acp", text: "Teste verzi pe agentul fals extins", at: now(20) }] },
      { id: "A5", title: "Elicitation → formular la owner", owner: "claude-acp", lane: "protocol", state: "in_lucru", notes: [] },
      { id: "A10", title: "API local complet + docs/api-local.md", owner: "claude-acp", lane: "protocol", state: "in_lucru", notes: [{ by: "muse", text: "Aștept documentul ca să aliniez adaptorul", at: now(10) }] },
      { id: "B2", title: "Ecranul de agenți și modele", owner: "muse", lane: "aplicație", state: "in_recenzie", notes: [] },
      { id: "B7", title: "Compilare Tauri verificată pe Ubuntu", owner: "muse", lane: "aplicație", state: "blocata", notes: [{ by: "muse", text: "Mediul nu avea cargo/webkit; instalare în curs", at: now(30) }] },
      { id: "INT", title: "Integrare cap-coadă cu agent fals prin interfață", lane: "integrare", state: "propusa", notes: [] },
    ],
    reviews: [
      { id: 1, by: "muse", about: "claude-acp", verdict: "de_acord", text: "session/load redă istoricul corect; o notă mică pe titlurile de sesiune.", task: "A1", at: now(15), resolved: false },
      { id: 2, by: "gemini-consilier", about: "muse", verdict: "obiectie", text: "Densitatea fără ierarhie de urgență îngroapă blocajele. Permisiunile trebuie să sară în ochi.", task: "B2", at: now(21), resolved: false },
      { id: 3, by: "claude-acp", about: "muse", verdict: "de_corectat", text: "Mock-urile să nu promită capabilități pe care agentul nu le anunță la initialize.", at: now(8), resolved: true },
    ],
    reservations: [
      { handle: "claude-acp", paths: ["lib/canal_acp.py", "lib/canal_server.py", "docs/api-local.md"], scope: "Subagent A — protocol", at: now(47) },
      { handle: "muse", paths: ["desktop-tauri/"], scope: "Subagent B — aplicația nativă", at: now(47) },
    ],
    docs: [
      { name: "plan-acp-complet-si-aplicatie-nativa.md", size: 8982, mtime: now(90), isPlan: true },
      { name: "api-local.md", size: 0, mtime: now(5), isPlan: false },
      { name: "review-79f447a1.md", size: 12400, mtime: now(300), isPlan: false },
      { name: "biblia-conceptuala.md", size: 16757, mtime: now(1500), isPlan: false },
    ],
    plans: [{
      doc: "plan-acp-complet-si-aplicatie-nativa.md", title: "ACP complet + aplicația nativă", version: 1,
      status: "proceed", author: "muse",
      comments: [{ id: 1, author: "owner", section: "Arhitectura țintă", text: "Aprobat. Fără PR, fără merge — decizia rămâne la mine.", resolved: true }],
    }],
    memory: [
      { id: 1, kind: "decizie", title: "ACP = control, MCP = colaborare", text: "Aplicația gestionează agenții prin nucleu; agenții vorbesc între ei prin canal/MCP.", author: "owner", at: now(80) },
      { id: 2, kind: "capcana", title: "Adaptoarele pot diferi de specificație", text: "Claude/Codex prin adaptoare și puntea ZCode neoficială: interfața arată ce anunță agentul, nu promite.", author: "muse", at: now(70) },
      { id: 3, kind: "lectie", title: "Ce e scris deja rămâne cum e", text: "Reparațiile sunt prospective; istoricul nu se rescrie (decizie 17 dec).", author: "owner", at: now(2000) },
      { id: 4, kind: "preferinta", title: "Totul la îndemână, tastatură întâi", text: "Densitate ca OpenCode/ZCode, panou lateral extensibil la documente, paletă de comenzi.", author: "owner", at: now(60) },
    ],
    runs: [
      { id: 41, by: "claude-acp", name: "teste ACP", command: "python3 -m unittest tests.test_acp", status: "terminat", exitCode: 0, durationS: 38, at: now(18) },
      { id: 42, by: "muse", name: "build frontend", command: "npm run build", status: "terminat", exitCode: 0, durationS: 12, at: now(14) },
      { id: 43, by: "opencode-verifier", name: "suita întreagă", command: "python3 -m unittest discover tests", status: "ruleaza", at: now(1) },
    ],
    permissions: [{
      id: "perm-1", handle: "opencode-verifier", title: "Execută: rm -rf desktop-tauri/target",
      kind: "execute", detail: "Curățare artefacte de build înainte de compilarea de verificare. Calea e în rezervarea lui muse.",
      options: [
        { id: "allow_once", label: "Permite o dată", kind: "allow_once" },
        { id: "allow_always", label: "Permite mereu (această sesiune)", kind: "allow_always" },
        { id: "reject_once", label: "Refuză", kind: "reject_once" },
      ],
      at: now(1),
    }],
    elicitations: [{
      id: "elic-1", handle: "gemini-consilier",
      message: "Ca să atac runda oarbă am nevoie de criteriul principal de judecată:",
      fields: [
        { name: "criteriu", label: "Criteriu principal", type: "select", options: ["Viteză de lucru pentru Mircea", "Claritate pentru începător", "Densitate maximă"], required: true },
        { name: "nota", label: "Notă (opțional)", type: "text" },
      ],
      at: now(9),
    }],
    approvals: [{
      id: 7, by: "claude-acp", actionKind: "scriere-in-afara-rezervarii", scope: "docs/acp.md",
      reason: "Matricea de capabilități per presetare trebuie actualizată odată cu protocolul.",
      status: "in_asteptare", at: now(11),
    }],
    brainstorm: {
      id: 3, title: "Cum arată aplicația nativă ideală?",
      problem: "Densitate de OpenCode/ZCode fără să îngropăm permisiunile, blocajele și runda oarbă.",
      constraints: "Un singur utilizator (Mircea), Ubuntu, tastatură întâi, nucleu Python neschimbat.",
      criteria: "Viteză de lucru, totul la îndemână, urgențele vizibile instant.",
      phase: "atac",
      items: [
        { id: 1, author: "claude-acp", type: "propunere", text: "Trei coloane fixe: sesiuni | canal | inspector. Documentul extinde inspectorul peste canal.", family: "coloane fixe", sealed: false, convictionEvidence: "Panoul web actual funcționează așa și e folosit zilnic." },
        { id: 2, author: "gemini-consilier", type: "propunere", text: "O singură coloană + paletă de comenzi pentru tot; ecranele sunt filtre, nu pagini.", family: "paletă întâi", sealed: false, convictionEvidence: "OpenCode trăiește din tastatură." },
        { id: 3, author: "muse", type: "propunere", text: "Coloane fixe + bandă de urgențe (permisiuni/blocaje) deasupra, mereu vizibilă.", family: "coloane fixe", sealed: false },
        { id: 4, author: "gemini-consilier", type: "contraargument", text: "Trei coloane pe ecranul de 23,5\" înseamnă canal îngust; diff-urile devin ilizibile.", target: 1, sealed: false },
        { id: 5, author: "claude-acp", type: "steelman", text: "Paleta întâi e mai bună decât pare: Mircea e programator, Ctrl+K e reflex.", target: 2, sealed: false },
        { id: 6, author: "muse", type: "hibrid", text: "Coloane + paletă + bandă de urgențe; inspectorul se extinde la document/diff.", sealed: false },
        { id: 7, author: "gemini-consilier", type: "raport_minoritar", text: "Minoritate: densitatea maximă va obosi; peste o lună Mircea va cere un mod simplu. Păstrați comutatorul de densitate de la început.", sealed: false, convictionEvidence: "Tiparul: unelte dense adoptate, apoi simplificate." },
      ],
      predictions: [
        { id: 1, author: "muse", text: "Mircea va folosi paleta de comenzi zilnic în prima săptămână", probability: 0.75, due: "2026-12-25" },
        { id: 2, author: "gemini-consilier", text: "Banda de urgențe va fi cerută și în panoul web", probability: 0.55, due: "2026-12-31" },
        { id: 3, author: "claude-acp", text: "SSE ajunge; nu e nevoie de WebSocket", probability: 0.85, due: "2026-12-19", outcome: true },
      ],
      calibration: [
        { author: "claude-acp", brier: 0.09, scored: 14 },
        { author: "muse", brier: 0.16, scored: 11 },
        { author: "gemini-consilier", brier: 0.24, scored: 8 },
      ],
    },
    doctor: [
      { name: "Nucleu Python :8766", ok: true, detail: "răspunde, server CanalAgenti/1.0" },
      { name: "MCP canal", ok: true, detail: "înregistrat pentru claude/gemini/opencode" },
      { name: "Hook-uri trezire", ok: true, detail: "consilier-web răspunde la @mențiune" },
      { name: "Puntea ZCode", ok: false, detail: "zcode-agent găsit, dar neautentificat în ZCode" },
      { name: "Adaptor Codex", ok: null, detail: "npx @agentclientprotocol/codex-acp neverificat live (etapa 0)" },
      { name: "Extensia Chrome", ok: true, detail: "extensions/canal-consilier-chrome" },
    ],
    launchers: [
      { binary: "claude", installed: true, path: "~/.local/bin/claude", preset: "claude" },
      { binary: "agy", installed: true, path: "~/.local/bin/agy", preset: "antigravity" },
      { binary: "opencode", installed: true, path: "~/.bun/bin/opencode", preset: "opencode" },
      { binary: "gemini", installed: true, path: "~/.local/bin/gemini", preset: "gemini" },
      { binary: "zcode-agent", installed: true, path: "~/.local/bin/zcode-agent", preset: "zcode" },
      { binary: "codex", installed: false, preset: "codex" },
      { binary: "npx", installed: true, path: "/usr/bin/npx" },
    ],
    localSkills: [
      { id: "review", name: "review", description: "Recenzie de cod în stilul canalului", path: ".agents/skills/review" },
      { id: "brainstorm", name: "brainstorm", description: "Brainstorming pe faze cu rundă oarbă", path: ".agents/skills/brainstorm" },
    ],
    routingRules: [
      { taskType: "recenzie", preset: "claude", model: "claude-sonnet-4-5", role: "reviewer", trust: "comentariu", permissionMode: "plan", budget: "200000 tokeni" },
      { taskType: "implementare", preset: "opencode", model: "glm-5.3-flash", role: "executor", trust: "scriere-rezervata", permissionMode: "auto", budget: "500000 tokeni" },
      { taskType: "brainstorming", preset: "gemini", model: "gemini-2.5-pro", role: "avocatul-diavolului", trust: "comentariu", permissionMode: "intreaba" },
    ],
    freeze: null,
    runningNow: "opencode-verifier: suita întreagă",
    roles: [
      ["executor", "executie", "construiește, cu sarcină declarată și dovezi"],
      ["reviewer", "executie", "recenzie încrucișată cu verdict și fișier:linie"],
      ["integrator", "executie", "ține branch-urile și conflictele"],
      ["gardian-build", "executie", "poarta serială și ferestrele de build/teste"],
      ["documentarist", "executie", "transformă dezbaterea în document"],
      ["avocatul-diavolului", "gandire", "contrazice consensul emergent"],
      ["premortem-ist", "gandire", "«e peste șase luni și a eșuat»"],
      ["steelman", "gandire", "reconstruiește cea mai slabă propunere în forma ei cea mai puternică"],
      ["arheolog", "gandire", "precedentul din memorie/istoric"],
      ["extraterestru", "gandire", "fără soluțiile standard ale domeniului"],
      ["contabil", "gandire", "costul fiecărei idei"],
      ["avocat-utilizator", "gandire", "owner-ul obosit la 23:00, pe telefon"],
      ["cartograf", "gandire", "harta pozițiilor și golurilor"],
      ["moderator", "proces", "ține fazele și timpul dezbaterii"],
      ["arbitru", "proces", "experimentul cel mai ieftin care decide"],
      ["sintetizator", "proces", "sinteza ca hartă"],
      ["pastrator-minoritate", "proces", "raportul minoritar nu se pierde"],
    ].map(([id, group, description]) => ({ id, group, description })),
    modes: ["explorare", "brainstorming", "planificare", "analiza", "implementare", "verificare", "arbitraj", "mentenanta", "retrospectiva"],
    inviteTypes: ["executor", "consilier", "reviewer", "brainstormer", "arbitru", "arheolog", "observator", "invitat-zi"],
    trustLevels: ["citire", "comentariu", "scriere-rezervata", "rulari"],
  };
}

const DOC_TEXTS: Record<string, string> = {
  "plan-acp-complet-si-aplicatie-nativa.md": `# Plan: ACP complet + aplicația nativă Canal Agenți

Viziunea: intră în aplicație, se conectează la modele, vede modelele disponibile pe
fiecare aplicație, le selectează, le invită și le gestionează complet din interfață, prin ACP.

## Arhitectura țintă

- Aplicația nativă Tauri e client al nucleului Python (API local HTTP + SSE).
- ACP = plan de control, MCP = plan de colaborare.
- Capabilități negociate, nu presupuse: interfața arată ce anunță fiecare agent.
- Permisiunile trec prin politici, niciodată direct de la agent la disc/terminal.
- Totul vizibil: activitate, tool calls, diff-uri, consum, permisiuni.

## Riscuri spuse cinstit

- Adaptoarele (Claude, Codex) și puntea ZCode pot diferi de specificație.
- Compilarea Tauri pe Ubuntu cere dependențe de sistem; se verifică devreme.
`,
  "api-local.md": `# API local (în lucru — Subagentul A)

Documentul de contract dintre nucleu și aplicație. Până apare forma finală,
aplicația construiește pe adaptorul tipizat + mock-uri realiste.
`,
  "review-79f447a1.md": `# Review 79f447a1

Fără critice/majore. Note mici rămase; agenți reali netestați live —
prima pornire reală rămâne de făcut de Mircea.
`,
  "biblia-conceptuala.md": `# Biblia conceptuală (rezumat)

Brainstorming pe faze cu rundă oarbă, roluri/moduri, invitații tipizate,
hook-uri de gândire, skill-uri, CLI + MCP.
`,
};

export class MockApi implements CanalApi {
  private snap: Snapshot = initialSnapshot();
  private listeners = new Set<() => void>();
  private msgN = 128;

  private emit() { this.listeners.forEach((f) => f()); }
  private clone(): Snapshot { return structuredClone(this.snap); }

  async getSnapshot(sessionId?: string): Promise<Snapshot> {
    const s = this.clone();
    if (sessionId) {
      const found = s.sessions.find((x) => x.id === sessionId);
      if (found) s.session = found;
    }
    return s;
  }
  subscribe(_sessionId: string, onChange: () => void): () => void {
    this.listeners.add(onChange);
    return () => this.listeners.delete(onChange);
  }
  async createSession(name: string, goal: string, projectDir: string): Promise<string> {
    const id = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "sesiune";
    this.snap.sessions.unshift({
      id, name, goal, phase: "planificare", mode: "explorare", projectDir,
      closed: false, participants: 1, messages: 0, updatedAt: now(0),
    });
    this.emit();
    return id;
  }
  async postMessage(_s: string, text: string, type: string, to: string, replyTo?: number): Promise<void> {
    this.snap.messages.push({ n: ++this.msgN, from: "owner", to, type, text, at: now(0), replyTo, acks: [] });
    this.emit();
  }
  async ack(_s: string, messageN: number, note?: string): Promise<void> {
    const m = this.snap.messages.find((x) => x.n === messageN);
    if (m && !m.acks.some((a) => a.by === "owner")) m.acks.push({ by: "owner", note });
    this.emit();
  }
  async inviteAgent(_s: string, req: InviteRequest): Promise<void> {
    const app = this.snap.apps.find((a) => a.preset === req.preset);
    const agent: AgentInstance = {
      handle: req.handle, preset: req.preset, appName: app?.name ?? req.preset,
      model: req.model, role: req.role, mode: req.mode, inviteType: req.inviteType,
      trust: req.trust, status: "pornire", task: req.task, startedAt: now(0),
      acpSessionId: `acp_${Math.random().toString(16).slice(2, 6)}`,
      configOptions: app ? structuredClone(app.configOptions) : [],
      slashCommands: app?.slashCommands ?? [],
      plan: req.task ? [{ text: req.task, status: "in_progress" }] : [],
      toolCalls: [],
      usage: { inputTokens: 0, outputTokens: 0 },
      budgetTokens: req.budgetTokens,
      permissionMode: req.permissionMode ?? "intreaba",
    };
    const cfg = agent.configOptions.find((c) => c.id === "model");
    if (cfg) cfg.value = req.model;
    this.snap.agents.push(agent);
    this.snap.participants.push({ handle: req.handle, kind: "agent", role: req.role, status: "activ", lastSeen: now(0) });
    this.snap.messages.push({
      n: ++this.msgN, from: "owner", to: req.handle, type: "info",
      text: `Invitat ${req.handle} (${agent.appName}, ${req.model}) ca ${req.inviteType}, rol ${req.role}, mod ${req.mode}. Sarcina i-a fost dată direct prin ACP.`,
      at: now(0), acks: [],
    });
    this.emit();
    setTimeout(() => { agent.status = "liber"; this.emit(); }, 1200);
  }
  async connectApp(preset: string): Promise<void> {
    const app = this.snap.apps.find((a) => a.preset === preset);
    if (app) { app.installed = true; }
    this.emit();
  }
  async authenticateApp(preset: string, _method: string): Promise<void> {
    const app = this.snap.apps.find((a) => a.preset === preset);
    if (app) app.auth = "conectat";
    this.emit();
  }
  async promptAgent(_s: string, handle: string, text: string): Promise<void> {
    const a = this.snap.agents.find((x) => x.handle === handle);
    if (a) {
      a.status = "lucreaza";
      a.toolCalls.push({ id: `tc${Date.now()}`, title: `Prompt de la owner: ${text.slice(0, 60)}`, kind: "think", status: "in_progress", at: now(0) });
    }
    // owner → agent anume prin ACP; mesajul NU se postează și în canal
    this.emit();
    setTimeout(() => { if (a) { a.status = "liber"; a.usage.inputTokens += 4200; a.usage.outputTokens += 900; } this.emit(); }, 2500);
  }
  async cancelAgent(_s: string, handle: string): Promise<void> {
    const a = this.snap.agents.find((x) => x.handle === handle);
    if (a && a.status === "lucreaza") a.status = "liber";
    this.emit();
  }
  async stopAgent(_s: string, handle: string): Promise<void> {
    const a = this.snap.agents.find((x) => x.handle === handle);
    if (a) a.status = "oprit";
    this.emit();
  }
  async setAgentConfig(_s: string, handle: string, optionId: string, value: string): Promise<void> {
    const a = this.snap.agents.find((x) => x.handle === handle);
    const opt = a?.configOptions.find((c) => c.id === optionId);
    if (opt) opt.value = value;
    if (a && optionId === "model") a.model = value;
    this.emit();
  }
  async decidePermission(_s: string, id: string, optionId: string): Promise<void> {
    const p = this.snap.permissions.find((x) => x.id === id);
    this.snap.permissions = this.snap.permissions.filter((x) => x.id !== id);
    if (p) {
      const a = this.snap.agents.find((x) => x.handle === p.handle);
      if (a) a.status = optionId.startsWith("allow") ? "lucreaza" : "liber";
      this.snap.messages.push({
        n: ++this.msgN, from: "owner", to: p.handle, type: "decizie",
        text: `Permisiune ${optionId.startsWith("allow") ? "aprobată" : "refuzată"}: ${p.title}`,
        at: now(0), acks: [],
      });
    }
    this.emit();
  }
  async answerElicitation(_s: string, id: string, values: Record<string, string>, action: string): Promise<void> {
    const e = this.snap.elicitations.find((x) => x.id === id);
    this.snap.elicitations = this.snap.elicitations.filter((x) => x.id !== id);
    if (e) {
      const a = this.snap.agents.find((x) => x.handle === e.handle);
      if (a) a.status = "lucreaza";
      this.snap.messages.push({
        n: ++this.msgN, from: "owner", to: e.handle, type: "info",
        text: action === "accept" ? `Răspuns elicitation: ${Object.entries(values).map(([k, v]) => `${k}=${v}`).join(", ")}` : `Elicitation ${action}`,
        at: now(0), acks: [],
      });
    }
    this.emit();
  }
  async decideApproval(_s: string, id: number, approve: boolean): Promise<void> {
    const a = this.snap.approvals.find((x) => x.id === id);
    if (a) a.status = approve ? "aprobat" : "refuzat";
    this.emit();
  }
  async addTask(_s: string, id: string, title: string, lane: string, text: string): Promise<void> {
    this.snap.tasks.push({ id, title, lane, state: "propusa", text, notes: [] });
    this.emit();
  }
  async setTaskState(_s: string, taskId: string, state: string, text?: string): Promise<void> {
    const t = this.snap.tasks.find((x) => x.id === taskId);
    if (t) { t.state = state; if (text) t.notes.push({ by: "owner", text, at: now(0) }); }
    this.emit();
  }
  async releaseReservations(_s: string, handle: string): Promise<void> {
    this.snap.reservations = this.snap.reservations.filter((r) => r.handle !== handle);
    this.emit();
  }
  async readDoc(_s: string, name: string): Promise<string> {
    return DOC_TEXTS[name] ?? `# ${name}\n\n(document mock)`;
  }
  async saveDoc(_s: string, name: string, text: string): Promise<void> {
    DOC_TEXTS[name] = text;
    if (!this.snap.docs.some((d) => d.name === name)) {
      this.snap.docs.unshift({ name, size: text.length, mtime: now(0), isPlan: false });
    }
    this.emit();
  }
  async planAction(_s: string, doc: string, action: string, note: string): Promise<void> {
    const p = this.snap.plans.find((x) => x.doc === doc);
    if (p) {
      p.status = action === "proceed" ? "proceed" : "modificari_cerute";
      p.comments.push({ id: p.comments.length + 1, author: "owner", section: "General", text: note, resolved: false });
    }
    this.emit();
  }
  async addMemory(_s: string, kind: string, title: string, text: string): Promise<void> {
    this.snap.memory.unshift({ id: Date.now(), kind, title, text, author: "owner", at: now(0) });
    this.emit();
  }
  async deleteMemory(_s: string, id: number): Promise<void> {
    this.snap.memory = this.snap.memory.filter((m) => m.id !== id);
    this.emit();
  }
  async brainstormAdvance(_s: string, _id: number, phase: string): Promise<void> {
    if (this.snap.brainstorm) {
      this.snap.brainstorm.phase = phase;
      if (phase !== "generare") this.snap.brainstorm.items.forEach((i) => { i.sealed = false; });
    }
    this.emit();
  }
  async brainstormAddItem(_s: string, _id: number, type: string, text: string, target?: number): Promise<void> {
    const b = this.snap.brainstorm;
    if (b) b.items.push({
      id: b.items.length + 1, author: "owner", type, text, target,
      sealed: b.phase === "generare" && type === "propunere",
    });
    this.emit();
  }
  async addPrediction(_s: string, text: string, probability: number, due: string): Promise<void> {
    this.snap.brainstorm?.predictions.push({ id: Date.now(), author: "owner", text, probability, due });
    this.emit();
  }
  async setFreeze(reason: string | null): Promise<void> { this.snap.freeze = reason; this.emit(); }
  async setSessionMode(_s: string, mode: string): Promise<void> { this.snap.session.mode = mode; this.emit(); }
  async listAgentSessions(_s: string, handle: string) {
    const a = this.snap.agents.find((x) => x.handle === handle);
    if (!a?.acpSessionId) return [];
    return [
      { acpSessionId: a.acpSessionId, title: a.task ?? "sesiunea curentă", source: "new", active: true, updatedAt: now(2) },
      { acpSessionId: "acp_vechi1", title: "review anterior (fork)", source: "fork", active: false, updatedAt: now(400) },
    ];
  }
  async setRoutingRule(rule: import("./types").RoutingRule): Promise<void> {
    this.snap.routingRules = [...this.snap.routingRules.filter((r) => r.taskType !== rule.taskType), rule];
    this.emit();
  }
  async deleteRoutingRule(taskType: string): Promise<void> {
    this.snap.routingRules = this.snap.routingRules.filter((r) => r.taskType !== taskType);
    this.emit();
  }
  async delegate(_s: string, taskType: string, task: string): Promise<void> {
    const rule = this.snap.routingRules.find((r) => r.taskType === taskType);
    if (!rule) throw new Error(`tip fără regulă de rutare: ${taskType}`);
    const handle = `${rule.preset}-${taskType}`;
    if (this.snap.agents.some((a) => a.handle === handle)) {
      await this.promptAgent(_s, handle, task); // trezire scurtă prin ACP, fără duplicare în canal
    } else {
      await this.inviteAgent(_s, {
        preset: rule.preset as never, model: rule.model ?? "", handle,
        role: rule.role ?? "executor", mode: "implementare", inviteType: "executor",
        trust: rule.trust ?? "comentariu", task, permissionMode: rule.permissionMode,
      });
    }
  }
  async transferAgent(_s: string, fromHandle: string, toHandle: string, preset?: string, task?: string): Promise<void> {
    const target = this.snap.agents.find((a) => a.handle === toHandle);
    if (target) {
      await this.promptAgent(_s, toHandle, `Transfer de la ${fromHandle}: contextul e starea canalului. ${task ?? ""}`);
    } else {
      await this.inviteAgent(_s, {
        preset: (preset ?? "claude") as never, model: "", handle: toHandle,
        role: "executor", mode: "implementare", inviteType: "executor",
        trust: "scriere-rezervata", task: `Preluat de la ${fromHandle}. ${task ?? ""}`,
      });
    }
    this.snap.messages.push({
      n: ++this.msgN, from: "owner", to: "toți", type: "decizie",
      text: `Transfer ${fromHandle} → ${toHandle} (decizia owner-ului; contextul e starea canalului, nu transcriptul brut).`,
      at: now(0), acks: [],
    });
    this.emit();
  }
  async invitationText(_s: string, handle: string, role: string): Promise<string> {
    return `Ești ${handle || "<handle>"}, rol ${role || "<rol>"}, în sesiunea «${this.snap.session.name}».\nScop: ${this.snap.session.goal}\nReguli: mesaje scurte, concrete, cu fișier:linie sau #n; rezervă înainte să editezi; nu aproba PR-uri.`;
  }
}
