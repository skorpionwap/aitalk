import React from "react";
import { ButonConfirmat } from "./Confirma";
import { AnunturiAgent, TerminaleAgent } from "./TerminaleAgent";
import type { ViewProps } from "../components/context";
import type { AgentInstance, AgentSessionInfo } from "../api/types";
import { PERMISSION_MODES, budgetFraction, budgetLevel } from "../api/types";
import { Avatar, Icon, STATUS_LABEL, colorOf } from "../components/ui";
import { InviteAgentDialog, TransferDialog } from "../components/Dialogs";
import { PermissionCards } from "./Acum";
import { rel } from "../lib/md";

/* 🤖 Agenți ACP — anatomia din prototipul aprobat: „Instanțe în sesiune” ca .prow,
   „Aplicații ACP descoperite” ca .acard pe presetări. Sondează, invitat din presetare,
   autentificare, configurare, sesiuni ACP și oprire rămân exact ca înainte.
   Chat comun: canalul de așteptare trezește agenții la orice mesaj, @handle e adresare — secțiunile „Prompt direct
   ACP” și „Rutare / delegare” sunt eliminate (concept scoase din backend prin decizie owner). */

const fmtTok = (n: number) => n >= 1_000_000 ? `${(n / 1_000_000).toFixed(2)}M`
  : n >= 1_000 ? `${(n / 1_000).toFixed(1)}k` : String(n);

const ACTIV_STATUS = new Set(["liber", "lucreaza", "asteapta-permisiune", "asteapta-raspuns"]);
const TASK_PRIO: Record<string, number> = { in_lucru: 0, blocaj: 1, de_verificat: 2, preluata: 3 };

function trezireText(a: AgentInstance): string {
  if (a.preset === "ollama") return "doar la mențiune";
  const t = String(a.trezire || "mereu");
  if (t === "chemat") return "doar când e chemat";
  if (t === "dirijat") return "dirijat";
  return "la orice mesaj";
}

function sarcinaActiva(tasks: ViewProps["snap"]["tasks"], handle: string) {
  const cands = tasks.filter((t) => t.lane === handle && t.state in TASK_PRIO);
  cands.sort((x, y) => (TASK_PRIO[x.state] ?? 9) - (TASK_PRIO[y.state] ?? 9));
  return cands[0] || null;
}

function cotaText(a: AgentInstance): string {
  const f = a.cota?.ferestre?.find((x) => x.procent != null) || a.cota?.ferestre?.[0];
  if (!f) return "cotă: neraportată";
  const pct = f.procent != null ? `${f.procent}%` : "—";
  return `cotă: ${pct}${f.reset ? ` (reset ${rel(f.reset)})` : ""}`;
}

