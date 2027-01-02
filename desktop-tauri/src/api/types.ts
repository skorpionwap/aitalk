// Tipurile contractului cu nucleul (API local HTTP JSON + SSE; portul fix e
// în ./port.ts, oglinda lui CORE_PORT din Rust).
// Forma datelor = instantaneul complet din docs/api-local.md (GET /api/v1/sesiuni/{s}/stare),
// același obiect pe care îl consumă interfața web din /api/state — câmpurile de mai jos
// acoperă tot ce afișează web-ul (culori participanți, istoric sarcini, DoD, subagenți,
// rulări active, setări, reguli) plus extensiile ACP. Adaptorul HTTP mapează aici;
// componentele nu văd niciodată JSON brut.

export type Preset = "claude" | "antigravity" | "opencode" | "zcode" | "codex" | "gemini" | "copilot" | "kilo" | "kiro" | "vibe" | "ollama" | "custom";

export interface ModelInfo { id: string; label: string; context?: string; note?: string; current?: boolean }
export interface ConfigOption {
  id: string; label: string;
  type: "select" | "boolean";
  value: string | boolean;
  options: { value: string; label: string; group?: string }[];
}
export interface SlashCommand { name: string; description: string; inputHint?: string }

export interface AppInfo {
  preset: Preset; name: string; command: string; description: string;
  installed: boolean; version?: string;
  auth: "conectat" | "neautentificat" | "necunoscut";
  authMethods: string[]; capabilities: string[]; probed: boolean;
  models: ModelInfo[]; slashCommands: SlashCommand[]; configOptions: ConfigOption[];
}

export type AgentStatus = "pornire" | "liber" | "lucreaza" | "asteapta-permisiune" | "asteapta-raspuns" | "autentificare" | "oprit" | "eroare" | "mort";

export interface ToolCall {
  id: string; title: string; kind: string;
  status: "pending" | "in_progress" | "completed" | "failed";
  location?: string;
  diff?: { path: string; added: number; removed: number; preview: string };
  at: string;
}
export interface PlanStep { text: string; status: "pending" | "in_progress" | "completed" }
/**
 * Semantica reală a API-ului (ACP usage_update, review pct. 23): `used`/`size`
 * sunt ocuparea CURENTĂ a ferestrei de context, NU consum cumulat
 * input/output — de aceea nu există inputTokens/outputTokens aici. Costul,
 * unde agentul îl raportează, e cumulat. Procentul de buget vine calculat de
 * nucleu (budgetPercent) tot din ocuparea curentă raportată la bugetul din
 * contract; frontendul nu-l recalculează și nu-l etichetează drept consum.
 */
export interface Usage { contextUsed?: number; contextSize?: number; costUsd?: number }
/** Un terminal cerut de agent prin ACP (terminal/create): comanda, starea și coada ieșirii (fără secrete). */
export interface AgentTerminal {
  id: string; command: string; cwd: string; pid?: number;
  status: "ruleaza" | "incheiat" | "ucis" | "eliberat" | "eroare" | string;
  exitCode: number | null; signal?: string | null; at: string; updatedAt: string; output: string;
}
export interface AgentEvent { id: number; type: string; text: string; at: string }
/** Textul și gândirea turului în curs (ce a ajuns până acum), pentru ferestrele agenților. */
export interface AgentLive { text: string; ganduri: string; at: string; memorieMb?: number }
export interface TerminalInfo { id: string; titlu: string; cwd: string; pornit: string; cod: number | null; memorieMb: number }
export interface ListaTerminale { terminale: TerminalInfo[]; clienti: string[]; cwd: string }
export interface MemorieStare { ramMb: number; limitaAgentMb: number; implicitMb: number; limitaTotalaMb: number; cutiiSistem: boolean; detalii: string }

export interface AgentInstance {
  handle: string; preset: Preset; appName: string; model: string;
  role: string; cwd?: string;
  status: AgentStatus; acpSessionId?: string; task?: string; startedAt?: string;
  configOptions: ConfigOption[]; slashCommands: SlashCommand[];
  plan: PlanStep[]; toolCalls: ToolCall[]; thought?: string;
  /** memoria folosită de agent și de tot ce a pornit */
  memorieMb?: number;
  usage: Usage; budgetPercent?: number; budgetWarning?: string;
  permissionMode?: PermissionMode;
  /** Lot 6: „mereu” = se trezește la orice mesaj; „chemat” = doar la @mențiune,
   *  mesaj direct, răspuns la mesajul lui sau blocaj. Schimbabil live de owner. */
  trezire?: Trezire;
  /** Lot 7: fapte de activitate (doar-fapte, fără interpretare). */
  turDe?: string; unealta?: string; ultimContact?: string;
  /** Lot 11+: cota contului (ferestre cu procent + reset), doar de la adaptoare care o anunță. */
  cota?: { ferestre: { id: string; eticheta: string; procent: number | null; reset: string }[]; ts: string };
  capabilities?: string[];
  authMethods?: { id: string; name: string; type?: string }[];
  acpModes?: { id: string; name: string }[];
  currentAcpMode?: string;
  /** R8: configurația persistentă care se aplică la «Repornește» și detalii (ex. motiv refuz model). */
  configDorita?: { model?: string; config?: Record<string, string | boolean>; modAcp?: string };
  detalii?: string;
  events?: AgentEvent[];
  terminals?: AgentTerminal[];
}

export interface EditAgentPatch {
  model?: string;
  config?: Record<string, string | boolean>;
  modAcp?: string;
  preset?: Preset;
  comanda?: string;
  cwd?: string;
  rol?: string;
  sarcina?: string;
  modPermisiune?: PermissionMode;
  trezire?: Trezire;
}

