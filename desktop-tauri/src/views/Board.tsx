import React from "react";
import type { ViewProps } from "../components/context";
import type { Task } from "../api/types";
import { Avatar, Fmt, ST, VCLS, VL, colorOf, mdClick, progress } from "../components/ui";
import { NewTaskDialog } from "../components/Dialogs";
import { initials, md, rel } from "../lib/md";

/* 🗂 Tablou & Recenzii — paritate cu web: procent+contori, Pe agenți/Kanban pe stări,
   +Sarcină nouă, bară Definition of Done, coloane, card sarcină expandabil cu istoric
   și recenzii, dependențe/predare/verdict badge-uri, matrice recenzii încrucișate,
   subagenți, ultimele recenzii. Plus acțiuni pe sarcină în inspector (desktop). */

const idBadge: React.CSSProperties = {
  fontFamily: "var(--mono)", fontSize: 12, color: "var(--a)",
  background: "var(--a-soft)", borderRadius: 5, padding: "1px 6px",
};

export function BoardView({ ctx }: { ctx: ViewProps }) {
  const { snap, sid } = ctx;
  const [mode, setMode] = React.useState<"agents" | "state">(
    () => (localStorage.getItem("canal.boardMode") as "agents" | "state") || "agents");
  const [open, setOpen] = React.useState<string | null>(null);
  const pr = progress(snap.tasks);

  const cols = mode === "state"
    ? ["preluata", "in_lucru", "asteapta_descoperire", "blocaj", "facut"].map((st) => ({
        key: st, title: `${ST[st].icon} ${ST[st].label}`, av: undefined as string | undefined,
        items: snap.tasks.filter((t) => t.state === st),
      }))
    : [...new Set(snap.participants.filter((p) => p.kind !== "owner").map((p) => p.handle)
        .concat(snap.tasks.map((t) => t.lane || "")))]
        .filter((h) => h && snap.tasks.some((t) => t.lane === h))
        .map((h) => ({ key: h, title: h, av: h as string | undefined, items: snap.tasks.filter((t) => t.lane === h) }));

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
    <div onClick={mdClick(ctx.jumpMsg, ctx.toast)}>
      <div className="goalbox" style={{ alignItems: "center" }}>
        <div style={{ display: "flex", gap: 14, alignItems: "center", flexWrap: "wrap" }}>
          <b style={{ fontSize: 20 }}>{pr.pct}%</b>
          <span style={{ fontSize: 13.5, color: "var(--dim)" }}>
            {pr.done} făcute · {pr.wip} în lucru · {pr.blk} blocate · {pr.n} total</span>
        </div>
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
          <button className={`btn sm${mode === "agents" ? " pri" : ""}`}
            onClick={() => { setMode("agents"); localStorage.setItem("canal.boardMode", "agents"); }}>Pe agenți</button>
          <button className={`btn sm${mode === "state" ? " pri" : ""}`}
            onClick={() => { setMode("state"); localStorage.setItem("canal.boardMode", "state"); }}>Kanban pe stări</button>
          <button className="btn sm pri" onClick={() => ctx.openDialog(<NewTaskDialog ctx={ctx} />)}>+ Sarcină nouă</button>
        </div>
      </div>

      {snap.dod && (
        <div className="goalbox" style={{ padding: "9px 14px", alignItems: "center" }}>
          <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
            <span className={`vb ${snap.dod.ready ? "ok" : "warn"}`}>
              {snap.dod.ready ? "🚦 Definition of Done: GATA" : "🚦 Definition of Done: în lucru"}</span>
            {snap.dod.checks.map((ch, i) => (
              <span key={i} className={`vb ${ch.ok ? "ok" : "bad"}`}>
                {ch.ok ? "✓" : "✗"} {ch.label}{ch.detail ? ` (${ch.detail})` : ch.count ? ` (${ch.count})` : ""}</span>
            ))}
            {snap.dod.unreservedDirty.length > 0 && (
              <span className="vb bad">⚠ {snap.dod.unreservedDirty.length} fișiere modificate fără rezervare</span>
            )}
          </div>
        </div>
      )}

      <div className="board">
        {cols.map((c) => (
          <div key={c.key} className="col">
            <div className="ch">
              <span style={{ display: "flex", alignItems: "center", gap: 7 }}>
                {c.av && <Avatar handle={c.av} color={colorOf(snap, c.av)} small />}
                <b>{c.title}</b>
              </span>
              <small style={{ color: "var(--dim)" }}>{c.items.length}</small>
            </div>
            {c.items.map((t) => {
              const rv = taskReviews(t);
              const last = rv[rv.length - 1];
              const isOpen = open === t.id;
              return (
                <div key={t.id} role="button" tabIndex={0}
                  className={`task${t.state === "facut" || t.state === "abandonat" ? " dim" : ""}${isOpen ? " open" : ""}`}
                  onClick={() => setOpen(isOpen ? null : t.id)}
                  onKeyDown={(e) => { if (e.key === "Enter") setOpen(isOpen ? null : t.id); }}
                  onContextMenu={(e) => ctx.ctxMenu(e, `${t.id} — ${t.title}`, [
                    { label: "Deschide în inspector", icon: "🔎", fn: () => inspectTask(t) },
                    { label: isOpen ? "Restrânge istoricul" : "Expandează istoricul", icon: "▾", fn: () => setOpen(isOpen ? null : t.id) },
                    "---",
                    ...["in_lucru", "facut", "blocaj", "preluata"].map((st) => ({
                      label: `${ST[st].icon} Marchează: ${ST[st].label}`,
                      fn: () => ctx.act(() => ctx.api.setTaskState(sid, t.id, st), `${t.id} → ${ST[st].label}`),
                    })),
                  ])}>
                  <div className="r1">
                    <span>{(ST[t.state] || ST.preluata).icon}</span>
                    <span className="id">{t.id}</span>
                    {t.blockedBy.length > 0
                      ? <span className="vb bad">🔒 {t.blockedBy.join(", ")}</span>
                      : t.dependsOn.length > 0 && <span className="vb ok">✓ dep: {t.dependsOn.join(", ")}</span>}
                    {t.handoff && <span className="vb">🤝 → {t.handoff.to}</span>}
                    {last && <span className={`vb ${VCLS[last.verdict]}`}>{VL[last.verdict]} ({rv.length})</span>}
                    <small style={{ marginLeft: "auto", color: "var(--dim2)", fontSize: 12 }}>{rel(t.at)}</small>
                  </div>
                  <span className="ti">{t.title}</span>
                  <span className="su">{t.lane} · {(ST[t.state] || ST.preluata).label}</span>
                  {isOpen && (
                    <div className="hist">
                      {t.history.map((h, i) => (
                        <span key={i}>{rel(h.at)} <b>{h.by}</b> → <b>{h.state}</b>
                          {h.step && <> [{h.step}]</>}
                          {h.runExit != null && <> <span className={`vb ${h.runExit === 0 ? "ok" : "bad"}`}>exit {h.runExit}</span></>}
                          {h.text && <>: <Fmt text={h.text} /></>}
                          {h.files && <> · fișiere: {h.files}</>}
                          {h.testState && <> · teste: {h.testState}</>}
                          {h.bugs && <> · buguri: {h.bugs}</>}
                        </span>
                      ))}
                      {rv.map((r) => (
                        <span key={r.id}><span className={`vb ${VCLS[r.verdict]}`}>{VL[r.verdict]}</span>{" "}
                          <b>{r.by}</b>: <Fmt text={r.text} /></span>
                      ))}
                      <span style={{ display: "flex", gap: 5, marginTop: 4 }}>
                        <button className="btn sm" onClick={(e) => { e.stopPropagation(); inspectTask(t); }}>
                          🔎 Inspector &amp; acțiuni</button>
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

      <h3 style={{ margin: "18px 0 8px", fontSize: 13, textTransform: "uppercase", color: "var(--dim)" }}>
        Matrice &amp; Recenzii încrucișate ({snap.reviews.length})</h3>

      {snap.subagents.length > 0 && (
        <div className="card" style={{ marginBottom: 12 }}>
          <h3><span>🤖 Subagenți activi ({snap.subagents.length})</span><span className="vb">fără worktree · fișiere asociate</span></h3>
          {snap.subagents.map((sa, i) => (
            <div key={i} className="item">
              <Avatar handle={sa.by} color={colorOf(snap, sa.by)} small />
              <div className="itmain">
                <div className="ithead"><b>{sa.by}</b> → <b>{sa.name}</b>
                  {sa.task && <span style={idBadge}>{sa.task}</span>}
                  <time>{rel(sa.at)}</time></div>
                <div className="ittxt">{sa.files.length
                  ? sa.files.map((f) => <code key={f} className="cmd" style={{ marginRight: 4 }}>{f}</code>)
                  : <span style={{ color: "var(--dim)" }}>fără fișiere declarate</span>}</div>
              </div>
            </div>
          ))}
        </div>
      )}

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
            <div key={r.id} className="item">
              <Avatar handle={r.by} color={colorOf(snap, r.by)} small />
              <div className="itmain">
                <div className="ithead"><b>{r.by}</b> → <b>{r.about}</b>
                  {r.task && <span style={idBadge}>{r.task}</span>}
                  <span className={`vb ${VCLS[r.verdict]}`}>{VL[r.verdict]}</span>
                  <time>{rel(r.at)}</time></div>
                <div className="ittxt mdtext" dangerouslySetInnerHTML={{ __html: md(r.text, false, true) }} />
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function TaskInspector({ ctx, taskId }: { ctx: ViewProps; taskId: string }) {
  const { snap, sid } = ctx;
  const [note, setNote] = React.useState("");
  const [verdict, setVerdict] = React.useState("ok");
  const live = snap.tasks.find((t) => t.id === taskId);
  if (!live) return <div>Sarcina nu mai există. <button className="btn sm" onClick={() => ctx.setInspector(null)}>✕</button></div>;
  return (
    <div>
      <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 8 }}>
        <span style={idBadge}>{live.id}</span>
        <b style={{ flex: 1 }}>{live.title}</b>
        <button className="btn sm" onClick={() => ctx.setInspector(null)}>✕</button>
      </div>
      <div style={{ fontSize: 13.5, color: "var(--dim)", marginBottom: 10 }}>
        {(ST[live.state] || ST.preluata).icon} {(ST[live.state] || ST.preluata).label} · pista <b>{live.lane}</b>
        {live.dependsOn.length > 0 && <> · depinde de {live.dependsOn.join(", ")}</>}
        {live.handoff && <> · 🤝 predată către {live.handoff.to}</>}
      </div>
      <div className="row">
        {Object.keys(ST).map((st) => (
          <button key={st} className={`btn sm${live.state === st ? " pri" : ""}`}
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
        <button className="btn sm pri" onClick={() => ctx.act(async () => {
          await ctx.api.addReview(sid, live.lane || "", verdict, note, live.id);
          setNote("");
        }, "Recenzie adăugată.")}>Adaugă recenzia</button>
      </div>
      <h3 style={{ fontSize: 12.5, textTransform: "uppercase", color: "var(--dim)", margin: "14px 0 6px" }}>Istoric</h3>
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