export function AgentsView({ ctx, doarAplicatii }: { ctx: ViewProps; doarAplicatii?: boolean }) {
  const { snap } = ctx;
  const [selected, setSelected] = React.useState<string | null>(
    () => new URLSearchParams(location.search).get("agent"));
  const sel = snap.agents.find((a) => a.handle === selected) || snap.agents[0] || null;
  const installed = snap.apps.filter((a) => a.installed).length;

  return (
    <div className="view on" data-v="agenti">
      {!doarAplicatii && <>
      <PermissionCards ctx={ctx} />

      <div className="vhead">
        <h1><Icon name="bot" className="s20" />Echipa <span style={{ fontSize: 13, fontWeight: 400, color: "var(--dim)", marginLeft: 8 }}>(Agenți ACP)</span></h1>
        <span className="sub">adaptoare instalate · instanțe active în sesiune</span>
        <span className="sp" />
        <button className="btn pri" onClick={() => ctx.openDialog(<InviteAgentDialog ctx={ctx} />)}>
          <Icon name="plus" className="s14" />Invită agent ACP</button>
      </div>

      {(snap.consultantUltimContact || snap.participants.some((p) => p.handle === "consilier-web" && p.status !== "eliminat")) && (
        <div data-testid="consultant-web-contact" className="item" style={{ marginBottom: 8 }}>
          <div className="itmain">
            <div className="ithead">
              <b>🌐 Consilier Web (extensie Chrome)</b>
              <span className={`vb ${snap.consultantUltimContact ? "ok" : "warn"}`}>
                ultimul contact: {snap.consultantUltimContact ? rel(snap.consultantUltimContact) : "fără contact recent"}
              </span>
            </div>
          </div>
        </div>
      )}

      {/* ── Instanțe în sesiune ── */}
      <details className="panel" open>
        <summary>
          <span className="lbl">Instanțe în sesiune</span>
          <span className="cnt">{snap.agents.length} · {snap.agents.filter((a) => ["liber", "lucreaza", "asteapta-permisiune", "asteapta-raspuns"].includes(a.status)).length} activi</span>
          <Icon name="chd" className="s14 chev" />
        </summary>
        <div className="pbody" style={{ paddingTop: 6 }}>
          {!snap.agents.length && (
            <div style={{ color: "var(--dim)", fontSize: 14 }}>
              Niciun agent ACP pornit în sesiunea asta. Invită unul de mai jos — primește invitația tipizată ca prim prompt,
              cu contractul, rolul și modul alese.</div>
          )}
          {snap.agents.map((a) => {
            const frac = budgetFraction(a);
            const lvl = budgetLevel(a);
            const ctxTxt = a.usage.contextUsed != null
              ? `context ${fmtTok(a.usage.contextUsed)}${a.usage.contextSize ? `/${fmtTok(a.usage.contextSize)}` : ""} tokeni`
              : "context neraportat";
            const conectatTxt = ACTIV_STATUS.has(a.status)
              ? "conectat"
              : `neconectat (${STATUS_LABEL[a.status] || a.status})`;
            const contactRaw = a.ultimContact || a.turDe;
            const contactTxt = contactRaw ? `ultim contact ${rel(contactRaw)}` : "ultim contact: —";
            const tAct = sarcinaActiva(snap.tasks, a.handle);
            const sarcinaTxt = tAct ? `sarcină: ${tAct.id} (${tAct.state})` : "sarcină: niciuna";
            return (
              <div key={a.handle} className="prow" style={{ cursor: "pointer" }}
                onClick={() => setSelected(a.handle)}
                onContextMenu={(e) => ctx.ctxMenu(e, a.handle, [
                  { label: "Gestionează", icon: "search", fn: () => setSelected(a.handle) },
                  { label: "Anulează turul curent", icon: "stop", fn: () => ctx.act(() => ctx.api.cancelAgent(ctx.sid, a.handle), "Anulare cerută.") },
                  { label: "⇄ Transferă contextul", fn: () => ctx.openDialog(<TransferDialog ctx={ctx} from={a.handle} />) },
                  "---",
                  { label: "Oprește agentul…", icon: "power", danger: true, fn: () => setSelected(a.handle) },
                ])}>
                <Avatar handle={a.handle} color={colorOf(snap, a.handle)} />
                <div className="pi" style={{ minWidth: 0 }}>
                  <div className="pn">
                    <b style={{ "--c": colorOf(snap, a.handle) } as React.CSSProperties}>{a.handle}</b>
                    <span>{a.appName}{a.model ? ` · ${a.model}` : ""}{a.role ? ` · ${a.role}` : ""}</span>
                  </div>
                  <div className="rsv" data-testid={`gata-de-lucru-${a.handle}`} title="fapte curente (fără stări deduse)">
                    {conectatTxt} · trezire: {trezireText(a)} · {contactTxt} · {sarcinaTxt} · {ctxTxt} · {cotaText(a)}
                  </div>
                  <div className="rsv" title="mod și consum">
                    acces: {PERMISSION_MODES.find((p) => p.id === a.permissionMode)?.label || a.permissionMode || "Întreabă"}
                    {a.cwd ? ` · ${a.cwd}` : ""}
                    {a.usage.costUsd != null ? ` · $${a.usage.costUsd.toFixed(2)}` : ""}
                    {a.startedAt ? ` · pornit ${rel(a.startedAt)}` : ""}
                  </div>
                  {a.task && <div className="ittxt" style={{ fontSize: 13.5, marginTop: 3 }}>{a.task}</div>}
                  {a.budgetWarning && <div style={{ fontSize: 12.5, color: "var(--warn)", fontWeight: 600, marginTop: 3 }}>⚠ {a.budgetWarning}</div>}
                </div>
                <span className="pr">
                  {frac !== null && (
                    <span className="bar6" title={`${Math.round(frac * 100)}% din buget`}>
                      <i className={lvl === "depasit" ? "bad" : lvl === "atentie" ? "warn" : ""}
                        style={{ width: `${Math.min(100, frac * 100)}%` }} />
                    </span>
                  )}
                  <span className={`vchip ${a.status === "eroare" || a.status === "mort" ? "bad"
                    : a.status.startsWith("asteapta") || a.status === "autentificare" ? "warn"
                    : a.status === "oprit" ? "" : "ok"}`}>{STATUS_LABEL[a.status]}</span>
                  <button className="ibtn" title="Configurație" aria-label={`Configurație pentru ${a.handle}`}
                    onClick={(e) => { e.stopPropagation(); setSelected(a.handle); }}>
                    <Icon name="sliders" className="s15" />
                  </button>
                </span>
              </div>
            );
          })}
        </div>
      </details>

      {sel && <AgentManage ctx={ctx} agent={sel} key={sel.handle} />}
      </>}

      {/* ── Aplicații ACP descoperite ── */}
      <details className="panel" open={!doarAplicatii}>
        <summary>
          <span className="lbl">Aplicații ACP descoperite ({snap.apps.length})</span>
          <span className="cnt">{installed} instalate · {snap.apps.length - installed} lipsă</span>
          <Icon name="chd" className="s14 chev" />
        </summary>
        <div className="pbody" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(300px,1fr))", gap: 10, paddingTop: 10 }}>
          {snap.apps.map((app) => (
            <div key={app.preset} className="acard" style={{ margin: 0 }}>
              <div className="acard-h">
                <b>{app.name}</b>
                <span className={`vchip ${app.installed ? "ok" : "bad"}`}>{app.installed ? "✔ instalat" : "✗ lipsă din PATH"}</span>
                {app.version && <span className="note">adaptor {app.version}</span>}
                <span className="note">{app.probed ? "sondat" : "nesondat"}</span>
              </div>
              <div className="atxt" style={{ fontSize: 12.5, color: "var(--dim)" }}>{app.description}</div>
              <div className="rsv" style={{ marginTop: 6 }}><code className="cmd">{app.command}</code></div>
              {app.probed ? (
                <>
                  <div className="rsv" style={{ marginTop: 6 }}>
                    {app.models.length
                      ? app.models.map((m) => (
                        <span key={m.id} className={`vb${m.current ? " ok" : ""}`} style={{ marginRight: 4 }}
                          title={m.note || m.id}>{m.label}{m.context ? ` · ${m.context}` : ""}</span>
                      ))
                      : "niciun model anunțat — modelul implicit al uneltei"}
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
                <div style={{ fontSize: 13, color: "var(--dim)", marginTop: 4 }}>
                  Modele și capabilități necunoscute până la sondare/pornire — nu inventăm liste.</div>
              )}
              <div className="acard-act">
                <button className="btn" disabled={!app.installed}
                  title="Pornește procesul doar pentru initialize + descoperire; nu se trimite niciun prompt, nu se consumă modelul"
                  onClick={() => ctx.act(() => ctx.api.connectApp(app.preset),
                    `Sondare ${app.name} încheiată.`)}><Icon name="search" className="s14" />Sondează</button>
                <button className="btn pri" disabled={!app.installed}
                  onClick={() => ctx.openDialog(<InviteAgentDialog ctx={ctx} preset0={app.preset} />)}>
                  <Icon name="plus" className="s14" />Invită cu {app.name}</button>
              </div>
            </div>
          ))}
        </div>
      </details>
    </div>
  );
}

