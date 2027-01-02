// Adaptorul real, aliniat la contractul din docs/api-local.md:
// API v1 pe CORE_BASE (./port.ts) — instantaneu complet la
// GET /api/v1/sesiuni/{s}/stare (același obiect pe care îl consumă web-ul din
// /api/state, cu câmpurile ACP adiționale), evenimente SSE la /api/v1/evenimente,
// presetări/modele la /api/v1/acp/presetari, enum-uri la /api/v1/capabilitati,
// setări la /api/v1/setari, reguli la /api/v1/sesiuni/{s}/reguli,
// răsfoire foldere la /api/v1/rasfoieste și salvarea skill-urilor la /api/v1/skill.
// Componentele văd doar tipurile din types.ts; maparea RO→tipuri e aici.
import type {
  AbsenceSummary, AgentLive, ListaTerminale, MemorieStare, TerminalInfo, AgentInstance, AgentStatus, AppInfo, BilantReport, BilantToolRow, BlindQuestionDetail, CanalApi, ConfigOption, DocComment, EditAgentPatch, Elicitation,
  ArhivaEntry, ArhivaDetaliu,
  ElicitationField, AgentTerminal, Atasament, EchipaSalvata, AtasamentCitit, DeliveryPreviewItem, GitCommit, GitFisier, GitPunct, GitRamura, GitRaspunsMesaj, GitRezumat, GitStare, InviteRequest, RaspunsAsistentBs, Message, MessageDelivery, PlanComment, PlanDetail, SearchHit, Snapshot, StampilaVerificare, StareAccesDistanta, SessionSignals, TaskVerificare,
} from "./types";

import { CORE_BASE } from "./port";
import { countChangedLines } from "../lib/diffcount";

const BASE = CORE_BASE;
type Json = Record<string, unknown>;
const mapTerminal = (t: Json): AgentTerminal => ({
  id: str(t.terminal_id), command: str(t.comanda), cwd: str(t.cwd), pid: typeof t.pid === "number" ? t.pid : undefined,
  status: str(t.status), exitCode: typeof t.exit_code === "number" ? t.exit_code : null,
  signal: t.semnal ? str(t.semnal) : null, at: str(t.ts), updatedAt: str(t.actualizat), output: str(t.iesire),
});
const arr = (v: unknown): Json[] => (Array.isArray(v) ? (v as Json[]) : []);
const str = (v: unknown, d = ""): string => (typeof v === "string" ? v : v == null ? d : String(v));
const num = (v: unknown, d = 0): number => (typeof v === "number" ? v : d);
const enc = encodeURIComponent;

/** Eroare de rețea (nucleul nu răspunde / cerere agățată): mesaj clar în română, nu «Load failed». */
export class NucleuIndisponibil extends Error {
  constructor(detaliu = "") {
    super("Nucleul local nu răspunde" + (detaliu ? ` (${detaliu})` : "") + ".");
    this.name = "NucleuIndisponibil";
  }
}
export const CERERE_TIMEOUT_MS = 15000;
function semnalTimeout(ms: number): AbortSignal | undefined {
  const AS = AbortSignal as unknown as { timeout?: (ms: number) => AbortSignal };
  if (typeof AS.timeout === "function") return AS.timeout(ms);
  if (typeof AbortController === "undefined") return undefined;
  const c = new AbortController();
  setTimeout(() => c.abort(), ms);
  return c.signal;
}
/** Cât așteptăm: nucleul are voie la git push (120 s), oprire de agenți, conectare sau sondare de modele;
    un termen mai scurt aici raporta eșec pentru o operație care reușea. */
export function termenPentru(path: string, metoda = "GET"): number {
  if (/\/(dovada|verificare)/.test(path) && metoda !== "GET") return 1_830_000;
  const ruta = path.replace(/\/sesiuni\/[^/?]+/, ""); // un id de sesiune cu «git» în nume nu schimbă termenul
  if (/\/(git|opreste|sondeaza|conect\w*|instal\w*|doctor|presetari)(\/|\?|$)/.test(ruta)) return 150_000;
  return metoda === "GET" ? CERERE_TIMEOUT_MS : 60_000;
}
/** fetch cu timeout și erori de rețea traduse. Fluxul SSE nu trece pe aici. */
async function cere(path: string, init: RequestInit = {}, timeoutMs = termenPentru(path, init.method || "GET")): Promise<Json> {
  let r: Response;
  try {
    r = await fetch(BASE + path, { ...init, signal: semnalTimeout(timeoutMs) });
  } catch (e) {
    const nume = (e as { name?: string })?.name;
    if (nume === "TimeoutError" || nume === "AbortError") throw new NucleuIndisponibil("cerere expirată");
    if (e instanceof TypeError) throw new NucleuIndisponibil();
    throw e;
  }
  let necitit = false;
  const data = (await r.json().catch(() => { necitit = true; return {}; })) as Json;
  if (r.ok && necitit) throw new NucleuIndisponibil("răspuns incomplet");
  if (!r.ok) {
    const err = new Error(str(data.error, `${path} → ${r.status}`)) as Error & { cod?: string };
    if (typeof data.cod === "string") err.cod = data.cod;
    throw err;
  }
  return data;
}
async function getJson(path: string): Promise<unknown> {
  return cere(path, { cache: "no-store" });
}
async function getJsonOrNull(path: string): Promise<unknown | null> {
  try { return await getJson(path); } catch { return null; }
}
async function postJson(path: string, body: Json, timeoutMs = termenPentru(path, "POST")): Promise<unknown> {
  return cere(path, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  }, timeoutMs);
}
/** Rezumatul cere modelului local un răspuns întreg: ruta e blocantă (până la ~240 s pe server). */
export const REZUMAT_TIMEOUT_MS = 270000;

/** Opțiune de config ACP: select (opțiuni plate sau grupate {group,name,options[]})
 *  sau boolean (currentValue true/false — pleacă înapoi ca boolean, nu "true"). */
const mapTerminalUi = (t: Json): TerminalInfo => ({
  id: str(t.id), titlu: str(t.titlu), cwd: str(t.cwd), pornit: str(t.pornit),
  cod: typeof t.cod === "number" ? t.cod : null, memorieMb: num(t.memorie_mb),
});
const mapMemorie = (d: Json): MemorieStare => ({
  ramMb: num(d.ram_mb), limitaAgentMb: num(d.limita_agent_mb), implicitMb: num(d.implicit_mb), limitaTotalaMb: num(d.limita_totala_mb),
  cutiiSistem: !!d.cutii_sistem, detalii: str(d.detalii),
});

export function mapConfig(c: Json): ConfigOption {
  const type = str(c.type) === "boolean" ? "boolean" as const : "select" as const;
  const options: ConfigOption["options"] = [];
  for (const o of arr(c.options)) {
    if (Array.isArray(o.options)) { // grup de opțiuni
      const group = str(o.name ?? o.group ?? o.groupId);
      for (const sub of arr(o.options)) {
        if (sub.value == null) continue;
        options.push({ value: str(sub.value), label: str(sub.name ?? sub.label ?? sub.value), group });
      }
    } else if (o.value != null) {
      options.push({ value: str(o.value), label: str(o.name ?? o.label ?? o.value) });
    }
  }
  const raw = c.currentValue ?? c.value;
  return {
    id: str(c.id ?? c.configId), label: str(c.name ?? c.label ?? c.id ?? c.configId),
    type, value: type === "boolean" ? raw === true : str(raw), options,
  };
}

/** Elicitation ACP: mod form (requestedSchema plat) sau url (consimțământ de deschidere). */
export function mapElicitation(e: Json): Elicitation {
  const schema = (e.schema ?? {}) as Json;
  const props = (schema.properties ?? {}) as Json;
  const required = Array.isArray(schema.required) ? schema.required.map((x) => str(x)) : [];
  const mode = str(e.mod ?? e.mode) === "url" ? "url" as const : "form" as const;
  const fields: ElicitationField[] = mode === "url" ? [] : Object.entries(props).map(([name, def]) => {
    const d = (def ?? {}) as Json;
    let options: ElicitationField["options"];
    if (Array.isArray(d.enum)) {
      options = d.enum.map((x) => ({
        value: (typeof x === "number" || typeof x === "boolean") ? x : str(x),
        label: str(x),
      }));
    } else if (Array.isArray(d.oneOf) || Array.isArray(d.anyOf)) {
      options = arr(d.oneOf ?? d.anyOf)
        .filter((o) => o.const != null)
        .map((o) => ({
          value: (typeof o.const === "number" || typeof o.const === "boolean")
            ? o.const : str(o.const),
          label: str(o.title ?? o.const),
        }));
    }
    const t = str(d.type);
    return {
      name, label: str(d.title ?? name),
      type: options ? "select" as const
        : t === "boolean" ? "boolean" as const
        : t === "integer" ? "integer" as const
        : t === "number" ? "number" as const : "text" as const,
      options, required: required.includes(name),
      defaultValue: (typeof d.default === "string" || typeof d.default === "number" || typeof d.default === "boolean")
        ? d.default : undefined,
      description: d.description ? str(d.description) : undefined,
    };
  });
  return {
    id: num(e.id), handle: str(e.handle), message: str(e.mesaj ?? e.message),
    mode, url: e.url ? str(e.url) : undefined, fields, at: str(e.ts),
  };
}

/** Valorile brute din formular (string-uri din inputuri) → conținut tipizat conform
 *  schemei: boolean rămâne boolean, number/integer devin numere, golul opțional
 *  se omite. Aruncă eroare clară la obligatoriu lipsă / număr invalid. */
export function elicitationContent(
  fields: ElicitationField[], raw: Record<string, string>,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const f of fields) {
    const v = raw[f.name] ?? (f.defaultValue != null ? String(f.defaultValue) : "");
    if (f.type === "boolean") {
      out[f.name] = v === "true";
    } else if (v === "") {
      if (f.required) throw new Error(`Câmpul „${f.label}” e obligatoriu.`);
    } else if (f.type === "select" && f.options) {
      const opt = f.options.find((o) => String(o.value) === v);
      out[f.name] = opt ? opt.value : v;
    } else if (f.type === "number" || f.type === "integer") {
      const n = Number(v.replace(",", "."));
      if (!Number.isFinite(n)) throw new Error(`Câmpul „${f.label}” trebuie să fie număr.`);
      out[f.name] = f.type === "integer" ? Math.trunc(n) : n;
    } else {
      out[f.name] = v;
    }
  }
  return out;
}

function capList(caps: Json): string[] {
  const out: string[] = [];
  if (caps.loadSession) out.push("session/load");
  const sc = (caps.sessionCapabilities ?? {}) as Json;
  for (const k of Object.keys(sc)) out.push(`session/${k}`);
  const pc = (caps.promptCapabilities ?? {}) as Json;
  if (pc.image) out.push("imagini");
  if (pc.audio) out.push("audio");
  if (pc.embeddedContext) out.push("context încorporat");
  if ((caps.auth as Json)?.logout) out.push("logout");
  return out;
}

function mapPreset(p: Json): AppInfo {
  const sonda = (p.sonda ?? null) as Json | null;
  return {
    preset: str(p.nume, "custom") as AppInfo["preset"],
    name: str(p.nume),
    command: Array.isArray(p.comanda) ? p.comanda.map((x) => str(x)).join(" ") : str(p.comanda),
    description: str(p.descriere),
    installed: Boolean(p.instalat),
    version: sonda?.agent_info ? str((sonda.agent_info as Json).version) : undefined,
    auth: "necunoscut",
    probed: sonda !== null,
    authMethods: arr(sonda?.metode_autentificare).map((m) => str(m.name ?? m.id)),
    capabilities: sonda ? capList((sonda.capabilitati ?? {}) as Json) : [],
    models: arr(sonda?.modele).map((m) => ({
      id: str(m.id), label: str(m.nume ?? m.id), note: m.descriere ? str(m.descriere) : undefined,
      current: Boolean(m.curent),
    })),
    slashCommands: arr(sonda?.comenzi_slash).map((c) => ({
      name: str(c.name), description: str(c.description),
      inputHint: (c.input as Json)?.hint ? str((c.input as Json).hint) : undefined,
    })),
    configOptions: arr(sonda?.optiuni_config).map(mapConfig),
  };
}