export interface SessionInfo {
  id: string; name: string; goal: string; phase: string; mode: string;
  projectDir: string; closed: boolean; participants: number; messages: number; updatedAt?: string;
  /** arhivată = ascunsă din lista principală (numai o sesiune închisă se arhivează) */
  archived?: boolean;
}

/** Ce cere atenția într-o sesiune, fără s-o deschizi (panoul de proiecte). */
export interface SessionSignals {
  /** permisiuni și întrebări ale agenților rămase fără răspuns */
  waiting: number;
  /** agenți cu tur în curs */
  working: number;
  /** agenți cu supervizorul viu */
  agents: number;
  /** numărul ultimului mesaj (se compară cu ce ai văzut) */
  messages: number;
}

export interface StareAccesDistanta {
  /** terminalul din aplicație e permis și de la distanță */
  terminal?: boolean;
  /** Tailscale e instalat pe calculatorul care rulează portalul */
  tailscale: boolean;
  activ: boolean;
  /** https://calculator.rețea.ts.net, când accesul e pornit */
  url: string | null;
  /** singurul cont Tailscale care are voie */
  cont: string | null;
  /** portalul pornește la boot, ca serviciu de utilizator */
  portal_permanent: boolean;
  /** serviciile de utilizator rămân pornite fără login (necesar pentru boot fără sesiune) */
  linger: boolean | null;
  /** comanda de rulat o dată (cere sudo) când linger lipsește */
  comanda_linger: string | null;
  avertisment?: string;
}

export interface Participant {
  handle: string; kind: string; role: string; status: string; color: string;
  lastSeen?: string; lastReadN?: number; lastBoardN?: number;
  contract?: { tip?: string; incredere?: string; buget?: string; durata?: string } | null;
}

export type MessageType = "propunere" | "întrebare" | "decizie" | "info" | "blocaj";

export interface BlindQuestionDetail {
  id: number;
  text: string;
  stare: string;
  termenMin: number;
  raspunsuri: { de: string; text: string }[];
  lipsesc: string[];
}

export interface BilantToolRow {
  nume: string;
  apeluri: number;
  rarePrinDesign?: boolean;
}

export interface BilantReport {
  unelte: BilantToolRow[];
  erori: number;
  eroriUnelte?: number;
  livrariEsuate?: number;
  tacPeLivrari: number | null;
  caracterePeTur: number | null;
  surseAcoperite: string[];
  neacoperit: string[];
}

export interface AbsenceSummary {
  deLa: string;
  decizii: { n: number; de: string; text: string; at?: string }[];
  sarciniTerminate: { id: string; titlu: string; pista?: string; dovada?: string }[];
  blocaje: { n?: number; task?: string; de: string; text: string }[];
  permisiuni: { id: number; handle: string; titlu: string; stare?: string }[];
  livrariEsuate: { n: number; handle: string; motiv?: string; reiaDupa?: string }[];
}

export interface DeliveryPreviewItem {
  handle: string;
  acum: boolean;
  motiv?: string;
  context?: string;
  secretar?: boolean;
  avertisment?: string;
}

export interface MessageDelivery {
  handle: string;
  status: string;
  motiv?: string;
  reiaDupa?: string;
  rezultat?: string;
}

export interface Message {
  n: number; from: string; to: string; type: MessageType | string;
  text: string; at: string; replyTo?: number;
  acks: { by: string; note?: string }[];
  /** Lot 6: mesaj privat — îl vede doar autorul, destinatarul și owner-ul. */
  privat?: boolean;
  /** ține de firul unui brainstorming: nu apare în chat */
  inFir?: boolean;
  /** doar pe elementele din `atentieVechi`: întrebarea e adresată owner-ului (nu se caută „@owner” în text — e tăiat). */
  pentruOwner?: boolean;
  /** L2/L4: starea livrării acestui mesaj per agent ACP. */
  livrari?: MessageDelivery[];
}

/** Întrebări/blocaje fără răspuns MAI VECHI decât fereastra de istoric (Lot 4) —
 *  calculate în nucleu, fără cele scrise de owner, fără dubluri cu fereastra. */
export interface AtentieVechi {
  n: number; ts: string; de: string; catre: string; tip: string;
  text: string; pentruOwner: boolean;
}

export interface BoardEvent {
  n: number; at: string; by: string; type: string;
  task?: string; state?: string; verdict?: string; text?: string; title?: string;
}

export interface TaskHistory {
  at: string; by: string; state: string; text?: string; step?: string;
  runExit?: number; runPk?: number; files?: string; testState?: string; bugs?: string;
  /** Lot 8: amprenta modificărilor de la „gata” (commit de plecare + hash pe conținut). */
  modificari?: { commit: string; hash: string; fisiere: number; depozit: string };
}

export type StampilaVerificare = "confirmat" | "infirmat" | "neverificabil" | "expirat";

export interface TaskVerificare {
  livrabil: string;
  dovadaCeruta: string;
  preluatDe?: string | null;
  autor?: string | null;
  autorModel?: string;
  verificator?: string | null;
  verificatorModel?: string;
  fisiere: string[];
  comanda: string;
  stampila?: StampilaVerificare | null;
  runPk?: number;
  commit?: string;
}

export type TaskRisk = "mic" | "mediu" | "mare";
export type RolPresetKey = "secretar" | "implementator" | "reviewer" | "cercetator";
export interface ProjectMapData {
  project_dir: string; content: string; updated_at: string; updated_by: string; sursa: string;
}

