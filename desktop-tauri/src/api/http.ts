// Adaptorul real, aliniat la contractul din docs/api-local.md (Subagentul A):
// API v1 pe http://127.0.0.1:8766 — instantaneu complet la
// GET /api/v1/sesiuni/{s}/stare, evenimente SSE la GET /api/v1/evenimente,
// presetări/modele la GET /api/v1/acp/presetari (sonda = ce anunță agentul;
// nesondat = modele necunoscute, cinstit), enum-uri la /api/v1/capabilitati.
// Componentele văd doar tipurile din types.ts; maparea RO→tipuri e aici.
import type {
  AgentInstance, AgentStatus, AppInfo, CanalApi, InviteRequest, Snapshot,
} from "./types";

const BASE = "http://127.0.0.1:8766";
type Json = Record<string, unknown>;
const arr = (v: unknown): Json[] => (Array.isArray(v) ? (v as Json[]) : []);
const str = (v: unknown, d = ""): string => (typeof v === "string" ? v : v == null ? d : String(v));
const num = (v: unknown, d = 0): number => (typeof v === "number" ? v : d);
const enc = encodeURIComponent;

async function getJson(path: string): Promise<unknown> {
  const r = await fetch(BASE + path, { cache: "no-store" });
  if (!r.ok) throw new Error(`${path} → ${r.status}`);
  return r.json();
}
async function getJsonOrNull(path: string): Promise<unknown | null> {
  try { return await getJson(path); } catch { return null; }
}
async function postJson(path: string, body: Json): Promise<unknown> {
  const r = await fetch(BASE + path, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
  const data = (await r.json().catch(() => ({}))) as Json;
  if (!r.ok) throw new Error(str(data.error, `${path} → ${r.status}`));
  return data;
}

function mapConfig(c: Json) {
  return {
    id: str(c.id), label: str(c.name ?? c.label ?? c.id), value: str(c.currentValue ?? c.value),
    options: arr(c.options).map((o) => ({ value: str(o.value), label: str(o.name ?? o.label ?? o.value) })),
  };
}

function mapPreset(p: Json): AppInfo {
  const sonda = (p.sonda ?? null) as Json | null;
  const caps = (sonda?.capabilitati ?? {}) as Json;
  const capList: string[] = [];
  if (caps.loadSession) capList.push("session/load");
  const sc = (caps.sessionCapabilities ?? {}) as Json;
  for (const k of Object.keys(sc)) capList.push(`session/${k}`);
  const pc = (caps.promptCapabilities ?? {}) as Json;
  if (pc.image) capList.push("imagini");
  if (pc.audio) capList.push("audio");
  if (pc.embeddedContext) capList.push("context încorporat");
  if ((caps.auth as Json)?.logout) capList.push("logout");
  return {
    preset: str(p.nume, "custom") as AppInfo["preset"],
    name: str(p.nume),
    command: Array.isArray(p.comanda) ? p.comanda.map((x) => str(x)).join(" ") : str(p.comanda),
    description: str(p.descriere),
    installed: Boolean(p.instalat),
    version: sonda?.agent_info ? str((sonda.agent_info as Json).version) : undefined,
    auth: sonda ? "necunoscut" : "necunoscut",
    probed: sonda !== null,
    authMethods: arr(sonda?.metode_autentificare).map((m) => str(m.name ?? m.id)),
    capabilities: capList,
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

function mapAgent(a: Json, consum?: Json): AgentInstance {
  const c = (consum?.consum ?? a.consum ?? null) as Json | null;
  const cost = (c?.cost ?? null) as Json | null;
  const contract = (a.contract ?? null) as Json | null;
  const bugetParsat = (consum?.buget_parsat ?? null) as Json | null;
  return {
    handle: str(a.handle), preset: str(a.preset, "custom") as AgentInstance["preset"],
    appName: str((a.agent_info as Json)?.title ?? (a.agent_info as Json)?.name ?? a.preset),
    model: str(arr(a.modele).find((m) => m.curent)?.id ?? ""),
    role: str(a.rol_activ ?? a.rol), mode: str(a.mod),
    inviteType: str(a.tip), trust: str(contract?.incredere),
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
    usage: {
      inputTokens: num(c?.used), outputTokens: 0,
      costUsd: cost && str(cost.currency) === "USD" ? num(cost.amount) : undefined,
      contextUsed: c ? num(c.used) : undefined,
      contextSize: c ? num(c.size) : undefined,
    },
    budgetTokens: bugetParsat && str(bugetParsat.tip) === "tokeni" ? num(bugetParsat.valoare) : undefined,
    budgetPercent: typeof consum?.procent === "number" ? consum.procent : undefined,
    budgetWarning: consum?.avertisment ? str(consum.avertisment) : undefined,
    permissionMode: a.mod_permisiune ? str(a.mod_permisiune) as AgentInstance["permissionMode"] : undefined,
  };
}

export class HttpApi implements CanalApi {
  private caps: Json | null = null;

  async getSnapshot(sessionId?: string): Promise<Snapshot> {
    const sessionsRaw = arr(await getJson("/api/v1/sesiuni"));
    const sid = sessionId ?? str(sessionsRaw.find((s) => !s.closed_at)?.id ?? sessionsRaw[0]?.id);
    const S = `/api/v1/sesiuni/${enc(sid)}`;
    const [stare, presetari, consum, doctor, brainstormList, predictii, calibrare, lansatoare, rutare] = await Promise.all([
      getJson(`${S}/stare`) as Promise<Json>,
      getJsonOrNull("/api/v1/acp/presetari"),
      getJsonOrNull(`${S}/consum`) as Promise<Json | null>,
      getJsonOrNull(`${S}/doctor?de=owner`) as Promise<Json | null>,
      getJsonOrNull(`${S}/brainstorming`),
      getJsonOrNull(`${S}/predictii`),
      getJsonOrNull(`${S}/calibrare`) as Promise<Json | null>,
      getJsonOrNull(`/api/v1/acp/lansatoare?s=${enc(sid)}`) as Promise<Json | null>,
      getJsonOrNull("/api/v1/acp/rutare"),
    ]);
    if (!this.caps) this.caps = (await getJsonOrNull("/api/v1/capabilitati")) as Json | null;
    const caps = this.caps ?? {};
    const st = stare;
    const sess = (st.session ?? {}) as Json;
    const consumByHandle = new Map(arr((st.consum as Json)?.agenti ?? consum?.agenti).map((a) => [str(a.handle), a]));
    const agents = arr(st.acp_agents ?? st.agenti_acp ?? st.agenti).map((a) => mapAgent(a, consumByHandle.get(str(a.handle))));
    // permisiunile/elicitările în așteptare marchează agentul corespunzător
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
      const detail = (await getJsonOrNull(`${S}/brainstorming/${num(bsActive.id)}?pentru=owner`)) as Json | null;
      const b = detail ?? bsActive;
      const perAutor = ((st.calibrare as Json)?.per_autor ?? calibrare?.per_autor ?? {}) as Json;
      brainstorm = {
        id: num(b.id), title: str(b.titlu), problem: str(b.problema),
        constraints: str(b.constrangeri), criteria: str(b.criterii), phase: str(b.faza),
        items: arr(b.itemi).map((i) => ({
          id: num(i.id), author: str(i.autor), type: str(i.tip),
          text: i.sigilat && !i.text ? "" : str(i.text),
          family: i.familie ? str(i.familie) : undefined,
          sealed: Boolean(i.sigilat),
          target: typeof i.tinta === "number" ? i.tinta : undefined,
          convictionEvidence: i.dovada_convingere ? str(i.dovada_convingere) : undefined,
        })),
        predictions: arr(st.predictii_deschise ?? predictii).map((p) => ({
          id: num(p.id), author: str(p.autor), text: str(p.text),
          probability: num(p.probabilitate), due: str(p.termen),
          outcome: typeof p.rezultat === "boolean" ? p.rezultat : undefined,
        })),
        calibration: Object.entries(perAutor).map(([author, v]) => ({
          author, brier: num((v as Json).brier), scored: num((v as Json).punctate),
        })),
        decision: b.decizie ? str(b.decizie) : undefined,
      };
    }
    const roluri = (caps.roluri ?? {}) as Json;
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
        closed: Boolean(s.closed_at), participants: 0, messages: num(s.mesaje),
        updatedAt: s.ultimul ? str(s.ultimul) : undefined,
      })),
      session,
      apps: arr(st.acp_presetari ?? presetari).map(mapPreset),
      agents,
      participants: arr(st.participants).map((p) => ({
        handle: str(p.handle), kind: str(p.kind, "agent"),
        role: str(p.rol_activ ?? p.role), status: str(p.status, "activ"),
        lastSeen: p.last_seen ? str(p.last_seen) : undefined,
      })),
      messages: arr(st.messages).map((m) => ({
        n: num(m.n), from: str(m.de), to: str(m.catre, "toți"), type: str(m.tip, "info"),
        text: str(m.text), at: str(m.ts),
        replyTo: typeof m.raspuns_la === "number" ? m.raspuns_la : undefined,
        acks: acksByMsg.get(num(m.n)) ?? [],
      })),
      tasks: arr(st.tasks).map((t) => ({
        id: str(t.task ?? t.id), title: str(t.titlu), owner: t.de ? str(t.de) : undefined,
        lane: t.pista ? str(t.pista) : undefined, state: str(t.stare, "propusa"),
        text: t.text ? str(t.text) : undefined,
        notes: arr(t.istoric).map((n) => ({ by: str(n.de), text: str(n.text ?? n.stare), at: str(n.ts) })),
      })),
      reviews: arr(st.reviews).map((r, i) => ({
        id: num(r.n ?? r.id, i + 1), by: str(r.de), about: str(r.despre), verdict: str(r.verdict),
        text: str(r.text), task: r.task ? str(r.task) : undefined, at: str(r.ts),
        resolved: Boolean(r.rezolvat ?? r.resolved),
      })),
      reservations: arr(st.reservations ?? st.rezervari).map((r) => ({
        handle: str(r.handle), paths: [str(r.path)], scope: str(r.scope), at: str(r.ts),
      })),
      docs: arr(st.docs ?? st.documente).map((d) => ({
        name: str(d.name), size: num(d.size), mtime: str(d.mtime),
        isPlan: arr(st.plans).some((p) => str(p.doc_name) === str(d.name)),
      })),
      plans: arr(st.plans ?? st.planuri).map((p) => ({
        doc: str(p.doc_name), title: str(p.title), version: num(p.version, 1),
        status: str(p.status), author: str(p.author), comments: [],
      })),
      memory: arr(st.memory ?? st.memorie).map((m) => ({
        id: num(m.id), kind: str(m.kind), title: str(m.title), text: str(m.text),
        author: str(m.author), at: str(m.ts),
      })),
      runs: arr(st.runs ?? st.rulari).map((r) => ({
        id: num(r.pk ?? r.id), by: str(r.de), name: str(r.nume), command: str(r.cmd),
        status: r.ts_end ? (num(r.exit) === 0 ? "terminat" : "esuat") : "ruleaza",
        exitCode: typeof r.exit === "number" ? r.exit : undefined,
        durationS: typeof r.durata === "number" ? r.durata : undefined, at: str(r.ts_start),
      })),
      permissions: perms.map((p) => ({
        id: str(p.id), handle: str(p.handle), title: str(p.titlu), kind: "execute",
        detail: str(p.detalii), at: str(p.ts),
        options: [
          { id: "allow_once", label: "Permite o dată", kind: "allow_once" as const },
          { id: "reject_once", label: "Refuză", kind: "reject_once" as const },
        ],
      })),
      elicitations: elics.map((e) => {
        const schema = (e.schema ?? {}) as Json;
        const props = (schema.properties ?? {}) as Json;
        const required = Array.isArray(schema.required) ? schema.required.map((x) => str(x)) : [];
        return {
          id: str(e.id), handle: str(e.handle), message: str(e.mesaj), at: str(e.ts),
          fields: Object.entries(props).map(([name, def]) => {
            const d = def as Json;
            return {
              name, label: str(d.title ?? name),
              type: (Array.isArray(d.enum) ? "select" : str(d.type) === "boolean" ? "boolean"
                : str(d.type) === "number" || str(d.type) === "integer" ? "number" : "text") as "text",
              options: Array.isArray(d.enum) ? d.enum.map((x) => str(x)) : undefined,
              required: required.includes(name),
            };
          }),
        };
      }),
      approvals: arr(st.approvals ?? st.acorduri).map((a) => ({
        id: num(a.id), by: str(a.requester), actionKind: str(a.action_kind), scope: str(a.scope),
        reason: str(a.reason), status: str(a.status), at: str(a.ts),
      })),
      brainstorm,
      doctor: arr(doctor?.randuri).map((r) => ({
        name: str(r.titlu), ok: str(r.stare) === "ok" ? true : str(r.stare) === "eroare" ? false : null,
        detail: str(r.detaliu) + (r.reparatie ? ` · reparare: ${str(r.reparatie)}` : ""),
      })),
      freeze: st.freeze ? str(st.freeze) : null, // "" = dezghețat
      runningNow: Array.isArray(st.ruleaza_acum) && st.ruleaza_acum.length
        ? arr(st.ruleaza_acum).map((r) => `${str(r.cine)}: ${str(r.ce)}`).join("; ")
        : st.ruleaza_acum ? str(st.ruleaza_acum) : null,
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
      routingRules: arr(rutare).map((r) => ({
        taskType: str(r.tip_sarcina), preset: str(r.preset), model: r.model ? str(r.model) : undefined,
        role: r.rol ? str(r.rol) : undefined, trust: r.incredere ? str(r.incredere) : undefined,
        permissionMode: r.mod_permisiune ? str(r.mod_permisiune) as Snapshot["routingRules"][number]["permissionMode"] : undefined,
        budget: r.buget ? str(r.buget) : undefined,
      })),
    };
  }

  subscribe(sessionId: string, onChange: () => void): () => void {
    const es = new EventSource(`${BASE}/api/v1/evenimente?s=${enc(sessionId)}`);
    es.addEventListener("state", onChange); // numele evenimentului e `state`, ca vechiul /api/events
    return () => es.close();
  }

  async createSession(name: string, goal: string, projectDir: string): Promise<string> {
    const r = (await postJson("/api/v1/sesiuni", { nume: name, scop: goal, project_dir: projectDir })) as Json;
    return str(r.id);
  }
  async postMessage(s: string, text: string, type: string, to: string, replyTo?: number): Promise<void> {
    await postJson(`/api/v1/sesiuni/${enc(s)}/mesaje`,
      { de: "owner", text, tip: type, catre: to, raspuns_la: replyTo ?? null });
  }
  async ack(s: string, messageN: number, note?: string): Promise<void> {
    await postJson(`/api/v1/sesiuni/${enc(s)}/mesaje/${messageN}/ack`, { de: "owner", nota: note ?? "" });
  }
  async inviteAgent(s: string, req: InviteRequest): Promise<void> {
    await postJson(`/api/v1/sesiuni/${enc(s)}/acp/agenti`, {
      de: "owner", pe: req.handle, preset: req.preset, tip: req.inviteType,
      rol: req.role, mod: req.mode, incredere: req.trust,
      buget: req.budgetTokens ? `${req.budgetTokens} tokeni` : null,
      sarcina: req.task, model: req.model || null,
      mod_permisiune: req.permissionMode ?? "intreaba",
    });
  }
  /** „Conectare" = sondare explicită (initialize, fără prompt, fără consum de model). */
  async connectApp(preset: string): Promise<void> {
    await postJson("/api/v1/acp/presetari/sondeaza", { de: "owner", preset });
  }
  async authenticateApp(_preset: string, _method: string): Promise<void> {
    throw new Error("Autentificarea se face per agent pornit (metodele anunțate de el), nu per aplicație.");
  }
  private agentPath(s: string, handle: string, action: string) {
    return `/api/v1/sesiuni/${enc(s)}/acp/agenti/${enc(handle)}/${action}`;
  }
  async promptAgent(s: string, handle: string, text: string): Promise<void> {
    await postJson(this.agentPath(s, handle, "prompt"), { de: "owner", text });
  }
  async cancelAgent(s: string, handle: string): Promise<void> {
    await postJson(this.agentPath(s, handle, "anuleaza"), { de: "owner" });
  }
  async stopAgent(s: string, handle: string): Promise<void> {
    await postJson(this.agentPath(s, handle, "opreste"), { de: "owner" });
  }
  async setAgentConfig(s: string, handle: string, optionId: string, value: string): Promise<void> {
    await postJson(this.agentPath(s, handle, "config"), { de: "owner", config_id: optionId, valoare: value });
  }
  async decidePermission(s: string, id: string, optionId: string): Promise<void> {
    await postJson(`/api/v1/sesiuni/${enc(s)}/permisiuni/${enc(id)}/decide`,
      { de: "owner", aproba: optionId.startsWith("allow") });
  }
  async answerElicitation(s: string, id: string, values: Record<string, string>, action: string): Promise<void> {
    await postJson(`/api/v1/sesiuni/${enc(s)}/elicitari/${enc(id)}/raspunde`,
      { de: "owner", actiune: action, continut: values });
  }
  async decideApproval(s: string, id: number, approve: boolean): Promise<void> {
    await postJson(`/api/v1/sesiuni/${enc(s)}/acorduri/${id}/decide`, { de: "owner", aproba: approve });
  }
  async addTask(s: string, id: string, title: string, lane: string, text: string): Promise<void> {
    await postJson(`/api/v1/sesiuni/${enc(s)}/tablou/sarcini`,
      { de: "owner", task: id, titlu: title, pista: lane, text });
  }
  async setTaskState(s: string, taskId: string, state: string, text?: string): Promise<void> {
    await postJson(`/api/v1/sesiuni/${enc(s)}/tablou/sarcini/${enc(taskId)}/stare`,
      { de: "owner", stare: state, text: text ?? "", fara_dovada: true });
  }
  async releaseReservations(s: string, handle: string): Promise<void> {
    await postJson(`/api/v1/sesiuni/${enc(s)}/rezervari/elibereaza`, { de: handle });
  }
  async readDoc(s: string, name: string): Promise<string> {
    const r = (await getJson(`/api/v1/sesiuni/${enc(s)}/documente/${enc(name)}`)) as Json;
    return str(r.text);
  }
  async saveDoc(s: string, name: string, text: string): Promise<void> {
    await postJson(`/api/v1/sesiuni/${enc(s)}/documente`, { de: "owner", name, text });
  }
  async planAction(s: string, doc: string, action: string, note: string): Promise<void> {
    await postJson(`/api/v1/sesiuni/${enc(s)}/planuri/${enc(doc)}/${action === "proceed" ? "proceed" : "modificari"}`,
      { de: "owner", rezumat: note, nota: note });
  }
  async addMemory(s: string, kind: string, title: string, text: string): Promise<void> {
    await postJson(`/api/v1/sesiuni/${enc(s)}/memorie`, { de: "owner", tip: kind, titlu: title, text });
  }
  async deleteMemory(s: string, id: number): Promise<void> {
    await postJson(`/api/v1/sesiuni/${enc(s)}/memorie/${id}/sterge`, { de: "owner" });
  }
  async brainstormAdvance(s: string, brainstormId: number, phase: string): Promise<void> {
    await postJson(`/api/v1/sesiuni/${enc(s)}/brainstorming/${brainstormId}/faza`, { de: "owner", la: phase });
  }
  async brainstormAddItem(s: string, brainstormId: number, type: string, text: string, target?: number): Promise<void> {
    const routes: Record<string, string> = {
      propunere: "propuneri", contraargument: "contraargumente", steelman: "steelman",
      hibrid: "hibrizi", sinteza: "sinteza", raport_minoritar: "minoritate",
      experiment: "experiment", premortem: "premortem", pozitie_schimbata: "pozitie",
    };
    await postJson(`/api/v1/sesiuni/${enc(s)}/brainstorming/${brainstormId}/${routes[type] ?? "propuneri"}`,
      { de: "owner", text, tinta: target ?? null, dovada: "" });
  }
  async addPrediction(s: string, text: string, probability: number, due: string): Promise<void> {
    await postJson(`/api/v1/sesiuni/${enc(s)}/predictii`,
      { de: "owner", text, probabilitate: probability, termen: due });
  }
  async setFreeze(reason: string | null): Promise<void> {
    await postJson("/api/v1/inghetare", { motiv: reason ?? "" });
  }
  async setSessionMode(s: string, mode: string): Promise<void> {
    await postJson(`/api/v1/sesiuni/${enc(s)}/mod`, { de: "owner", mod: mode });
  }
  async listAgentSessions(s: string, handle: string) {
    const r = await getJsonOrNull(`/api/v1/sesiuni/${enc(s)}/acp/agenti/${enc(handle)}/sesiuni-acp`);
    return arr(r).map((x) => ({
      acpSessionId: str(x.acp_session_id), title: str(x.titlu), source: str(x.sursa),
      active: Boolean(x.activa), updatedAt: x.actualizat_la ? str(x.actualizat_la) : undefined,
    }));
  }
  async setRoutingRule(rule: import("./types").RoutingRule): Promise<void> {
    await postJson("/api/v1/acp/rutare", {
      de: "owner", tip_sarcina: rule.taskType, preset: rule.preset, model: rule.model ?? null,
      rol: rule.role ?? null, incredere: rule.trust ?? null,
      mod_permisiune: rule.permissionMode ?? null, buget: rule.budget ?? null,
    });
  }
  async deleteRoutingRule(taskType: string): Promise<void> {
    await postJson("/api/v1/acp/rutare/sterge", { de: "owner", tip_sarcina: taskType });
  }
  async delegate(s: string, taskType: string, task: string): Promise<void> {
    await postJson(`/api/v1/sesiuni/${enc(s)}/acp/delegare`, { de: "owner", tip_sarcina: taskType, sarcina: task });
  }
  async transferAgent(s: string, fromHandle: string, toHandle: string, preset?: string, task?: string): Promise<void> {
    await postJson(`/api/v1/sesiuni/${enc(s)}/acp/agenti/${enc(fromHandle)}/transfer`,
      { de: "owner", la: toHandle, preset: preset ?? null, sarcina: task ?? null });
  }
  async invitationText(s: string, handle: string, role: string): Promise<string> {
    const r = (await getJson(
      `/api/v1/sesiuni/${enc(s)}/invitatie?handle=${enc(handle)}&role=${enc(role)}`)) as Json;
    return str(r.text);
  }
}