const STATUS_MAP: Record<string, AgentStatus> = {
  pornire: "pornire", activ: "liber", autentificare_necesara: "autentificare",
  oprit: "oprit", eroare: "eroare", mort: "mort",
};

function mapVerificare(raw: unknown): TaskVerificare | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const v = raw as Json;
  if (!v.livrabil && !v.dovada_ceruta && !v.dovadaCeruta) return null;
  const st = v.stampila ? str(v.stampila) : "";
  const stampila: StampilaVerificare | null =
    (st === "confirmat" || st === "infirmat" || st === "neverificabil" || st === "expirat") ? st : null;
  return {
    livrabil: str(v.livrabil),
    dovadaCeruta: str(v.dovada_ceruta ?? v.dovadaCeruta),
    preluatDe: v.preluat_de != null ? str(v.preluat_de) : (v.preluatDe != null ? str(v.preluatDe) : null),
    autor: v.autor != null ? str(v.autor) : null,
    autorModel: v.autor_model ? str(v.autor_model) : undefined,
    verificator: v.verificator != null ? str(v.verificator) : null,
    verificatorModel: v.verificator_model ? str(v.verificator_model) : undefined,
    fisiere: Array.isArray(v.fisiere) ? v.fisiere.map((x) => str(x)) : [],
    comanda: str(v.comanda),
    stampila,
    runPk: typeof v.run_pk === "number" ? v.run_pk : undefined,
    commit: v.commit ? str(v.commit) : undefined,
  };
}

function mapLivrari(raw: unknown): MessageDelivery[] | undefined {
  const list = arr(raw);
  if (!list.length) return undefined;
  return list.map((x) => ({
    handle: str(x.handle),
    status: str(x.status, "in_asteptare"),
    motiv: x.motiv ? str(x.motiv) : undefined,
    reiaDupa: x.reia_dupa ? str(x.reia_dupa) : undefined,
    rezultat: x.rezultat ? str(x.rezultat) : undefined,
  }));
}

/** Cererile și răspunsurile unui brainstorming stau în firul lui, nu în chat. */
const inFir = (m: Json) => m.bs_fel === "cerere" || m.bs_fel === "fir";

/** Mesajul în forma nucleului (n/de/catre/tip/raspuns_la/ts) → forma UI. */
function coreMsg(m: Json): Message {
  return {
    n: num(m.n), from: str(m.de), to: str(m.catre, "toți"), type: str(m.tip, "info"),
    text: str(m.text), at: str(m.ts),
    replyTo: typeof m.raspuns_la === "number" ? m.raspuns_la : undefined,
    acks: [], privat: Boolean(m.privat), inFir: inFir(m),
    livrari: mapLivrari(m.livrari),
  };
}

export function mapAgent(a: Json, consum?: Json): AgentInstance {
  const c = (consum?.consum ?? a.consum ?? null) as Json | null;
  const cost = (c?.cost ?? null) as Json | null;
  const moduri = (a.moduri_acp ?? null) as Json | null;
  return {
    handle: str(a.handle), preset: str(a.preset, "custom") as AgentInstance["preset"],
    appName: str((a.agent_info as Json)?.title ?? (a.agent_info as Json)?.name ?? a.preset),
    model: str(arr(a.modele).find((m) => m.curent)?.id ?? ""),
    role: str(a.rol), cwd: a.cwd ? str(a.cwd) : undefined,
    status: STATUS_MAP[str(a.status)] ?? "liber",
    acpSessionId: a.acp_session_id ? str(a.acp_session_id) : undefined,
    task: a.sarcina ? str(a.sarcina) : undefined,
    startedAt: a.ts ? str(a.ts) : undefined,
    configOptions: arr(a.optiuni_config).map(mapConfig),
    slashCommands: arr(a.comenzi_slash).map((x) => ({
      name: str(x.name), description: str(x.description),
      inputHint: (x.input as Json)?.hint ? str((x.input as Json).hint) : undefined,
    })),
    plan: [], toolCalls: [], // detaliile vin din GET …/acp/agenti/{handle} la selectare
    // used/size = ocuparea curentă a contextului (usage_update), nu consum
    // cumulat — vezi comentariul Usage din types.ts
    usage: {
      costUsd: cost && str(cost.currency) === "USD" ? num(cost.amount) : undefined,
      contextUsed: c && typeof c.used === "number" ? c.used : undefined,
      contextSize: c && typeof c.size === "number" ? c.size : undefined,
    },
    budgetPercent: typeof consum?.procent === "number" ? consum.procent : undefined,
    budgetWarning: consum?.avertisment ? str(consum.avertisment) : undefined,
    permissionMode: a.mod_permisiune ? str(a.mod_permisiune) as AgentInstance["permissionMode"] : undefined,
    trezire: a.trezire ? str(a.trezire) as AgentInstance["trezire"] : undefined,
    cota: a.cota ? {
      ferestre: arr((a.cota as Json).ferestre).map((f) => ({
        id: str(f.id), eticheta: str(f.eticheta),
        procent: typeof f.procent === "number" ? f.procent : null,
        reset: str(f.reset),
      })),
      ts: str((a.cota as Json).ts ?? ""),
    } : undefined,
    turDe: a.tur_de ? str(a.tur_de) : undefined,
    unealta: a.unealta ? str(a.unealta) : undefined,
    ultimContact: a.ultim_contact ? str(a.ultim_contact) : undefined,
    memorieMb: num(a.memorie_mb) || undefined,
    capabilities: a.capabilitati ? capList(a.capabilitati as Json) : [],
    authMethods: arr(a.metode_autentificare).map((m) => ({
      id: str(m.id), name: str(m.name ?? m.id), type: m.type ? str(m.type) : undefined,
    })),
    acpModes: arr(moduri?.availableModes).map((m) => ({ id: str(m.id), name: str(m.name ?? m.id) })),
    currentAcpMode: moduri?.currentModeId ? str(moduri.currentModeId) : undefined,
    configDorita: (() => {
      const raw = a.config_dorita ?? a.config_dorita_json;
      let obj: Json | null = null;
      if (raw && typeof raw === "object" && !Array.isArray(raw)) obj = raw as Json;
      else if (typeof raw === "string" && raw.trim().startsWith("{")) {
        try { obj = JSON.parse(raw) as Json; } catch { obj = null; }
      }
      if (!obj) return undefined;
      const cfg = (obj.config && typeof obj.config === "object" && !Array.isArray(obj.config))
        ? obj.config as Record<string, string | boolean> : undefined;
      return {
        model: obj.model ? str(obj.model) : undefined,
        config: cfg,
        modAcp: obj.mod_acp ? str(obj.mod_acp) : undefined,
      };
    })(),
    detalii: a.detalii ? str(a.detalii) : undefined,
  };
}

function mapPlanComment(cm: Json): PlanComment {
  return {
    id: num(cm.id), author: str(cm.author),
    sectionAnchor: str(cm.section_anchor, "sec-general"),
    sectionTitle: str(cm.section_title, "General"),
    text: str(cm.text), quote: cm.quote ? str(cm.quote) : undefined,
    status: str(cm.status), at: str(cm.ts ?? cm.created_at),
    replyText: cm.reply_text ? str(cm.reply_text) : undefined,
    resolvedBy: cm.resolved_by ? str(cm.resolved_by) : undefined,
  };
}

/** Nucleul răspunde, dar baza de date nu are nicio sesiune (prima pornire): nu e eroare de conexiune. */
export class NoSessionsError extends Error {
  constructor() { super("Nu există nicio sesiune."); this.name = "NoSessionsError"; }
}

export class HttpApi implements CanalApi {
  private caps: Json | null = null;
  /** Amprenta ultimului instantaneu încărcat (sesiune + version + counts +
   *  docs_sig din /stare). Evenimentul SSE inițial la conectare anunță
   *  aceeași stare; fără dedupe, prima pornire făcea un refresh complet în
   *  plus (review pct. 20). Evenimentele cu amprentă nouă trec normal. */
  private lastMeta: { sid: string; sig: string } | null = null;
  private static metaSig(sid: string, st: Json): string {
    const counts = (st.counts ?? {}) as Json;
    return JSON.stringify([sid, st.version ?? null, counts.c ?? null,
      counts.b ?? null, counts.r ?? null, st.docs_sig ?? null]);
  }
  /** Părțile lente/statice ale instantaneului (presetări, doctor, lansatoare,
   *  rutare, setări, reguli) — la refresh-ul ușor (SSE) se refolosesc din cache
   *  20s, ca un eveniment să nu coste 11 cereri. Refresh-ul complet le reîncarcă. */
  private slowCache: { at: number; sid: string; data: Record<string, unknown> } | null = null;

