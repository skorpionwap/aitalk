import React from "react";
import type { ViewProps } from "../components/context";
import type { AgentInstance, AgentSessionInfo } from "../api/types";
import { PERMISSION_MODES, budgetFraction, budgetLevel } from "../api/types";
import { Avatar, STATUS_LABEL, colorOf } from "../components/ui";
import { InviteAgentDialog, TransferDialog } from "../components/Dialogs";
import { PermissionCards } from "./Acum";
import { rel } from "../lib/md";

/* 🤖 Agenți ACP — aplicații și modelele descoperite (sondare explicită, cinstit
   „necunoscut până la sondare”), invitare cu model+rol+mod+tip+încredere+buget,
   gestionare completă: prompt direct ACP marcat ca nepostat în canal, comenzi slash,
   config, mod ACP, anulare, oprire, transfer, sesiuni ACP, autentificare,
   permisiuni/elicitation inline, rutare/delegare per tip de sarcină. */

const fmtTok = (n: number) => n >= 1_000_000 ? `${(n / 1_000_000).toFixed(2)}M`
  : n >= 1_000 ? `${(n / 1_000).toFixed(1)}k` : String(n);

export function AgentsView({ ctx }: { ctx: ViewProps }) {
  const { snap } = ctx;
  const [selected, setSelected] = React.useState<string | null>(
    () => new URLSearchParams(location.search).get("agent"));
  const sel = snap.agents.find((a) => a.handle === selected) || snap.agents[0] || null;

  return (
    <div>
      <PermissionCards ctx={ctx} />

      <div className="card" style={{ marginBottom: 12 }}>
        <h3><span>🧩 Aplicații ACP descoperite ({snap.apps.length})</span>
          <button className="btn sm pri" onClick={() => ctx.openDialog(<InviteAgentDialog ctx={ctx} />)}>
            + Invită agent ACP</button></h3>
        <div className="agent-grid">
          {snap.apps.map((app) => (
            <div key={app.preset} className="item" style={{ marginBottom: 0 }}>
              <div className="itmain">
                <div className="ithead">
                  <b>{app.name}</b>
                  <span className={`vb ${app.installed ? "ok" : "bad"}`}>{app.installed ? "✔ instalat" : "✗ lipsă din PATH"}</span>
                  {app.version && <span className="vb">{app.version}</span>}
                  <span className="vb">{app.probed ? "sondat" : "nesondat"}</span>
                </div>
                <div style={{ fontSize: 13, color: "var(--dim)" }}>{app.description}</div>
                <div style={{ fontSize: 12.5, margin: "3px 0" }}><code className="cmd">{app.command}</code></div>
                {app.probed ? (
                  <>
                    <div style={{ fontSize: 13 }}>
                      <b>Modele:</b>{" "}
                      {app.models.length
                        ? app.models.map((m) => (
                            <span key={m.id} className={`vb${m.current ? " ok" : ""}`} style={{ marginRight: 4 }}
                              title={m.note || m.id}>{m.label}{m.context ? ` · ${m.context}` : ""}</span>
                          ))
                        : <span style={{ color: "var(--dim)" }}>niciunul anunțat — modelul implicit al uneltei</span>}
                    </div>
                    {app.capabilities.length > 0 && (
                      <div style={{ fontSize: 12.5, color: "var(--dim)", marginTop: 3 }}>
                        Capabilități: {app.capabilities.join(" · ")}</div>
                    )}
                    {app.slashCommands.length > 0 && (
                      <div style={{ fontSize: 12.5, color: "var(--dim)" }}>
                        Slash: {app.slashCommands.map((c) => "/" + c.name).join(" ")}</div>
                    )}
                    {app.authMethods.length > 0 && (
                      <div style={{ fontSize: 12.5, color: "var(--dim)" }}>
                        Autentificare: {app.authMethods.join(", ")}</div>
                    )}
                  </>
                ) : (
                  <div style={{ fontSize: 13, color: "var(--dim)" }}>
                    Modele și capabilități necunoscute până la sondare/pornire — nu inventăm liste.</div>
                )}
                <div className="itact">
                  <button className="btn sm" disabled={!app.installed}
                    title="Pornește procesul doar pentru initialize + descoperire; nu se trimite niciun prompt, nu se consumă modelul"
                    onClick={() => ctx.act(() => ctx.api.connectApp(app.preset),
                      `Sondare ${app.name} încheiată.`)}>🔎 Sondează</button>
                  <button className="btn sm pri" disabled={!app.installed}
                    onClick={() => ctx.openDialog(<InviteAgentDialog ctx={ctx} preset0={app.preset} />)}>
                    + Invită cu {app.name}</button>
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>

      <div className="card" style={{ marginBottom: 12 }}>
        <h3><span>🤖 Agenți ACP în sesiune ({snap.agents.length})</span>
          <span className="vb">{snap.agents.filter((a) => ["liber", "lucreaza", "asteapta-permisiune", "asteapta-raspuns"].includes(a.status)).length} activi</span></h3>
        {!snap.agents.length && (
          <div style={{ color: "var(--dim)", fontSize: 14 }}>
            Niciun agent ACP pornit în sesiunea asta. Invită unul de mai sus — primește invitația tipizată ca prim prompt,
            cu contractul, rolul și modul alese.</div>
        )}
        <div className="agent-grid">
          {snap.agents.map((a) => {
            const frac = budgetFraction(a);
            const lvl = budgetLevel(a);
            return (
              <div key={a.handle} className="item" style={{
                marginBottom: 0, cursor: "pointer",
                borderColor: sel?.handle === a.handle ? "var(--a)" : undefined,
              }}
                onClick={() => setSelected(a.handle)}
                onContextMenu={(e) => ctx.ctxMenu(e, a.handle, [
                  { label: "Gestionează", icon: "🔎", fn: () => setSelected(a.handle) },
                  { label: "Anulează turul curent", icon: "⏹", fn: () => ctx.act(() => ctx.api.cancelAgent(ctx.sid, a.handle), "Anulare cerută.") },
                  { label: "⇄ Transferă contextul", fn: () => ctx.openDialog(<TransferDialog ctx={ctx} from={a.handle} />) },
                  "---",
                  { label: "Oprește agentul", icon: "⏻", danger: true, fn: () => ctx.act(() => ctx.api.stopAgent(ctx.sid, a.handle), `«${a.handle}» oprit.`) },
                ])}>
                <Avatar handle={a.handle} color={colorOf(snap, a.handle)} />
                <div className="itmain">
                  <div className="ithead">
                    <b style={{ color: colorOf(snap, a.handle) }}>{a.handle}</b>
                    <span className={`vb ${a.status === "eroare" || a.status === "mort" ? "bad"
                      : a.status.startsWith("asteapta") || a.status === "autentificare" ? "warn"
                      : a.status === "oprit" ? "" : "ok"}`}>{STATUS_LABEL[a.status]}</span>
                    <span className="vb">{a.appName}</span>
                    {a.model && <span className="vb">{a.model}</span>}
                  </div>
                  <div style={{ fontSize: 13, color: "var(--dim)" }}>
                    {a.role && <>rol <b>{a.role}</b> · </>}{a.mode && <>mod {a.mode} · </>}
                    {a.inviteType && <>{a.inviteType} · </>}
                    permisiuni {PERMISSION_MODES.find((p) => p.id === a.permissionMode)?.label || a.permissionMode || "Întreabă"}
                    {a.startedAt && <> · pornit {rel(a.startedAt)}</>}
                  </div>
                  {a.task && <div className="ittxt" style={{ fontSize: 13.5 }}>{a.task}</div>}
                  <div style={{ fontSize: 12.5, color: "var(--dim)", marginTop: 3 }}>
                    consum {fmtTok(a.usage.inputTokens + a.usage.outputTokens)} tokeni
                    {a.usage.contextSize ? ` · context ${fmtTok(a.usage.contextUsed || 0)}/${fmtTok(a.usage.contextSize)}` : ""}
                    {a.usage.costUsd != null ? ` · $${a.usage.costUsd.toFixed(2)}` : ""}
                    {a.budgetTokens ? ` · buget ${fmtTok(a.budgetTokens)}` : ""}
                  </div>
                  {frac !== null && (
                    <div className="usage-bar" title={`${Math.round(frac * 100)}% din buget`}>
                      <i className={lvl === "depasit" ? "bad" : lvl === "atentie" ? "warn" : ""}
                        style={{ width: `${Math.min(100, frac * 100)}%` }} />
                    </div>
                  )}
                  {a.budgetWarning && <div style={{ fontSize: 12.5, color: "var(--warn)", fontWeight: 600 }}>⚠ {a.budgetWarning}</div>}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {sel && <AgentManage ctx={ctx} agent={sel} key={sel.handle} />}

      <RoutingCard ctx={ctx} />
    </div>
  );
}

function AgentManage({ ctx, agent }: { ctx: ViewProps; agent: AgentInstance }) {
  const { snap, sid } = ctx;
  const [prompt, setPrompt] = React.useState("");
  const [slash, setSlash] = React.useState("");
  const [detail, setDetail] = React.useState<Partial<AgentInstance> | null>(null);
  const [sessions, setSessions] = React.useState<AgentSessionInfo[] | null>(null);

  React.useEffect(() => {
    let live = true;
    ctx.api.agentDetail(sid, agent.handle).then((d) => { if (live) setDetail(d); }).catch(() => {});
    ctx.api.listAgentSessions(sid, agent.handle).then((s) => { if (live) setSessions(s); }).catch(() => setSessions([]));
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [agent.handle, sid, snap.counts.c]);

  // detaliul completează doar ce snapshotul nu are proaspăt (plan/toolCalls/
  // evenimente/sesiuni) — statusul/modelul/consumul vin din snapshot (E-M17)
  const a: AgentInstance = { ...agent,
    plan: detail?.plan?.length ? detail.plan : agent.plan,
    toolCalls: detail?.toolCalls?.length ? detail.toolCalls : agent.toolCalls,
    events: detail?.events?.length ? detail.events : agent.events,
    authMethods: agent.authMethods?.length ? agent.authMethods : detail?.authMethods,
    capabilities: agent.capabilities?.length ? agent.capabilities : detail?.capabilities };

  return (
    <div className="card" style={{ marginBottom: 12 }}>
      <h3><span>🎛 Gestionare — {a.handle}</span>
        <span style={{ display: "flex", gap: 5, flexWrap: "wrap" }}>
          <button className="btn sm" title="session/cancel pe turul curent"
            onClick={() => ctx.act(() => ctx.api.cancelAgent(sid, a.handle), "Anulare cerută.")}>⏹ Anulează turul</button>
          <button className="btn sm" onClick={() => ctx.openDialog(<TransferDialog ctx={ctx} from={a.handle} />)}>⇄ Transfer</button>
          <button className="btn sm bad" title="Închide sesiunea ACP și oprește supervizorul"
            onClick={() => ctx.act(() => ctx.api.stopAgent(sid, a.handle), `«${a.handle}» oprit.`)}>⏻ Oprește</button>
        </span></h3>

      <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 8 }}>
        <span className="vb">{a.appName}</span>
        {a.model && <span className="vb">model {a.model}</span>}
        {a.acpSessionId && <span className="vb" title={a.acpSessionId}>sesiune ACP {a.acpSessionId.slice(0, 12)}…</span>}
        {(a.capabilities || []).map((c) => <span key={c} className="vb">{c}</span>)}
      </div>

      {a.status === "autentificare" && (a.authMethods?.length || 0) > 0 && (
        <div className="perm-card">
          <b>🔑 Autentificare necesară</b>
          <div style={{ fontSize: 13.5, color: "var(--dim)", margin: "4px 0" }}>
            Login-ul e al uneltei; niciun secret nu trece prin canal/API. Metodele de tip terminal se rulează manual.</div>
          <div style={{ display: "flex", gap: 5, flexWrap: "wrap" }}>
            {a.authMethods!.map((m) => (
              <button key={m.id} className="btn sm pri" disabled={m.type === "terminal"}
                title={m.type === "terminal" ? "Metodă terminal — ruleaz-o manual în unealtă" : ""}
                onClick={() => ctx.act(() => ctx.api.authenticateAgent(sid, a.handle, m.id), "Autentificare pornită.")}>
                {m.name}{m.type === "terminal" ? " (terminal)" : ""}</button>
            ))}
          </div>
        </div>
      )}

      {a.plan.length > 0 && (
        <div style={{ marginBottom: 10 }}>
          <div style={{ fontSize: 12, fontWeight: 700, color: "var(--dim)", textTransform: "uppercase", marginBottom: 4 }}>Planul agentului</div>
          {a.plan.map((s, i) => (
            <div key={i} style={{ fontSize: 14, color: s.status === "completed" ? "var(--dim)" : "var(--txt)" }}>
              {s.status === "completed" ? "☑" : s.status === "in_progress" ? "◐" : "☐"} {s.text}
            </div>
          ))}
        </div>
      )}

      {a.thought && (
        <div style={{ marginBottom: 10, fontSize: 13.5, color: "var(--dim)", fontStyle: "italic" }}>
          💭 {a.thought}</div>
      )}

      {a.toolCalls.length > 0 && (
        <div style={{ marginBottom: 10 }}>
          <div style={{ fontSize: 12, fontWeight: 700, color: "var(--dim)", textTransform: "uppercase", marginBottom: 4 }}>
            Tool calls recente</div>
          {a.toolCalls.slice(-8).map((tc) => (
            <div key={tc.id} className="toolcall">
              <span className={`vb ${tc.status === "completed" ? "ok" : tc.status === "failed" ? "bad" : "warn"}`}>
                {tc.status === "completed" ? "✔" : tc.status === "failed" ? "✖" : "⏳"}</span>
              <div style={{ flex: 1, minWidth: 0 }}>
                <b>{tc.title}</b> <span style={{ color: "var(--dim)" }}>{tc.kind}</span>
                {tc.location && <> · <code className="cmd">{tc.location}</code></>}
                {tc.diff && (
                  <div className="diff-preview">
                    <b>{tc.diff.path}</b> <span style={{ color: "var(--ok)" }}>+{tc.diff.added}</span>{" "}
                    <span style={{ color: "var(--bad)" }}>-{tc.diff.removed}</span>
                    {"\n"}{tc.diff.preview}
                  </div>
                )}
              </div>
              <time style={{ fontSize: 12, color: "var(--dim2)" }}>{rel(tc.at)}</time>
            </div>
          ))}
        </div>
      )}

      {(a.configOptions.length > 0 || (a.acpModes?.length || 0) > 0) && (
        <div style={{ display: "flex", gap: 10, flexWrap: "wrap", marginBottom: 10 }}>
          {a.configOptions.map((opt) => (
            <label key={opt.id} style={{ fontSize: 13.5, color: "var(--dim)", display: "flex", gap: 6, alignItems: "center" }}>
              {opt.label}:
              {opt.type === "boolean" ? (
                <input type="checkbox" checked={opt.value === true} onChange={(e) => ctx.act(
                  () => ctx.api.setAgentConfig(sid, a.handle, opt.id, e.target.checked),
                  `${opt.label} → ${e.target.checked ? "da" : "nu"}`)} />
              ) : (
                <select value={String(opt.value)} onChange={(e) => ctx.act(
                  () => ctx.api.setAgentConfig(sid, a.handle, opt.id, e.target.value),
                  `${opt.label} → ${e.target.value}`)}>
                  {[...new Set(opt.options.map((o) => o.group || ""))].map((g) => g ? (
                    <optgroup key={g} label={g}>
                      {opt.options.filter((o) => o.group === g).map((o) => (
                        <option key={o.value} value={o.value}>{o.label}</option>))}
                    </optgroup>
                  ) : opt.options.filter((o) => !o.group).map((o) => (
                    <option key={o.value} value={o.value}>{o.label}</option>)))}
                </select>
              )}
            </label>
          ))}
          {(a.acpModes?.length || 0) > 0 && (
            <label style={{ fontSize: 13.5, color: "var(--dim)", display: "flex", gap: 6, alignItems: "center" }}>
              Mod ACP:
              <select value={a.currentAcpMode || ""} onChange={(e) => ctx.act(
                () => ctx.api.setAgentAcpMode(sid, a.handle, e.target.value), `Mod ACP → ${e.target.value}`)}>
                {a.acpModes!.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
              </select>
            </label>
          )}
        </div>
      )}

      <div className="row" style={{ alignItems: "flex-end" }}>
        <div style={{ flex: 1, minWidth: 260 }}>
          <div style={{ fontSize: 12.5, color: "var(--warn)", fontWeight: 600, marginBottom: 3 }}>
            ⚠ Prompt direct ACP — NU se postează în canal; răspunsul agentului ajunge în canal ca mesaj.</div>
          <textarea rows={3} value={prompt} onChange={(e) => setPrompt(e.target.value)}
            placeholder={`Prompt direct către ${a.handle}… (Ctrl+Enter trimite)`}
            style={{ width: "100%", background: "var(--panel2)", border: "1px solid var(--line)", borderRadius: 8, padding: 8 }}
            onKeyDown={(e) => {
              if ((e.ctrlKey || e.metaKey) && e.key === "Enter" && prompt.trim()) {
                e.preventDefault();
                ctx.act(async () => { await ctx.api.promptAgent(sid, a.handle, prompt.trim()); setPrompt(""); },
                  "Prompt trimis prin ACP (nepostat în canal).");
              }
            }} />
        </div>
        <button className="btn pri" disabled={!prompt.trim()}
          onClick={() => ctx.act(async () => { await ctx.api.promptAgent(sid, a.handle, prompt.trim()); setPrompt(""); },
            "Prompt trimis prin ACP (nepostat în canal).")}>Trimite prin ACP</button>
      </div>

      <div className="row">
        <label style={{ fontSize: 13.5, color: "var(--dim)" }}>Comandă slash:</label>
        <input className="inp" placeholder="/compact, /review …" value={slash}
          onChange={(e) => setSlash(e.target.value)} style={{ flex: 1, minWidth: 160 }}
          list={`slash-${a.handle}`} />
        <datalist id={`slash-${a.handle}`}>
          {a.slashCommands.map((c) => <option key={c.name} value={"/" + c.name}>{c.description}</option>)}
        </datalist>
        <button className="btn sm" disabled={!slash.trim()} onClick={() => {
          const m = slash.trim().replace(/^\//, "").match(/^(\S+)\s*(.*)$/);
          if (!m) return;
          ctx.act(async () => { await ctx.api.slashAgent(sid, a.handle, m[1], m[2]); setSlash(""); },
            `/${m[1]} trimisă.`);
        }}>Rulează</button>
        {a.slashCommands.length > 0 && (
          <span style={{ fontSize: 12.5, color: "var(--dim)" }}>
            anunțate: {a.slashCommands.map((c) => "/" + c.name).join(" ")}</span>
        )}
      </div>

      {sessions && sessions.length > 0 && (
        <div style={{ marginTop: 10 }}>
          <div style={{ fontSize: 12, fontWeight: 700, color: "var(--dim)", textTransform: "uppercase", marginBottom: 4 }}>
            Sesiunile ACP ale agentului (mapate pe sesiunea de canal)</div>
          {sessions.map((s) => (
            <div key={s.acpSessionId} className="item" style={{ padding: "6px 10px" }}>
              <div className="itmain">
                <div className="ithead">
                  <code className="cmd">{s.acpSessionId.slice(0, 16)}…</code>
                  {s.active && <span className="vb ok">activă</span>}
                  <span className="vb">{s.source}</span>
                  {s.title && <span>{s.title}</span>}
                  <time>{rel(s.updatedAt)}</time>
                </div>
              </div>
              <div style={{ display: "flex", gap: 4 }}>
                <button className="btn sm" title="session/load — istoricul se reia ca evenimente"
                  onClick={() => ctx.act(() => ctx.api.agentSessionAction(sid, a.handle, "incarca", s.acpSessionId), "Încărcare cerută.")}>Încarcă</button>
                <button className="btn sm" title="session/resume — fără reluarea istoricului"
                  onClick={() => ctx.act(() => ctx.api.agentSessionAction(sid, a.handle, "reia", s.acpSessionId), "Reluare cerută.")}>Reia</button>
                <button className="btn sm" title="session/fork"
                  onClick={() => ctx.act(() => ctx.api.agentSessionAction(sid, a.handle, "bifurca", s.acpSessionId), "Bifurcare cerută.")}>Bifurcă</button>
                <button className="btn sm" title="session/close"
                  onClick={() => ctx.act(() => ctx.api.agentSessionAction(sid, a.handle, "inchide", s.acpSessionId), "Închidere cerută.")}>Închide</button>
              </div>
            </div>
          ))}
          <button className="btn sm" onClick={() => ctx.act(
            () => ctx.api.agentSessionAction(sid, a.handle, "noua"), "Sesiune ACP nouă cerută.")}>
            + Sesiune ACP nouă</button>
        </div>
      )}

      {(a.events?.length || 0) > 0 && (
        <div style={{ marginTop: 10 }}>
          <div style={{ fontSize: 12, fontWeight: 700, color: "var(--dim)", textTransform: "uppercase", marginBottom: 4 }}>
            Evenimente recente ale agentului</div>
          {a.events!.slice(0, 8).map((ev) => (
            <div key={ev.id} style={{ fontSize: 13, color: "var(--dim)", padding: "2px 0" }}>
              <span className="vb">{ev.type}</span> {ev.text} <time style={{ color: "var(--dim2)" }}>{rel(ev.at)}</time>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function RoutingCard({ ctx }: { ctx: ViewProps }) {
  const { snap } = ctx;
  const [taskType, setTaskType] = React.useState("");
  const [preset, setPreset] = React.useState(snap.apps[0]?.preset || "claude");
  const [model, setModel] = React.useState("");
  const [role, setRole] = React.useState("");
  const [budget, setBudget] = React.useState("");
  const [delegateType, setDelegateType] = React.useState("");
  const [delegateTask, setDelegateTask] = React.useState("");
  const app = snap.apps.find((x) => x.preset === preset);
  return (
    <div className="card">
      <h3><span>🧭 Rutare / delegare per tip de sarcină</span>
        <span className="vb">{snap.routingRules.length} reguli</span></h3>
      {snap.routingRules.map((r) => (
        <div key={r.taskType} className="item">
          <div className="itmain">
            <div className="ithead"><b>{r.taskType}</b><span className="vb">{r.preset}</span>
              {r.model && <span className="vb">{r.model}</span>}
              {r.role && <span className="vb">rol {r.role}</span>}
              {r.budget && <span className="vb">buget {r.budget}</span>}</div>
          </div>
          <button className="btn sm" onClick={() => { setDelegateType(r.taskType); }}>Delegă…</button>
          <button className="btn sm bad" title="Șterge regula"
            onClick={() => ctx.act(() => ctx.api.deleteRoutingRule(r.taskType), "Regulă ștearsă.")}>✕</button>
        </div>
      ))}
      {!snap.routingRules.length && (
        <div style={{ color: "var(--dim)", fontSize: 13.5, marginBottom: 8 }}>
          Nicio regulă încă. O regulă spune: sarcinile de tipul X merg la aplicația/modelul/rolul Y.</div>
      )}
      <div className="row">
        <input className="inp" placeholder="tip sarcină (ex. recenzie)" value={taskType}
          onChange={(e) => setTaskType(e.target.value)} style={{ width: 170 }} />
        <select value={preset} onChange={(e) => { setPreset(e.target.value as never); setModel(""); }}>
          {snap.apps.map((x) => <option key={x.preset} value={x.preset}>{x.name}</option>)}
        </select>
        <select value={model} onChange={(e) => setModel(e.target.value)}>
          <option value="">model implicit</option>
          {(app?.models || []).map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
        </select>
        <select value={role} onChange={(e) => setRole(e.target.value)}>
          <option value="">fără rol</option>
          {snap.roles.map((r) => <option key={r.id} value={r.id}>{r.id}</option>)}
        </select>
        <input className="inp" placeholder="buget (ex. 50000 tokeni)" value={budget}
          onChange={(e) => setBudget(e.target.value)} style={{ width: 170 }} />
        <button className="btn sm pri" disabled={!taskType.trim()} onClick={() => ctx.act(async () => {
          await ctx.api.setRoutingRule({
            taskType: taskType.trim(), preset, model: model || undefined,
            role: role || undefined, budget: budget || undefined,
          });
          setTaskType("");
        }, "Regulă salvată.")}>Salvează regula</button>
      </div>
      <div className="row">
        <input className="inp" placeholder="tip sarcină de delegat" value={delegateType}
          onChange={(e) => setDelegateType(e.target.value)} style={{ width: 190 }} />
        <input className="inp" placeholder="sarcina concretă…" value={delegateTask}
          onChange={(e) => setDelegateTask(e.target.value)} style={{ flex: 1 }} />
        <button className="btn sm pri" disabled={!delegateType.trim() || !delegateTask.trim()}
          onClick={() => ctx.act(async () => {
            await ctx.api.delegate(ctx.sid, delegateType.trim(), delegateTask.trim());
            setDelegateTask("");
          }, "Delegat — agentul potrivit pornește sau primește prompt.")}>Delegă</button>
      </div>
    </div>
  );
}
