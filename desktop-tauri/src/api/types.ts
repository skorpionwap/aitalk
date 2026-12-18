// Tipurile contractului cu nucleul (API local HTTP JSON + SSE pe 127.0.0.1:8766).
// Forma actuală a datelor vine din lib/canal_server.py (/api/state etc.);
// câmpurile ACP (aplicații, modele, agenți vii, permisiuni, elicitation, usage)
// sunt cele pe care Subagentul A le expune în docs/api-local.md — adaptorul HTTP
// le mapează aici, componentele nu văd niciodată JSON brut.

export type Preset = "claude" | "antigravity" | "opencode" | "zcode" | "codex" | "gemini" | "custom";

export interface ModelInfo {
  id: string;
  label: string;
  context?: string; // ex. "200k"
  note?: string;
  current?: boolean;
}

export interface ConfigOption {
  id: string; // "model" | "effort" | "mode" | ...
  label: string;
  value: string;
  options: { value: string; label: string }[];
}

export interface SlashCommand {
  name: string;
  description: string;
  inputHint?: string;
}

export interface AppInfo {
  preset: Preset;
  name: string; // "Claude Code"
  command: string;
  description: string;
  installed: boolean;
  version?: string;
  auth: "conectat" | "neautentificat" | "necunoscut";
  authMethods: string[];
  capabilities: string[]; // anunțate la initialize: "session/load", "elicitation", ...
  probed: boolean; // sonda a rulat: modelele/capabilitățile sunt cele anunțate, nu presupuse
  models: ModelInfo[];
  slashCommands: SlashCommand[];
  configOptions: ConfigOption[]; // șablon anunțat de agent
}

export type AgentStatus = "pornire" | "liber" | "lucreaza" | "asteapta-permisiune" | "asteapta-raspuns" | "autentificare" | "oprit" | "eroare" | "mort";

export interface ToolCall {
  id: string;
  title: string;
  kind: string; // read | edit | execute | search | fetch | think
  status: "pending" | "in_progress" | "completed" | "failed";
  location?: string;
  diff?: { path: string; added: number; removed: number; preview: string };
  at: string;
}

export interface PlanStep { text: string; status: "pending" | "in_progress" | "completed" }

export interface Usage {
  inputTokens: number;
  outputTokens: number;
  costUsd?: number;
  contextUsed?: number;
  contextSize?: number;
}

export interface AgentInstance {
  handle: string;
  preset: Preset;
  appName: string;
  model: string;
  role: string;
  mode: string;
  inviteType: string;
  trust: string;
  status: AgentStatus;
  acpSessionId?: string;
  task?: string;
  startedAt?: string;
  configOptions: ConfigOption[];
  slashCommands: SlashCommand[];
  plan: PlanStep[];
  toolCalls: ToolCall[];
  thought?: string;
  usage: Usage;
  budgetTokens?: number; // din contract
  budgetPercent?: number; // calculat de nucleu (consum), 0..100+
  budgetWarning?: string;
  permissionMode?: PermissionMode;
}

export interface SessionInfo {
  id: string;
  name: string;
  goal: string;
  phase: string;
  mode: string;
  projectDir: string;
  closed: boolean;
  participants: number;
  messages: number;
  updatedAt?: string;
}

export interface Participant {
  handle: string;
  kind: string; // owner | agent | consilier-web
  role: string;
  status: string; // activ | pauza | eliminat
  lastSeen?: string;
}

export type MessageType = "propunere" | "întrebare" | "decizie" | "info" | "blocaj";

export interface Message {
  n: number;
  from: string;
  to: string;
  type: MessageType | string;
  text: string;
  at: string;
  replyTo?: number;
  acks: { by: string; note?: string }[];
}

export interface Task {
  id: string;
  title: string;
  owner?: string;
  lane?: string;
  state: string; // propusa | in_lucru | blocata | in_recenzie | facuta | ...
  text?: string;
  notes: { by: string; text: string; at: string }[];
}

export interface Review {
  id: number;
  by: string;
  about: string;
  verdict: string; // de_acord | obiectie | de_corectat
  text: string;
  task?: string;
  at: string;
  resolved: boolean;
}

