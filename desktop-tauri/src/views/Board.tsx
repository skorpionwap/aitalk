import React from "react";
import type { ViewProps } from "../components/context";
import type { AgentInstance, Snapshot, Task, TaskVerificare } from "../api/types";
import { Avatar, Fmt, Icon, ST, VCLS, VL, colorOf, mdClick, progress, numeAfisat } from "../components/ui"
import { NewTaskDialog } from "../components/Dialogs";
import { initials, md, rel } from "../lib/md";

/* 🗂 Tablou & Recenzii — anatomia din prototipul aprobat: .board cu .bcol pe stări,
   .bcol-h cu .lbl + contor, .task cu .tid/.ti/.ts + .bar4, click → .open + rezumat
   .insp-card în inspector; recenzii ca details.panel cu .acard. Toggle-urile
   Pe agenți / Kanban pe stări, DoD, matricea și istoricul expandabil rămân. */

export function BoardView({ ctx }: { ctx: ViewProps }) {
  const { snap, sid } = ctx;
  const [mode, setMode] = React.useState<"agents" | "state" | "reviews">(
    () => (localStorage.getItem("canal.boardMode") as "agents" | "state" | "reviews") || "state");
  const [open, setOpen] = React.useState<string | null>(null);
  const pr = progress(snap.tasks);

  const cols = mode === "state"
    ? ["preluata", "in_lucru", "de_verificat", "asteapta_descoperire", "blocaj", "facut"]
        .filter((st) => (st !== "asteapta_descoperire" && st !== "de_verificat") || snap.tasks.some((t) => t.state === st)).map((st) => ({
        key: st, title: ST[st].label, bad: st === "blocaj", done: st === "facut",
        av: undefined as string | undefined,
        items: snap.tasks.filter((t) => t.state === st),
      }))
    : [...new Set(snap.participants.filter((p) => p.kind !== "owner").map((p) => p.handle)
        .concat(snap.tasks.map((t) => t.lane || "")))]
        .filter((h) => h && snap.tasks.some((t) => t.lane === h))
        .map((h) => ({ key: h, title: h, bad: false, done: false, av: h as string | undefined,
          items: snap.tasks.filter((t) => t.lane === h) }));

  const taskReviews = (t: Task) => t.reviewNs
    .map((n) => snap.reviews.find((r) => r.id === n)).filter(Boolean) as typeof snap.reviews;

  const agentsList = [...new Set(
    snap.participants.filter((p) => p.kind !== "owner").map((p) => p.handle)
      .concat(snap.reviews.flatMap((r) => [r.by, r.about])
        .filter((h) => snap.participants.some((p) => p.handle === h && p.kind !== "owner"))))];
  const cell = (c: typeof snap.reviews) => {
    if (!c.length) return <span className="cell">·</span>;
    const bad = c.filter((r) => r.verdict === "de_corectat").length;
    const warn = c.filter((r) => r.verdict === "obiecții").length;
    return <span className={`cell ${bad ? "bad" : warn ? "warn" : "ok"}`}>{c.length}</span>;
  };

  const inspectTask = (t: Task) => ctx.setInspector(<TaskInspector ctx={ctx} taskId={t.id} />);

  return (
    <div className="view on" data-v="tablou" onClick={mdClick(ctx.jumpMsg, ctx.toast)}>
      <div className="vhead">
        <h1><Icon name="kanban" className="s20" />Sarcini</h1>
        <span className="sub"><b>{pr.pct}%</b> gata · {pr.done} făcute · {pr.wip} în lucru · {pr.blk} blocate · {pr.n} total</span>
        <span className="sp" />
        <div className="seg-tabs" role="group" aria-label="Vederea sarcinilor">
          {([["state", "Kanban pe stări"], ["agents", "Pe agenți"], ["reviews", "Matrice recenzii"]] as const).map(([id, lb]) => (
            <button key={id} className={mode === id ? "on" : ""} aria-pressed={mode === id}
              onClick={() => { setMode(id); localStorage.setItem("canal.boardMode", id); }}>{lb}</button>
          ))}
        </div>
        <button className="btn pri" onClick={() => ctx.openDialog(<NewTaskDialog ctx={ctx} />)}>
          <Icon name="plus" className="s14" />Sarcină nouă</button>
      </div>

      {snap.dod && (
        <div className="dod-bar" role="region" aria-label="Definition of Done">
          <span className="lbl">Definition of Done</span>
          <span className={`vchip ${snap.dod.ready ? "ok" : "warn"}`}>{snap.dod.ready ? "GATA" : "în lucru"}</span>
          {snap.dod.checks.map((ch, i) => (
            <span key={i} className={`vchip ${ch.ok ? "ok" : "bad"}`}>
              {ch.ok ? <Icon name="check" className="s14" /> : <Icon name="x" className="s14" />}
              {ch.label}{ch.detail ? ` (${ch.detail})` : ch.count ? ` (${ch.count})` : ""}</span>
          ))}
          {snap.dod.unreservedDirty.length > 0 && (
            <span className="vchip bad">⚠ {snap.dod.unreservedDirty.length} fișiere modificate fără rezervare</span>
          )}
          {snap.dod.unreservedDirty.length > 0 && (
            <button className="btn sm ghost dod-fisiere" onClick={() => {
              sessionStorage.setItem("canal.setTab", "rezervari");
              window.dispatchEvent(new CustomEvent("canal:setari", { detail: "rezervari" }));
              ctx.goTab("control");
            }}>Vezi fișiere</button>
          )}
        </div>
      )}

      <div className={"board" + (mode === "state" ? " pe-stari" : "")} style={mode === "reviews" ? { display: "none" } : undefined}>
        {cols.map((c) => (
          <div key={c.key} className="bcol">
            <div className="bcol-h">
              {c.av && <Avatar handle={c.av} color={colorOf(snap, c.av)} small />}
              <span className="lbl" style={c.bad ? { color: "var(--bad)" } : c.done ? { color: "var(--ok-text)" } : undefined}>
                {c.title}</span>
              <em>{c.items.length}</em>
            </div>
            {c.items.map((t) => {
              const rv = taskReviews(t);
              const last = rv[rv.length - 1];
              const isOpen = open === t.id;
              const tp = progress([t]).pct;
              return (
                <div key={t.id} role="button" tabIndex={0}
                  className={`task${t.state === "facut" || t.state === "abandonat" ? " dimt" : ""}${isOpen ? " open" : ""}`}
                  onClick={() => { setOpen(isOpen ? null : t.id); if (!isOpen) inspectTask(t); }}
                  onKeyDown={(e) => { if (e.target !== e.currentTarget) return; if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setOpen(isOpen ? null : t.id); if (!isOpen) inspectTask(t); } }}
                  onContextMenu={(e) => ctx.ctxMenu(e, `${t.id} — ${t.title}`, [
                    { label: "Deschide în inspector", icon: "search", fn: () => inspectTask(t) },
                    { label: isOpen ? "Restrânge istoricul" : "Expandează istoricul", icon: "chd", fn: () => setOpen(isOpen ? null : t.id) },
                    "---",
                    ...["in_lucru", "facut", "blocaj", "preluata"].map((st) => ({
                      label: `Marchează: ${ST[st].label}`,
                      icon: ({ in_lucru: "play", facut: "check", blocaj: "alert", preluata: "file" } as Record<string, string>)[st],
                      fn: () => ctx.act(() => ctx.api.setTaskState(sid, t.id, st), `${t.id} → ${ST[st].label}`),
                    })),
                    "---",
                    { icon: "star", label: t.important ? "Scoate importantă" : "Marchează importantă (gata abia după verificare)",
                      fn: () => ctx.act(() => ctx.api.setTaskImportant(sid, t.id, !t.important),
                        t.important ? "Marca de importantă scoasă." : "Sarcină marcată importantă.") },
                  ])}>
                  <span className="tt">
                    <span className="tid">{t.id}</span>
                    {t.blockedBy.length > 0
                      ? <span className="vb bad"><Icon name="lock" className="s14" /><span className="sr-legacy">🔒 </span>{t.blockedBy.join(", ")}</span>
                      : t.dependsOn.length > 0 && <span className="vb ok"><Icon name="check" className="s14" />dep: {t.dependsOn.join(", ")}</span>}
                    {t.important && (
                      <span className="vb ok" title={t.state !== "facut"
                        ? "Sarcină importantă: „gata” abia după verificarea altui agent"
                        : "Sarcină importantă"}><Icon name="flag" className="s14" /><span className="sr-legacy">⭐ importantă</span><span aria-hidden="true">importantă</span></span>
                    )}
                    {t.important && t.state !== "facut" && (
                      <span className="vb warn">așteaptă verificarea altui agent</span>
                    )}
                    {t.handoff && <span className="vb"><Icon name="users" className="s14" />→ {t.handoff.to}</span>}
                    {last && <span className={`vb ${VCLS[last.verdict]}`}>{VL[last.verdict]} ({rv.length})</span>}
                    <small style={{ marginLeft: "auto", color: "var(--dim2)", fontSize: 12 }}>{rel(t.at)}</small>
                  </span>
                  <span className="ti">{t.title}</span>
                  <span className="ts">
                    {t.lane && <Avatar handle={t.lane} color={colorOf(snap, t.lane)} small />}
                    {t.lane} · {(ST[t.state] || ST.preluata).label}
                  </span>
                  {t.verificare && <VerificareCard ctx={ctx} task={t} v={t.verificare} />}
                  {(t.state === "in_lucru" || t.state === "reluat") && (
                    <div className="bar4" title={`${tp}% estimat din istoric`}><i style={{ width: `${tp}%` }} /></div>
                  )}
                  {isOpen && (
                    <div className="hist">
                      {t.history.map((h, i) => (
                        <span key={i}>{rel(h.at)} <b>{numeAfisat(snap, h.by)}</b> → <b>{h.state}</b>
                          {h.step && <> [{h.step}]</>}
                          {h.runExit != null && <> <span className={`vb ${h.runExit === 0 ? "ok" : "bad"}`}>exit {h.runExit}</span></>}
                          {h.runPk != null && <> <button className="btn" onClick={(e) => {
                            e.stopPropagation();
                            ctx.openDialog(<RunLogDialog ctx={ctx} pk={h.runPk!} />);
                          }}><Icon name="file" className="s14" /><span aria-hidden="true">log #{h.runPk}</span><span className="sr-legacy">{`📄 log #${h.runPk}`}</span></button></>}
                          {h.modificari && <> <span className="vb" title={`depozit ${h.modificari.depozit} · hash conținut ${h.modificari.hash}`}>
                            🔖 {h.modificari.commit} · {h.modificari.fisiere} fișiere modificate</span></>}
                          {h.text && <>: <Fmt text={h.text} /></>}
                          {h.files && <> · fișiere: {h.files}</>}
                          {h.testState && <> · teste: {h.testState}</>}
                          {h.bugs && <> · buguri: {h.bugs}</>}
                        </span>
                      ))}
                      {rv.map((r) => (
                        <span key={r.id}><span className={`vb ${VCLS[r.verdict]}`}>{VL[r.verdict]}</span>{" "}
                          <b>{numeAfisat(snap, r.by)}</b>: <Fmt text={r.text} /></span>
                      ))}
                      <span style={{ display: "flex", gap: 5, marginTop: 4 }}>
                        <button className="btn" onClick={(e) => { e.stopPropagation(); inspectTask(t); }}>
                          <Icon name="search" className="s14" />Inspector &amp; acțiuni</button>
                      </span>
                    </div>
                  )}
                </div>
              );
            })}
            {!c.items.length && <div className="empty" style={{ padding: 12 }}>Gol</div>}
          </div>
        ))}
        {!cols.length && <div className="empty">Nicio sarcină încă. Adaugă prima cu „+ Sarcină nouă”.</div>}
      </div>

      {snap.subagents.length > 0 && (
        <details className="panel" style={{ marginTop: 14 }} open>
          <summary>
            <span className="lbl"><Icon name="branch" className="s14" />Subagenți activi ({snap.subagents.length})</span>
            <span className="cnt">fără worktree · fișiere asociate</span>
            <Icon name="chd" className="s14 chev" />
          </summary>
          <div className="pbody">
            {snap.subagents.map((sa, i) => (
              <div key={i} className="item">
                <Avatar handle={sa.by} color={colorOf(snap, sa.by)} small />
                <div className="itmain">
                  <div className="ithead"><b>{sa.by}</b> → <b>{sa.name}</b>
                    {sa.task && <span style={{ fontFamily: "var(--mono)", fontSize: 12, color: "var(--a-text)", background: "var(--a-soft)", borderRadius: 5, padding: "1px 6px", fontWeight: 600 }}>{sa.task}</span>}
                    <time>{rel(sa.at)}</time></div>
                  <div className="ittxt">{sa.files.length
                    ? sa.files.map((f) => <code key={f} className="cmd" style={{ marginRight: 4 }}>{f}</code>)
                    : <span style={{ color: "var(--dim)" }}>fără fișiere declarate</span>}</div>
                </div>
              </div>
            ))}
          </div>
        </details>
      )}

      {mode === "reviews" && (
      <details className="panel" style={{ marginTop: 14 }} open>
        <summary>
          <span className="lbl"><Icon name="users" className="s14" />Matrice &amp; Recenzii încrucișate ({snap.reviews.length})</span>
          <span className="cnt">{snap.reviews.filter((r) => r.verdict !== "ok").length} cu verdict</span>
          <Icon name="chd" className="s14 chev" />
        </summary>
        <div className="pbody">
          <div className="grid2">
            <div>
              {agentsList.length ? (
                <table className="mx">
                  <thead><tr><th>Recenzent ↓ / Recenzat →</th>
                    {agentsList.map((a) => <th key={a} style={{ color: colorOf(snap, a) }}>{initials(a)}</th>)}
                    <th>Total</th></tr></thead>
                  <tbody>
                    {agentsList.map((rw) => (
                      <tr key={rw}>
                        <td style={{ color: colorOf(snap, rw), fontWeight: 700 }}>{rw}</td>
                        {agentsList.map((a) => <td key={a}>{cell(snap.reviews.filter((r) => r.by === rw && r.about === a))}</td>)}
                        <td><b>{snap.reviews.filter((r) => r.by === rw).length}</b></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : <div className="empty">Încă nicio recenzie.</div>}
            </div>
            <div>
              {[...snap.reviews].reverse().slice(0, 12).map((r) => (
                <div key={r.id} className="acard">
                  <div className="acard-h">
                    <Avatar handle={r.by} color={colorOf(snap, r.by)} small />
                    <b className="actor" style={{ "--c": colorOf(snap, r.by) } as React.CSSProperties}>{r.by}</b>
                    <span className="vchip warn">recenzie · {r.task || r.about}</span>
                    <span className={`vchip ${VCLS[r.verdict]}`}>{VL[r.verdict]}</span>
                    <time>{rel(r.at)}</time>
                  </div>
                  <div className="atxt mdtext" dangerouslySetInnerHTML={{ __html: md(r.text, false, true) }} />
                </div>
              ))}
            </div>
          </div>
        </div>
      </details>
      )}
    </div>
  );
}

/** V5 (#197.1, #200) — cardul de verificare pe sarcinile marcate «cu verificare»:
 *  arată autor → verificator (cu modele), contractul, «preluat», ștampila și selectorul
 *  «Trimite la alt model» (filtrat strict pe agenți cu model diferit de al autorului). */
function cheieModel(a?: AgentInstance): string {
  if (!a) return "";
  return (a.model || a.preset || "").trim().toLowerCase();
}

function modelAfisat(snap: Snapshot, handle?: string | null, fallback?: string): string {
  if (fallback) return fallback;
  if (!handle) return "";
  const a = snap.agents.find((x) => x.handle === handle);
  return a ? (a.model || a.preset || "") : "";
}

function candidatiAltModel(snap: Snapshot, autorHandle?: string | null, autorModelExplicit?: string): AgentInstance[] {
  const autorAgent = autorHandle ? snap.agents.find((a) => a.handle === autorHandle) : undefined;
  const cheieAutor = (autorModelExplicit || cheieModel(autorAgent)).trim().toLowerCase();
  return snap.agents.filter((a) => {
    if (autorHandle && a.handle === autorHandle) return false;
    if (a.status === "oprit" || a.status === "mort" || a.status === "eroare") return false;
    const cm = cheieModel(a);
    if (!cheieAutor) return true;
    return cm !== "" && cm !== cheieAutor;
  });
}

const STAMPILA_CLS: Record<string, string> = {
  confirmat: "ok",
  infirmat: "bad",
  expirat: "warn",
  neverificabil: "warn",
};

function VerificareCard({ ctx, task, v }: { ctx: ViewProps; task: Task; v: TaskVerificare }) {
  const { snap, sid } = ctx;
  const autorHandle = v.autor || null;
  const autorModel = modelAfisat(snap, autorHandle, v.autorModel);
  const verifModel = modelAfisat(snap, v.verificator, v.verificatorModel);
  const candidati = candidatiAltModel(snap, autorHandle, v.autorModel);
  const [ales, setAles] = React.useState<string>(() => candidati[0]?.handle || "");
  const [trimiteOcupat, setTrimiteOcupat] = React.useState(false);

  React.useEffect(() => {
    if (!candidati.some((c) => c.handle === ales)) {
      setAles(candidati[0]?.handle || "");
    }
  }, [candidati, ales]);

  return (
    <div data-testid={`verificare-card-${task.id}`}
      onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => e.stopPropagation()}
      style={{ marginTop: 6, padding: "6px 8px", borderRadius: 8, background: "var(--panel2)",
        border: "1px solid var(--line)", fontSize: 12, display: "flex", flexDirection: "column", gap: 4 }}>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 5, alignItems: "center" }}>
        <b>{autorHandle ? numeAfisat(snap, autorHandle) : "autor"}</b>
        {autorModel && <code className="cmd">{autorModel}</code>}
        <span aria-hidden="true">→</span>
        <b>{v.verificator ? numeAfisat(snap, v.verificator) : "neverificat"}</b>
        {verifModel && <code className="cmd">{verifModel}</code>}
        <span data-testid={`verificare-preluat-${task.id}`} className={`vb ${v.preluatDe ? "ok" : ""}`}>
          {v.preluatDe ? `preluat (${numeAfisat(snap, v.preluatDe)})` : "nepreluat"}
        </span>
        {v.stampila && (
          <span data-testid={`verificare-stampila-${task.id}`} className={`vb ${STAMPILA_CLS[v.stampila] || ""}`}>
            {v.stampila}{v.commit ? ` · ${v.commit}` : ""}
          </span>
        )}
      </div>
      <div style={{ color: "var(--dim)" }}>
        <b>Livrabil:</b> {v.livrabil} · <b>Dovadă:</b> {v.dovadaCeruta}
      </div>
      {task.state !== "facut" && (
        <div data-testid={`verificare-trimite-wrap-${task.id}`} style={{ display: "flex", gap: 5, alignItems: "center", flexWrap: "wrap" }}>
          {candidati.length > 0 ? (
            <>
              <select data-testid={`verificare-select-${task.id}`} aria-label="Alege alt model pentru verificare"
                value={ales} onChange={(e) => setAles(e.target.value)} style={{ fontSize: 12, height: 24 }}>
                {candidati.map((a) => (
                  <option key={a.handle} value={a.handle}>
                    {a.handle} ({a.model || a.preset})
                  </option>
                ))}
              </select>
              <button type="button" className="btn sm" data-testid={`verificare-trimite-${task.id}`}
                disabled={!ales || trimiteOcupat}
                onClick={() => {
                  setTrimiteOcupat(true);
                  ctx.act(
                    async () => {
                      try { await ctx.api.sendTaskVerification(sid, task.id, ales); }
                      finally { setTrimiteOcupat(false); }
                    },
                    `Trimis spre verificare lui ${ales}.`,
                  );
                }}>Trimite la alt model</button>
              {v.stampila === "confirmat" && (
                <span style={{ fontSize: 11, color: "var(--dim2)" }}>dovada e confirmată — retrimiterea cere o nouă verificare</span>
              )}
            </>
          ) : (
            <span className="vb warn">Niciun alt model disponibil</span>
          )}
        </div>
      )}
    </div>
  );
}

function TaskInspector({ ctx, taskId }: { ctx: ViewProps; taskId: string }) {
  const { snap, sid } = ctx;
  const [note, setNote] = React.useState("");
  const [verdict, setVerdict] = React.useState("ok");
  const live = snap.tasks.find((t) => t.id === taskId);
  if (!live) return <div>Sarcina nu mai există. <button className="btn" onClick={() => ctx.setInspector(null)}>✕</button></div>;
  return (
    <div>
      <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 8 }}>
        <span className="tid">{live.id}</span>
        <b style={{ flex: 1 }}>{live.title}</b>
        <button className="btn" onClick={() => ctx.setInspector(null)}>✕</button>
      </div>
      <div className="insp-card" style={{ marginBottom: 10 }}>
        <b>{(ST[live.state] || ST.preluata).label}{live.lane ? <> · pista <span style={{ color: colorOf(snap, live.lane) }}>{live.lane}</span></> : null}</b>
        <span className="mono">
          {live.dependsOn.length > 0 && <> · depinde de {live.dependsOn.join(", ")}</>}
          {live.handoff && <> · <Icon name="users" className="s14" /> predată către {live.handoff.to}</>}
        </span>
      </div>
      <div className="row">
        {Object.keys(ST).map((st) => (
          <button key={st} className={`btn${live.state === st ? " pri" : ""}`}
            onClick={() => ctx.act(() => ctx.api.setTaskState(sid, live.id, st, note || undefined),
              `${live.id} → ${ST[st].label}`)}>{ST[st].icon} {ST[st].label}</button>
        ))}
      </div>
      <div className="row">
        <textarea rows={3} placeholder="Notă / dovadă (pentru „făcut” dovada e cerută de nucleu)…"
          style={{ width: "100%", background: "var(--panel2)", border: "1px solid var(--line)", borderRadius: 8, padding: 8 }}
          value={note} onChange={(e) => setNote(e.target.value)} />
      </div>
      <div className="row">
        <label style={{ fontSize: 13.5, color: "var(--dim)" }}>Recenzie ca owner:</label>
        <select value={verdict} onChange={(e) => setVerdict(e.target.value)}>
          <option value="ok">✓ ok</option><option value="obiecții">⚠ obiecții</option>
          <option value="de_corectat">✗ de corectat</option>
        </select>
        <button className="btn pri" onClick={() => ctx.act(async () => {
          await ctx.api.addReview(sid, live.lane || "", verdict, note, live.id);
          setNote("");
        }, "Recenzie adăugată.")}>Adaugă recenzia</button>
      </div>
      <div className="lbl" style={{ margin: "14px 0 6px" }}>Istoric</div>
      <div className="hist">
        {live.history.map((h, i) => (
          <span key={i}>{rel(h.at)} <b>{h.by}</b> → <b>{h.state}</b>
            {h.text && <>: <Fmt text={h.text} /></>}</span>
        ))}
        {!live.history.length && <span>Fără istoric.</span>}
      </div>
    </div>
  );
}

