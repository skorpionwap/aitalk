import React from "react";
import type { ViewProps } from "../components/context";
import type { AgentInstance, Snapshot, Task, TaskVerificare } from "../api/types";
import { Avatar, Fmt, Icon, ST, VCLS, VL, colorOf, mdClick, progress, numeAfisat } from "../components/ui"
import { NewTaskDialog } from "../components/Dialogs";
import { Sertar } from "../components/Sertar";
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
  const [filtru, setFiltru] = React.useState("");
  const [doarBlocate, setDoarBlocate] = React.useState(false);
  const pr = progress(snap.tasks);

  const fq = filtru.trim().toLowerCase();
  const vizibile = snap.tasks.filter((t) => (!fq || `${t.id} ${t.title} ${t.lane || ""}`.toLowerCase().includes(fq))
    && (!doarBlocate || t.state === "blocaj" || t.blockedBy.length > 0));
  const cols = mode === "state"
    ? ["preluata", "in_lucru", "de_verificat", "asteapta_descoperire", "blocaj", "facut"]
        // „reluat” și „abandonat” n-au coloană fixă: apar doar când există, ca nicio sarcină să nu dispară din vedere
        .concat(["reluat", "abandonat"])
        .filter((st) => !["asteapta_descoperire", "de_verificat", "reluat", "abandonat"].includes(st)
          || vizibile.some((t) => t.state === st)).map((st) => ({
        key: st, title: ST[st].label, bad: st === "blocaj", done: st === "facut",
        av: undefined as string | undefined,
        items: vizibile.filter((t) => t.state === st),
      }))
    : [...new Set(snap.participants.filter((p) => p.kind !== "owner").map((p) => p.handle)
        .concat(snap.tasks.map((t) => t.lane || "")))]
        .filter((h) => h && vizibile.some((t) => t.lane === h))
        .map((h) => ({ key: h, title: h, bad: false, done: false, av: h as string | undefined,
          items: vizibile.filter((t) => t.lane === h) }));

  const taskReviews = (t: Task) => recenziiSarcina(snap, t);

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

  const deschide = (t: Task) => ctx.openTask?.(t.id);
  const comutaIstoric = (t: Task) => setOpen((v) => (v === t.id ? null : t.id));

  return (
    <div className="view on" data-v="tablou" onClick={mdClick(ctx.jumpMsg, ctx.toast)}>
      <div className="vhead">
        <h1><Icon name="kanban" className="s20" />Sarcini</h1>
        <span className="sub"><b>{pr.pct}%</b> gata · {pr.done} făcute · {pr.wip} în lucru · {pr.blk} blocate · {pr.n} total</span>
        <span className="sp" />
        <div className="seg-tabs" role="group" aria-label="Vederea sarcinilor">
          {([["state", "Pe stări"], ["agents", "Pe agenți"], ["reviews", "Recenzii"]] as const).map(([id, lb]) => (
            <button key={id} className={mode === id ? "on" : ""} aria-pressed={mode === id}
              onClick={() => { setMode(id); localStorage.setItem("canal.boardMode", id); }}>{lb}</button>
          ))}
        </div>
        {mode !== "reviews" && (
          <>
            <input className="inp filtru-sarcini" type="search" placeholder="Filtrează sarcinile…" aria-label="Filtrează sarcinile"
              value={filtru} onChange={(e) => setFiltru(e.target.value)} />
            <button className={"btn sm" + (doarBlocate ? " pri" : "")} aria-pressed={doarBlocate}
              onClick={() => setDoarBlocate(!doarBlocate)}>Doar blocate</button>
          </>
        )}
        <button className="btn pri" onClick={() => ctx.openDialog(<NewTaskDialog ctx={ctx} />)}>
          <Icon name="plus" className="s14" />Sarcină nouă</button>
      </div>

      {(() => {
        const active = snap.tasks.filter((t) => t.state !== "abandonat");
        const p = snap.progres || (active.length > 0 ? {
          implementare: {
            gata: active.filter((t) => t.state === "facut" || t.state === "de_verificat").length,
            total: active.length,
            procent: Math.round(100 * active.filter((t) => t.state === "facut" || t.state === "de_verificat").length / active.length),
            ramase: active.filter((t) => t.state !== "facut" && t.state !== "de_verificat").map((t) => t.id),
            blocate: active.filter((t) => t.state === "blocaj").map((t) => t.id),
            completa: active.every((t) => t.state === "facut" || t.state === "de_verificat"),
          },
          verificare: {
            confirmate: active.filter((t) => (t.verificare || t.state === "de_verificat") && t.state === "facut").length,
            total: active.filter((t) => Boolean(t.verificare) || t.state === "de_verificat").length,
            de_verificat: active.filter((t) => t.state === "de_verificat").map((t) => t.id),
            completa: active.filter((t) => Boolean(t.verificare) || t.state === "de_verificat").every((t) => t.state === "facut"),
          },
        } : null);
        if (!p || p.implementare.total === 0) return null;
        return (
          <div className="dod-bar" role="region" aria-label="Progres implementare și verificări" data-testid="progres-impl-ver">
            <span className="lbl">Implementare:</span>
            <span className={`vchip ${p.implementare.completa ? "ok" : "warn"}`}>
              {p.implementare.completa
                ? `✅ Completă (${p.implementare.gata}/${p.implementare.total})`
                : `${p.implementare.gata}/${p.implementare.total} (${p.implementare.procent}%)`}
            </span>
            {p.implementare.ramase.length > 0 && (
              <span className="vchip" title={p.implementare.ramase.join(", ")}>
                rămase: {p.implementare.ramase.slice(0, 5).join(", ")}{p.implementare.ramase.length > 5 ? ` +${p.implementare.ramase.length - 5}` : ""}
              </span>
            )}
            <span className="lbl" style={{ marginLeft: 8 }}>Verificări:</span>
            <span className={`vchip ${p.verificare.completa ? "ok" : "warn"}`}>
              {p.verificare.total === 0
                ? "fără verificări separate"
                : `${p.verificare.confirmate}/${p.verificare.total} confirmate` + (p.verificare.de_verificat.length ? ` · ${p.verificare.de_verificat.length} de verificat` : "")}
            </span>
          </div>
        );
      })()}

      {snap.dod && (
        <div className="dod-bar" role="region" aria-label="Gata înseamnă">
          <span className="lbl" title="Definition of Done: ce trebuie să fie adevărat ca sesiunea să fie gata">Gata înseamnă:</span>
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
                  onClick={() => deschide(t)}
                  onKeyDown={(e) => { if (e.target !== e.currentTarget) return; if (e.key === "Enter" || e.key === " ") { e.preventDefault(); deschide(t); } }}
                  onContextMenu={(e) => ctx.ctxMenu(e, `${t.id} — ${t.title}`, [
                    { label: "Deschide sarcina", icon: "search", fn: () => deschide(t) },
                    { label: isOpen ? "Restrânge istoricul" : "Expandează istoricul", icon: "chd", fn: () => comutaIstoric(t) },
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
                    {t.risc && (
                      <span className={`vb ${t.risc === "mare" ? "bad" : t.risc === "mediu" ? "warn" : ""}`}
                        data-testid={`task-risc-${t.id}`}>risc: {t.risc}</span>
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
                  {isOpen && <IstoricSarcina ctx={ctx} task={t} />}
                </div>
              );
            })}
            {!c.items.length && <div className="empty" style={{ padding: 12 }}>Gol</div>}
          </div>
        ))}
        {!cols.length && <div className="empty">{snap.tasks.length
          ? "Nicio sarcină nu se potrivește filtrului."
          : "Nicio sarcină încă. Adaugă prima cu „+ Sarcină nouă”."}</div>}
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

const recenziiSarcina = (snap: Snapshot, t: Task) => t.reviewNs
  .map((n) => snap.reviews.find((r) => r.id === n)).filter(Boolean) as Snapshot["reviews"];

/** Istoricul unei sarcini (stări, pași, rulări cu log, predări) și recenziile ei. */
function IstoricSarcina({ ctx, task }: { ctx: ViewProps; task: Task }) {
  const { snap } = ctx;
  return (
    <div className="hist">
      {task.history.map((h, i) => (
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
      {recenziiSarcina(snap, task).map((r) => (
        <span key={r.id}><span className={`vb ${VCLS[r.verdict]}`}>{VL[r.verdict]}</span>{" "}
          <b>{numeAfisat(snap, r.by)}</b>: <Fmt text={r.text} /></span>
      ))}
      {!task.history.length && !task.reviewNs.length && <span>Fără istoric.</span>}
    </div>
  );
}

/** Sertarul unei sarcini: stare cu dovadă, importantă, predare, verificare, recenzia owner-ului și istoricul. */
export function SarcinaSertar({ ctx, id, onClose }: { ctx: ViewProps; id: string; onClose: () => void }) {
  const { snap, sid } = ctx;
  const [note, setNote] = React.useState("");
  const [verdict, setVerdict] = React.useState("ok");
  const [recenzie, setRecenzie] = React.useState("");
  React.useEffect(() => { setNote(""); setVerdict("ok"); setRecenzie(""); }, [id]);
  const t = snap.tasks.find((x) => x.id === id);
  if (!t) {
    return (
      <Sertar eticheta={`Sarcina ${id}`} titlu={id} onClose={onClose}>
        <p className="empty">Sarcina nu mai există.</p>
      </Sertar>
    );
  }
  const stare = (ST[t.state] || ST.preluata).label;
  const inchisa = t.state === "facut" || t.state === "abandonat";
  return (
    <Sertar eticheta={`Sarcina ${t.id}`} onClose={onClose} titlu={`${t.id} · ${t.title}`}
      icon={t.lane ? <Avatar handle={t.lane} color={colorOf(snap, t.lane)} /> : undefined}
      sub={<>{stare}{t.lane ? ` · ${numeAfisat(snap, t.lane)}` : ""}{t.owner ? ` · cerută de ${numeAfisat(snap, t.owner)}` : ""}</>}>
      <div onClick={mdClick((n) => { onClose(); ctx.jumpMsg(n); }, ctx.toast)} className="sertar-sarcina">
        {(t.blockedBy.length > 0 || t.dependsOn.length > 0 || t.handoff) && (
          <p className="note">
            {t.blockedBy.length > 0 && <span className="vb bad">blocată de {t.blockedBy.join(", ")}</span>}{" "}
            {t.dependsOn.length > 0 && <>depinde de {t.dependsOn.join(", ")}</>}
            {t.handoff && <> · predată către {numeAfisat(snap, t.handoff.to)}</>}
          </p>
        )}
        {(t.text || t.history[0]?.text) && (
          <div className="mdtext" dangerouslySetInnerHTML={{ __html: md(t.text || t.history[0]?.text || "", false, true) }} />
        )}

        <h3 className="sertar-h">Stare</h3>
        <div className="row stari" role="group" aria-label="Starea sarcinii">
          {Object.keys(ST).map((st) => (
            <button key={st} className={`btn sm${t.state === st ? " pri" : ""}`} aria-pressed={t.state === st}
              onClick={() => ctx.act(async () => {
                await ctx.api.setTaskState(sid, t.id, st, note || undefined);
                setNote("");
              }, `${t.id} → ${ST[st].label}`)}>{ST[st].label}</button>
          ))}
        </div>
        <textarea className="inp" rows={3} aria-label="Notă sau dovadă"
          placeholder="Notă / dovadă (pentru „făcut” dovada e cerută de nucleu)…"
          value={note} onChange={(e) => setNote(e.target.value)} />
        <div className="row">
          <button className="btn sm" aria-pressed={t.important}
            title="O sarcină importantă e gata abia după verificarea altui agent"
            onClick={() => ctx.act(() => ctx.api.setTaskImportant(sid, t.id, !t.important),
              t.important ? "Marca de importantă scoasă." : "Sarcină marcată importantă.")}>
            <Icon name="flag" className="s14" />{t.important ? "Scoate „importantă”" : "Importantă"}</button>
          <select className="inp" style={{ width: "auto", minWidth: 110, height: 28, padding: "2px 6px" }}
            aria-label="Risc sarcină" data-testid="sertar-risc-select"
            value={t.risc || ""}
            onChange={(e) => {
              const v = e.target.value as import("../api/types").TaskRisk;
              if (v) void ctx.act(() => ctx.api.setTaskRisk(sid, t.id, v), `Risc setat: ${v}`);
            }}>
            <option value="">Risc: nesetat</option>
            <option value="mic">Risc: mic</option>
            <option value="mediu">Risc: mediu (verificare)</option>
            <option value="mare">Risc: mare (verificare + analiză)</option>
          </select>
          {!inchisa && (
            <button className="btn sm" onClick={() => ctx.openDialog(<PredaDialog ctx={ctx} task={t} />)}>
              <Icon name="users" className="s14" />Predă altcuiva</button>
          )}
        </div>

        {t.verificare && (
          <>
            <h3 className="sertar-h">Verificare</h3>
            <VerificareCard ctx={ctx} task={t} v={t.verificare} />
          </>
        )}

        <h3 className="sertar-h">Recenzia ta</h3>
        <div className="row">
          <select value={verdict} onChange={(e) => setVerdict(e.target.value)} aria-label="Verdictul recenziei">
            <option value="ok">✓ ok</option><option value="obiecții">⚠ obiecții</option>
            <option value="de_corectat">✗ de corectat</option>
          </select>
        </div>
        <textarea className="inp" rows={2} aria-label="Textul recenziei" placeholder="Ce ai observat…"
          value={recenzie} onChange={(e) => setRecenzie(e.target.value)} />
        <div className="row">
          <button className="btn sm pri" disabled={!recenzie.trim() || !t.lane} onClick={() => ctx.act(async () => {
            await ctx.api.addReview(sid, t.lane || "", verdict, recenzie.trim(), t.id);
            setRecenzie("");
          }, "Recenzie adăugată.")}>Adaugă recenzia</button>
        </div>

        <h3 className="sertar-h">Istoric</h3>
        <IstoricSarcina ctx={ctx} task={t} />
      </div>
    </Sertar>
  );
}

/** Predarea unei sarcini: nu pornește nimic singură; anunțul în chat (care poate trezi agentul) e la alegere. */
function PredaDialog({ ctx, task }: { ctx: ViewProps; task: Task }) {
  const { snap, sid } = ctx;
  const tinte = snap.participants.filter((p) => p.handle !== task.lane && p.status !== "eliminat");
  const [catre, setCatre] = React.useState(
    () => tinte.find((p) => p.kind !== "owner")?.handle || tinte[0]?.handle || ""
  );
  const [nota, setNota] = React.useState("");
  const [anunta, setAnunta] = React.useState(false);
  const potAnunta = catre !== "owner";
  return (
    <div>
      <h3>Predă sarcina {task.id}</h3>
      <p className="ddesc">Trece pe numele celui ales, cu fișa de predare pe tablou: pașii făcuți, fișierele rezervate și ultima rulare.</p>
      <div className="dbody">
        <div className="frow2">
          <label htmlFor="preda-catre">Către</label>
          <select id="preda-catre" value={catre} onChange={(e) => setCatre(e.target.value)}>
            {tinte.map((p) => <option key={p.handle} value={p.handle}>{numeAfisat(snap, p.handle)}</option>)}
          </select>
        </div>
        <div className="frow2">
          <label htmlFor="preda-nota">Notă (opțional)</label>
          <textarea id="preda-nota" rows={3} value={nota} onChange={(e) => setNota(e.target.value)} />
        </div>
        {potAnunta && (
          <label className="chk">
            <input type="checkbox" checked={anunta} onChange={(e) => setAnunta(e.target.checked)} />
            {" "}Anunță-l acum („verifică canalul”; un agent se poate trezi și consumă din abonament)
          </label>
        )}
      </div>
      <div className="dfoot">
        <button className="btn ghost" onClick={ctx.closeDialog}>Anulează</button>
        <button className="btn pri" disabled={!catre} onClick={() => ctx.act(async () => {
          await ctx.api.handoverTask(sid, task.id, catre, nota.trim() || undefined);
          ctx.closeDialog();
          if (anunta && potAnunta) {
            try { await ctx.api.nudge(sid, catre); }
            catch (e) { ctx.toast(`Predată către ${catre}, dar notificarea a eșuat: ${(e as Error).message}`); }
          }
        }, `${task.id} predată către ${catre}.`)}>Predă sarcina</button>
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