  async getSnapshot(sessionId?: string, opts?: { light?: boolean }): Promise<Snapshot> {
    const sessionsRaw = arr(await getJson("/api/v1/sesiuni"));
    const sid = sessionId && sessionsRaw.some((s) => str(s.id) === sessionId)
      ? sessionId
      : str(sessionsRaw.find((s) => !s.closed_at)?.id ?? sessionsRaw[0]?.id);
    if (!sid) {
      // fără sesiuni, un sid gol ar cere /sesiuni//stare, pe care nucleul îl citește ca sesiunea «stare»
      throw new NoSessionsError();
    }
    const S = `/api/v1/sesiuni/${enc(sid)}`;
    const slowFresh = !opts?.light || !this.slowCache || this.slowCache.sid !== sid
      || Date.now() - this.slowCache.at > 20_000;
    const slow = slowFresh ? null : this.slowCache!.data;
    const [stare, presetari, consum, doctor, brainstormList, lansatoare, setari, reguli] =
      await Promise.all([
        // Lot 4: fereastră de istoric — snapshotul aduce ultimele 200 mesaje; mai vechile se
        // încarcă la nevoie prin /mesaje?inainte_de (Chat: buton „↑ Încarcă mai vechi”).
        getJson(`${S}/stare?ultimele=200`) as Promise<Json>,
        slow ? Promise.resolve(slow.presetari) : getJsonOrNull("/api/v1/acp/presetari"),
        getJsonOrNull(`${S}/consum`) as Promise<Json | null>,
        (slow ? Promise.resolve(slow.doctor) : getJsonOrNull(`${S}/doctor?de=owner`)) as Promise<Json | null>,
        getJsonOrNull(`${S}/brainstorming`),
        (slow ? Promise.resolve(slow.lansatoare) : getJsonOrNull(`/api/v1/acp/lansatoare?s=${enc(sid)}`)) as Promise<Json | null>,
        (slow ? Promise.resolve(slow.setari) : getJsonOrNull(`/api/v1/setari?s=${enc(sid)}`)) as Promise<Json | null>,
        (slow ? Promise.resolve(slow.reguli) : getJsonOrNull(`${S}/reguli`)) as Promise<Json | null>,
      ]);
    if (slowFresh) {
      this.slowCache = { at: Date.now(), sid, data: { presetari, doctor, lansatoare, setari, reguli } };
    }
    this.lastMeta = { sid, sig: HttpApi.metaSig(sid, stare) };
    if (!this.caps) this.caps = (await getJsonOrNull("/api/v1/capabilitati")) as Json | null;
    const warnings: string[] = [];
    const parti: [string, unknown][] = [["presetări", presetari], ["consum", consum],
      ["doctor", doctor], ["brainstorming", brainstormList],
      ["lansatoare", lansatoare], ["setări", setari], ["reguli", reguli],
      ["capabilități", this.caps]];
    for (const [nume, v] of parti) if (v == null) warnings.push(nume);
    const caps = this.caps ?? {};
    const st = stare;
    const sess = (st.session ?? {}) as Json;
    const consumByHandle = new Map(arr((st.consum as Json)?.agenti ?? consum?.agenti).map((a) => [str(a.handle), a]));
    const agents = arr(st.acp_agents ?? st.agenti_acp ?? st.agenti).map((a) => mapAgent(a, consumByHandle.get(str(a.handle))));
    const perms = arr(st.permisiuni_in_asteptare ?? st.permisiuni);
    const elics = arr(st.elicitari_in_asteptare ?? st.elicitari);
    for (const a of agents) {
      if (perms.some((p) => str(p.handle) === a.handle)) a.status = "asteapta-permisiune";
      else if (elics.some((e) => str(e.handle) === a.handle)) a.status = "asteapta-raspuns";
    }
    const acksByMsg = new Map<number, { by: string; note?: string }[]>();
    for (const a of arr(st.acks)) {
      const n = num(a.mesaj);
      acksByMsg.set(n, [...(acksByMsg.get(n) ?? []), { by: str(a.de), note: a.nota ? str(a.nota) : undefined }]);
    }
    const bsActive = (st.brainstorming_activ ?? arr(brainstormList).at(-1) ?? null) as Json | null;
    let brainstorm: Snapshot["brainstorm"] = null;
    if (bsActive?.id) {
      const b = bsActive.itemi ? bsActive
        : ((await getJsonOrNull(`${S}/brainstorming/${num(bsActive.id)}?pentru=owner`)) as Json | null) ?? bsActive;
      const perAutor = ((st.calibrare as Json)?.per_autor ?? {}) as Json;
      brainstorm = {
        id: num(b.id), title: str(b.titlu), problem: str(b.problema),
        constraints: str(b.constrangeri), criteria: str(b.criterii), phase: str(b.faza),
        threshold: b.prag ? str(b.prag) : undefined,
        level: b.nivel ? str(b.nivel) : undefined,
        anonymous: Boolean(b.anonim),
        depuneri: b.depuneri ? {
          depus: Array.isArray((b.depuneri as Json).depus) ? arr((b.depuneri as Json).depus).map((x) => str(x)) : null,
          lipsesc: Array.isArray((b.depuneri as Json).lipsesc) ? arr((b.depuneri as Json).lipsesc).map((x) => str(x)) : null,
          depuse: num((b.depuneri as Json).depuse), asteptate: num((b.depuneri as Json).asteptate),
        } : undefined,
        pasUrmator: b.pas_urmator ? {
          actiune: str((b.pas_urmator as Json).actiune) as "faza" | "decide",
          faza: str((b.pas_urmator as Json).faza), eticheta: str((b.pas_urmator as Json).eticheta),
        } : null,
        auto: Boolean(b.auto),
        fir: arr(b.fir).map((m) => ({ n: num(m.n), from: str(m.de), to: str(m.catre, "toți"), text: str(m.text), at: str(m.ts) })),
        counter: (b.contor ?? undefined) as Record<string, number> | undefined,
        items: arr(b.itemi).map((i) => ({
          id: num(i.id), author: str(i.autor), type: str(i.tip),
          text: i.sigilat && !i.text ? "" : str(i.text),
          family: i.familie ? str(i.familie) : undefined,
          sealed: Boolean(i.sigilat),
          target: typeof i.tinta === "number" ? i.tinta : undefined,
          parents: Array.isArray(i.parinti) ? i.parinti.map((x) => num(x as number)) : undefined,
          convictionEvidence: i.dovada_convingere ? str(i.dovada_convingere) : undefined,
          at: i.ts ? str(i.ts) : undefined,
        })),
        predictions: arr(st.predictii_deschise).map((p) => ({
          id: num(p.id), author: str(p.autor), text: str(p.text),
          probability: num(p.probabilitate), due: str(p.termen),
          outcome: typeof p.rezultat === "boolean" ? p.rezultat : undefined,
        })),
        calibration: Object.entries(perAutor).map(([author, v]) => ({
          author, brier: num((v as Json).brier), scored: num((v as Json).punctate),
          avgProb: typeof (v as Json).probabilitate_medie === "number" ? num((v as Json).probabilitate_medie) : undefined,
          realFreq: typeof (v as Json).frecventa_reala === "number" ? num((v as Json).frecventa_reala) : undefined,
        })),
        decision: b.decizie ? str(b.decizie) : undefined,
      };
    }
    const roluri = (caps.roluri ?? {}) as Json;
    const dodRaw = (st.dod ?? null) as Json | null;
    const session = {
      id: str(sess.id, sid), name: str(sess.name), goal: str(sess.goal),
      phase: str(sess.phase, "implementare"), mode: str(sess.mode ?? st.mod, "implementare"),
      projectDir: str(sess.project_dir), closed: Boolean(sess.closed),
      participants: arr(st.participants).length, messages: num((st.counts as Json)?.c),
    };
    return {
      source: "real",
      sessions: sessionsRaw.map((s) => ({
        id: str(s.id), name: str(s.name), goal: str(s.goal), phase: str(s.phase, "implementare"),
        mode: str(s.mode ?? s.phase), projectDir: str(s.project_dir),
        closed: Boolean(s.closed_at), archived: Boolean(s.archived_at), participants: 0, messages: num(s.mesaje),
        updatedAt: s.ultimul ? str(s.ultimul) : undefined,
      })),
      session,
      apps: arr(st.acp_presetari ?? presetari).map(mapPreset),
      agents,
      participants: arr(st.participants).map((p) => ({
        handle: str(p.handle), kind: str(p.kind, "agent"),
        role: str(p.rol_activ ?? p.role), status: str(p.status, "activ"),
        color: str(p.color, "#64748b"),
        lastSeen: p.last_seen ? str(p.last_seen) : undefined,
        lastReadN: typeof p.last_read_n === "number" ? p.last_read_n : undefined,
        lastBoardN: typeof p.last_board_n === "number" ? p.last_board_n : undefined,
        contract: (p.contract ?? null) as Snapshot["participants"][number]["contract"],
      })),
      messages: arr(st.messages).map((m) => ({
        n: num(m.n), from: str(m.de), to: str(m.catre, "toți"), type: str(m.tip, "info"),
        text: str(m.text), at: str(m.ts),
        replyTo: typeof m.raspuns_la === "number" ? m.raspuns_la : undefined,
        acks: acksByMsg.get(num(m.n)) ?? [],
        privat: Boolean(m.privat), inFir: inFir(m),
        livrari: mapLivrari(m.livrari),
      })),
      events: arr(st.events).map((e) => ({
        n: num(e.n), at: str(e.ts), by: str(e.de), type: str(e.tip),
        task: e.task ? str(e.task) : undefined,
        state: e.stare ? str(e.stare) : undefined,
        verdict: e.verdict ? str(e.verdict) : undefined,
        text: e.text ? str(e.text) : undefined,
        title: e.titlu ? str(e.titlu) : undefined,
      })),
      // Lot 4: întrebări/blocaje fără răspuns mai vechi decât fereastra (nu se caută „@owner” în text — e tăiat)
      atentieVechi: arr(st.atentie_vechi).map((a) => ({
        n: num(a.n), ts: str(a.ts), de: str(a.de), catre: str(a.catre, "toți"),
        tip: str(a.tip, "info"), text: str(a.text), pentruOwner: Boolean(a.pentru_owner),
      })),
      ownerNume: st.owner_nume ? str(st.owner_nume) : undefined,
      secretar: sess.secretar ? str(sess.secretar) : undefined,
      consilier: sess.consilier ? str(sess.consilier) : undefined,
      consultantUltimContact: st.consultant_ultim_contact ? str(st.consultant_ultim_contact) : undefined,
      // important pe sarcină se mapează la rândul tasks (jos)
      tasks: arr(st.tasks).map((t) => ({
        id: str(t.task ?? t.id), title: str(t.titlu), owner: t.de ? str(t.de) : undefined,
        lane: t.pista ? str(t.pista) : undefined, state: str(t.stare, "preluata"),
        text: t.text ? str(t.text) : undefined,
        at: t.la ? str(t.la) : undefined,
        dependsOn: Array.isArray(t.depinde_de) ? t.depinde_de.map((x) => str(x)) : [],
        blockedBy: Array.isArray(t.blocat_de) ? t.blocat_de.map((x) => str(x)) : [],
        handoff: t.predare ? { to: str((t.predare as Json).catre) } : undefined,
        reviewNs: Array.isArray(t.recenzii) ? t.recenzii.map((x) => num(x as number)) : [],
        important: Boolean(t.important),
        risc: (str(t.risc) as import("./types").TaskRisk | "") || "",
        verificare: mapVerificare(t.verificare),
        history: arr(t.istoric).map((h) => ({
          at: str(h.ts), by: str(h.de), state: str(h.stare),
          text: h.text ? str(h.text) : undefined,
          step: h.pas ? str(h.pas) : undefined,
          runExit: (h.run as Json)?.exit != null ? num((h.run as Json).exit) : undefined,
          runPk: (h.run as Json)?.pk != null ? num((h.run as Json).pk) : undefined,
          modificari: h.modificari ? {
            commit: str((h.modificari as Json).commit),
            hash: str((h.modificari as Json).hash),
            fisiere: num((h.modificari as Json).fisiere),
            depozit: str((h.modificari as Json).depozit),
          } : undefined,
          files: h.fisiere ? (Array.isArray(h.fisiere) ? h.fisiere.map((x) => str(x)).join(", ") : str(h.fisiere)) : undefined,
          testState: h.stare_teste ? str(h.stare_teste) : undefined,
          bugs: h.buguri ? str(h.buguri) : undefined,
        })),
        notes: arr(t.pasi).map((n) => ({ by: str(n.de), text: str(n.text), at: str(n.ts) })),
      })),
      reviews: arr(st.reviews).map((r, i) => ({
        id: num(r.n ?? r.id, i + 1), by: str(r.de), about: str(r.despre), verdict: str(r.verdict),
        text: str(r.text), task: r.task ? str(r.task) : undefined, at: str(r.ts),
        resolved: Boolean(r.rezolvat ?? r.resolved),
      })),
      reservations: arr(st.reservations ?? st.rezervari).map((r) => ({
        handle: str(r.handle), path: str(r.path), scope: str(r.scope), at: str(r.ts),
      })),
      docs: arr(st.docs ?? st.documente).map((d) => ({
        name: str(d.name), size: num(d.size), mtime: str(d.mtime),
        mtimeNs: typeof d.mtime_ns === "number" ? d.mtime_ns : undefined,
        isPlan: arr(st.plans).some((p) => str(p.doc_name) === str(d.name)),
      })),
      plans: arr(st.plans ?? st.planuri).map((p) => ({
        doc: str(p.doc_name), title: str(p.title), version: num(p.version, 1),
        status: str(p.status), author: str(p.author),
        openComments: num(p.open_comments), resolvedComments: num(p.resolved_comments),
        versions: num(p.versions, num(p.version, 1)),
        updatedAt: p.updated_at ? str(p.updated_at) : undefined,
        comments: [],
      })),
      memory: arr(st.memory ?? st.memorie).map((m) => ({
        id: num(m.id), kind: str(m.kind), title: str(m.title), text: str(m.text),
        author: str(m.author), at: str(m.ts),
        stare: (m.stare === "arhivata" || m.stare === "de_reverificat" || m.stare === "activa")
          ? m.stare : undefined,
        ancora: m.ancora ? str(m.ancora) : undefined,
      })),
      runs: arr(st.runs ?? st.rulari).map((r) => ({
        id: num(r.pk ?? r.id), by: str(r.de), name: str(r.nume), command: str(r.cmd),
        status: r.ts_end ? (num(r.exit) === 0 ? "terminat" : "esuat") : "ruleaza",
        exitCode: typeof r.exit === "number" ? r.exit : undefined,
        durationS: typeof r.durata === "number" ? r.durata : undefined,
        at: str(r.ts_start), endedAt: r.ts_end ? str(r.ts_end) : undefined,
      })),
      activeRuns: arr(st.ruleaza_acum).map((r) => ({
        source: str(r.sursa), who: str(r.cine), what: str(r.ce), cmd: str(r.cmd),
        since: str(r.de_la), pid: typeof r.pid === "number" ? r.pid : undefined,
      })),
      subagents: arr(st.subagents).map((sa) => ({
        by: str(sa.de), name: str(sa.nume), task: sa.task ? str(sa.task) : undefined,
        files: Array.isArray(sa.fisiere) ? sa.fisiere.map((x) => str(x)) : [], at: str(sa.ts),
      })),
      dod: dodRaw ? {
        ready: Boolean(dodRaw.ready),
        checks: arr(dodRaw.checks).map((ch) => ({
          label: str(ch.label), ok: Boolean(ch.ok),
          detail: ch.detail ? str(ch.detail) : undefined,
          count: typeof ch.count === "number" ? ch.count : undefined,
        })),
        unreservedDirty: arr(dodRaw.unreserved_dirty).map((f) => ({
          path: str(f.path), gitStatus: str(f.git_status),
        })),
      } : null,
      progres: (st.progres as import("./types").SessionProgress | null | undefined) ?? null,
      rules: str(reguli?.rules), rulesLoaded: reguli != null, warnings,
      settings: setari ? {
        playbooks: (setari.playbooks ?? {}) as Snapshot["settings"] extends { playbooks: infer P } | null ? P : never,
        rolePresets: (setari.role_presets ?? {}) as Record<string, string>,
        skills: arr(setari.skills).map((sk) => ({
          id: str(sk.id), name: str(sk.name), description: str(sk.description),
          path: str(sk.path), lines: num(sk.lines), content: str(sk.content),
        })),
        integrations: arr(setari.integrations).map((ig) => ({
          label: str(ig.label), configured: Boolean(ig.configured),
          path: str(ig.path), desc: str(ig.desc),
        })),
        extensionPath: str(setari.extension_path),
      } : null,
      permissions: perms.map((p) => ({
        id: num(p.id), handle: str(p.handle), title: str(p.titlu), kind: "execute",
        detail: str(p.detalii), at: str(p.ts),
        options: [
          { id: "allow_once", label: "Permite o dată", kind: "allow_once" as const },
          { id: "reject_once", label: "Refuză", kind: "reject_once" as const },
        ],
      })),
      elicitations: elics.map(mapElicitation),
      intrebariOwner: arr(st.intrebari_owner).map((q) => ({
        id: num(q.id),
        de: str(q.de),
        tip: (str(q.tip) || "alegere") as import("./types").IntrebareOwnerTip,
        intrebare: str(q.intrebare),
        detalii: q.detalii ? str(q.detalii) : undefined,
        optiuni: arr(q.optiuni).map((o) => ({
          id: str(o.id),
          label: str(o.label),
          descriere: o.descriere ? str(o.descriere) : undefined,
        })),
        permiteCustom: q.permite_custom !== false,
        stare: (str(q.stare) || "asteapta") as import("./types").IntrebareOwner["stare"],
        raspuns: (q.raspuns as import("./types").IntrebareOwner["raspuns"]) ?? null,
        at: str(q.ts),
        raspunsLa: q.raspuns_la ? str(q.raspuns_la) : undefined,
      })),
      approvals: arr(st.approvals ?? st.acorduri).map((a) => ({
        id: num(a.id), by: str(a.requester), actionKind: str(a.action_kind), scope: str(a.scope),
        reason: str(a.reason), status: str(a.status), at: str(a.ts),
      })),
      brainstorm,
      brainstorms: arr(st.brainstorming ?? brainstormList).map((b) => ({
        id: num(b.id), title: str(b.titlu), phase: str(b.faza), at: b.ts ? str(b.ts) : undefined,
      })),
      doctor: arr(doctor?.randuri).map((r) => ({
        name: str(r.titlu), ok: str(r.stare) === "ok" ? true : str(r.stare) === "eroare" ? false : null,
        detail: str(r.detaliu) + (r.reparatie ? ` · reparare: ${str(r.reparatie)}` : ""),
      })),
      freeze: st.freeze ? str(st.freeze) : null,
      runningNow: Array.isArray(st.ruleaza_acum) && st.ruleaza_acum.length
        ? arr(st.ruleaza_acum).map((r) => `${str(r.cine)}: ${str(r.ce)}`).join("; ")
        : null,
      roles: Object.entries(roluri).map(([id, v]) => ({
        id, group: str((v as Json).familie), description: str((v as Json).descriere),
      })),
      modes: Array.isArray(caps.moduri) ? caps.moduri.map((x) => str(x)) : [],
      inviteTypes: Array.isArray(caps.tipuri_invitatie) ? caps.tipuri_invitatie.map((x) => str(x)) : [],
      trustLevels: Array.isArray(caps.nivele_incredere) ? caps.nivele_incredere.map((x) => str(x)) : [],
      launchers: arr(lansatoare?.lansatoare).map((l) => ({
        binary: str(l.binar), installed: Boolean(l.instalat),
        path: l.cale ? str(l.cale) : undefined, preset: l.preset ? str(l.preset) : undefined,
      })),
      localSkills: arr(lansatoare?.skill_uri_locale).map((k) => ({
        id: str(k.id), name: str(k.name), description: str(k.description), path: str(k.path),
      })),
      routingRules: [],
      counts: {
        c: num((st.counts as Json)?.c), b: num((st.counts as Json)?.b), r: num((st.counts as Json)?.r),
      },
    };
  }

