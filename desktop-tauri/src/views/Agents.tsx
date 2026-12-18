import React from "react";
import type { ViewProps } from "../components/context";
import type { Snapshot } from "../api/types";
import { Avatar, Badge, Bar, Empty, Field, SectionTitle, StatusDot, STATUS_LABEL } from "../components/ui";
import { fmtNum, fmtTime } from "../lib/format";
import { budgetFraction, budgetLevel, usageTotal, PERMISSION_MODES, type AgentSessionInfo, type AppInfo, type PermissionMode, type Preset } from "../api/types";

const APP_LABEL: Record<string, string> = {
  claude: "Claude Code", antigravity: "Antigravity", opencode: "OpenCode",
  zcode: "ZCode", codex: "Codex", gemini: "Gemini CLI",
};

/** Ecranul inimă: aplicațiile detectate, modelele lor, invitarea și gestionarea agenților. */
export function AgentsView({ snap, api, sid, act }: ViewProps) {
  const [selPreset, setSelPreset] = React.useState<Preset>("claude");
  const [selModel, setSelModel] = React.useState<string>("");
  const [handle, setHandle] = React.useState("");
  const [role, setRole] = React.useState("executor");
  const [mode, setMode] = React.useState(snap.session.mode || "implementare");
  const [inviteType, setInviteType] = React.useState("executor");
  const [trust, setTrust] = React.useState("scriere-rezervata");
  const [budget, setBudget] = React.useState("");
  const [task, setTask] = React.useState("");
  const [selAgent, setSelAgent] = React.useState<string>("");
  const [prompt, setPrompt] = React.useState("");
  const [inviteText, setInviteText] = React.useState("");
  const [permMode, setPermMode] = React.useState<PermissionMode>("intreaba");
  const [history, setHistory] = React.useState<AgentSessionInfo[]>([]);

  const app: AppInfo | undefined = snap.apps.find((a) => a.preset === selPreset) ?? snap.apps[0];
  const agent = snap.agents.find((a) => a.handle === selAgent) ?? snap.agents[0];
  React.useEffect(() => {
    if (agent) api.listAgentSessions(sid, agent.handle).then(setHistory).catch(() => setHistory([]));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [agent?.handle]);

  const pickApp = (a: AppInfo) => {
    setSelPreset(a.preset);
    setSelModel(a.models.find((m) => m.current)?.id ?? a.models[0]?.id ?? "");
    if (!handle) setHandle(`${a.preset}-${role}`);
  };

  const invite = () => act(async () => {
    if (!app) throw new Error("Nicio aplicație selectată");
    const h = handle.trim() || `${app.preset}-${role}`;
    await api.inviteAgent(sid, {
      preset: app.preset, model: selModel, handle: h, role, mode, inviteType, trust,
      budgetTokens: budget ? Number(budget) : undefined, task, permissionMode: permMode,
    });
    setSelAgent(h); setTask("");
  }, "Agent invitat — pornește prin ACP, invitația tipizată e primul prompt");

  return (
    <div>
      <h2 className="view-title">Agenți și modele</h2>
      <p className="view-sub">
        Aplicațiile descoperite automat pe acest calculator, modelele anunțate de fiecare
        prin ACP, invitare și gestionare completă din interfață. Ce nu e sondat încă e arătat
        ca atare — modelele nu se inventează.
      </p>
      <div className="row" style={{ marginBottom: 10 }}>
        <button className="btn sm" onClick={() => void act(async () => {
          for (const a of snap.apps.filter((x) => x.installed && !x.probed)) await api.connectApp(a.preset);
        }, "Sondare terminată pentru aplicațiile instalate")}>
          Sondează toate aplicațiile instalate
        </button>
        <span className="faint small">{snap.apps.filter((a) => a.installed).length}/{snap.apps.length} instalate · {snap.apps.filter((a) => a.probed).length} sondate</span>
      </div>

      <div className="grid grid-apps">
        {snap.apps.map((a) => (
          <div key={a.preset} className={`card app-card ${app?.preset === a.preset ? "selected" : ""}`}
            onClick={() => pickApp(a)}>
            <div className="app-head">
              <span className="name">{APP_LABEL[a.preset] ?? a.name}</span>
              {a.version && <span className="faint small">{a.version}</span>}
              <span className="grow" />
              {!a.installed && <Badge tone="bad">neinstalat</Badge>}
              {a.installed && !a.probed && <Badge tone="warn">nesondat</Badge>}
              {a.probed && a.auth === "conectat" && <Badge tone="ok">conectat</Badge>}
              {a.probed && a.auth === "neautentificat" && <Badge tone="warn">neautentificat</Badge>}
            </div>
            <div className="dim small">{a.description}</div>
            <div className="mono faint truncate" title={a.command}>{a.command}</div>

            {a.probed ? (
              <div className="models" role="radiogroup" aria-label={`Modele ${a.name}`}>
                {a.models.length === 0 && <span className="faint small">Agentul nu anunță opțiuni de model — se folosește modelul implicit al uneltei.</span>}
                {a.models.map((m) => (
                  <button key={m.id} role="radio" aria-checked={app?.preset === a.preset && selModel === m.id}
                    className={`model-row ${app?.preset === a.preset && selModel === m.id ? "sel" : ""}`}
                    onClick={(e) => { e.stopPropagation(); pickApp(a); setSelModel(m.id); }}>
                    <span className="radio" />
                    <span className="grow truncate">{m.label}</span>
                    {m.context && <span className="faint small">{m.context}</span>}
                    {m.current && <Badge tone="info">curent</Badge>}
                    {m.note && <span className="faint small">{m.note}</span>}
                  </button>
                ))}
              </div>
            ) : (
              <p className="faint small" style={{ margin: "8px 0" }}>
                Modele necunoscute până la sondare/pornire. Sondarea pornește procesul doar
                pentru <span className="mono">initialize</span> — fără prompt, fără consum de model.
              </p>
            )}

            {a.capabilities.length > 0 && (
              <div className="row" style={{ gap: 4 }}>
                {a.capabilities.map((c) => <Badge key={c}>{c}</Badge>)}
              </div>
            )}
            <div className="row" style={{ marginTop: 8 }}>
              <button className="btn sm" disabled={!a.installed}
                onClick={(e) => { e.stopPropagation(); void act(() => api.connectApp(a.preset), `${APP_LABEL[a.preset] ?? a.name} sondat — modelele anunțate sunt acum vizibile`); }}>
                {a.probed ? "↻ Sondează din nou" : "Conectează / sondează"}
              </button>
              {a.authMethods.length > 0 && <span className="faint small">autentificare: {a.authMethods.join(", ")}</span>}
            </div>
          </div>
        ))}
        {snap.apps.length === 0 && <Empty>Nucleul nu a expus încă presetările ACP (/api/v1/acp/presetari).</Empty>}
      </div>

      <SectionTitle>Invită un agent în sesiune</SectionTitle>
      <div className="card">
        <div className="invite-form">
          <Field label="Aplicație">
            <select value={app?.preset ?? ""} onChange={(e) => { const a = snap.apps.find((x) => x.preset === e.target.value); if (a) pickApp(a); }}>
              {snap.apps.map((a) => <option key={a.preset} value={a.preset}>{APP_LABEL[a.preset] ?? a.name}{a.installed ? "" : " (neinstalat)"}</option>)}
            </select>
          </Field>
          <Field label="Model">
            <select value={selModel} onChange={(e) => setSelModel(e.target.value)}>
              <option value="">{app?.probed ? "(implicitul uneltei)" : "(necunoscut — nesondat)"}</option>
              {app?.models.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
            </select>
          </Field>
          <Field label="Handle">
            <input type="text" value={handle} placeholder={`${selPreset}-${role}`} onChange={(e) => setHandle(e.target.value)} />
          </Field>
          <Field label="Tip de invitație">
            <select value={inviteType} onChange={(e) => setInviteType(e.target.value)}>
              {snap.inviteTypes.map((t) => <option key={t}>{t}</option>)}
            </select>
          </Field>
          <Field label="Rol">
            <select value={role} onChange={(e) => setRole(e.target.value)}>
              {snap.roles.map((r) => <option key={r.id} value={r.id} title={r.description}>{r.id}</option>)}
            </select>
          </Field>
          <Field label="Mod de lucru">
            <select value={mode} onChange={(e) => setMode(e.target.value)}>
              {snap.modes.map((m) => <option key={m}>{m}</option>)}
            </select>
          </Field>
          <Field label="Încredere (contract)">
            <select value={trust} onChange={(e) => setTrust(e.target.value)}>
              {snap.trustLevels.map((t) => <option key={t}>{t}</option>)}
            </select>
          </Field>
          <Field label="Mod de permisiune">
            <select value={permMode} onChange={(e) => setPermMode(e.target.value as PermissionMode)}
              title={PERMISSION_MODES.find((m) => m.id === permMode)?.hint}>
              {PERMISSION_MODES.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
            </select>
          </Field>
          <Field label="Buget (tokeni, opțional)">
            <input type="number" value={budget} placeholder="ex. 500000" onChange={(e) => setBudget(e.target.value)} />
          </Field>
          <div className="wide">
            <Field label="Sarcina (primul prompt, după invitația tipizată)">
              <textarea rows={2} value={task} onChange={(e) => setTask(e.target.value)}
                placeholder="Ex.: implementează A5 (elicitation) în lib/, cu teste; rezervă fișierele înainte să editezi" />
            </Field>
          </div>
        </div>
        <div className="row" style={{ marginTop: 10 }}>
          <button className="btn primary" onClick={invite} disabled={!app?.installed}>
            Invită {handle.trim() || `${selPreset}-${role}`}{selModel ? ` · ${selModel}` : ""}
          </button>
          <button className="btn" onClick={() => void act(async () => {
            setInviteText(await api.invitationText(sid, handle.trim() || `${selPreset}-${role}`, role));
          })}>Vezi textul invitației</button>
          <span className="faint small">Permisiunile trec prin contract + mod + rezervări; ireversibilul ajunge la tine.</span>
        </div>
        {inviteText && <pre className="diff" style={{ marginTop: 10, maxHeight: 220, overflowY: "auto" }}>{inviteText}</pre>}
      </div>

      <RoutingSection snap={snap} api={api} sid={sid} act={act} />

      <SectionTitle right={<span className="faint small">{snap.agents.length} agenți în sesiune</span>}>
        Agenții sesiunii
      </SectionTitle>
      {snap.agents.length === 0 ? <Empty>Niciun agent ACP pornit în sesiunea asta. Invită unul mai sus.</Empty> : (
        <div className="card" style={{ padding: 0, overflowX: "auto" }}>
          <table>
            <thead><tr>
              <th>Agent</th><th>Aplicație · model</th><th>Rol / mod</th><th>Stare</th>
              <th>Sarcina</th><th>Consum / buget</th><th>Acțiuni</th>
            </tr></thead>
            <tbody>
              {snap.agents.map((a) => {
                const frac = budgetFraction(a);
                return (
                  <tr key={a.handle} className={`clickable ${agent?.handle === a.handle ? "sel" : ""}`}
                    onClick={() => setSelAgent(a.handle)}>
                    <td><span className="row" style={{ gap: 6 }}><Avatar handle={a.handle} /><strong>{a.handle}</strong></span></td>
                    <td><div>{a.appName}</div><div className="faint small mono">{a.model || "model implicit"}</div></td>
                    <td><div>{a.role}</div><div className="faint small">{a.mode} · {a.inviteType}</div>
                      {a.permissionMode && <Badge tone={a.permissionMode === "deplin" ? "bad" : a.permissionMode === "plan" ? "info" : "neutral"}>
                        {PERMISSION_MODES.find((m) => m.id === a.permissionMode)?.label}</Badge>}</td>
                    <td><span className="row" style={{ gap: 6 }}><StatusDot status={a.status} />{STATUS_LABEL[a.status]}</span>
                      {a.acpSessionId && <div className="faint small mono">{a.acpSessionId}</div>}</td>
                    <td className="dim" style={{ maxWidth: 260 }}><span className="truncate" style={{ display: "block" }}>{a.task ?? "—"}</span></td>
                    <td>
                      <div className="mono small">{fmtNum(usageTotal(a.usage))} tok{a.usage.costUsd != null ? ` · $${a.usage.costUsd.toFixed(2)}` : ""}</div>
                      {frac !== null && <span className="row" style={{ gap: 5 }}><Bar fraction={frac} />
                        <span className={budgetLevel(a) === "ok" ? "faint small" : "small"} style={{ color: budgetLevel(a) === "depasit" ? "var(--bad)" : budgetLevel(a) === "atentie" ? "var(--warn)" : undefined }}>
                          {Math.round(frac * 100)}%</span></span>}
                    </td>
                    <td onClick={(e) => e.stopPropagation()}>
                      <span className="row" style={{ gap: 4, flexWrap: "nowrap" }}>
                        <button className="btn sm" title="Anulează turul curent (session/cancel)"
                          onClick={() => void act(() => api.cancelAgent(sid, a.handle), `Tur anulat pentru ${a.handle}`)}>Anulează</button>
                        <button className="btn sm danger" title="Închide sesiunea ACP și oprește supervizorul"
                          onClick={() => void act(() => api.stopAgent(sid, a.handle), `${a.handle} oprit`)}>Oprește</button>
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {agent && (
        <>
          <SectionTitle>Gestionare: {agent.handle}</SectionTitle>
          <div className="grid grid-2">
            <div className="card">
              <div className="row">
                <Avatar handle={agent.handle} size={28} />
                <div className="grow">
                  <strong>{agent.handle}</strong> <span className="dim">· {agent.appName} · {agent.model || "model implicit"}</span>
                  <div className="faint small">
                    pornit {fmtTime(agent.startedAt)} · încredere {agent.trust || "—"} ·
                    context {agent.usage.contextUsed != null ? `${fmtNum(agent.usage.contextUsed)}/${fmtNum(agent.usage.contextSize ?? 0)}` : "necunoscut"}
                  </div>
                </div>
                <StatusDot status={agent.status} /><span>{STATUS_LABEL[agent.status]}</span>
              </div>

              {agent.configOptions.length > 0 && (
                <div className="invite-form" style={{ marginTop: 10 }}>
                  {agent.configOptions.map((opt) => (
                    <Field key={opt.id} label={opt.label}>
                      <select value={opt.value} aria-label={`${opt.label} pentru ${agent.handle}`}
                        onChange={(e) => void act(() => api.setAgentConfig(sid, agent.handle, opt.id, e.target.value),
                          `${opt.label} → ${e.target.value}`)}>
                        {opt.options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                      </select>
                    </Field>
                  ))}
                </div>
              )}

              <div style={{ marginTop: 10 }}>
                <Field label={`Prompt direct prin ACP pentru ${agent.handle} (nu se postează în canal)`}>
                  <textarea rows={3} value={prompt} onChange={(e) => setPrompt(e.target.value)}
                    placeholder="Owner → agent anume, prin ACP. Echipa vede rezultatul în canal, nu o copie a mesajului. Ctrl+Enter trimite"
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && (e.ctrlKey || e.metaKey) && prompt.trim()) {
                        void act(() => api.promptAgent(sid, agent.handle, prompt), "Prompt trimis");
                        setPrompt("");
                      }
                    }} />
                </Field>
                <div className="row" style={{ marginTop: 6 }}>
                  <button className="btn primary" disabled={!prompt.trim()}
                    onClick={() => { void act(() => api.promptAgent(sid, agent.handle, prompt), "Prompt trimis"); setPrompt(""); }}>
                    Trimite prompt
                  </button>
                  {agent.slashCommands.map((c) => (
                    <button key={c.name} className="chip" title={c.description}
                      onClick={() => setPrompt(`/${c.name}${c.inputHint ? " " : ""}`)}>/{c.name}</button>
                  ))}
                </div>
              </div>
              <TransferBox snap={snap} agent={agent} api={api} sid={sid} act={act} />
            </div>

            <div className="card">
              <strong>Planul agentului</strong>
              {agent.plan.length === 0 && <p className="faint small">Niciun plan anunțat încă (plan update ACP).</p>}
              {agent.plan.map((p, i) => (
                <div key={i} className={`plan-step ${p.status}`}>
                  <span>{p.status === "completed" ? "✓" : p.status === "in_progress" ? "▶" : "○"}</span>{p.text}
                </div>
              ))}
              {agent.thought && <div className="thought">{agent.thought}</div>}
              <strong style={{ display: "block", marginTop: 10 }}>Istoricul conversațiilor ACP</strong>
              {history.length === 0 && <p className="faint small">Nicio sesiune ACP înregistrată încă.</p>}
              {history.map((h) => (
                <div key={h.acpSessionId} className="row small" style={{ marginTop: 4 }}>
                  <span className="mono faint">{h.acpSessionId}</span>
                  <span className="grow truncate">{h.title || "(fără titlu)"}</span>
                  <Badge>{h.source}</Badge>
                  {h.active && <Badge tone="ok">activă</Badge>}
                  <span className="faint">{fmtTime(h.updatedAt)}</span>
                </div>
              ))}
              <strong style={{ display: "block", marginTop: 10 }}>Activitate recentă</strong>
              {agent.toolCalls.length === 0 && <p className="faint small">Niciun tool call încă.</p>}
              {agent.toolCalls.slice(-5).reverse().map((t) => (
                <div key={t.id} className="toolcall">
                  <div className="row">
                    <Badge tone={t.status === "completed" ? "ok" : t.status === "failed" ? "bad" : "info"}>{t.kind}</Badge>
                    <span className="grow">{t.title}</span>
                    <span className="faint small">{fmtTime(t.at)}</span>
                  </div>
                  {t.location && <div className="mono faint">{t.location}</div>}
                  {t.diff && <div className="diff"><span className="add">+{t.diff.added}</span> <span className="del">−{t.diff.removed}</span> {t.diff.path}{"\n"}{t.diff.preview}</div>}
                </div>
              ))}
            </div>
          </div>
        </>
      )}
    </div>
  );
}

function TransferBox({ snap, agent, api, sid, act }: Pick<ViewProps, "snap" | "api" | "sid" | "act"> & { agent: Snapshot["agents"][number] }) {
  const [to, setTo] = React.useState("");
  const [preset, setPreset] = React.useState("claude");
  return (
    <div style={{ marginTop: 12, borderTop: "1px solid var(--border)", paddingTop: 10 }}>
      <strong className="small">Transfer către alt agent (fork / quota relay)</strong>
      <p className="faint small" style={{ margin: "3px 0 7px" }}>
        Contextul predat e starea canalului, nu transcriptul brut. Niciodată automat la
        limită de cotă — supervizorul propune prin blocaj, tu decizi.
      </p>
      <div className="row">
        <input type="text" placeholder="handle țintă (existent sau nou)" value={to}
          onChange={(e) => setTo(e.target.value)} className="grow" />
        <select value={preset} onChange={(e) => setPreset(e.target.value)} aria-label="Aplicația țintei noi">
          {snap.apps.map((a) => <option key={a.preset} value={a.preset}>{a.name}</option>)}
        </select>
        <button className="btn sm" disabled={!to.trim()}
          onClick={() => void act(() => api.transferAgent(sid, agent.handle, to.trim(), preset),
            `Transfer ${agent.handle} → ${to.trim()}`)}>
          Transferă
        </button>
      </div>
    </div>
  );
}

function RoutingSection({ snap, api, sid, act }: Pick<ViewProps, "snap" | "api" | "sid" | "act">) {
  const [taskType, setTaskType] = React.useState("");
  const [preset, setPreset] = React.useState("claude");
  const [role, setRole] = React.useState("executor");
  const [perm, setPerm] = React.useState<PermissionMode>("intreaba");
  const [delegateTask, setDelegateTask] = React.useState("");
  return (
    <>
      <SectionTitle>Rutare per tip de sarcină</SectionTitle>
      <div className="card">
        {snap.routingRules.length === 0 && <p className="faint small">Nicio regulă încă. O regulă spune: tipul ăsta de sarcină merge la aplicația/modelul/rolul ăsta.</p>}
        {snap.routingRules.map((r) => (
          <div key={r.taskType} className="row" style={{ padding: "3px 0" }}>
            <Badge tone="accent">{r.taskType}</Badge>
            <span>→ <strong>{r.preset}</strong>{r.model ? <span className="mono dim"> · {r.model}</span> : null}</span>
            <span className="dim small">{r.role ?? ""} · {r.trust ?? ""} · {r.permissionMode ?? ""}{r.budget ? ` · ${r.budget}` : ""}</span>
            <span className="grow" />
            <button className="btn sm" disabled={!delegateTask.trim()}
              onClick={() => void act(() => api.delegate(sid, r.taskType, delegateTask), `Delegat: ${r.taskType}`)}>
              Deleagă sarcina de mai jos
            </button>
            <button className="icon-btn" title="Șterge regula"
              onClick={() => void act(() => api.deleteRoutingRule(r.taskType), "Regulă ștearsă")}>🗑</button>
          </div>
        ))}
        <div className="invite-form" style={{ marginTop: 10 }}>
          <Field label="Sarcina de delegat (merge direct prin ACP la agentul rutat)">
            <input type="text" value={delegateTask} placeholder="ex. recenzie pe diff-ul curent"
              onChange={(e) => setDelegateTask(e.target.value)} />
          </Field>
          <Field label="Tip sarcină (regulă nouă)">
            <input type="text" value={taskType} placeholder="ex. recenzie" onChange={(e) => setTaskType(e.target.value)} />
          </Field>
          <Field label="Aplicație">
            <select value={preset} onChange={(e) => setPreset(e.target.value)}>
              {snap.apps.map((a) => <option key={a.preset} value={a.preset}>{a.name}</option>)}
            </select>
          </Field>
          <Field label="Rol">
            <select value={role} onChange={(e) => setRole(e.target.value)}>
              {snap.roles.map((r) => <option key={r.id}>{r.id}</option>)}
            </select>
          </Field>
          <Field label="Mod de permisiune">
            <select value={perm} onChange={(e) => setPerm(e.target.value as PermissionMode)}>
              {PERMISSION_MODES.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
            </select>
          </Field>
        </div>
        <button className="btn sm" style={{ marginTop: 9 }} disabled={!taskType.trim()}
          onClick={() => void act(() => api.setRoutingRule({ taskType: taskType.trim(), preset, role, permissionMode: perm }), "Regulă de rutare salvată")}>
          Salvează regula
        </button>
        <span className="faint small" style={{ marginLeft: 8 }}>
          Delegarea pornește agentul potrivit sau îi dă prompt scurt prin ACP dacă rulează deja.
        </span>
      </div>
    </>
  );
}