export interface Reservation { handle: string; paths: string[]; scope: string; at: string }

export interface DocInfo { name: string; size: number; mtime: string; isPlan: boolean }

export interface PlanInfo {
  doc: string;
  title: string;
  version: number;
  status: string; // draft | in_recenzie | modificari_cerute | aprobat | proceed
  author: string;
  comments: { id: number; author: string; section: string; text: string; resolved: boolean }[];
}

export interface MemoryItem {
  id: number;
  kind: string; // decizie | lectie | preferinta | capcana
  title: string;
  text: string;
  author: string;
  at: string;
}

export interface RunInfo {
  id: number;
  by: string;
  name: string;
  command: string;
  status: string; // ruleaza | terminat | esuat
  exitCode?: number;
  durationS?: number;
  at: string;
}

export interface PermissionRequest {
  id: string;
  handle: string;
  title: string;
  kind: string;
  detail: string;
  options: { id: string; label: string; kind: "allow_once" | "allow_always" | "reject_once" | "reject_always" }[];
  at: string;
}

export interface Elicitation {
  id: string;
  handle: string;
  message: string;
  fields: { name: string; label: string; type: "text" | "select" | "boolean" | "number"; options?: string[]; required?: boolean }[];
  at: string;
}

export interface Approval {
  id: number;
  by: string;
  actionKind: string;
  scope: string;
  reason: string;
  status: string; // in_asteptare | aprobat | refuzat
  at: string;
}

export interface BrainstormItem {
  id: number;
  author: string;
  type: string; // propunere | contraargument | steelman | hibrid | sinteza | raport_minoritar | experiment | premortem | pozitie_schimbata
  text: string;
  family?: string;
  sealed: boolean;
  target?: number;
  convictionEvidence?: string;
}

export interface Prediction {
  id: number;
  author: string;
  text: string;
  probability: number; // 0..1
  due: string;
  outcome?: boolean;
}

export interface Brainstorm {
  id: number;
  title: string;
  problem: string;
  constraints: string;
  criteria: string;
  phase: string; // incadrare | generare | cartografiere | atac | polenizare | sinteza | decizie | inchis
  items: BrainstormItem[];
  predictions: Prediction[];
  calibration: { author: string; brier: number; scored: number }[];
  decision?: string;
}

export interface Launcher { binary: string; installed: boolean; path?: string; preset?: string }
export interface LocalSkill { id: string; name: string; description: string; path: string }
export interface RoutingRule {
  taskType: string; preset: string; model?: string; role?: string;
  trust?: string; permissionMode?: PermissionMode; budget?: string;
}

export interface DoctorCheck { name: string; ok: boolean | null; detail: string }

export interface Snapshot {
  sessions: SessionInfo[];
  session: SessionInfo;
  apps: AppInfo[];
  agents: AgentInstance[];
  participants: Participant[];
  messages: Message[];
  tasks: Task[];
  reviews: Review[];
  reservations: Reservation[];
  docs: DocInfo[];
  plans: PlanInfo[];
  memory: MemoryItem[];
  runs: RunInfo[];
  permissions: PermissionRequest[];
  elicitations: Elicitation[];
  approvals: Approval[];
  brainstorm: Brainstorm | null;
  doctor: DoctorCheck[];
  launchers: Launcher[];
  localSkills: LocalSkill[];
  routingRules: RoutingRule[];
  freeze: string | null;
  runningNow: string | null;
  roles: { id: string; group: string; description: string }[];
  modes: string[];
  inviteTypes: string[];
  trustLevels: string[];
  source: "real" | "mock";
  coreVersion?: string;
}

export type PermissionMode = "intreaba" | "plan" | "auto" | "deplin";
export const PERMISSION_MODES: { id: PermissionMode; label: string; hint: string }[] = [
  { id: "intreaba", label: "Întreabă", hint: "fiecare scriere/rulare cere aprobare" },
  { id: "plan", label: "Plan (doar citire)", hint: "read-only impus de politicile canalului" },
  { id: "auto", label: "Auto", hint: "editările în rezervare trec, ireversibilul întreabă" },
  { id: "deplin", label: "Acces deplin", hint: "politica canalului rămâne poarta finală" },
];