export interface Task {
  id: string; title: string; owner?: string; lane?: string; state: string;
  text?: string; at?: string;
  /** Lot 12: sarcină importantă — „facut” abia după verificarea altui agent. */
  important?: boolean;
  /** Risc sarcină: mic | mediu | mare (mediu/mare activează automat fluxul de verificare). */
  risc?: TaskRisk | "";
  /** V1–V5: contractul de verificare între modele (absent pe sarcinile nemarcate). */
  verificare?: TaskVerificare | null;
  dependsOn: string[]; blockedBy: string[];
  handoff?: { to: string };
  reviewNs: number[];
  history: TaskHistory[];
  notes: { by: string; text: string; at: string }[];
}

export interface Review {
  id: number; by: string; about: string; verdict: string;
  text: string; task?: string; at: string; resolved: boolean;
}

export interface Reservation { handle: string; path: string; scope: string; at: string }
export interface DocInfo { name: string; size: number; mtime: string; mtimeNs?: number; isPlan: boolean }

export interface PlanComment {
  id: number; author: string; sectionAnchor: string; sectionTitle: string;
  text: string; quote?: string; status: string; at: string;
  replyText?: string; resolvedBy?: string;
}

/** Comentariu pe un document obișnuit (non-plan). „deschis" = încă netrimis în
 *  review; „trimis" = a plecat către autor cu „📨 Cere review" (un singur mesaj). */
export interface DocComment {
  id: number; docName: string; sectionAnchor: string; sectionTitle: string;
  quote?: string; author: string; text: string; status: "deschis" | "trimis"; ts: string;
}

/** Un rezultat de căutare în istoric (Lot 4) — forma nucleului, mapată RO→EN. */
export interface SearchHit {
  n: number; ts: string; from: string; to: string; type: string;
  replyTo?: number; text: string; privat?: boolean;
}

export interface PlanInfo {
  doc: string; title: string; version: number; status: string; author: string;
  openComments: number; resolvedComments: number; versions: number; updatedAt?: string;
  comments: PlanComment[];
}

export interface PlanDetail {
  doc: string; version: number; status: string; title: string; author: string;
  content: string; openComments: number; resolvedComments: number;
  approvedBy?: string; approvedAt?: string; approvedNote?: string;
  versions: { version: number; status: string }[];
  comments: PlanComment[];
  diff?: { from: number; to: number; added: number; removed: number; text: string; hasChanges: boolean };
  parsedTasks: { task: string; title?: string }[];
}

export type MemoryState = "activa" | "arhivata" | "de_reverificat";
export interface MemoryItem {
  id: number; kind: string; title: string; text: string; author: string; at: string;
  stare?: MemoryState;
  ancora?: string;
}

/** Lot 9 — sesiune ștearsă: rămân documentele + rezumatul (fără AI) în arhivă. */
export interface ArhivaEntry {
  id: string; session: string; name: string; goal: string; project_dir: string;
  created_at: string; deleted_at: string; documente: string[];
}
export interface ArhivaDetaliu extends ArhivaEntry { rezumat: string }

/** Lot 9 — proiect înregistrat: sesiunile grupate pe folder. */
export interface Proiect {
  dir: string; nume: string; inregistrat: boolean;
  sesiuni: { id: string; name: string; goal: string; closed_at?: string }[];
  arhive: number; memorii: number;
}

export interface RunInfo {
  id: number; by: string; name: string; command: string; status: string;
  exitCode?: number; durationS?: number; at: string; endedAt?: string;
}

export interface ActiveRun { source: string; who: string; what: string; cmd: string; since: string; pid?: number }
export interface Subagent { by: string; name: string; task?: string; files: string[]; at: string }

export interface Dod {
  ready: boolean;
  checks: { label: string; ok: boolean; detail?: string; count?: number }[];
  unreservedDirty: { path: string; gitStatus: string }[];
}

export interface PermissionRequest {
  /** id întreg din SQLite (acp_permissions.id), nu string. */
  id: number; handle: string; title: string; kind: string; detail: string;
  options: { id: string; label: string; kind: "allow_once" | "allow_always" | "reject_once" | "reject_always" }[];
  at: string;
}

export interface ElicitationField {
  name: string; label: string;
  type: "text" | "select" | "boolean" | "number" | "integer";
  options?: { value: string | number | boolean; label: string }[];
  required?: boolean;
  defaultValue?: string | number | boolean;
  description?: string;
}
export interface Elicitation {
  /** id întreg din SQLite (acp_elicitations.id), nu string. */
  id: number; handle: string; message: string; mode: "form" | "url"; url?: string;
  fields: ElicitationField[];
  at: string;
}

export type IntrebareOwnerTip = "da_nu" | "alegere" | "multipla" | "scurt";
export interface IntrebareOwnerOptiune { id: string; label: string; descriere?: string }
export interface IntrebareOwner {
  id: number; de: string; tip: IntrebareOwnerTip; intrebare: string;
  detalii?: string; optiuni: IntrebareOwnerOptiune[]; permiteCustom: boolean;
  stare: "asteapta" | "raspunsta" | "anulata";
  raspuns?: { selectate?: string[]; custom?: string } | null;
  at: string; raspunsLa?: string;
}

export interface Approval {
  id: number; by: string; actionKind: string; scope: string;
  reason: string; status: string; at: string;
}

export interface BrainstormItem {
  id: number; author: string; type: string; text: string;
  family?: string; sealed: boolean; target?: number; parents?: number[];
  convictionEvidence?: string; at?: string;
}

export interface Prediction {
  id: number; author: string; text: string; probability: number; due: string; outcome?: boolean;
}