  subscribe(sessionId: string, onChange: () => void, onStatus?: (live: boolean) => void): () => void {
    let closed = false;
    let es: EventSource | null = null;
    let prima = true;
    const connect = () => {
      if (closed) return;
      es = new EventSource(`${BASE}/api/v1/evenimente?s=${enc(sessionId)}`);
      es.addEventListener("state", (ev) => {
        onStatus?.(true);
        // evenimentul inițial (și orice anunț al stării deja încărcate) nu
        // declanșează refresh; o schimbare reală are version/counts/docs noi
        try {
          const payload = JSON.parse((ev as MessageEvent).data) as Json;
          if (this.lastMeta?.sid === sessionId
              && HttpApi.metaSig(sessionId, payload) === this.lastMeta.sig) return;
        } catch { /* payload neparsabil: tratăm ca schimbare, nu înghițim */ }
        onChange();
      });
      es.onopen = () => {
        onStatus?.(true);
        if (!prima) onChange();  // reconectare: evenimentele pierdute cer refresh
        prima = false;
      };
      es.onerror = () => {
        onStatus?.(false);
        es?.close();
        if (!closed) window.setTimeout(connect, 2000);
      };
    };
    connect();
    return () => { closed = true; es?.close(); };
  }

  async createSession(name: string, goal: string, projectDir: string, playbook?: string): Promise<string> {
    const r = (await postJson("/api/v1/sesiuni",
      { nume: name, scop: goal, project_dir: projectDir, playbook: playbook || undefined })) as Json;
    return str(r.id);
  }
  async sessionSignals(): Promise<Record<string, SessionSignals>> {
    const raw = (await getJson("/api/v1/sesiuni/semnale")) as Record<string, Json>;
    const out: Record<string, SessionSignals> = {};
    for (const [id, v] of Object.entries(raw ?? {})) {
      out[id] = { waiting: num(v.asteapta), working: num(v.lucreaza), agents: num(v.agenti), messages: num(v.mesaje) };
    }
    return out;
  }
  async archiveSession(s: string, undo = false): Promise<void> {
    await postJson(`/api/v1/sesiuni/${enc(s)}/arhiveaza`, { de: "owner", scoate: undo });
    this.slowCache = null;
  }
  async deleteSession(s: string, forteaza = false): Promise<void> {
    await postJson(`/api/v1/sesiuni/${enc(s)}/sterge`, { de: "owner", forteaza });
  }
  async updateSession(s: string, patch: { goal?: string; phase?: string; projectDir?: string; closed?: boolean; playbook?: string; forteaza?: boolean }): Promise<void> {
    await postJson(`/api/v1/sesiuni/${enc(s)}/actualizeaza`, {
      de: "owner",
      goal: patch.goal, phase: patch.phase, project_dir: patch.projectDir,
      closed: patch.closed, playbook: patch.playbook, forteaza: patch.forteaza,
    });
  }
  async saveRules(s: string, text: string): Promise<void> {
    await postJson(`/api/v1/sesiuni/${enc(s)}/reguli`, { de: "owner", text });
  }
  async postMessage(s: string, text: string, type: string, to: string, replyTo?: number, from = "owner", idempotencyKey?: string, privat = false, atasamente?: Atasament[], doar?: string[]): Promise<void> {
    await postJson(`/api/v1/sesiuni/${enc(s)}/mesaje`,
      { de: from, text, tip: type, catre: to, raspuns_la: replyTo ?? null,
        idempotency_key: idempotencyKey || null, privat: privat || false,
        ...(atasamente?.length ? { atasamente } : {}),
        ...(doar !== undefined ? { doar } : {}) });
  }
  async previewDelivery(s: string, catre: string, text: string, tip = "info", de = "owner",
    raspunsLa?: number, doar?: string[]): Promise<DeliveryPreviewItem[]> {
    const body: Json = { de, catre, text, tip };
    if (raspunsLa != null) body.raspuns_la = raspunsLa;
    if (doar !== undefined) body.doar = doar;
    const r = await postJson(`/api/v1/sesiuni/${enc(s)}/livrare/previzualizare`, body);
    const list = Array.isArray(r) ? (r as Json[]) : arr((r as Json)?.livrari ?? (r as Json)?.agenti);
    return list.map((x) => ({
      handle: str(x.handle),
      acum: Boolean(x.acum),
      motiv: x.motiv ? str(x.motiv) : undefined,
      context: x.context ? str(x.context) : undefined,
      ...(x.secretar ? { secretar: true } : {}),
      ...(x.avertisment ? { avertisment: str(x.avertisment) } : {}),
    }));
  }
  async getAbsenceSummary(s: string, sinceIso: string): Promise<AbsenceSummary | null> {
    const r = await getJsonOrNull(`/api/v1/sesiuni/${enc(s)}/absenta?de_la=${encodeURIComponent(sinceIso)}`);
    if (!r || typeof r !== "object") return null;
    const d = r as Json;
    return {
      deLa: str(d.de_la ?? d.deLa, sinceIso),
      decizii: arr(d.decizii).map((x) => ({
        n: num(x.n), de: str(x.de), text: str(x.text), at: x.ts ? str(x.ts) : undefined,
      })),
      sarciniTerminate: arr(d.sarcini_terminate ?? d.sarciniTerminate).map((x) => ({
        id: str(x.task ?? x.id), titlu: str(x.titlu ?? x.title),
        pista: x.pista ? str(x.pista) : undefined,
        dovada: x.dovada ? str(x.dovada) : (x.text ? str(x.text) : undefined),
      })),
      blocaje: arr(d.blocaje).map((x) => ({
        n: typeof x.n === "number" ? x.n : undefined,
        task: x.task ? str(x.task) : undefined,
        de: str(x.de), text: str(x.text),
      })),
      permisiuni: arr(d.permisiuni).map((x) => ({
        id: num(x.id), handle: str(x.handle), titlu: str(x.titlu ?? x.title),
        stare: x.stare ? str(x.stare) : undefined,
      })),
      livrariEsuate: arr(d.livrari_esuate ?? d.livrariEsuate).map((x) => ({
        n: num(x.n ?? x.mesaj), handle: str(x.handle),
        motiv: x.motiv ? str(x.motiv) : undefined,
        reiaDupa: x.reia_dupa ? str(x.reia_dupa) : undefined,
      })),
    };
  }
  async createBlindQuestion(s: string, text: string, termenMin = 10): Promise<{ id: number }> {
    const r = (await postJson(`/api/v1/sesiuni/${enc(s)}/intrebari`,
      { de: "owner", text, termen_min: termenMin })) as Json;
    return { id: num(r?.id) };
  }
  async getBlindQuestion(s: string, id: number): Promise<BlindQuestionDetail | null> {
    const r = await getJsonOrNull(`/api/v1/sesiuni/${enc(s)}/intrebari/${id}`);
    if (!r || typeof r !== "object") return null;
    const d = r as Json;
    return {
      id: num(d.id, id),
      text: str(d.text),
      stare: str(d.stare, "deschisa"),
      termenMin: num(d.termen_min, 10),
      raspunsuri: arr(d.raspunsuri).map((x) => ({ de: str(x.de), text: str(x.text) })),
      lipsesc: Array.isArray(d.lipsesc) ? d.lipsesc.map((x) => str(x)) : [],
    };
  }
  async getBilant(s: string): Promise<BilantReport | null> {
    const r = await getJsonOrNull(`/api/v1/sesiuni/${enc(s)}/bilant`);
    if (!r || typeof r !== "object") return null;
    const d = r as Json;
    const unelte: BilantToolRow[] = Array.isArray(d.unelte)
      ? arr(d.unelte).map((x) => ({
          nume: str(x.nume ?? x.name),
          apeluri: num(x.apeluri ?? x.count),
          rarePrinDesign: Boolean(x.rare_prin_design ?? x.rarePrinDesign),
        }))
      : (d.unelte && typeof d.unelte === "object"
          ? Object.entries(d.unelte as Json).map(([nume, val]) =>
              typeof val === "object" && val !== null
                ? { nume, apeluri: num((val as Json).apeluri ?? (val as Json).count),
                    rarePrinDesign: Boolean((val as Json).rare_prin_design) }
                : { nume, apeluri: num(val) })
          : []);
    return {
      unelte,
      erori: num(d.erori),
      ...(typeof d.erori_unelte === "number" ? { eroriUnelte: d.erori_unelte } : {}),
      ...(typeof d.livrari_esuate === "number" ? { livrariEsuate: d.livrari_esuate } : {}),
      tacPeLivrari: typeof d.tac_pe_livrari === "number" ? d.tac_pe_livrari : null,
      caracterePeTur: typeof d.caractere_pe_tur === "number" ? d.caractere_pe_tur : null,
      surseAcoperite: Array.isArray(d.surse_acoperite) ? d.surse_acoperite.map((x) => str(x)) : [],
      neacoperit: Array.isArray(d.neacoperit) ? d.neacoperit.map((x) => str(x)) : [],
    };
  }
  async atasament(s: string, id: number): Promise<AtasamentCitit> {
    const d = (await getJson(`/api/v1/sesiuni/${enc(s)}/atasamente/${id}`)) as Json;
    return { id: num(d.id), name: str(d.name), mime: str(d.mime), data: str(d.data), size: num(d.size),
      kind: str(d.kind) === "imagine" ? "imagine" : "fisier" };
  }
  async imagineProiect(s: string, cale: string): Promise<AtasamentCitit> {
    const d = (await getJson(`/api/v1/sesiuni/${enc(s)}/imagine?cale=${encodeURIComponent(cale)}`)) as Json;
    return { id: 0, name: str(d.name), mime: str(d.mime), data: str(d.data), size: num(d.size),
      kind: str(d.kind) === "imagine" ? "imagine" : "fisier" };
  }
  async ack(s: string, messageN: number, note?: string, from = "owner"): Promise<void> {
    await postJson(`/api/v1/sesiuni/${enc(s)}/mesaje/${messageN}/ack`, { de: from, nota: note ?? "" });
  }
  async promoteMemory(s: string, messageN: number): Promise<void> {
    await postJson(`/api/v1/sesiuni/${enc(s)}/memorie/promoveaza`, { de: "owner", mesaj: messageN });
  }
  async nudge(s: string, handle: string): Promise<void> {
    await this.postMessage(s, `@${handle}, verifică canalul`, "întrebare", handle);
  }
  async setParticipantStatus(s: string, handle: string, status: string): Promise<void> {
    await postJson(`/api/v1/sesiuni/${enc(s)}/participanti/${enc(handle)}/stare`, { de: "owner", status });
  }
  async removeParticipant(s: string, handle: string) {
    const r = (await postJson(`/api/v1/sesiuni/${enc(s)}/participanti/${enc(handle)}/iesire`,
      { de: "owner" })) as Json;
    return {
      released: num(r.rezervari_eliberate),
      openTasks: Array.isArray(r.sarcini_deschise) ? r.sarcini_deschise.map((x) => str(x)) : [],
    };
  }
  async inviteAgent(s: string, req: InviteRequest): Promise<void> {
    await postJson(`/api/v1/sesiuni/${enc(s)}/acp/agenti`, {
      de: "owner", pe: req.handle, preset: req.preset,
      rol: req.role, cwd: req.cwd || null,
      sarcina: req.task, model: req.model || null,
      mod_permisiune: req.permissionMode ?? "deplin",
      trezire: req.trezire ?? "mereu",
      secretar: req.secretar === true,
      ...(req.rolPreset ? { rol_preset: req.rolPreset } : {}),
      ...(req.treceCeilaltiChemat ? { trece_ceilalti_chemat: true } : {}),
    });
  }
  /** „Conectare” = sondare explicită (initialize, fără prompt, fără consum de model). */
  async connectApp(preset: string): Promise<void> {
    await postJson("/api/v1/acp/presetari/sondeaza", { de: "owner", preset });
    this.slowCache = null; // altfel instantaneul arată încă presetarea nesondată
  }
  async authenticateApp(): Promise<void> {
    throw new Error("Autentificarea se face per agent pornit (metodele anunțate de el), nu per aplicație.");
  }
  private agentPath(s: string, handle: string, action: string) {
    return `/api/v1/sesiuni/${enc(s)}/acp/agenti/${enc(handle)}/${action}`;
  }
  async authenticateAgent(s: string, handle: string, methodId: string): Promise<void> {
    await postJson(this.agentPath(s, handle, "autentifica"), { de: "owner", method_id: methodId });
  }
  async promptAgent(s: string, handle: string, text: string): Promise<void> {
    await postJson(this.agentPath(s, handle, "prompt"), { de: "owner", text });
  }
  async correctAgent(s: string, handle: string, text: string): Promise<boolean> {
    const r = (await postJson(this.agentPath(s, handle, "corecteaza"), { de: "owner", text })) as Json | null;
    return !!r?.tur_oprit;
  }
  async agentsLive(s: string): Promise<Record<string, AgentLive>> {
    const d = ((await getJsonOrNull(`/api/v1/sesiuni/${enc(s)}/acp/live`)) ?? {}) as Record<string, Json>;
    return Object.fromEntries(Object.entries(d).map(([h, v]) => [h,
      { text: str(v?.text), ganduri: str(v?.ganduri), at: str(v?.la), memorieMb: num(v?.memorie_mb) || undefined }]));
  }
  async slashAgent(s: string, handle: string, name: string, args = ""): Promise<void> {
    await postJson(this.agentPath(s, handle, "comanda-slash"), { de: "owner", nume: name, argumente: args });
  }
  async summarizeSession(s: string, handle: string, ultimele?: number): Promise<{ n: number }> {
    const d = (await postJson(this.agentPath(s, handle, "rezuma"),
      { de: "owner", ...(ultimele != null ? { ultimele } : {}) }, REZUMAT_TIMEOUT_MS)) as Json | null;
    return { n: num(d?.n) };
  }
  private gitPath(s: string, rest = "") { return `/api/v1/sesiuni/${enc(s)}/git${rest}`; }
  async gitStare(s: string, punct?: string | null): Promise<GitStare> {
    const d = (await getJson(this.gitPath(s, punct ? `?punct=${enc(punct)}` : ""))) as Json;
    return {
      git: Boolean(d.git), folder: str(d.folder), ramura: str(d.ramura), upstream: str(d.upstream),
      deTrimis: arr(d.de_trimis).map((x) => str(x)), ultimele: arr(d.ultimele).map((x) => str(x)),
      inUrma: num(d.in_urma), punct: d.punct ? str(d.punct) : null,
      fisiere: arr(d.fisiere).map((f) => ({
        cale: str(f.cale), stare: str(f.stare) as GitFisier["stare"], cod: str(f.cod),
        vechi: f.vechi ? str(f.vechi) : null, indexat: Boolean(f.indexat),
        rezervatDe: f.rezervat_de ? str(f.rezervat_de) : null, suspect: Boolean(f.suspect),
        adaugate: typeof f.adaugate === "number" ? f.adaugate : null,
        sterse: typeof f.sterse === "number" ? f.sterse : null,
        scrisDe: f.scris_de ? str(f.scris_de) : null, scrisLa: f.scris_la ? str(f.scris_la) : null,
      })),
    };
  }
  private rezumatDin(d: Json): GitRezumat {
    return { git: Boolean(d.git), ramura: str(d.ramura), upstream: Boolean(d.upstream), deTrimis: num(d.de_trimis),
      inUrma: num(d.in_urma), modificate: num(d.modificate) };
  }
  async gitRezumat(s: string): Promise<GitRezumat> { return this.rezumatDin((await getJson(this.gitPath(s, "/rezumat"))) as Json); }
  async gitRamuri(s: string): Promise<GitRamura[]> {
    const d = (await getJson(this.gitPath(s, "/ramuri"))) as Json;
    return arr(d.ramuri).map((r) => ({ nume: str(r.nume), data: str(r.data), subiect: str(r.subiect), curenta: Boolean(r.curenta) }));
  }
  async gitRamura(s: string, nume: string, creeaza = false): Promise<void> {
    await postJson(this.gitPath(s, "/ramura"), { de: "owner", nume, creeaza, confirmat: true });
  }
  async gitIstoric(s: string, n = 15): Promise<GitCommit[]> {
    const d = (await getJson(this.gitPath(s, `/istoric?n=${n}`))) as Json[];
    return arr(d).map((c) => ({ sha: str(c.sha), subiect: str(c.subiect), autor: str(c.autor), data: str(c.data),
      agent: c.agent ? str(c.agent) : null, plecat: typeof c.plecat === "boolean" ? c.plecat : null }));
  }
  async gitPuncte(s: string): Promise<GitPunct[]> {
    const d = (await getJson(this.gitPath(s, "/puncte"))) as Json[];
    return arr(d).map((p) => ({ nume: str(p.nume), data: str(p.data), titlu: str(p.titlu) }));
  }
  async gitMarcheaza(s: string, titlu = ""): Promise<GitPunct> {
    const d = (await postJson(this.gitPath(s, "/puncte"), { de: "owner", titlu })) as Json;
    return { nume: str(d.nume), data: new Date().toISOString(), titlu: str(d.titlu) };
  }
  async gitStergePunct(s: string, nume: string): Promise<void> {
    await postJson(this.gitPath(s, "/puncte/sterge"), { de: "owner", nume });
  }
  async gitRevino(s: string, cale: string, punct: string): Promise<void> {
    await postJson(this.gitPath(s, "/revino"), { de: "owner", cale, punct, confirmat: true });
  }
  async conecteaza() {
    const d = (await postJson("/api/v1/conectare", { de: "owner" })) as Json;
    this.slowCache = null; // altfel «Integrări» arată încă starea veche 20 s
    return {
      ok: Boolean(d.ok),
      pasi: arr(d.pasi).map((p) => ({
        pas: str(p.pas), ok: Boolean(p.ok),
        detaliu: p.detaliu ? str(p.detaliu) : undefined, eroare: p.eroare ? str(p.eroare) : undefined,
      })),
    };
  }
  async gitAduce(s: string): Promise<GitRezumat> {
    const d = (await postJson(this.gitPath(s, "/aduce"), { de: "owner" })) as Json;
    return this.rezumatDin((d.stare ?? {}) as Json);
  }
  async gitDiff(s: string, cale: string, punct?: string | null) {
    const d = (await getJson(this.gitPath(s, `/diff?cale=${enc(cale)}${punct ? `&punct=${enc(punct)}` : ""}`))) as Json;
    return { diff: str(d.diff), taiat: Boolean(d.taiat) };
  }
  async gitCommit(s: string, fisiere: string[], mesaj: string, ignora = false, agent?: string) {
    const d = (await postJson(this.gitPath(s, "/commit"),
      { de: "owner", fisiere, mesaj, ignora_avertismente: ignora, agent })) as Json;
    return { ok: Boolean(d.ok), commit: d.commit ? str(d.commit) : undefined,
      avertismente: arr(d.avertismente).map((a) => ({ cale: str(a.cale), motiv: str(a.motiv) })) };
  }
  async gitTrimite(s: string): Promise<string> {
    const d = (await postJson(this.gitPath(s, "/trimite"), { de: "owner", confirmat: true })) as Json;
    return str(d.iesire);
  }
  async gitAnuleaza(s: string, cale: string): Promise<void> {
    await postJson(this.gitPath(s, "/anuleaza"), { de: "owner", cale, confirmat: true });
  }
  async gitCereMesaj(s: string, agent: string, fisiere: string[]): Promise<number> {
    const d = (await postJson(this.gitPath(s, "/mesaj"), { de: "owner", agent, fisiere })) as Json;
    return num(d.n);
  }
  async gitRaspunsMesaj(s: string, agent: string, n: number): Promise<GitRaspunsMesaj> {
    const d = (await getJson(this.gitPath(s, `/mesaj?agent=${enc(agent)}&n=${n}`))) as Json;
    const stare = str(d.stare);
    if (stare === "gata") return { stare, mesaj: str(d.mesaj) };
    if (stare === "eroare") return { stare, detalii: str(d.detalii) };
    return { stare: stare === "tacut" ? "tacut" : "asteapta" };
  }
  /** Lot 6: schimbă când se trezește agentul (supervizorul citește modul din bază la fiecare livrare). */
  async setAgentTrezire(s: string, handle: string, trezire: AgentInstance["trezire"]): Promise<void> {
    await postJson(this.agentPath(s, handle, "trezire"), { de: "owner", trezire });
  }
  /** Lot 11: secretarul sesiunii (handle gol scoate). */
  async setSecretar(s: string, handle: string, treceCeilaltiChemat = false): Promise<void> {
    await postJson(`/api/v1/sesiuni/${enc(s)}/secretar`, {
      de: "owner", handle: handle || "",
      ...(treceCeilaltiChemat ? { trece_ceilalti_chemat: true } : {}),
    });
  }
  async setConsilier(s: string, handle: string): Promise<void> {
    await postJson(`/api/v1/sesiuni/${enc(s)}/consilier`, { de: "owner", handle: handle || "" });
  }
  async cereSfat(s: string, despre: string, intrebare: string, consilier: string): Promise<void> {
    await postJson(`/api/v1/sesiuni/${enc(s)}/sfat`, { de: "owner", despre, intrebare, consilier });
  }
  async echipaSalvata(s: string): Promise<EchipaSalvata> {
    return (await getJson(`/api/v1/sesiuni/${enc(s)}/echipa`)) as EchipaSalvata;
  }
  async salveazaEchipa(s: string): Promise<EchipaSalvata> {
    return (await postJson(`/api/v1/sesiuni/${enc(s)}/echipa`, { de: "owner" })) as EchipaSalvata;
  }
  async reiaEchipa(s: string) {
    return (await postJson(`/api/v1/sesiuni/${enc(s)}/echipa/reia`, { de: "owner" })) as
      { pornite: string[]; esuate: { handle: string; motiv: string }[] };
  }
  async pornesteEchipa(s: string) {
    return (await postJson(`/api/v1/sesiuni/${enc(s)}/echipa/porneste`, { de: "owner" })) as
      { pornite: string[]; sarite: string[]; esuate: { handle: string; motiv: string }[] };
  }
  async setTaskImportant(s: string, task: string, activ: boolean): Promise<void> {
    await postJson(`/api/v1/sesiuni/${enc(s)}/tablou/sarcini/${enc(task)}/important`,
      { de: "owner", activ });
  }
  async setTaskRisk(s: string, task: string, risc: import("./types").TaskRisk): Promise<void> {
    await postJson(`/api/v1/sesiuni/${enc(s)}/tablou/sarcini/${enc(task)}/risc`,
      { de: "owner", risc });
  }
  async getProjectMap(s: string): Promise<import("./types").ProjectMapData> {
    return (await getJson(`/api/v1/sesiuni/${enc(s)}/harta`)) as import("./types").ProjectMapData;
  }
  async saveProjectMap(s: string, content: string, scrieFisier = false): Promise<import("./types").ProjectMapData> {
    return (await postJson(`/api/v1/sesiuni/${enc(s)}/harta`,
      { de: "owner", content, scrie_fisier: scrieFisier, suprascrie: scrieFisier })) as import("./types").ProjectMapData;
  }
  async generateProjectMap(s: string, scrieFisier = false): Promise<import("./types").ProjectMapData> {
    return (await postJson(`/api/v1/sesiuni/${enc(s)}/harta`,
      { de: "owner", genereaza: true, scrie_fisier: scrieFisier, suprascrie: scrieFisier })) as import("./types").ProjectMapData;
  }
  async restartAgentContinue(s: string, handle: string): Promise<void> {
    await postJson(this.agentPath(s, handle, "reporneste"), { de: "owner" });
  }
  async editAgent(s: string, handle: string, patch: EditAgentPatch): Promise<void> {
    const body: Json = { de: "owner" };
    if (patch.model !== undefined) body.model = patch.model;
    if (patch.config !== undefined) body.config = patch.config;
    if (patch.modAcp !== undefined) body.mod_acp = patch.modAcp;
    if (patch.preset !== undefined) body.preset = patch.preset;
    if (patch.comanda !== undefined) body.comanda = patch.comanda;
    if (patch.cwd !== undefined) body.cwd = patch.cwd;
    if (patch.rol !== undefined) body.rol = patch.rol;
    if (patch.sarcina !== undefined) body.sarcina = patch.sarcina;
    if (patch.modPermisiune !== undefined) body.mod_permisiune = patch.modPermisiune;
    if (patch.trezire !== undefined) body.trezire = patch.trezire;
    await postJson(this.agentPath(s, handle, "editeaza"), body);
  }
  /** Lot 8: logul unei rulări (mășcat de secrete) și ștergerea lui. */
  async getRunLog(s: string, pk: number): Promise<string> {
    const r = await getJson(`/api/v1/sesiuni/${enc(s)}/rulari/${pk}/log`) as Json;
    return str(r.log);
  }
  async deleteRunLog(s: string, pk: number): Promise<number> {
    const r = await postJson(`/api/v1/sesiuni/${enc(s)}/rulari/${pk}/log/sterge`, { de: "owner" }) as Json;
    return num(r.sterse);
  }
  // ── Lot 9: arhiva sesiunilor șterse (rute ne-legate de sesiune) ──
  async arhiva(proiect?: string): Promise<ArhivaEntry[]> {
    const r = await getJson(`/api/v1/arhiva${proiect ? `?proiect=${enc(proiect)}` : ""}`) as Json;
    return arr(r).map((a) => ({
      id: str(a.id), session: str(a.session), name: str(a.name), goal: str(a.goal),
      project_dir: str(a.project_dir), created_at: str(a.created_at), deleted_at: str(a.deleted_at),
      documente: arr(a.documente).map((d) => str(d)),
    }));
  }
  async arhivaDetaliu(id: string): Promise<ArhivaDetaliu> {
    const a = await getJson(`/api/v1/arhiva/${enc(id)}`) as Json;
    return {
      id: str(a.id), session: str(a.session), name: str(a.name), goal: str(a.goal),
      project_dir: str(a.project_dir), created_at: str(a.created_at), deleted_at: str(a.deleted_at),
      documente: arr(a.documente).map((d) => str(d)), rezumat: str(a.rezumat),
    };
  }
  async arhivaDocument(id: string, nume: string): Promise<{ name: string; text: string }> {
    const d = await getJson(`/api/v1/arhiva/${enc(id)}/documente/${enc(nume)}`) as Json;
    return { name: str(d.name ?? nume), text: str(d.text) };
  }
  async arhivaSterge(id: string): Promise<void> {
    await postJson(`/api/v1/arhiva/${enc(id)}/sterge`, { de: "owner" });
  }
  // ── Lot 9: proiecte înregistrate (sesiunile grupate pe folder) ──
  async proiecte(): Promise<import("./types").Proiect[]> {
    const r = await getJson("/api/v1/proiecte") as Json;
    return arr(r).map((pr) => ({
      dir: str(pr.dir), nume: str(pr.nume), inregistrat: Boolean(pr.inregistrat),
      sesiuni: arr(pr.sesiuni).map((x) => ({
        id: str(x.id), name: str(x.name), goal: str(x.goal),
        closed_at: x.closed_at ? str(x.closed_at) : undefined,
      })),
      arhive: num(pr.arhive), memorii: num(pr.memorii),
    }));
  }
  async proiectAdauga(dir: string, nume?: string): Promise<{ dir: string; nume: string }> {
    const r = await postJson("/api/v1/proiecte", { de: "owner", dir, nume: nume || "" }) as Json;
    return { dir: str(r.dir ?? dir), nume: str(r.nume ?? nume ?? "") };
  }
  async proiectSterge(dir: string): Promise<void> {
    await postJson("/api/v1/proiecte/sterge", { de: "owner", dir });
  }
  async cancelAgent(s: string, handle: string): Promise<void> {
    await postJson(this.agentPath(s, handle, "anuleaza"), { de: "owner" });
  }
  async stopAgent(s: string, handle: string): Promise<void> {
    const r = (await postJson(this.agentPath(s, handle, "opreste"), { de: "owner", confirmat: true })) as Json;
    if (r.proces_mort === false) {
      throw new Error(`«${handle}»: oprirea a fost cerută, dar procesul ${num(r.pid)} încă rulează. Încearcă din nou sau verifică cu «ps».`);
    }
    this.slowCache = null;
  }
  async deleteAgent(s: string, handle: string, force = false) {
    const r = (await postJson(this.agentPath(s, handle, "sterge"), { de: "owner", forteaza: force })) as Json;
    this.slowCache = null;
    return {
      removed: str(r.sters, handle), released: num(r.rezervari_eliberate),
      openTasks: Array.isArray(r.sarcini_deschise) ? r.sarcini_deschise.map((x) => str(x)) : [],
    };
  }
  async setAgentConfig(s: string, handle: string, optionId: string, value: string | boolean): Promise<void> {
    await postJson(this.agentPath(s, handle, "config"), { de: "owner", config_id: optionId, valoare: value });
  }
  async setAgentAcpMode(s: string, handle: string, modeId: string): Promise<void> {
    await postJson(this.agentPath(s, handle, "mod-acp"), { de: "owner", mod_id: modeId });
  }
  async agentDetail(s: string, handle: string): Promise<Partial<AgentInstance>> {
    const d = (await getJsonOrNull(this.agentPath(s, handle, "").replace(/\/$/, ""))) as Json | null;
    if (!d) return {};
    const base = mapAgent(d);
    const planEv = arr(d.evenimente).find((e) => str(e.tip) === "plan");
    const planDate = (planEv?.date ?? null) as Json | null;
    return {
      ...base,
      plan: arr(planDate?.entries ?? planDate?.plan).map((p) => ({
        text: str(p.content ?? p.text),
        status: (str(p.status) === "completed" ? "completed"
          : str(p.status) === "in_progress" ? "in_progress" : "pending") as "completed" | "in_progress" | "pending",
      })),
      toolCalls: arr(d.tool_calls).map((tc) => {
        const content = arr(tc.content);
        const diff = content.find((c) => str(c.type) === "diff");
        const loc = arr(tc.locations)[0];
        return {
          id: str(tc.tool_call_id), title: str(tc.titlu), kind: str(tc.kind),
          status: (["pending", "in_progress", "completed", "failed"].includes(str(tc.status))
            ? str(tc.status) : "pending") as "pending" | "in_progress" | "completed" | "failed",
          location: loc ? str(loc.path) + (loc.line ? `:${num(loc.line)}` : "") : undefined,
          diff: diff ? {
            path: str(diff.path),
            ...countChangedLines(str(diff.oldText), str(diff.newText)),
            preview: str(diff.newText).slice(0, 400),
          } : undefined,
          at: str(tc.actualizat ?? tc.ts),
        };
      }),
      events: arr(d.evenimente).map((e) => ({
        id: num(e.id), type: str(e.tip), text: str(e.text), at: str(e.ts),
      })),
      terminals: arr(d.terminale).map(mapTerminal),
    };
  }
  async agentTerminals(s: string, handle: string): Promise<AgentTerminal[]> {
    return arr(await getJson(this.agentPath(s, handle, "terminale")) as Json[]).map(mapTerminal);
  }
  async decidePermission(s: string, id: number, optionId: string): Promise<void> {
    await postJson(`/api/v1/sesiuni/${enc(s)}/permisiuni/${enc(id)}/decide`,
      { de: "owner", aproba: optionId.startsWith("allow") });
  }
  async answerElicitation(s: string, id: number, values: Record<string, unknown>, action: string): Promise<void> {
    await postJson(`/api/v1/sesiuni/${enc(s)}/elicitari/${enc(id)}/raspunde`,
      { de: "owner", actiune: action, continut: values });
  }
  async answerOwnerQuestion(s: string, id: number, payload: { selectate?: string[]; custom?: string; actiune?: "raspunde" | "anuleaza" }): Promise<void> {
    await postJson(`/api/v1/sesiuni/${enc(s)}/intrebari-owner/${enc(id)}/raspunde`,
      { de: "owner", ...payload });
  }
  async decideApproval(s: string, id: number, approve: boolean): Promise<void> {
    await postJson(`/api/v1/sesiuni/${enc(s)}/acorduri/${id}/decide`, { de: "owner", aproba: approve });
  }
  async addTask(s: string, id: string, title: string, lane: string, text: string, dependsOn: string[] = [], risc?: import("./types").TaskRisk): Promise<void> {
    await postJson(`/api/v1/sesiuni/${enc(s)}/tablou/sarcini`,
      { de: "owner", task: id, titlu: title, pista: lane, text, depinde_de: dependsOn, ...(risc ? { risc } : {}) });
  }
  async setTaskState(s: string, taskId: string, state: string, text?: string): Promise<void> {
    await postJson(`/api/v1/sesiuni/${enc(s)}/tablou/sarcini/${enc(taskId)}/stare`,
      { de: "owner", stare: state, text: text ?? "" });
  }
  async handoverTask(s: string, taskId: string, to: string, note?: string): Promise<void> {
    await postJson(`/api/v1/sesiuni/${enc(s)}/tablou/sarcini/${enc(taskId)}/predare`,
      { de: "owner", catre: to, text: note || undefined });
  }
  async addReview(s: string, about: string, verdict: string, text: string, task?: string): Promise<void> {
    await postJson(`/api/v1/sesiuni/${enc(s)}/tablou/recenzii`,
      { de: "owner", despre: about, verdict, text, task: task || undefined });
  }
  async releaseReservation(s: string, path: string): Promise<void> {
    await postJson(`/api/v1/sesiuni/${enc(s)}/rezervari/elibereaza`, { de: "owner", cai: [path] });
  }
  async releaseReservations(s: string, handle: string): Promise<void> {
    await postJson(`/api/v1/sesiuni/${enc(s)}/rezervari/elibereaza`, { de: handle });
  }
  async readDoc(s: string, name: string): Promise<string> {
    const r = (await getJson(`/api/v1/sesiuni/${enc(s)}/documente/${enc(name)}`)) as Json;
    return str(r.text);
  }
  async saveDoc(s: string, name: string, text: string, announce = true, from = "owner"): Promise<string> {
    const r = (await postJson(`/api/v1/sesiuni/${enc(s)}/documente`,
      { de: from, name, text, announce })) as Json;
    return str(r.name, name);
  }
  async deleteDoc(s: string, name: string, confirmPlan = false): Promise<{ deleted: string; abandonedPlans?: number }> {
    const r = (await postJson(`/api/v1/sesiuni/${enc(s)}/documente/${enc(name)}/sterge`,
      { de: "owner", confirm_plan: confirmPlan })) as Json;
    return {
      deleted: str(r.sters ?? r.deleted, name),
      abandonedPlans: typeof r.planuri_abandonate === "number" ? r.planuri_abandonate : undefined,
    };
  }
  async planDetail(s: string, doc: string, version?: number): Promise<PlanDetail> {
    const r = (await getJson(
      `/api/v1/sesiuni/${enc(s)}/planuri/${enc(doc)}${version ? `?v=${version}` : ""}`)) as Json;
    const p = (r.plan ?? {}) as Json;
    const diff = (r.diff ?? null) as Json | null;
    return {
      doc, version: num(p.version, 1), status: str(p.status), title: str(p.title),
      author: str(p.author), content: str(p.content),
      openComments: num(p.open_comments), resolvedComments: num(p.resolved_comments),
      approvedBy: p.approved_by ? str(p.approved_by) : undefined,
      approvedAt: p.approved_at ? str(p.approved_at) : undefined,
      approvedNote: p.approved_note ? str(p.approved_note) : undefined,
      versions: arr(r.versions).map((v) => ({ version: num(v.version), status: str(v.status) })),
      comments: arr(r.comments).map(mapPlanComment),
      diff: diff ? {
        from: num(diff.from_version), to: num(diff.to_version),
        added: num(diff.added), removed: num(diff.removed),
        text: str(diff.diff_text), hasChanges: Boolean(diff.has_changes),
      } : undefined,
      parsedTasks: arr(r.parsed_tasks).map((t) => ({
        task: str(t.task), title: t.titlu ? str(t.titlu) : t.title ? str(t.title) : undefined,
      })),
    };
  }
  async submitPlan(s: string, doc: string): Promise<void> {
    await postJson(`/api/v1/sesiuni/${enc(s)}/planuri`,
      { de: "owner", doc, announce: true, enter_planning: true });
  }
  async planComment(s: string, doc: string, version: number, anchor: string, title: string,
    text: string, quote?: string, from = "owner"): Promise<void> {
    await postJson(`/api/v1/sesiuni/${enc(s)}/planuri/${enc(doc)}/comentarii`, {
      de: from, section_anchor: anchor, section_title: title, text, version, quote,
    });
  }
  async resolvePlanComment(s: string, commentId: number, note?: string, reopen = false): Promise<void> {
    await postJson(`/api/v1/sesiuni/${enc(s)}/planuri/comentarii/${commentId}/rezolva`,
      { de: "owner", nota: note ?? "", redeschide: reopen });
  }