export interface AgentSessionInfo {
  acpSessionId: string; title: string; source: string; active: boolean; updatedAt?: string;
}

export interface InviteRequest {
  permissionMode?: PermissionMode;
  preset: Preset;
  model: string;
  handle: string;
  role: string;
  mode: string;
  inviteType: string;
  trust: string;
  budgetTokens?: number;
  task: string;
}

/** Contractul unic folosit de componente. Două implementări: HTTP real și mock. */
export interface CanalApi {
  getSnapshot(sessionId?: string): Promise<Snapshot>;
  subscribe(sessionId: string, onChange: () => void): () => void;
  createSession(name: string, goal: string, projectDir: string): Promise<string>;
  postMessage(sessionId: string, text: string, type: string, to: string, replyTo?: number): Promise<void>;
  ack(sessionId: string, messageN: number, note?: string): Promise<void>;
  inviteAgent(sessionId: string, req: InviteRequest): Promise<void>;
  connectApp(preset: Preset): Promise<void>;
  authenticateApp(preset: Preset, method: string): Promise<void>;
  promptAgent(sessionId: string, handle: string, text: string): Promise<void>;
  cancelAgent(sessionId: string, handle: string): Promise<void>;
  stopAgent(sessionId: string, handle: string): Promise<void>;
  setAgentConfig(sessionId: string, handle: string, optionId: string, value: string): Promise<void>;
  decidePermission(sessionId: string, id: string, optionId: string): Promise<void>;
  answerElicitation(sessionId: string, id: string, values: Record<string, string>, action: "accept" | "decline" | "cancel"): Promise<void>;
  decideApproval(sessionId: string, id: number, approve: boolean): Promise<void>;
  addTask(sessionId: string, id: string, title: string, lane: string, text: string): Promise<void>;
  setTaskState(sessionId: string, taskId: string, state: string, text?: string): Promise<void>;
  releaseReservations(sessionId: string, handle: string): Promise<void>;
  readDoc(sessionId: string, name: string): Promise<string>;
  saveDoc(sessionId: string, name: string, text: string): Promise<void>;
  planAction(sessionId: string, doc: string, action: "request_changes" | "proceed", note: string): Promise<void>;
  addMemory(sessionId: string, kind: string, title: string, text: string): Promise<void>;
  deleteMemory(sessionId: string, id: number): Promise<void>;
  brainstormAdvance(sessionId: string, brainstormId: number, phase: string): Promise<void>;
  brainstormAddItem(sessionId: string, brainstormId: number, type: string, text: string, target?: number): Promise<void>;
  addPrediction(sessionId: string, text: string, probability: number, due: string): Promise<void>;
  setFreeze(reason: string | null): Promise<void>;
  setSessionMode(sessionId: string, mode: string): Promise<void>;
  invitationText(sessionId: string, handle: string, role: string): Promise<string>;
  listAgentSessions(sessionId: string, handle: string): Promise<AgentSessionInfo[]>;
  setRoutingRule(rule: RoutingRule): Promise<void>;
  deleteRoutingRule(taskType: string): Promise<void>;
  delegate(sessionId: string, taskType: string, task: string): Promise<void>;
  transferAgent(sessionId: string, fromHandle: string, toHandle: string, preset?: string, task?: string): Promise<void>;
}

export const PHASES_BRAINSTORM = ["incadrare", "generare", "cartografiere", "atac", "polenizare", "sinteza", "decizie", "inchis"] as const;

export function usageTotal(u: Usage): number {
  return u.inputTokens + u.outputTokens;
}

/** Fracția din buget consumată; null dacă agentul nu are buget în contract. */
export function budgetFraction(a: AgentInstance): number | null {
  if (a.budgetPercent != null) return a.budgetPercent / 100;
  if (!a.budgetTokens) return null;
  return usageTotal(a.usage) / a.budgetTokens;
}

export function budgetLevel(a: AgentInstance): "ok" | "atentie" | "depasit" | "fara-buget" {
  const f = budgetFraction(a);
  if (f === null) return "fara-buget";
  if (f >= 1) return "depasit";
  if (f >= 0.8) return "atentie";
  return "ok";
}