/** Lot 8 — logul unei rulări: ultimele ~200 rânduri, trecute prin mascarea secretelor.
 *  Ștergerea e pentru owner (contract: POST …/rulari/{pk}/log/sterge cu de:"owner"). */
function RunLogDialog({ ctx, pk }: { ctx: ViewProps; pk: number }) {
  const [log, setLog] = React.useState<string | null>(null);
  const [err, setErr] = React.useState("");
  React.useEffect(() => {
    ctx.api.getRunLog(ctx.sid, pk).then(setLog).catch((e) => setErr((e as Error).message));
  }, [ctx.api, ctx.sid, pk]);
  return (
    <div>
      <h3><Icon name="file" className="s14" /> Log rulare #{pk}</h3>
      <p className="ddesc">Ultimele ~200 rânduri, cu parolele și cheile mascate. Ștergerea e pentru owner.</p>
      {err && <p className="vb bad">{err}</p>}
      <pre className="diffpre" style={{ maxHeight: 380, overflow: "auto" }}>{log ?? "Se încarcă…"}</pre>
      <div className="dfoot">
        <button className="btn ghost" onClick={ctx.closeDialog}>Închide</button>
        <button className="btn bad" disabled={!log}
          onClick={() => ctx.act(async () => {
            const n = await ctx.api.deleteRunLog(ctx.sid, pk);
            ctx.closeDialog();
            ctx.toast(`Log șters (${n} fișier).`);
          }, "Log șters.")}><Icon name="trash" className="s14" /><span aria-hidden="true">Șterge logul</span><span className="sr-legacy">🗑 Șterge logul</span></button>
      </div>
    </div>
  );
}