  // ── Lot 3: comentarii pe documente obișnuite (se salvează local; „Cere review" le trimite pe toate într-un singur mesaj) ──
  async docComments(s: string, doc: string): Promise<DocComment[]> {
    const r = await getJsonOrNull(`/api/v1/sesiuni/${enc(s)}/documente/${enc(doc)}/comentarii`);
    return arr(Array.isArray(r) ? r : (r as Json)?.comentarii ?? []).map((c: Json) => ({
      id: num(c.id), docName: str(c.doc_name ?? doc),
      sectionAnchor: str(c.section_anchor || "sec-general"),
      sectionTitle: str(c.section_title || "General"),
      quote: c.quote ? str(c.quote) : undefined,
      author: str(c.author), text: str(c.text),
      status: str(c.status) === "trimis" ? "trimis" : "deschis",
      ts: str(c.ts),
    })) as DocComment[];
  }
  async addDocComment(s: string, doc: string,
    c: { anchor?: string; title?: string; quote?: string; text: string }, from = "owner"): Promise<DocComment> {
    const r = await postJson(`/api/v1/sesiuni/${enc(s)}/documente/${enc(doc)}/comentarii`, {
      de: from, section_anchor: c.anchor || "sec-general", section_title: c.title || "General",
      text: c.text, quote: c.quote || "",
    });
    const cm = (r ?? {}) as Json;
    return {
      id: num(cm.id), docName: str(cm.doc_name ?? doc),
      sectionAnchor: str(cm.section_anchor || c.anchor || "sec-general"),
      sectionTitle: str(cm.section_title || c.title || "General"),
      quote: cm.quote ? str(cm.quote) : undefined,
      author: str(cm.author || from), text: str(cm.text || c.text),
      status: str(cm.status) === "trimis" ? "trimis" : "deschis",
      ts: str(cm.ts),
    };
  }
  async deleteDocComment(s: string, doc: string, commentId: number, from = "owner"): Promise<void> {
    await postJson(`/api/v1/sesiuni/${enc(s)}/documente/${enc(doc)}/comentarii/${commentId}/sterge`, { de: from });
  }
  async requestDocReview(s: string, doc: string, from = "owner", nota?: string): Promise<{ n: number; trimise: number }> {
    const r = await postJson(`/api/v1/sesiuni/${enc(s)}/documente/${enc(doc)}/review`,
      { de: from, nota: nota ?? "" }) as Json;
    return { n: num(r?.n), trimise: num(r?.trimise) };
  }