export interface Brainstorm {
  id: number; title: string; problem: string; constraints: string; criteria: string;
  /** prag «mic» | «mare»: peste prag runda oarbă e sigilată */
  phase: string; threshold?: string; anonymous?: boolean;
  /** «minimal» | «complet» (lipsă = complet) */
  level?: string;
  counter?: Record<string, number>;
  /** Lot 10: cine a depus și cine lipsește (la anonim, până după atac, doar numerele). */
  depuneri?: { depus: string[] | null; lipsesc: string[] | null; depuse: number; asteptate: number };
  /** Lot 10: următorul pas recomandat; actiune „faza” avansează, „decide” deschide decizia. */
  pasUrmator?: { actiune: "faza" | "decide"; faza: string; eticheta: string } | null;
  /** Lot 10: dezvăluire automată când au depus toți (implicit oprit). */
  auto?: boolean;
  items: BrainstormItem[]; predictions: Prediction[];
  /** discuția și cererile pe faze, separate de chat */
  fir?: { n: number; from: string; to: string; text: string; at: string }[];
  calibration: { author: string; brier: number; scored: number; avgProb?: number; realFreq?: number }[];
  decision?: string;
}

export interface BrainstormSummary { id: number; title: string; phase: string; at?: string }
export interface Launcher { binary: string; installed: boolean; path?: string; preset?: string }
export interface LocalSkill { id: string; name: string; description: string; path: string }
export interface RoutingRule {
  taskType: string; preset: string; model?: string; role?: string;
  trust?: string; permissionMode?: PermissionMode; budget?: string;
}
export interface DoctorCheck { name: string; ok: boolean | null; detail: string }

export interface SettingsData {
  playbooks: Record<string, { label: string; desc?: string }>;
  rolePresets: Record<string, string>;
  skills: { id: string; name: string; description: string; path: string; lines: number; content: string }[];
  integrations: { label: string; configured: boolean; path: string; desc: string }[];
  extensionPath: string;
}

export interface SessionProgress {
  implementare: {
    gata: number; total: number; procent: number;
    ramase: string[]; blocate: string[]; completa: boolean;
  };
  verificare: {
    confirmate: number; total: number;
    de_verificat: string[]; completa: boolean;
  };
}

export interface Snapshot {
  sessions: SessionInfo[]; session: SessionInfo;
  apps: AppInfo[]; agents: AgentInstance[]; participants: Participant[];
  messages: Message[]; events: BoardEvent[];
  tasks: Task[]; reviews: Review[]; reservations: Reservation[];
  docs: DocInfo[]; plans: PlanInfo[]; memory: MemoryItem[];
  runs: RunInfo[]; activeRuns: ActiveRun[]; subagents: Subagent[];
  dod: Dod | null; progres?: SessionProgress | null; rules: string; rulesLoaded?: boolean; warnings?: string[];
  settings: SettingsData | null;
  permissions: PermissionRequest[]; elicitations: Elicitation[]; approvals: Approval[];
  /** Întrebări interactive de la agenți către owner (apar exclusiv în «Acum → Cere atenția ta», nu în chat). */
  intrebariOwner?: IntrebareOwner[];
  brainstorm: Brainstorm | null; brainstorms: BrainstormSummary[];
  /** întrebări/blocaje fără răspuns mai vechi decât fereastra de mesaje (Lot 4). */
  atentieVechi?: AtentieVechi[];
  /** Lot 10: numele afișat al owner-ului (gol = „owner”). */
  ownerNume?: string;
  /** Lot 11: handle-ul secretarului (răspunde primul la întrebări simple, notează decizii). */
  secretar?: string;
  /** Consilierul sesiunii: agentul căruia i se cere sfat. */
  consilier?: string;
  /** P5: timestamp-ul ultimului ping de la extensia Chrome Consilier Web. */
  consultantUltimContact?: string;
  doctor: DoctorCheck[]; launchers: Launcher[]; localSkills: LocalSkill[];
  routingRules: RoutingRule[];
  freeze: string | null; runningNow: string | null;
  roles: { id: string; group: string; description: string }[];
  modes: string[]; inviteTypes: string[]; trustLevels: string[];
  counts: { c: number; b: number; r: number };
  source: "real" | "mock"; coreVersion?: string;
}

/** Legea permisiunilor (decizie owner, 18 dec 2026): doar două stări.
 *  «deplin» = lege — acces absolut, fără nicio întrebare; altfel owner-ul decide totul. */
export type PermissionMode = "intreaba" | "deplin";
export const PERMISSION_MODES: { id: PermissionMode; label: string; hint: string }[] = [
  { id: "intreaba", label: "Întreabă", hint: "owner-ul aprobă fiecare operație, în chat" },
  { id: "deplin", label: "Acces deplin", hint: "lege: nicio aprobare, fără excepții" },
];

export interface AgentSessionInfo {
  acpSessionId: string; title: string; source: string; active: boolean; updatedAt?: string;
}

export interface InviteRequest {
  /** Legea permisiunilor (18 dec): „deplin” = lege (îl acordă doar owner-ul),
   *  „intreaba” = owner-ul decide fiecare operație în chat. */
  permissionMode?: PermissionMode;
  /** Lot 6 — când se trezește agentul: „mereu” (implicit, la orice mesaj) sau
   *  „chemat” (doar la @mențiune, mesaj direct, răspuns la mesajul lui, blocaj). */
  trezire?: Trezire;
  /** Lot 11: marchează agentul invitat ca secretar al sesiunii (unul singur). */
  secretar?: boolean;
  /** Mod dispecer: trece ceilalți agenți ACP pe «chemat» la desemnarea secretarului. */
  treceCeilaltiChemat?: boolean;
  /** Preset de rol (secretar | implementator | reviewer | cercetator). */
  rolPreset?: RolPresetKey;
  preset: Preset; model: string; handle: string;
  role: string; cwd?: string; task: string;
}