export function AgentManage({ ctx, agent, faraOprire }: {
  ctx: ViewProps; agent: AgentInstance; faraOprire?: boolean;
}) {
  const { snap, sid } = ctx;
  const [slash, setSlash] = React.useState("");
  const [detail, setDetail] = React.useState<Partial<AgentInstance> | null>(null);
  const [sessions, setSessions] = React.useState<AgentSessionInfo[] | null>(null);
  const [editOpen, setEditOpen] = React.useState(false);
  const [editPreset, setEditPreset] = React.useState<AgentInstance["preset"]>(agent.preset);
  const [editModel, setEditModel] = React.useState(agent.configDorita?.model || agent.model || "");
  const [editModAcp, setEditModAcp] = React.useState(agent.configDorita?.modAcp || agent.currentAcpMode || "");
  const [editRol, setEditRol] = React.useState(agent.role || "");
  const [editCwd, setEditCwd] = React.useState(agent.cwd || "");
  const [editPerm, setEditPerm] = React.useState<NonNullable<AgentInstance["permissionMode"]>>(agent.permissionMode || "intreaba");
  const [editTrezire, setEditTrezire] = React.useState<NonNullable<AgentInstance["trezire"]>>(agent.trezire || "mereu");

  React.useEffect(() => {
    let live = true;
    ctx.api.listAgentSessions(sid, agent.handle).then((s) => { if (live) setSessions(s); }).catch(() => setSessions([]));
    return () => { live = false; };
  }, [ctx.api, agent.handle, sid, snap.counts.c]);

  // detaliul (unelte, plan, evenimente) se recitește la orice instantaneu nou, nu doar
  // la mesaje noi în chat: activitatea agentului se schimbă fără să se scrie nimic
  React.useEffect(() => {
    let live = true;
    ctx.api.agentDetail(sid, agent.handle).then((d) => { if (live) setDetail(d); }).catch(() => {});
    return () => { live = false; };
  }, [ctx.api, agent.handle, sid, snap]);

  // detaliul completează doar ce snapshotul nu are proaspăt (plan/toolCalls/
  // evenimente/sesiuni) — statusul/modelul/contextul vin din snapshot (E-M17)
  const a: AgentInstance = { ...agent,
    plan: detail?.plan?.length ? detail.plan : agent.plan,
    toolCalls: detail?.toolCalls?.length ? detail.toolCalls : agent.toolCalls,
    events: detail?.events?.length ? detail.events : agent.events,
    authMethods: agent.authMethods?.length ? agent.authMethods : detail?.authMethods,
    capabilities: agent.capabilities?.length ? agent.capabilities : detail?.capabilities };

  return (
    <details className="panel" open style={{ marginBottom: 12 }}>
      <summary>
        <span className="lbl"><Icon name="sliders" className="s14" />Gestionare — {a.handle}</span>
        <span className={`vchip ${a.status === "eroare" || a.status === "mort" ? "bad"
          : a.status.startsWith("asteapta") || a.status === "autentificare" ? "warn"
          : a.status === "oprit" ? "" : "ok"}`}>{STATUS_LABEL[a.status]}</span>
        <Icon name="chd" className="s14 chev" />
      </summary>
      <div className="pbody">
        <div className="acard-act" style={{ marginTop: 0 }}>
          {!faraOprire && <button className="btn" title="session/cancel pe turul curent"
            onClick={() => ctx.act(() => ctx.api.cancelAgent(sid, a.handle), "Anulare cerută.")}><Icon name="stop" className="s14" /> Anulează turul</button>}
          <button className="btn" onClick={() => ctx.openDialog(<TransferDialog ctx={ctx} from={a.handle} />)}>⇄ Transfer</button>
          {!faraOprire && <ButonConfirmat className="btn bad" title="Închide sesiunea ACP și oprește supervizorul (a doua apăsare confirmă)"
            onConfirm={() => ctx.act(() => ctx.api.stopAgent(sid, a.handle), `«${a.handle}» oprit (procesul s-a încheiat).`)}><Icon name="power" className="s14" /> Oprește</ButonConfirmat>}
        </div>

        <div style={{ display: "flex", gap: 6, flexWrap: "wrap", margin: "8px 0" }}>
          <span className="vb">{a.appName}</span>
          {a.model && <span className="vb">model {a.model}</span>}
          {a.acpSessionId && <span className="vb" title={a.acpSessionId}>sesiune ACP {a.acpSessionId.slice(0, 12)}…</span>}
          {(a.capabilities || []).map((c) => <span key={c} className="vb">{c}</span>)}
        </div>
        {a.detalii && (
          <div className="vb warn" style={{ whiteSpace: "normal", marginBottom: 8 }}>
            ⚠ {a.detalii}
          </div>
        )}

        {/* Lot 7: fapte de activitate — doar ce se măsoară, fără interpretare */}
        {(a.turDe || a.ultimContact) && (
          <div style={{ display: "flex", gap: 6, alignItems: "center", marginTop: 8, flexWrap: "wrap" }}>
            {a.turDe && <span className="vb" title={`Tur pornit ${rel(a.turDe)}${a.unealta ? ` · unealtă: ${a.unealta}` : ""}`}>
              <Icon name="refresh" className="s14" /> tur în curs · {rel(a.turDe)}{a.unealta ? ` · ${a.unealta.slice(0, 50)}` : ""}</span>}
            {!a.turDe && a.ultimContact && <span className="vb" title={`Ultimul semn: ${a.ultimContact}`}>ultim semn {rel(a.ultimContact)}</span>}
          </div>
        )}
        {/* Lot 6: când se trezește agentul — schimbabil live, efectiv de la următorul mesaj */}
        {a.preset === "ollama" ? (
          <div style={{ display: "flex", gap: 8, alignItems: "center", marginTop: 8, flexWrap: "wrap" }}>
            <button className="btn" title="Scoate modelul din memoria plăcii video; agentul rămâne pornit și îl reîncarcă la următoarea întrebare"
              onClick={() => ctx.act(() => ctx.api.slashAgent(sid, a.handle, "elibereaza"), "Modelul se scoate din memorie.")}>
              <Icon name="trash" className="s14" />Eliberează memoria</button>
            <span style={{ fontSize: 12.5, color: "var(--dim)" }}>se trezește când e chemat (@{a.handle}); ca secretar, și la mesajele tale către toți</span>
          </div>
        ) : (
        <div style={{ display: "flex", gap: 6, alignItems: "center", marginTop: 8, flexWrap: "wrap" }}>
          <span style={{ fontSize: 12.5, color: "var(--dim)" }}>Trezire:</span>
          <select value={a.trezire ?? "mereu"} style={{ padding: "3px 8px", fontSize: 12.5 }}
            onChange={(e) => ctx.act(async () => {
              await ctx.api.setAgentTrezire(sid, a.handle, e.target.value as NonNullable<AgentInstance["trezire"]>);
            }, e.target.value === "chemat"
              ? "Agentul se va trezi de acum doar când e chemat."
              : e.target.value === "dirijat"
              ? "Mesajele obișnuite vin grupat; owner-ul, mențiunile și blocajele trec imediat."
              : "Agentul se va trezi la orice mesaj.")}>
            <option value="mereu">la orice mesaj (principal)</option>
            <option value="chemat">doar când e chemat (verificator)</option>
            <option value="dirijat">dirijat (restul grupat)</option>
          </select>
        </div>
        )}

        {(a.status === "mort" || a.status === "eroare" || a.status === "oprit") && (() => {
          const modelOpt = a.configOptions.find((o) => o.id === "model" || /model/i.test(o.label));
          const presetApp = snap.apps.find((x) => x.preset === editPreset);
          const modelChoices = editPreset === a.preset && modelOpt?.options.length
            ? modelOpt.options
            : (presetApp?.models || []).map((m) => ({ value: m.id, label: m.label }));
          const modelUrmator = a.configDorita?.model || a.model || "(implicit)";
          const modUrmator = a.configDorita?.modAcp || a.currentAcpMode;
          const salveazaEdit = async () => {
            await ctx.api.editAgent(sid, a.handle, {
              preset: editPreset,
              model: editModel,
              modAcp: editPreset === a.preset && editModAcp ? editModAcp : undefined,
              rol: editRol,
              cwd: editCwd.trim(),
              modPermisiune: editPerm,
              trezire: editTrezire,
            });
            setEditOpen(false);
          };
          return (
            <div style={{ marginTop: 8 }}>
              <div className="rsv" data-testid={`la-repornire-${a.handle}`} style={{ marginBottom: 6 }}>
                La repornire: {a.preset} · model {modelUrmator}
                {modUrmator ? ` · mod ${modUrmator}` : ""}
                {a.trezire ? ` · trezire ${a.trezire}` : ""}
              </div>
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                <button className="btn pri"
                  title="Pornește agentul cu alegerile salvate și îi redă contextul canalului"
                  onClick={() => ctx.act(() => ctx.api.restartAgentContinue(sid, a.handle),
                    "Agentul se repornește cu configurația salvată; dacă nu poate relua, pornește o conversație nouă și te anunță în chat.")}>
                  <Icon name="refresh" className="s14" /> Repornește</button>
                <button className="btn"
                  title="Modifică modelul, presetarea sau setările care se aplică la următoarea repornire"
                  onClick={() => {
                    if (!editOpen) {
                      setEditPreset(a.preset);
                      setEditModel(a.configDorita?.model || a.model || "");
                      setEditModAcp(a.configDorita?.modAcp || a.currentAcpMode || "");
                      setEditRol(a.role || "");
                      setEditCwd(a.cwd || "");
                      setEditPerm(a.permissionMode || "intreaba");
                      setEditTrezire(a.trezire || "mereu");
                    }
                    setEditOpen(!editOpen);
                  }}>Editează</button>
              </div>
              {editOpen && (
                <div className="acard" style={{ marginTop: 8 }}>
                  <div className="acard-h"><b>Configurație pentru repornire — {a.handle}</b></div>
                  <div className="dbody" style={{ padding: "6px 0" }}>
                    <div className="frow2">
                      <label htmlFor={`edit-preset-${a.handle}`}>Aplicație (la repornire)</label>
                      <select id={`edit-preset-${a.handle}`} value={editPreset}
                        onChange={(e) => {
                          const p = e.target.value as AgentInstance["preset"];
                          setEditPreset(p);
                          if (p !== a.preset) {
                            const pa = snap.apps.find((x) => x.preset === p);
                            setEditModel(pa?.models.find((m) => m.current)?.id || pa?.models[0]?.id || "");
                            setEditModAcp("");
                          }
                        }}>
                        {snap.apps.map((app) => (
                          <option key={app.preset} value={app.preset} disabled={!app.installed && app.preset !== a.preset}>
                            {app.name}{app.installed ? "" : " (neinstalat)"}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="frow2">
                      <label htmlFor={`edit-model-${a.handle}`}>Model (la repornire)</label>
                      {modelChoices.length > 0 ? (
                        <select id={`edit-model-${a.handle}`} value={editModel}
                          onChange={(e) => setEditModel(e.target.value)}>
                          <option value="">(implicit al uneltei)</option>
                          {editModel && !modelChoices.some((o) => o.value === editModel) && (
                            <option value={editModel}>{editModel}</option>
                          )}
                          {modelChoices.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                        </select>
                      ) : (
                        <input id={`edit-model-${a.handle}`} value={editModel}
                          placeholder="model implicit al uneltei"
                          onChange={(e) => setEditModel(e.target.value)} />
                      )}
                    </div>
                    {editPreset === a.preset && (a.acpModes?.length || 0) > 0 && (
                      <div className="frow2">
                        <label htmlFor={`edit-mod-${a.handle}`}>Mod ACP</label>
                        <select id={`edit-mod-${a.handle}`} value={editModAcp}
                          onChange={(e) => setEditModAcp(e.target.value)}>
                          <option value="">(neschimbat)</option>
                          {a.acpModes!.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
                        </select>
                      </div>
                    )}
                    <div className="frow2">
                      <label htmlFor={`edit-rol-${a.handle}`}>Rol</label>
                      <input id={`edit-rol-${a.handle}`} value={editRol} onChange={(e) => setEditRol(e.target.value)} />
                    </div>
                    <div className="frow2">
                      <label htmlFor={`edit-cwd-${a.handle}`}>Folder</label>
                      <input id={`edit-cwd-${a.handle}`} value={editCwd} onChange={(e) => setEditCwd(e.target.value)} />
                    </div>
                    <div className="frow2">
                      <label htmlFor={`edit-perm-${a.handle}`}>Acces</label>
                      <select id={`edit-perm-${a.handle}`} value={editPerm}
                        onChange={(e) => setEditPerm(e.target.value as NonNullable<AgentInstance["permissionMode"]>)}>
                        {PERMISSION_MODES.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
                      </select>
                    </div>
                    <div className="frow2">
                      <label htmlFor={`edit-trezire-${a.handle}`}>Trezire</label>
                      <select id={`edit-trezire-${a.handle}`} value={editTrezire}
                        onChange={(e) => setEditTrezire(e.target.value as NonNullable<AgentInstance["trezire"]>)}>
                        <option value="mereu">la orice mesaj</option>
                        <option value="chemat">doar când e chemat</option>
                        <option value="dirijat">dirijat (restul grupat)</option>
                      </select>
                    </div>
                  </div>
                  <div className="acard-act">
                    <button className="btn" onClick={() => ctx.act(salveazaEdit, "Configurație salvată pentru repornire.")}>Salvează</button>
                    <button className="btn pri" onClick={() => ctx.act(async () => {
                      await salveazaEdit();
                      await ctx.api.restartAgentContinue(sid, a.handle);
                    }, "Configurație salvată; agentul se repornește…")}>Salvează și repornește</button>
                    <button className="btn ghost" onClick={() => setEditOpen(false)}>Anulează</button>
                  </div>
                </div>
              )}
            </div>
          );
        })()}

        {a.status === "autentificare" && (a.authMethods?.length || 0) > 0 && (
          <div className="acard elic">
            <div className="acard-h"><b><Icon name="lock" className="s14" /> Autentificare necesară</b></div>
            <div className="atxt" style={{ fontSize: 13.5, color: "var(--dim)" }}>
              Login-ul e al uneltei; niciun secret nu trece prin canal/API. Metodele de tip terminal se rulează manual.</div>
            <div className="acard-act">
              {a.authMethods!.map((m) => (
                <button key={m.id} className="btn pri" disabled={m.type === "terminal"}
                  title={m.type === "terminal" ? "Metodă terminal — ruleaz-o manual în unealtă" : ""}
                  onClick={() => ctx.act(() => ctx.api.authenticateAgent(sid, a.handle, m.id), "Autentificare pornită.")}>
                  {m.name}{m.type === "terminal" ? " (terminal)" : ""}</button>
              ))}
            </div>
          </div>
        )}

        {(a.configOptions.length > 0 || (a.acpModes?.length || 0) > 0) && (
          <div style={{ display: "flex", gap: 10, flexWrap: "wrap", marginBottom: 10 }}>
            {a.configOptions.map((opt) => (
              <label key={opt.id} style={{ fontSize: 13.5, color: "var(--dim)", display: "flex", gap: 6, alignItems: "center", textTransform: "none", letterSpacing: 0 }}>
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
              <label style={{ fontSize: 13.5, color: "var(--dim)", display: "flex", gap: 6, alignItems: "center", textTransform: "none", letterSpacing: 0 }}>
                Mod ACP:
                <select value={a.currentAcpMode || ""} onChange={(e) => ctx.act(
                  () => ctx.api.setAgentAcpMode(sid, a.handle, e.target.value), `Mod ACP → ${e.target.value}`)}>
                  {a.acpModes!.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
                </select>
              </label>
            )}
          </div>
        )}

        <div className="row">
          <label style={{ fontSize: 13.5, color: "var(--dim)" }}>Comandă slash:</label>
          <input className="inp" placeholder="/compact, /review …" value={slash}
            onChange={(e) => setSlash(e.target.value)} style={{ flex: 1, minWidth: 160 }}
            list={`slash-${a.handle}`} />
          <datalist id={`slash-${a.handle}`}>
            {a.slashCommands.map((c) => <option key={c.name} value={"/" + c.name}>{c.description}</option>)}
          </datalist>
          <button className="btn" disabled={!slash.trim()} onClick={() => {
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
            <div className="lbl" style={{ marginBottom: 4 }}>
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
                  <button className="btn" title="session/load — istoricul se reia ca evenimente"
                    onClick={() => ctx.act(() => ctx.api.agentSessionAction(sid, a.handle, "incarca", s.acpSessionId), "Încărcare cerută.")}>Încarcă</button>
                  <button className="btn" title="session/resume — fără reluarea istoricului"
                    onClick={() => ctx.act(() => ctx.api.agentSessionAction(sid, a.handle, "reia", s.acpSessionId), "Reluare cerută.")}>Reia</button>
                  <button className="btn" title="session/fork"
                    onClick={() => ctx.act(() => ctx.api.agentSessionAction(sid, a.handle, "bifurca", s.acpSessionId), "Bifurcare cerută.")}>Bifurcă</button>
                  <button className="btn" title="session/close"
                    onClick={() => ctx.act(() => ctx.api.agentSessionAction(sid, a.handle, "inchide", s.acpSessionId), "Închidere cerută.")}>Închide</button>
                </div>
              </div>
            ))}
            <button className="btn" onClick={() => ctx.act(
              () => ctx.api.agentSessionAction(sid, a.handle, "noua"), "Sesiune ACP nouă cerută.")}>
              + Sesiune ACP nouă</button>
          </div>
        )}

        {a.plan.length > 0 && (
          <div style={{ marginBottom: 10 }}>
            <div className="lbl" style={{ marginBottom: 4 }}>Planul agentului</div>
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

        <AnunturiAgent events={a.events ?? []} />
        <TerminaleAgent ctx={ctx} handle={a.handle} initial={detail?.terminals ?? []} />

        {a.toolCalls.length > 0 && (
          <div style={{ marginBottom: 10 }}>
            <div className="lbl" style={{ marginBottom: 4 }}>Tool calls recente</div>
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

        {(a.events?.length || 0) > 0 && (
          <div style={{ marginTop: 10 }}>
            <div className="lbl" style={{ marginBottom: 4 }}>Evenimente recente ale agentului</div>
            {a.events!.slice(0, 8).map((ev) => (
              <div key={ev.id} style={{ fontSize: 13, color: "var(--dim)", padding: "2px 0" }}>
                <span className="vb">{ev.type}</span> {ev.text} <time style={{ color: "var(--dim2)" }}>{rel(ev.at)}</time>
              </div>
            ))}
          </div>
        )}
      </div>
    </details>
  );
}