  // ── Lot 4: căutare în tot istoricul, firul unui mesaj, pagina mai veche ──
  async searchMessages(s: string, opts: { q?: string; autor?: string; tip?: string;
    limita?: number; inainte_de?: number }): Promise<{ total: number; rezultate: SearchHit[] }> {
    const p = new URLSearchParams();
    if (opts.q) p.set("q", opts.q);
    if (opts.autor) p.set("autor", opts.autor);
    if (opts.tip) p.set("tip", opts.tip);
    if (opts.limita) p.set("limita", String(opts.limita));
    if (opts.inainte_de) p.set("inainte_de", String(opts.inainte_de));
    const r = await getJson(`/api/v1/sesiuni/${enc(s)}/cautare?${p.toString()}`) as Json;
    return {
      total: num(r.total),
      rezultate: arr(r.rezultate).map((h) => ({
        n: num(h.n), ts: str(h.ts), from: str(h.de), to: str(h.catre, "toți"),
        type: str(h.tip, "info"),
        replyTo: typeof h.raspuns_la === "number" ? h.raspuns_la : undefined,
        text: str(h.text), privat: Boolean(h.privat),
      })),
    };
  }
  async threadMessages(s: string, n: number): Promise<Message[]> {
    const r = await getJson(`/api/v1/sesiuni/${enc(s)}/fir/${n}`) as Json;
    return arr(r.mesaje).map(coreMsg);
  }
  async messagesBefore(s: string, before: number, limita = 200): Promise<Message[]> {
    const r = await getJson(`/api/v1/sesiuni/${enc(s)}/mesaje?inainte_de=${before}&limita=${limita}`);
    return arr(Array.isArray(r) ? r : (r as Json).mesaje).map(coreMsg);
  }
  async planAction(s: string, doc: string, action: "request_changes" | "proceed", note: string,
    opts?: { version?: number; createTasks?: boolean; nextPhase?: string }): Promise<void> {
    if (action === "proceed") {
      await postJson(`/api/v1/sesiuni/${enc(s)}/planuri/${enc(doc)}/proceed`, {
        de: "owner", version: opts?.version, nota: note,
        create_tasks: opts?.createTasks ?? true, next_phase: opts?.nextPhase || "implementare",
      });
    } else {
      await postJson(`/api/v1/sesiuni/${enc(s)}/planuri/${enc(doc)}/modificari`, {
        de: "owner", version: opts?.version, rezumat: note,
      });
    }
  }
  async addMemory(s: string, kind: string, title: string, text: string): Promise<void> {
    await postJson(`/api/v1/sesiuni/${enc(s)}/memorie`, { de: "owner", tip: kind, titlu: title, text });
  }
  async deleteMemory(s: string, id: number): Promise<void> {
    await postJson(`/api/v1/sesiuni/${enc(s)}/memorie/${id}/sterge`, { de: "owner" });
  }
  async archiveMemory(s: string, ids: number[]): Promise<{ arhivate: number }> {
    const r = (await postJson(`/api/v1/sesiuni/${enc(s)}/memorie/arhiveaza`, { de: "owner", ids })) as Json;
    return { arhivate: num(r?.arhivate, ids.length) };
  }
  async unarchiveMemory(s: string, ids: number[]): Promise<{ dezarhivate: number }> {
    const r = (await postJson(`/api/v1/sesiuni/${enc(s)}/memorie/dezarhiveaza`, { de: "owner", ids })) as Json;
    return { dezarhivate: num(r?.dezarhivate, ids.length) };
  }
  async verifyMemoryAnchors(s: string): Promise<{ verificate: number; de_reverificat: number[] }> {
    const r = (await postJson(`/api/v1/sesiuni/${enc(s)}/memorie/verifica`, { de: "owner" })) as Json;
    return {
      verificate: num(r?.verificate),
      de_reverificat: Array.isArray(r?.de_reverificat) ? r.de_reverificat.map((x) => num(x)) : [],
    };
  }
  async retryDelivery(s: string, handle: string, messageN?: number): Promise<{ reluate: number }> {
    const body: Json = { de: "owner", handle };
    if (messageN != null) body.n = messageN;
    const r = (await postJson(`/api/v1/sesiuni/${enc(s)}/deliveries/retry`, body)) as Json;
    return { reluate: num(r?.reluate) };
  }
  async getTaskVerification(s: string, taskId: string): Promise<TaskVerificare | null> {
    const r = await getJsonOrNull(`/api/v1/sesiuni/${enc(s)}/tasks/${enc(taskId)}/verificare`);
    return mapVerificare(r);
  }
  async sendTaskVerification(s: string, taskId: string, reviewerHandle: string): Promise<{ verificator: string }> {
    const r = (await postJson(`/api/v1/sesiuni/${enc(s)}/tasks/${enc(taskId)}/verificare/trimite`,
      { de: "owner", verificator: reviewerHandle })) as Json;
    return { verificator: str(r?.verificator, reviewerHandle) };
  }
  async brainstormCreate(s: string, title: string, problem: string, constraints: string, criteria: string,
    opts?: { level?: "minimal" | "complet"; threshold?: "mic" | "mare"; anonymous?: boolean }): Promise<void> {
    await postJson(`/api/v1/sesiuni/${enc(s)}/brainstorming`,
      { de: "owner", titlu: title, problema: problem, constrangeri: constraints, criterii: criteria,
        nivel: opts?.level ?? "complet", prag: opts?.threshold ?? "mare", anonim: Boolean(opts?.anonymous) });
  }
  async brainstormAdvance(s: string, brainstormId: number, phase: string): Promise<void> {
    await postJson(`/api/v1/sesiuni/${enc(s)}/brainstorming/${brainstormId}/faza`, { de: "owner", la: phase });
  }
  async brainstormAddItem(s: string, brainstormId: number, type: string, text: string, target?: number, evidence?: string, parents?: number[]): Promise<void> {
    const routes: Record<string, string> = {
      propunere: "propuneri", contraargument: "contraargumente", steelman: "steelman",
      hibrid: "hibrizi", sinteza: "sinteza", raport_minoritar: "minoritate",
      experiment: "experiment", premortem: "premortem", pozitie_schimbata: "pozitie",
    };
    await postJson(`/api/v1/sesiuni/${enc(s)}/brainstorming/${brainstormId}/${routes[type] ?? "propuneri"}`,
      { de: "owner", text, tinta: target ?? null, dovada: evidence ?? "",
        ...(type === "hibrid" ? { parinti: parents ?? [] } : {}),
        ...(type === "sinteza" ? { castigator: target ?? null } : {}) });
  }
  async brainstormAuto(s: string, brainstormId: number, auto: boolean): Promise<void> {
    await postJson(`/api/v1/sesiuni/${enc(s)}/brainstorming/${brainstormId}/auto`,
      { de: "owner", auto });
  }
  async brainstormPost(s: string, brainstormId: number, text: string): Promise<void> {
    await postJson(`/api/v1/sesiuni/${enc(s)}/mesaje`, { de: "owner", text, brainstorm: brainstormId });
  }
  async brainstormRecall(s: string, brainstormId: number): Promise<void> {
    await postJson(`/api/v1/sesiuni/${enc(s)}/brainstorming/${brainstormId}/recheama`, { de: "owner" });
  }
  async brainstormAbandon(s: string, brainstormId: number, reason = ""): Promise<void> {
    await postJson(`/api/v1/sesiuni/${enc(s)}/brainstorming/${brainstormId}/abandoneaza`, { de: "owner", motiv: reason });
  }
  async brainstormMerge(s: string, from: number, into: number): Promise<void> {
    await postJson(`/api/v1/sesiuni/${enc(s)}/brainstorming/${from}/unifica`, { de: "owner", in: into });
  }
  async brainstormDecide(s: string, brainstormId: number, decision: string, reason = "", faraContraargument = false): Promise<void> {
    await postJson(`/api/v1/sesiuni/${enc(s)}/brainstorming/${brainstormId}/decide`,
      { de: "owner", decizie: decision, motiv: reason, fara_contraargument: faraContraargument });
  }
  async brainstormAsistentCere(s: string, bid: number, agent: string, ce: "harta" | "decizie"): Promise<number> {
    const d = (await postJson(`/api/v1/sesiuni/${enc(s)}/brainstorming/${bid}/asistent`, { de: "owner", agent, ce })) as Json;
    return num(d.n);
  }
  async brainstormAsistentRaspuns(s: string, bid: number, agent: string, n: number, ce: "harta" | "decizie"): Promise<RaspunsAsistentBs> {
    const d = (await getJson(`/api/v1/sesiuni/${enc(s)}/brainstorming/${bid}/asistent?agent=${enc(agent)}&n=${n}&ce=${ce}`)) as Json;
    const stare = str(d.stare);
    if (stare === "eroare") return { stare, detalii: str(d.detalii) };
    if (stare !== "gata") return { stare: stare === "tacut" ? "tacut" : "asteapta" };
    return { stare, necunoscute: arr(d.necunoscute).map((x) => Number(x)),
      text: d.text ? str(d.text) : undefined, decizie: d.decizie ? str(d.decizie) : undefined,
      motiv: d.motiv ? str(d.motiv) : undefined,
      alegeri: d.alegeri ? str(d.alegeri) : undefined,
      intrebari: d.intrebari ? str(d.intrebari) : undefined,
      minoritate: d.minoritate ? str(d.minoritate) : undefined };
  }
  async setFreeze(reason: string | null): Promise<void> {
    await postJson("/api/v1/inghetare", { de: "owner", motiv: reason ?? "" });
  }