export type Trezire = "mereu" | "chemat" | "dirijat";

export interface FolderEntry { name: string; path: string; isGit: boolean }
export interface FolderListing { path: string; parent: string; dirs: FolderEntry[] }

/** Zona «Modificări»: starea git a proiectului sesiunii. */
export interface GitFisier {
  cale: string; stare: "modificat" | "nou" | "sters" | "redenumit" | "conflict"; cod: string;
  vechi?: string | null; indexat: boolean; rezervatDe?: string | null; suspect: boolean;
  adaugate?: number | null; sterse?: number | null;
  /** ultimul agent ACP care a editat fișierul (din jurnalul uneltelor) */
  scrisDe?: string | null; scrisLa?: string | null;
}
export interface GitStare {
  git: boolean; folder: string; ramura?: string; upstream?: string; deTrimis?: string[]; inUrma?: number;
  fisiere?: GitFisier[]; ultimele?: string[]; punct?: string | null;
}
/** Mic și ieftin, pentru bara de jos. */
export interface GitRezumat {
  git: boolean; ramura?: string; upstream?: boolean; deTrimis?: number; inUrma?: number; modificate?: number;
}
export interface GitRamura { nume: string; data: string; subiect: string; curenta: boolean }
export interface GitCommit { sha: string; subiect: string; autor: string; data: string; agent: string | null; plecat: boolean | null }
export interface GitPunct { nume: string; data: string; titlu: string }
export interface GitAvertisment { cale: string; motiv: string }
export type GitRaspunsMesaj =
  | { stare: "asteapta" | "tacut" } | { stare: "gata"; mesaj: string } | { stare: "eroare"; detalii: string };

/** Imagine sau fișier text trimis odată cu un mesaj; `data` e base64. */
export interface Atasament { name: string; mime: string; data: string }
export interface EchipaSalvata {
  agenti: { handle: string; preset: string; model: string; rol: string }[];
  secretar: string;
  consilier: string;
  /** Numele proiectului din care vine echipa, când cel curent nu are una a lui. */
  alt_proiect?: string;
  /** Agenții sesiunii care nu rulează; «Reia echipa» îi repornește. */
  de_reluat?: string[];
}
export interface AtasamentCitit extends Atasament { id: number; kind: "imagine" | "fisier"; size: number }

/** Asistentul din dezbatere (harta ideilor după sens, proiect de decizie). */
export type RaspunsAsistentBs =
  | { stare: "asteapta" | "tacut" } | { stare: "eroare"; detalii: string }
  | { stare: "gata"; necunoscute: number[]; text?: string; decizie?: string; motiv?: string; alegeri?: string; intrebari?: string; minoritate?: string };

/** Contractul unic folosit de componente. Două implementări: HTTP real și mock. */
export interface CanalApi {
  getSnapshot(sessionId?: string, opts?: { light?: boolean }): Promise<Snapshot>;
  subscribe(sessionId: string, onChange: () => void, onStatus?: (live: boolean) => void): () => void;
  createSession(name: string, goal: string, projectDir: string, playbook?: string): Promise<string>;
  /** `forteaza`: oprește și agenții cu muncă în curs (altfel nucleul refuză). */
  deleteSession(sessionId: string, forteaza?: boolean): Promise<void>;
  sessionSignals(): Promise<Record<string, SessionSignals>>;
  /** arhivează o sesiune închisă (undo = o scoate din arhivă, fără s-o redeschidă) */
  archiveSession(sessionId: string, undo?: boolean): Promise<void>;
  updateSession(sessionId: string, patch: { goal?: string; phase?: string; projectDir?: string; closed?: boolean; playbook?: string; forteaza?: boolean }): Promise<void>;
  saveRules(sessionId: string, text: string): Promise<void>;
  postMessage(sessionId: string, text: string, type: string, to: string, replyTo?: number, from?: string, idempotencyKey?: string, privat?: boolean, atasamente?: Atasament[], doar?: string[]): Promise<void>;
  /** T2 (#189, #51): previzualizare cui i se livrează mesajul (POST, textul în corp). */
  previewDelivery(sessionId: string, catre: string, text: string, tip?: string, de?: string,
    raspunsLa?: number, doar?: string[]): Promise<DeliveryPreviewItem[]>;
  /** T3 (#192, #51): rezumat «De când ai plecat» (GET /api/v1/sesiuni/{sid}/absenta?de_la=…). */
  getAbsenceSummary(sessionId: string, sinceIso: string): Promise<AbsenceSummary | null>;
  /** T4 (#191, #51): întrebare oarbă într-un singur pas. */
  createBlindQuestion(sessionId: string, text: string, termenMin?: number): Promise<{ id: number }>;
  getBlindQuestion(sessionId: string, id: number): Promise<BlindQuestionDetail | null>;
  /** C5 (#204, #51): bilanțul uneltelor și contextului sesiunii. */
  getBilant(sessionId: string): Promise<BilantReport | null>;
  atasament(sessionId: string, id: number): Promise<AtasamentCitit>;
  /** Imagine din proiectul sesiunii, pentru `![alt](cale)` din mesaje și documente. */
  imagineProiect(sessionId: string, cale: string): Promise<AtasamentCitit>;
  ack(sessionId: string, messageN: number, note?: string, from?: string): Promise<void>;
  promoteMemory(sessionId: string, messageN: number): Promise<void>;
  nudge(sessionId: string, handle: string): Promise<void>;
  setParticipantStatus(sessionId: string, handle: string, status: string): Promise<void>;
  removeParticipant(sessionId: string, handle: string): Promise<{ released: number; openTasks: string[] }>;
  inviteAgent(sessionId: string, req: InviteRequest): Promise<void>;
  connectApp(preset: Preset): Promise<void>;
  authenticateApp(preset: Preset, method: string): Promise<void>;
  authenticateAgent(sessionId: string, handle: string, methodId: string): Promise<void>;
  promptAgent(sessionId: string, handle: string, text: string): Promise<void>;
  /** Oprește turul în curs (dacă există), apoi trimite corecția ca prompt direct. Întoarce dacă a oprit un tur. */
  correctAgent(sessionId: string, handle: string, text: string): Promise<boolean>;
  agentsLive(sessionId: string): Promise<Record<string, AgentLive>>;
  slashAgent(sessionId: string, handle: string, name: string, args?: string): Promise<void>;
  /** Cere agentului ollama local un rezumat al ultimelor `ultimele` mesaje; îl postează în chat. Întoarce numărul mesajului postat. */
  summarizeSession(sessionId: string, handle: string, ultimele?: number): Promise<{ n: number }>;
  gitStare(sessionId: string, punct?: string | null): Promise<GitStare>;
  gitRezumat(sessionId: string): Promise<GitRezumat>;
  gitRamuri(sessionId: string): Promise<GitRamura[]>;
  gitRamura(sessionId: string, nume: string, creeaza?: boolean): Promise<void>;
  gitIstoric(sessionId: string, n?: number): Promise<GitCommit[]>;
  gitPuncte(sessionId: string): Promise<GitPunct[]>;
  gitMarcheaza(sessionId: string, titlu?: string): Promise<GitPunct>;
  gitStergePunct(sessionId: string, nume: string): Promise<void>;
  gitRevino(sessionId: string, cale: string, punct: string): Promise<void>;
  gitAduce(sessionId: string): Promise<GitRezumat>;
  /** Conectează singură clienții (hook-uri, MCP, skiluri, comanda canal); idempotent. */
  conecteaza(): Promise<{ ok: boolean; pasi: { pas: string; ok: boolean; detaliu?: string; eroare?: string }[] }>;
  gitDiff(sessionId: string, cale: string, punct?: string | null): Promise<{ diff: string; taiat: boolean }>;
  gitCommit(sessionId: string, fisiere: string[], mesaj: string, ignora?: boolean, agent?: string):
    Promise<{ ok: boolean; commit?: string; avertismente?: GitAvertisment[] }>;
  gitTrimite(sessionId: string): Promise<string>;
  gitAnuleaza(sessionId: string, cale: string): Promise<void>;
  gitCereMesaj(sessionId: string, agent: string, fisiere: string[]): Promise<number>;
  gitRaspunsMesaj(sessionId: string, agent: string, n: number): Promise<GitRaspunsMesaj>;
  cancelAgent(sessionId: string, handle: string): Promise<void>;
  /** Cere oprirea și așteaptă să moară procesul; aruncă eroare dacă încă rulează după câteva secunde. */
  stopAgent(sessionId: string, handle: string): Promise<void>;
  /** Șterge agentul de peste tot (oprit pe PID, rândul tehnic și datele ACP, scos din sesiune); istoricul sesiunii rămâne. */
  deleteAgent(sessionId: string, handle: string, force?: boolean): Promise<{ removed: string; released: number; openTasks: string[] }>;
  setAgentConfig(sessionId: string, handle: string, optionId: string, value: string | boolean): Promise<void>;
  setAgentAcpMode(sessionId: string, handle: string, modeId: string): Promise<void>;
  agentDetail(sessionId: string, handle: string): Promise<Partial<AgentInstance>>;
  agentTerminals(sessionId: string, handle: string): Promise<AgentTerminal[]>;
  decidePermission(sessionId: string, id: number, optionId: string): Promise<void>;
  answerElicitation(sessionId: string, id: number, values: Record<string, unknown>, action: "accept" | "decline" | "cancel"): Promise<void>;
  answerOwnerQuestion(sessionId: string, id: number, payload: { selectate?: string[]; custom?: string; actiune?: "raspunde" | "anuleaza" }): Promise<void>;
  decideApproval(sessionId: string, id: number, approve: boolean): Promise<void>;
  addTask(sessionId: string, id: string, title: string, lane: string, text: string, dependsOn?: string[], risc?: TaskRisk): Promise<void>;
  setTaskState(sessionId: string, taskId: string, state: string, text?: string): Promise<void>;
  addReview(sessionId: string, about: string, verdict: string, text: string, task?: string): Promise<void>;
  /** Predă o sarcină altui participant; pe tablou rămâne fișa de predare (pași, rezervări, ultima rulare). */
  handoverTask(sessionId: string, taskId: string, to: string, note?: string): Promise<void>;
  releaseReservation(sessionId: string, path: string): Promise<void>;
  releaseReservations(sessionId: string, handle: string): Promise<void>;
  readDoc(sessionId: string, name: string): Promise<string>;
  saveDoc(sessionId: string, name: string, text: string, announce?: boolean, from?: string): Promise<string>;
  /** R6 (#203): șterge documentul activ + comentariile; pentru plan în revizie cere confirmPlan=true. */
  deleteDoc(sessionId: string, name: string, confirmPlan?: boolean): Promise<{ deleted: string; abandonedPlans?: number }>;
  planDetail(sessionId: string, doc: string, version?: number): Promise<PlanDetail>;
  submitPlan(sessionId: string, doc: string): Promise<void>;
  planComment(sessionId: string, doc: string, version: number, anchor: string, title: string, text: string, quote?: string, from?: string): Promise<void>;
  resolvePlanComment(sessionId: string, commentId: number, note?: string, reopen?: boolean): Promise<void>;
  planAction(sessionId: string, doc: string, action: "request_changes" | "proceed", note: string,
    opts?: { version?: number; createTasks?: boolean; nextPhase?: string }): Promise<void>;
  /** Comentarii pe documente obișnuite (Lot 3): se salvează local, „Cere review" le trimite pe toate într-un singur mesaj. */
  docComments(sessionId: string, doc: string): Promise<DocComment[]>;
  addDocComment(sessionId: string, doc: string,
    c: { anchor?: string; title?: string; quote?: string; text: string }, from?: string): Promise<DocComment>;
  deleteDocComment(sessionId: string, doc: string, commentId: number, from?: string): Promise<void>;
  /** n = numărul mesajului din chat, trimise = câte comentarii au plecat. */
  requestDocReview(sessionId: string, doc: string, from?: string, nota?: string): Promise<{ n: number; trimise: number }>;
  /** Lot 6: schimbă când se trezește agentul (owner-only, efectiv de la următorul mesaj). */
  setAgentTrezire(sessionId: string, handle: string, trezire: Trezire): Promise<void>;
  /** Lot 8: logul unei rulări (ultimele ~200 rânduri, mascate de secrete) + ștergere. */
  getRunLog(sessionId: string, pk: number): Promise<string>;
  deleteRunLog(sessionId: string, pk: number): Promise<number>;
  /** Lot 9: arhiva sesiunilor șterse (opțional filtrată pe proiect) + detaliu cu rezumat. */
  arhiva(proiect?: string): Promise<ArhivaEntry[]>;
  arhivaDetaliu(id: string): Promise<ArhivaDetaliu>;
  arhivaDocument(id: string, nume: string): Promise<{ name: string; text: string }>;
  arhivaSterge(id: string): Promise<void>;
  /** Lot 10: numele afișat al owner-ului (global, doar de afișare; trimiterea rămâne de:"owner"). */
  getOwnerNume(): Promise<string>;
  setOwnerNume(nume: string): Promise<string>;
  /** Lot 11: alege/scoate secretarul sesiunii (owner-only; handle gol scoate). */
  setSecretar(sessionId: string, handle: string, treceCeilaltiChemat?: boolean): Promise<void>;
  /** Alege/scoate consilierul (handle gol scoate). */
  setConsilier(sessionId: string, handle: string): Promise<void>;
  /** Cere sfat despre munca unui agent; `consilier` îl alege și îl ține minte. */
  cereSfat(sessionId: string, despre: string, intrebare: string, consilier: string): Promise<void>;
  echipaSalvata(sessionId: string): Promise<EchipaSalvata>;
  salveazaEchipa(sessionId: string): Promise<EchipaSalvata>;
  pornesteEchipa(sessionId: string): Promise<{ pornite: string[]; sarite: string[]; esuate: { handle: string; motiv: string }[] }>;
  /** Repornește agenții opriți, cu conversația lor; secretarul primul. */
  reiaEchipa(sessionId: string): Promise<{ pornite: string[]; esuate: { handle: string; motiv: string }[] }>;
  /** Lot 12: marchează sarcina importantă (facut abia după verificarea altui agent). */
  setTaskImportant(sessionId: string, task: string, activ: boolean): Promise<void>;
  /** Risc pe sarcină (mic | mediu | mare); mediu/mare activează verificarea. */
  setTaskRisk(sessionId: string, task: string, risc: TaskRisk): Promise<void>;
  /** Harta proiectului (PROJECT_MAP.md) per sesiune/proiect. */
  getProjectMap(sessionId: string): Promise<ProjectMapData>;
  saveProjectMap(sessionId: string, content: string, scrieFisier?: boolean): Promise<ProjectMapData>;
  generateProjectMap(sessionId: string, scrieFisier?: boolean): Promise<ProjectMapData>;
  /** Lot 12: repornește un agent oprit/căzut și îi redă contextul canalului. */
  restartAgentContinue(sessionId: string, handle: string): Promise<void>;
  /** R8 (#120): editează alegerile persistente ale unui agent ACP oprit, aplicate la «Repornește». */
  editAgent(sessionId: string, handle: string, patch: EditAgentPatch): Promise<void>;
  /** Lot 10: invitația scurtă implicit; completa=true pune toate comenzile și regulile. */
  invitationText(sessionId: string, handle: string, role: string, withState?: boolean,
    takeFrom?: string, completa?: boolean): Promise<string>;
  proiecte(): Promise<Proiect[]>;
  proiectAdauga(dir: string, nume?: string): Promise<{ dir: string; nume: string }>;
  proiectSterge(dir: string): Promise<void>;
  /** Lot 4: căutare în tot istoricul (fără diacritice), firul unui mesaj, pagina mai veche. */
  searchMessages(sessionId: string, opts: { q?: string; autor?: string; tip?: string;
    limita?: number; inainte_de?: number }): Promise<{ total: number; rezultate: SearchHit[] }>;
  threadMessages(sessionId: string, n: number): Promise<Message[]>;
  messagesBefore(sessionId: string, before: number, limita?: number): Promise<Message[]>;
  addMemory(sessionId: string, kind: string, title: string, text: string): Promise<void>;
  deleteMemory(sessionId: string, id: number): Promise<void>;
  /** C4 (#205): arhivare în lot (reversibilă), dezarhivare și verificare ancore la cererea owner-ului. */
  archiveMemory(sessionId: string, ids: number[]): Promise<{ arhivate: number }>;
  unarchiveMemory(sessionId: string, ids: number[]): Promise<{ dezarhivate: number }>;
  verifyMemoryAnchors(sessionId: string): Promise<{ verificate: number; de_reverificat: number[] }>;
  /** L2/L4: reia livrarea eșuată a unui mesaj (sau a cozii eșuate) pentru un agent. */
  retryDelivery(sessionId: string, handle: string, messageN?: number): Promise<{ reluate: number }>;
  /** V5: contractul de verificare și trimiterea sarcinii la alt model. */
  getTaskVerification(sessionId: string, taskId: string): Promise<TaskVerificare | null>;
  sendTaskVerification(sessionId: string, taskId: string, reviewerHandle: string): Promise<{ verificator: string }>;
  brainstormCreate(sessionId: string, title: string, problem: string, constraints: string, criteria: string,
    opts?: { level?: "minimal" | "complet"; threshold?: "mic" | "mare"; anonymous?: boolean }): Promise<void>;
  brainstormAdvance(sessionId: string, brainstormId: number, phase: string): Promise<void>;
  /** `target`: ținta (contraargument, steelman) sau ideea câștigătoare (sinteză); `parents`: părinții unui hibrid */
  brainstormAddItem(sessionId: string, brainstormId: number, type: string, text: string, target?: number, evidence?: string, parents?: number[]): Promise<void>;
  /** `faraContraargument`: owner-ul declară că nimeni n-a găsit unul (doar la nivel complet) */
  brainstormDecide(sessionId: string, brainstormId: number, decision: string, reason?: string, faraContraargument?: boolean): Promise<void>;
  brainstormAsistentCere(sessionId: string, brainstormId: number, agent: string, ce: "harta" | "decizie"): Promise<number>;
  brainstormAsistentRaspuns(sessionId: string, brainstormId: number, agent: string, n: number, ce: "harta" | "decizie"): Promise<RaspunsAsistentBs>;
  /** Lot 10: dezvăluire automată la depunerea tuturor (implicit oprit). */
  brainstormAuto(sessionId: string, brainstormId: number, auto: boolean): Promise<void>;
  /** închide un brainstorming fără decizie (duplicat, început greșit) */
  brainstormAbandon(sessionId: string, brainstormId: number, reason?: string): Promise<void>;
  /** scrie în firul brainstormingului (al owner-ului: îi trezește pe toți participanții) */
  brainstormPost(sessionId: string, brainstormId: number, text: string): Promise<void>;
  /** cere din nou contribuția celor care lipsesc în faza curentă */
  brainstormRecall(sessionId: string, brainstormId: number): Promise<void>;
  /** mută contribuțiile lui `from` în `into` și închide `from` */
  brainstormMerge(sessionId: string, from: number, into: number): Promise<void>;
  setFreeze(reason: string | null): Promise<void>;
  invitationText(sessionId: string, handle: string, role: string, withState?: boolean, takeFrom?: string): Promise<string>;
  listAgentSessions(sessionId: string, handle: string): Promise<AgentSessionInfo[]>;
  agentSessionAction(sessionId: string, handle: string, action: string, acpSessionId?: string): Promise<void>;
  transferAgent(sessionId: string, fromHandle: string, toHandle: string, preset?: string, task?: string): Promise<void>;
  browseFolders(path: string): Promise<FolderListing>;
  saveSkill(sessionId: string, skillId: string, text: string): Promise<void>;
  stopPortal(forteaza?: boolean): Promise<void>;
  /** Acces la distanță prin Tailscale + portalul la boot (Setări). */
  getAccesDistanta(): Promise<StareAccesDistanta>;
  setAccesDistanta(activ: boolean): Promise<StareAccesDistanta>;
  setPortalPermanent(pornit: boolean): Promise<StareAccesDistanta>;
  setTerminalDistanta(permis: boolean): Promise<StareAccesDistanta>;
  getMemorie(): Promise<MemorieStare>;
  setLimitaMemorie(mb: number): Promise<MemorieStare>;
  listTerminals(sessionId: string): Promise<ListaTerminale>;
  openTerminal(sessionId: string, client?: string): Promise<TerminalInfo>;
  /** Așteaptă ieșire nouă după poziția `deLa` (`date` e base64). */
  readTerminal(sessionId: string, id: string, deLa: number): Promise<{ date: string; panaLa: number; cod: number | null; pierdut?: boolean }>;
  writeTerminal(sessionId: string, id: string, date: string): Promise<void>;
  resizeTerminal(sessionId: string, id: string, cols: number, rows: number): Promise<void>;
  closeTerminal(sessionId: string, id: string): Promise<void>;
}

/** Fazele sesiunii — aceleași ca în nucleu (core.update_session). */
export const SESSION_PHASES = ["planificare", "analiza", "implementare", "verificare"] as const;

export const PHASES_BRAINSTORM = ["incadrare", "generare", "cartografiere", "atac", "polenizare", "sinteza", "decizie", "inchis"] as const;

export function budgetFraction(a: AgentInstance): number | null {
  // Doar procentul calculat de nucleu. Fără el NU inventăm unul din
  // contextUsed/budgetTokens: ocuparea curentă a contextului nu e consum
  // cumulat, iar un procent derivat aici ar minți la fel ca eticheta veche.
  return a.budgetPercent != null ? a.budgetPercent / 100 : null;
}

export function budgetLevel(a: AgentInstance): "ok" | "atentie" | "depasit" | "fara-buget" {
  const f = budgetFraction(a);
  if (f === null) return "fara-buget";
  if (f >= 1) return "depasit";
  if (f >= 0.8) return "atentie";
  return "ok";
}