  async getOwnerNume(): Promise<string> {
    const r = await getJson("/api/v1/owner/nume") as Json;
    return str(r.nume);
  }
  async setOwnerNume(nume: string): Promise<string> {
    const r = await postJson("/api/v1/owner/nume", { de: "owner", nume }) as Json;
    return str(r.nume);
  }
  async invitationText(s: string, handle: string, role: string, withState = true, takeFrom = "",
    completa = false): Promise<string> {
    const r = (await getJson(
      `/api/v1/sesiuni/${enc(s)}/invitatie?handle=${enc(handle)}&role=${enc(role)}&cu_stare=${withState ? 1 : 0}&preia_de=${enc(takeFrom)}${completa ? "&completa=1" : ""}`)) as Json;
    return str(r.text);
  }
  async listAgentSessions(s: string, handle: string) {
    const r = await getJsonOrNull(this.agentPath(s, handle, "sesiuni-acp"));
    return arr(r).map((x) => ({
      acpSessionId: str(x.acp_session_id), title: str(x.titlu), source: str(x.sursa),
      active: Boolean(x.activa), updatedAt: x.actualizat_la ? str(x.actualizat_la) : undefined,
    }));
  }
  async agentSessionAction(s: string, handle: string, action: string, acpSessionId?: string): Promise<void> {
    await postJson(this.agentPath(s, handle, `sesiuni-acp/${action}`),
      { de: "owner", acp_session_id: acpSessionId });
  }
  async delegate(s: string, taskType: string, task: string): Promise<void> {
    await postJson(`/api/v1/sesiuni/${enc(s)}/acp/delegare`, { de: "owner", tip_sarcina: taskType, sarcina: task });
  }
  async transferAgent(s: string, fromHandle: string, toHandle: string, preset?: string, task?: string): Promise<void> {
    await postJson(this.agentPath(s, fromHandle, "transfer"),
      { de: "owner", la: toHandle, preset: preset ?? null, sarcina: task ?? null });
  }
  async browseFolders(path: string) {
    // de=owner explicit: ruta v1 rasfoieste cere identitatea owner-ului
    // (ca skill, care trimite deja de:"owner"), nu navigăm anonim pe disc
    const r = (await getJson(
      `/api/v1/rasfoieste?de=owner${path ? `&path=${enc(path)}` : ""}`)) as Json;
    return {
      path: str(r.path), parent: str(r.parent),
      dirs: arr(r.dirs).map((d) => ({ name: str(d.name), path: str(d.path), isGit: Boolean(d.is_git) })),
    };
  }
  async saveSkill(s: string, skillId: string, text: string): Promise<void> {
    await postJson("/api/v1/skill", { s, de: "owner", name: skillId, text });
  }
  async stopPortal(forteaza = false): Promise<void> {
    await postJson("/api/v1/opreste", { de: "owner", forteaza });
  }
  async getMemorie(): Promise<MemorieStare> {
    return mapMemorie(await getJson("/api/v1/memorie") as Json);
  }
  async setLimitaMemorie(mb: number): Promise<MemorieStare> {
    return mapMemorie(await postJson("/api/v1/memorie", { de: "owner", limita_agent_mb: mb }) as Json);
  }
  private termPath(s: string, id = "", actiune = "") {
    return `/api/v1/sesiuni/${enc(s)}/terminale${id ? "/" + enc(id) : ""}${actiune ? "/" + actiune : ""}`;
  }
  async listTerminals(s: string): Promise<ListaTerminale> {
    const d = await getJson(this.termPath(s)) as Json;
    return { terminale: arr(d.terminale).map(mapTerminalUi), clienti: (Array.isArray(d.clienti) ? d.clienti : []).map((x) => str(x)), cwd: str(d.cwd) };
  }
  async openTerminal(s: string, client = ""): Promise<TerminalInfo> {
    return mapTerminalUi(await postJson(this.termPath(s), { de: "owner", client }) as Json);
  }
  async readTerminal(s: string, id: string, deLa: number) {
    const d = await getJson(`${this.termPath(s, id)}?de_la=${deLa}&asteapta=10`) as Json;
    return { date: str(d.date), panaLa: num(d.pana_la), cod: typeof d.cod === "number" ? d.cod : null, pierdut: !!d.pierdut };
  }
  async writeTerminal(s: string, id: string, date: string): Promise<void> {
    await postJson(this.termPath(s, id, "scrie"), { de: "owner", date });
  }
  async resizeTerminal(s: string, id: string, cols: number, rows: number): Promise<void> {
    await postJson(this.termPath(s, id, "marime"), { de: "owner", cols, rows });
  }
  async closeTerminal(s: string, id: string): Promise<void> {
    await postJson(this.termPath(s, id, "inchide"), { de: "owner" });
  }
  async setTerminalDistanta(permis: boolean): Promise<StareAccesDistanta> {
    return await postJson("/api/v1/acces-distanta", { de: "owner", terminal: permis }) as StareAccesDistanta;
  }
  async getAccesDistanta(): Promise<StareAccesDistanta> {
    return await getJson("/api/v1/acces-distanta") as StareAccesDistanta;
  }
  // `tailscale serve` poate dura câteva secunde la prima pornire (certificat HTTPS)
  async setAccesDistanta(activ: boolean): Promise<StareAccesDistanta> {
    return await postJson("/api/v1/acces-distanta", { de: "owner", activ }, 60000) as StareAccesDistanta;
  }
  async setPortalPermanent(pornit: boolean): Promise<StareAccesDistanta> {
    return await postJson("/api/v1/acces-distanta", { de: "owner", portal_permanent: pornit }, 40000) as StareAccesDistanta;
  }
}
