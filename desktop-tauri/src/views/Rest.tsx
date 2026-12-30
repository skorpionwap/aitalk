import { AccesDistanta } from "../components/AccesDistanta";
import React from "react";
import { ButonConfirmat } from "./Confirma";
import { cotePeProvider } from "../lib/cota";
import type { ViewProps } from "../components/context";
import { budgetFraction, budgetLevel, SESSION_PHASES, ArhivaEntry, ArhivaDetaliu, BilantReport, MemoryItem, MemoryState } from "../api/types";
import { Avatar, Fmt, Icon, VL, colorOf, mdClick } from "../components/ui";
import {
  AddMemoryDialog, DeleteSessionDialog, FolderPicker, FreezeDialog, InviteTextDialog, ProiecteManageDialog, SkillDialog,
} from "../components/Dialogs";
import { esc, fmt, kb, rel } from "../lib/md";
import "../lotc.css";

/* 📡 Activitate, 📊 Context/cost/bugete, ⚙ Setări — anatomia din prototipul aprobat:
   Activitate = .vhead + table.tbl + filtre .chip; Consum = .vhead + table.tbl cu
   .ubarrow/.bar6; Setări = .vhead (titlu 24px) + .set-grid 864px cu details.panel-uri.
   Textele și logica rămân exact cele existente (+ doctor și registru ACP în Setări). */

export function ActivitateView({ ctx }: { ctx: ViewProps }) {
  const { snap } = ctx;
  const [filter, setFilter] = React.useState("all");
  type Item = { ts: string; cat: string; who: string; html: string; doc?: string; jump?: number };
  const items: Item[] = [];
  for (const m of snap.messages) items.push({
    ts: m.at, cat: m.type === "decizie" ? "decizii" : "mesaje", who: m.from, jump: m.n,
    html: `<span class="tip ${esc(m.type)}">${esc(m.type)}</span> <button class="jump" data-jump="${m.n}">#${m.n}</button> → ${esc(m.to)}: ${fmt(m.text.replace(/\s+/g, " ").slice(0, 150))}`,
  });
  for (const e of snap.events) items.push({
    ts: e.at, cat: "tablou", who: e.by,
    html: `<b>${esc(e.type)}</b> ${e.task ? `<code class="cmd">${esc(e.task)}</code>` : ""} ${e.state ? "→ " + esc(e.state) : ""} ${e.verdict ? esc(VL[e.verdict] || e.verdict) : ""} ${fmt((e.text || e.title || "").replace(/\s+/g, " ").slice(0, 130))}`,
  });
  for (const r of snap.runs) items.push({
    ts: r.at, cat: "runs", who: r.by,
    html: `<span class="vb ${!r.endedAt ? "warn" : r.exitCode === 0 ? "ok" : "bad"}">${!r.endedAt ? "⏳" : "exit " + r.exitCode}</span> <code class="cmd">${esc(r.command)}</code>`,
  });
  for (const d of snap.docs) items.push({
    ts: d.mtime, cat: "docs", who: "doc", doc: d.name,
    html: `📄 <b>${esc(d.name)}</b> (${kb(d.size)})`,
  });
  const shown = items.filter((x) => filter === "all" || x.cat === filter)
    .sort((a, b) => String(b.ts).localeCompare(String(a.ts))).slice(0, 80);
  return (
    <div className="view on" data-v="activitate" onClick={mdClick(ctx.jumpMsg, ctx.toast)}>
      <div className="vhead">
        <h1><Icon name="pulse" className="s20" />Istoric</h1>
        <span className="sub">evenimente, decizii, documente și rulări în curs</span>
        <span className="sp" />
        <div className="chips" role="group" aria-label="Filtre activitate" style={{ flexWrap: "wrap", overflow: "visible" }}>
          {[["all", "Tot"], ["decizii", "Decizii"], ["tablou", "Tablou"], ["docs", "Documente"], ["runs", "Rulări"]]
            .map(([k, lbl]) => (
              <button key={k} className={`chip${filter === k ? " on" : ""}`} onClick={() => setFilter(k)}>{lbl}</button>
            ))}
        </div>
      </div>
      <table className="tbl">
        <thead><tr><th>Cine</th><th>Eveniment</th><th style={{ textAlign: "right" }}>Când</th></tr></thead>
        <tbody>
          {shown.map((x, i) => (
            <tr key={i}>
              <td><span style={{ display: "inline-flex", gap: 6, alignItems: "center" }}>
                <Avatar handle={x.who} color={colorOf(snap, x.who)} small /><b>{x.who}</b></span></td>
              <td>
                <div style={{ fontSize: 13.5 }} dangerouslySetInnerHTML={{ __html: x.html }} />
                {x.doc && <button className="btn pri" style={{ height: 24, marginTop: 4 }}
                  onClick={() => ctx.openDoc(x.doc!)}>📖 Deschide</button>}
              </td>
              <td className="mono" style={{ textAlign: "right" }}>{rel(x.ts)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {!shown.length && <div className="empty">Nicio activitate.</div>}
    </div>
  );
}

const fmtTok = (n: number) => n >= 1_000_000 ? `${(n / 1_000_000).toFixed(2)}M`
  : n >= 1_000 ? `${(n / 1_000).toFixed(1)}k` : String(n);

export function ConsumView({ ctx }: { ctx: ViewProps }) {
  const { snap } = ctx;
  const totalCost = snap.agents.reduce((s, a) => s + (a.usage.costUsd || 0), 0);
  const peste80 = snap.agents.filter((a) => (budgetFraction(a) ?? 0) >= 0.8).length;
  const activi = snap.agents.filter((x) => !["oprit", "mort", "eroare"].includes(x.status)).length;
  const cote = cotePeProvider(snap.agents);
  return (
    <div className="view on" data-v="consum">
      <div className="vhead">
        <h1><Icon name="pie" className="s20" />Bugete &amp; context</h1>
        <span className="sub">ocuparea curentă a contextului, cote și cost cumulat</span>
      </div>
      <div className="kpis">
        <div className="kpi"><span className="kl">Cost total raportat</span><b className="kv">${totalCost.toFixed(2)}</b><span className="ks">cumulat în sesiune</span></div>
        <div className="kpi"><span className="kl">Agenți ACP activi</span><b className="kv">{activi}</b><span className="ks">{peste80} peste pragul de 80%</span></div>
      </div>
      <section className="cote" aria-label="Cota abonamentelor">
        <h2 className="cote-h">Cota abonamentelor</h2>
        <div className="cote-grid">
          {cote.map((p) => (
            <div className="cota-card" key={p.preset}>
              <div className="cota-nume">{p.nume}{p.agenti.length > 0 && <span className="cnt"> · {p.agenti.join(", ")}</span>}</div>
              {p.ferestre.map((f) => {
                const trecut = f.stare === "reinnoita";
                const cand = f.reset ? new Date(f.reset) : null;
                const cand_txt = cand ? (cand.toDateString() === new Date().toDateString() ? "" : cand.toLocaleDateString("ro-RO", { weekday: "short" }) + " ")
                  + cand.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : "";
                const pr = f.procent;
                const cls = trecut || pr == null ? "" : pr >= 95 ? "bad" : pr >= 80 ? "warn" : "ok";
                return (
                  <div className="cota-rand" key={f.id}>
                    <div className="cota-sus"><span>{f.eticheta}</span>
                      <b className={cls}>{trecut ? "reînnoită" : pr == null ? "?" : Math.round(pr) + "%"}</b></div>
                    {!trecut && pr != null && <div className="cota-bara"><i className={cls} style={{ width: Math.min(100, pr) + "%" }} /></div>}
                    <div className="cota-jos">
                      {trecut ? "Fereastra s-a reînnoit; valoarea nouă apare după următorul răspuns al agentului."
                        : cand_txt ? `se reia ${cand_txt}` : ""}
                      {" · "}văzut {rel(f.vazutLa)}{f.de ? ` de la ${f.de}` : ""}
                    </div>
                  </div>
                );
              })}
              {p.mesaj && <div className="cota-msg">{p.mesaj}</div>}
            </div>
          ))}
        </div>
      </section>
      <div className="tbl-wrap">
      <table className="tbl">
        <thead><tr><th>Agent</th><th>Context curent</th><th style={{ width: "26%" }}>Umplere context</th>
          <th>Buget sesiune</th><th style={{ textAlign: "right" }}>Cost azi</th><th style={{ textAlign: "right" }}>Acțiuni</th></tr></thead>
        <tbody>
          {snap.agents.map((a) => {
            const frac = budgetFraction(a);
            const lvl = budgetLevel(a);
            const used = a.usage.contextUsed;
            return (
              <tr key={a.handle}>
                <td>
                  <b style={{ color: colorOf(snap, a.handle) }}>{a.handle}</b>
                  <div className="rsv">{a.appName}{a.model ? ` · ${a.model}` : ""}</div>
                </td>
                <td className="mono">
                  {used != null
                    ? <><b>{fmtTok(used)}</b>{a.usage.contextSize ? ` / ${fmtTok(a.usage.contextSize)}` : ""}<div className="rsv">tokeni în context acum</div></>
                    : <>context neraportat încă</>}
                </td>
                <td>
                  {used != null && a.usage.contextSize ? (
                    <>
                      <div className="bar6" style={{ width: "100%" }}>
                        <i className={lvl === "depasit" ? "bad" : lvl === "atentie" ? "warn" : ""}
                          style={{ width: `${Math.min(100, (used / a.usage.contextSize) * 100)}%` }} />
                      </div>
                      <div className="rsv">{Math.round((used / a.usage.contextSize) * 100)}% ocupat</div>
                    </>
                  ) : <div className="rsv">—</div>}
                </td>
                <td>
                  {frac !== null ? (
                    <span className={`vchip ${lvl === "ok" ? "ok" : lvl === "atentie" ? "warn" : "bad"}`}
                      title={a.budgetWarning || undefined}>
                      {Math.round(frac * 100)}% din buget
                      {lvl === "atentie" && " — pragul de 80% depășit"}
                      {lvl === "depasit" && " — buget depășit (100%+)"}
                    </span>
                  ) : (
                    <span className="rsv">Fără procent — nucleul nu a raportat unul.</span>
                  )}
                  {a.budgetWarning && <div className="rsv" style={{ color: "var(--warn)" }}>⚠ {a.budgetWarning}</div>}
                </td>
                <td className="mono" style={{ textAlign: "right" }}>
                  {a.usage.costUsd != null ? `$${a.usage.costUsd.toFixed(2)}` : "—"}</td>
                <td style={{ textAlign: "right", whiteSpace: "nowrap" }}>
                  <button className="btn sm" onClick={() => ctx.openAgent ? ctx.openAgent(a.handle) : ctx.goTab("agenti")}>Gestionează</button>{" "}
                  <ButonConfirmat className="btn sm bad" onConfirm={() => ctx.act(
                    () => ctx.api.stopAgent(ctx.sid, a.handle), `«${a.handle}» oprit (procesul s-a încheiat).`)}>Oprește</ButonConfirmat>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      </div>
      <p style={{ fontSize: 12, color: "var(--dim2)", margin: "10px 2px" }}>
        Tokenii afișați sunt ocuparea curentă a ferestrei de context, așa cum o raportează agentul,
        nu consum cumulat; costul, unde e raportat, e cumulat. Procentul de buget e calculat de nucleu
        din ocuparea curentă raportată la bugetul din contract. Avertizare automată la 80% și 100% —
        oprirea rămâne decizia ta.</p>
      {!snap.agents.length && (
        <div className="empty">Niciun agent ACP în sesiune — contextul și costul apar aici din usage_update-urile agenților.</div>
      )}
      <BilantPanel ctx={ctx} />
    </div>
  );
}

/** C5 (#204, #214, #220) — vederea «Bilanț» în Bugete & context: unelte, erori, tăceri, surse acoperite/neacoperite. */
function BilantPanel({ ctx }: { ctx: ViewProps }) {
  const [data, setData] = React.useState<BilantReport | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [err, setErr] = React.useState("");
  const incarca = () => {
    if (typeof ctx.api.getBilant !== "function") return;
    setBusy(true); setErr("");
    ctx.api.getBilant(ctx.sid)
      .then((r) => setData(r))
      .catch((e) => setErr((e as Error).message))
      .finally(() => setBusy(false));
  };
  return (
    <section data-testid="bilant-panel" aria-label="Bilanț sesiune" style={{ marginTop: 14 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 8 }}>
        <h2 className="cote-h" style={{ margin: 0 }}>Bilanț sesiune (unelte &amp; livrări)</h2>
        <button type="button" className="btn sm" data-testid="bilant-incarca" disabled={busy} onClick={incarca}>
          {busy ? "Se încarcă…" : data ? "↻ Actualizează bilanț" : "Încarcă bilanț"}
        </button>
      </div>
      {err && <div className="vb bad" role="alert">{err}</div>}
      {data && (
        <div className="acard" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 10, fontSize: 12.5 }}>
            <span><b>Erori:</b> {data.erori}
              {(data.eroriUnelte != null || data.livrariEsuate != null) && (
                <span style={{ color: "var(--dim)" }}> (unelte: {data.eroriUnelte ?? 0}, livrări eșuate: {data.livrariEsuate ?? 0})</span>
              )}
            </span>
            <span><b>Tăceri din livrări:</b> {data.tacPeLivrari != null ? `${Math.round(data.tacPeLivrari * 100)}%` : "—"}</span>
            <span><b>Caractere/tur:</b> {data.caracterePeTur != null ? Math.round(data.caracterePeTur) : "—"}</span>
          </div>
          {data.unelte.length > 0 && (
            <div style={{ display: "flex", flexWrap: "wrap", gap: 5 }}>
              {data.unelte.map((u) => (
                <span key={u.nume} className="vb">
                  <code className="cmd">{u.nume}</code>: {u.apeluri}
                  {u.rarePrinDesign ? " · rare prin design" : ""}
                </span>
              ))}
            </div>
          )}
          <div style={{ fontSize: 12, color: "var(--dim)" }}>
            <b>Surse acoperite:</b> {data.surseAcoperite.length ? data.surseAcoperite.join(", ") : "niciuna"}
            {data.neacoperit.length > 0 && <> · <b>Neacoperit:</b> {data.neacoperit.join(", ")}</>}
          </div>
        </div>
      )}
    </section>
  );
}

export function SetariView({ ctx, onSessionDeleted }: { ctx: ViewProps; onSessionDeleted: () => void }) {
  const { snap, sid } = ctx;
  const [proj, setProj] = React.useState(snap.session.projectDir || "");
  const [goal, setGoal] = React.useState(snap.session.goal || "");
  const [rules, setRules] = React.useState(snap.rules || "");
  const [pb, setPb] = React.useState("");
  const [tab, setTab] = React.useState(() => {
    const cerut = sessionStorage.getItem("canal.setTab"); sessionStorage.removeItem("canal.setTab");
    return cerut || "sesiune";
  });
  React.useEffect(() => {
    const mergi = (e: Event) => { sessionStorage.removeItem("canal.setTab"); setTab((e as CustomEvent<string>).detail); };
    window.addEventListener("canal:setari", mergi);
    return () => window.removeEventListener("canal:setari", mergi);
  }, []);
  // «Eliberează tot» acționează asupra tuturor participanților: cere o a doua apăsare, în pagină
  const [confirmaEliberare, setConfirmaEliberare] = React.useState(false);
  const dirty = React.useRef({ proj: false, goal: false, rules: false });
  React.useEffect(() => { if (!dirty.current.proj) setProj(snap.session.projectDir || ""); }, [snap.session.projectDir]);
  React.useEffect(() => { if (!dirty.current.goal) setGoal(snap.session.goal || ""); }, [snap.session.goal]);
  React.useEffect(() => { if (!dirty.current.rules) setRules(snap.rules || ""); }, [snap.rules]);
  // nucleul refuză închiderea cât un agent lucrează: arătăm motivul și oferim forțarea
  const [refuzInchidere, setRefuzInchidere] = React.useState("");
  React.useEffect(() => { setRefuzInchidere(""); }, [sid]);
  const schimbaInchiderea = (closed: boolean, forteaza = false) => ctx.act(async () => {
    setRefuzInchidere("");
    try {
      await ctx.api.updateSession(sid, { closed, ...(forteaza ? { forteaza } : {}) });
    } catch (e) {
      if (closed) setRefuzInchidere((e as Error).message);
      throw e;
    }
  }, "Stare sesiune actualizată.");
  React.useEffect(() => {
    if (!confirmaEliberare) return;
    const t = window.setTimeout(() => setConfirmaEliberare(false), 5000);
    return () => window.clearTimeout(t);
  }, [confirmaEliberare]);

  const projDir = snap.session.projectDir || "";
  const projName = projDir ? projDir.split("/").filter(Boolean).pop() : "implicit";
  const pbs = snap.settings?.playbooks || {};
  const skills = snap.settings?.skills || [];
  const integs = snap.settings?.integrations || [];

  return (
    <div className="view on" data-v="setari" onClick={mdClick(ctx.jumpMsg, ctx.toast)}>
      <div className="vhead">
        <h1><Icon name="sliders" className="s20" />Setări</h1>
        <span className="sub">organizate pe categorii · {projName}</span>
      </div>
      <div className="set-shell">
      <nav className="set-nav" role="tablist" aria-label="Categorii setări">
        {([["sesiune","flag","Sesiune & Playbook"],["proiecte","folder","Proiecte & Arhivă"],["rezervari","lock","Fișiere rezervate"],
          ["memorie","bookmark","Memorie & Reguli"],["skilluri","branch","Skill-uri & Integrări"],["distanta","shield","Acces la distanță"],["diagnostic","pulse","Diagnostic & ACP"]] as [string,string,string][]).map(([id,ic,lb]) => (
          <button key={id} role="tab" aria-selected={tab === id} className={tab === id ? "on" : ""} onClick={() => setTab(id)}>
            <Icon name={ic} className="s14" />{lb}</button>
        ))}
      </nav>
      <div className="set-grid">

        <div className={"set-pane" + (tab === "sesiune" ? "" : " off")}>
        <details className="panel" open>
          <summary><span className="lbl"><Icon name="sliders" className="s14" />Sesiune &amp; Playbook</span><Icon name="chd" className="s14 chev" /></summary>
          <div className="pbody">
            <OwnerNumeField ctx={ctx} />
            <div className="row"><label>Fază sesiune</label>
              <select value={snap.session.phase} onChange={(e) => ctx.act(
                () => ctx.api.updateSession(sid, { phase: e.target.value }), "Fază actualizată.")}>
                {SESSION_PHASES.map((ph) =>
                  <option key={ph} value={ph}>{ph}</option>)}
              </select>
            </div>
            <div className="row"><label>Folder proiect</label>
              <input className="inp" value={proj} placeholder="Cale folder proiect…" title={proj}
                style={{ flex: 1, minWidth: 160, fontFamily: "var(--mono)" }}
                onChange={(e) => { dirty.current.proj = true; setProj(e.target.value); }} />
              <button className="btn" onClick={() => ctx.openDialog(
                <FolderPicker ctx={ctx} start={proj || projDir} onSelect={(p) => {
                  setProj(p);
                  ctx.act(() => ctx.api.updateSession(sid, { projectDir: p }), "Folder proiect actualizat: " + p);
                }} />)}>Răsfoiește</button>
              <button className="btn pri" onClick={() => ctx.act(async () => {
                await ctx.api.updateSession(sid, { projectDir: proj }); dirty.current.proj = false;
              }, "Folder proiect actualizat.")}>Salvează</button>
            </div>
            <div className="row"><label>Scop</label>
              <textarea className="inp" rows={3} style={{ flex: 1, minWidth: 160, height: "auto", padding: 8 }}
                value={goal}
                onChange={(e) => { dirty.current.goal = true; setGoal(e.target.value); }} />
              <button className="btn pri" onClick={() => ctx.act(async () => {
                await ctx.api.updateSession(sid, { goal }); dirty.current.goal = false;
              }, "Scop salvat.")}>Salvează scopul</button>
            </div>
            {Object.keys(pbs).length > 0 && (
              <div className="row"><label>Playbook</label>
                <select style={{ flex: 1 }} value={pb} onChange={(e) => setPb(e.target.value)}>
                  <option value="">— alege —</option>
                  {Object.entries(pbs).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
                </select>
                <button className="btn pri" disabled={!pb} onClick={() => ctx.act(
                  () => ctx.api.updateSession(sid, { playbook: pb }), "Playbook aplicat.")}>Aplică mod</button>
              </div>
            )}
            <div className="row">
              <button className={`btn ${snap.freeze ? "bad" : "warn"}`}
                onClick={() => ctx.openDialog(<FreezeDialog ctx={ctx} />)}>
                {snap.freeze ? "▶ Deblochează build-urile" : "⏸ Îngheață build-urile"}</button>
              <button className="btn" onClick={() => schimbaInchiderea(!snap.session.closed)}>
                {snap.session.closed ? "🔓 Redeschide sesiunea" : "🔒 Închide sesiunea"}</button>
              <button className="btn bad" onClick={() => ctx.openDialog(
                <DeleteSessionDialog ctx={ctx} sid={sid} name={snap.session.name} onDeleted={onSessionDeleted} />)}>
                🗑 Șterge sesiunea</button>
              <button className="btn" onClick={() => ctx.openDialog(<InviteTextDialog ctx={ctx} />)}>
                ✉ Generator invitație agent</button>
            </div>
            {refuzInchidere && !snap.session.closed && (
              <div className="row" role="alert">
                <span style={{ color: "var(--warn)", fontSize: 13 }}>{refuzInchidere}</span>
                <button className="btn bad" onClick={() => schimbaInchiderea(true, true)}>
                  Forțează oprirea și închide</button>
              </div>
            )}
          </div>
        </details>
        </div>

        <div className={"set-pane" + (tab === "rezervari" ? "" : " off")}>
        <details className="panel" open>
          <summary><span className="lbl"><Icon name="lock" className="s14" />Fișiere rezervate ({snap.reservations.length})</span><Icon name="chd" className="s14 chev" /></summary>
          <div className="pbody">
            {snap.reservations.length > 0 && (
              <div className="row" style={{ marginTop: 0 }}>
                <button className={"btn" + (confirmaEliberare ? " confirming" : " bad")} aria-pressed={confirmaEliberare}
                  title={confirmaEliberare
                    ? `A doua apăsare eliberează toate cele ${snap.reservations.length} rezervări`
                    : "Eliberează rezervările TUTUROR participanților; cere o a doua apăsare"}
                  onClick={() => {
                    if (!confirmaEliberare) { setConfirmaEliberare(true); return; }
                    setConfirmaEliberare(false);
                    ctx.act(() => ctx.api.releaseReservations(sid, "owner"), "Toate rezervările eliberate.");
                  }}>
                  {confirmaEliberare ? `Sigur? Eliberează toate (${snap.reservations.length})` : "Eliberează tot (ale tuturor)"}</button>
              </div>
            )}
            {snap.reservations.map((r) => (
              <div key={r.path + r.handle} className="item">
                <div className="itmain">
                  <code className="cmd">{r.path}</code> · <b style={{ color: colorOf(snap, r.handle) }}>{r.handle}</b>
                  <div style={{ fontSize: 12.5, color: "var(--dim)" }}>{r.scope || "—"} · {rel(r.at)}</div>
                </div>
                <button className="btn bad" onClick={() => ctx.act(
                  () => ctx.api.releaseReservation(sid, r.path), "Rezervare eliberată.")}>✕</button>
              </div>
            ))}
            {!snap.reservations.length && <div style={{ color: "var(--dim)", fontSize: 13.5 }}>Nimic rezervat.</div>}
            {(snap.dod?.unreservedDirty.length || 0) > 0 && (
              <div style={{ marginTop: 10, paddingTop: 8, borderTop: "1px dashed var(--line)" }}>
                <div style={{ fontSize: 12, fontWeight: 700, color: "var(--bad)", marginBottom: 5 }}>
                  ⚠ Watchdog git: modificate fără rezervare ({snap.dod!.unreservedDirty.length})</div>
                {snap.dod!.unreservedDirty.slice(0, 8).map((f) => (
                  <div key={f.path} style={{ fontSize: 12.5, margin: "2px 0" }}>
                    <code className="cmd">{f.path}</code> <span className="vb warn">{f.gitStatus}</span></div>
                ))}
              </div>
            )}
          </div>
        </details>
        </div>

        <div className={"set-pane" + (tab === "memorie" ? "" : " off")}>
          <MemoriePanel ctx={ctx} projName={projName || "implicit"} />
        </div>


        <div className={"set-pane" + (tab === "proiecte" ? "" : " off")}>
          <div style={{ marginBottom: 10 }}><button className="btn pri" onClick={() => ctx.openDialog(<ProiecteManageDialog ctx={ctx} />)}><Icon name="folder" className="s14" />Gestionează proiectele…</button></div>
        <ArhivaPanel ctx={ctx} />
        </div>

        <div className={"set-pane" + (tab === "skilluri" ? "" : " off")}>
        <details className="panel" open>
          <summary><span className="lbl"><Icon name="branch" className="s14" />Setări — Skill-uri (.agents/skills/) &amp; Hook-uri / MCP</span>
            <button className="btn" onClick={(e) => { e.preventDefault(); ctx.refresh(); ctx.toast("Setări reîmprospătate."); }}>↻ Reîmprospătează</button>
            <Icon name="chd" className="s14 chev" /></summary>
          <div className="pbody">
            <div className="grid2" style={{ gap: 10 }}>
              <div>
                <div className="lbl" style={{ marginBottom: 6 }}>
                  SKILL-URI DISPONIBILE ({skills.length})</div>
                {skills.map((sk) => (
                  <div key={sk.id} className="item">
                    <div className="itmain">
                      <div className="ithead"><b>{sk.name}</b><code className="cmd">{sk.path}</code>
                        <span style={{ fontSize: 12, color: "var(--dim)" }}>{sk.lines} linii</span></div>
                      <div style={{ fontSize: 13, color: "var(--dim)" }}>{sk.description || "—"}</div>
                    </div>
                    <button className="btn pri" onClick={() => ctx.openDialog(<SkillDialog ctx={ctx} skillId={sk.id} />, true)}>📖 Citește</button>
                    <button className="btn" onClick={() => ctx.openDialog(<SkillDialog ctx={ctx} skillId={sk.id} edit />, true)}>✏</button>
                  </div>
                ))}
                {!skills.length && <div style={{ color: "var(--dim)", fontSize: 13 }}>Se încarcă skill-urile…</div>}
                {snap.localSkills.length > 0 && (
                  <>
                    <div className="lbl" style={{ margin: "10px 0 6px" }}>
                      SKILL-URI LOCALE ALE PROIECTULUI ({snap.localSkills.length})</div>
                    {snap.localSkills.map((k) => (
                      <div key={k.id} className="item"><div className="itmain">
                        <div className="ithead"><b>{k.name}</b><code className="cmd">{k.path}</code></div>
                        <div style={{ fontSize: 13, color: "var(--dim)" }}>{k.description || "—"}</div>
                      </div></div>
                    ))}
                  </>
                )}
              </div>
              <div>
                <div className="lbl" style={{ marginBottom: 6 }}>
                  INTEGRĂRI HOOK-URI &amp; MCP
                  <button className="btn sm" style={{ marginLeft: 8 }} title="Scrie singură hook-urile, serverul MCP, skilurile și comanda canal; nu cere nimic de la tine"
                    onClick={() => ctx.act(async () => {
                      const r = await ctx.api.conecteaza();
                      if (!r.ok) throw new Error(r.pasi.filter((p) => !p.ok).map((p) => `${p.pas}: ${p.eroare ?? p.detaliu ?? "eșuat"}`).join(" · "));
                    }, "Conectat: hook-uri, MCP, skiluri și comanda canal sunt la zi.")}>Conectează acum</button></div>
                <div style={{ fontSize: 12.5, color: "var(--dim)", marginBottom: 6 }}>
                  Aplicația le scrie singură la pornire și când adaugi un proiect sau o sesiune; butonul le reface la cerere.</div>
                {integs.map((ig) => (
                  <div key={ig.label} className="item"><div className="itmain">
                    <div className="ithead"><b>{ig.label}</b>
                      <span className={`vb ${ig.configured ? "ok" : "warn"}`}>{ig.configured ? "✔ configurat" : "lipsă"}</span></div>
                    <div style={{ fontSize: 12.5, color: "var(--dim)" }}><code className="cmd">{ig.path}</code> · {ig.desc}</div>
                  </div></div>
                ))}
                {!integs.length && <div style={{ color: "var(--dim)", fontSize: 13 }}>Se încarcă integrările…</div>}
                {snap.settings?.extensionPath && (
                  <div className="item" style={{ marginTop: 8, borderColor: "color-mix(in srgb,var(--a) 45%,var(--line))" }}>
                    <div className="itmain">
                      <div className="ithead"><b>🌐 Extensie Chrome — Consilier Web (ChatGPT &amp; Gemini)</b></div>
                      <div style={{ fontSize: 12.5, color: "var(--dim)", marginBottom: 5 }}>
                        1. Deschide <code className="cmd">chrome://extensions</code> → <b>Developer mode</b> → <b>Load unpacked</b> → alege:</div>
                      <div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
                        <code className="cmd" style={{ flex: 1, overflow: "hidden", textOverflow: "ellipsis" }}>
                          {snap.settings.extensionPath}</code>
                        <button className="btn pri" onClick={async () => {
                          try {
                            await navigator.clipboard.writeText(snap.settings!.extensionPath);
                            ctx.toast("Calea extensiei copiată! Lipește-o în chrome://extensions → Load unpacked.");
                          } catch { ctx.toast(snap.settings!.extensionPath); }
                        }}>📋 Copiază calea</button>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>
        </details>
        </div>

        <div className={"set-pane" + (tab === "distanta" ? "" : " off")}>
          {tab === "distanta" && <AccesDistanta api={ctx.api} />}
        </div>
        <div className={"set-pane" + (tab === "diagnostic" ? "" : " off")}>
        <details className="panel" open>
          <summary><span className="lbl"><Icon name="pulse" className="s14" />Doctor &amp; registru ACP</span>
            <span className="cnt">{snap.doctor.filter((d) => d.ok === false).length} erori · {snap.doctor.filter((d) => d.ok === null).length} avertismente</span>
            <Icon name="chd" className="s14 chev" /></summary>
          <div className="pbody">
            <div className="grid2" style={{ gap: 10 }}>
              <div>
                {snap.doctor.map((d, i) => (
                  <div key={i} className="doct">
                    <span className={`vb ${d.ok === true ? "ok" : d.ok === false ? "bad" : "warn"}`}>
                      {d.ok === true ? "✔" : d.ok === false ? "✖" : "⚠"}</span>
                    <b>{d.name}</b>
                    <span style={{ color: "var(--dim)", fontSize: 13 }}>{d.detail}</span>
                  </div>
                ))}
                {!snap.doctor.length && <div style={{ color: "var(--dim)", fontSize: 13.5 }}>Doctorul nu a raportat nimic.</div>}
              </div>
              <div>
                <div className="lbl" style={{ marginBottom: 6 }}>
                  LANSATOARE ACP DETECTATE ÎN PATH</div>
                {snap.launchers.map((l) => (
                  <div key={l.binary} className="item" style={{ padding: "6px 10px" }}>
                    <span className={`vb ${l.installed ? "ok" : "bad"}`}>{l.installed ? "✔" : "✗"}</span>
                    <div className="itmain">
                      <div className="ithead"><code className="cmd">{l.binary}</code>
                        {l.preset && <span className="vb">{l.preset}</span>}</div>
                      {l.path && <div style={{ fontSize: 12.5, color: "var(--dim)" }}>{l.path}</div>}
                    </div>
                  </div>
                ))}
                {!snap.launchers.length && <div style={{ color: "var(--dim)", fontSize: 13.5 }}>Niciun lansator detectat.</div>}
                <div className="lbl" style={{ margin: "10px 0 6px" }}>
                  PRESETĂRI ÎNREGISTRATE</div>
                {snap.apps.map((a) => (
                  <div key={a.preset} className="item" style={{ padding: "6px 10px" }}>
                    <div className="itmain">
                      <div className="ithead"><b>{a.name}</b>
                        <span className={`vb ${a.installed ? "ok" : "bad"}`}>{a.installed ? "instalat" : "lipsă"}</span>
                        <span className="vb">{a.probed ? "sondat" : "nesondat"}</span></div>
                      <div style={{ fontSize: 12.5, color: "var(--dim)" }}><code className="cmd">{a.command}</code></div>
                    </div>
                    <button className="btn" onClick={() => ctx.goTab("aplicatii")}>Gestionează →</button>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </details>
        </div>

        <div className={"set-pane" + (tab === "memorie" ? "" : " off")}>
        <details className="panel" open>
          <summary><span className="lbl"><Icon name="info" className="s14" />Regulile sesiunii</span>
            <button className="btn pri" disabled={snap.rulesLoaded === false}
              title={snap.rulesLoaded === false ? "Regulile nu s-au încărcat — salvarea ar suprascrie regulile reale cu text gol" : ""}
              onClick={(e) => {
                e.preventDefault();
                ctx.act(async () => {
                  if (snap.rulesLoaded === false) throw new Error("Regulile nu sunt încărcate; nu le suprascriu.");
                  await ctx.api.saveRules(sid, rules); dirty.current.rules = false;
                }, "Reguli salvate.");
              }}>Salvează regulile</button>
            <Icon name="chd" className="s14 chev" /></summary>
          <div className="pbody">
            {snap.rulesLoaded === false && (
              <div style={{ color: "var(--bad)", fontSize: 13, marginBottom: 6 }}>
                ⚠ Regulile nu s-au putut încărca de la nucleu — textul de mai jos NU e cel real și salvarea e blocată.</div>
            )}
            <textarea rows={12} value={rules}
              style={{ width: "100%", fontFamily: "var(--mono)", fontSize: 13.5, lineHeight: 1.5, background: "var(--panel2)", border: "1px solid var(--line)", borderRadius: 8, padding: 10 }}
              onChange={(e) => { dirty.current.rules = true; setRules(e.target.value); }} />
          </div>
        </details>
        </div>

      </div>
      </div>
    </div>
  );
}

/** C4 (#205) — panoul de memorie: filtrare pe stare, arhivare în lot cu confirmare,
 *  verificare ancore doar la clic explicit și sugestii lexicale de duplicate (niciodată arhivate automat). */
function tokensMemorie(m: MemoryItem): Set<string> {
  const norm = `${m.title} ${m.text}`.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  return new Set(norm.split(/[^a-z0-9_]+/).filter((w) => w.length >= 3));
}

function duplicateLexicale(items: MemoryItem[]): { a: MemoryItem; b: MemoryItem; scor: number }[] {
  const active = items.filter((m) => (m.stare || "activa") !== "arhivata");
  const toks = active.map((m) => ({ m, t: tokensMemorie(m) }));
  const out: { a: MemoryItem; b: MemoryItem; scor: number }[] = [];
  for (let i = 0; i < toks.length; i++) {
    for (let j = i + 1; j < toks.length; j++) {
      const ta = toks[i].t, tb = toks[j].t;
      if (!ta.size || !tb.size) continue;
      let inter = 0;
      for (const w of ta) if (tb.has(w)) inter++;
      const uni = ta.size + tb.size - inter;
      const scor = uni > 0 ? inter / uni : 0;
      if (scor >= 0.45) out.push({ a: toks[i].m, b: toks[j].m, scor });
    }
  }
  return out.sort((x, y) => y.scor - x.scor).slice(0, 8);
}

const MEM_STARI: ["toate" | MemoryState, string][] = [
  ["toate", "Toate"],
  ["activa", "Active"],
  ["de_reverificat", "De reverificat"],
  ["arhivata", "Arhivate"],
];

function MemoriePanel({ ctx, projName }: { ctx: ViewProps; projName: string }) {
  const { snap, sid } = ctx;
  const [filtru, setFiltru] = React.useState<"toate" | MemoryState>("toate");
  const [selectate, setSelectate] = React.useState<Set<number>>(() => new Set());
  const [confirmaLot, setConfirmaLot] = React.useState(false);

  React.useEffect(() => {
    if (!confirmaLot) return;
    const t = window.setTimeout(() => setConfirmaLot(false), 5000);
    return () => window.clearTimeout(t);
  }, [confirmaLot]);

  const stareOf = (m: MemoryItem): MemoryState => m.stare || "activa";
  const vizibile = snap.memory.filter((m) => filtru === "toate" || stareOf(m) === filtru);
  const duplicate = React.useMemo(() => duplicateLexicale(snap.memory), [snap.memory]);
  const idsSelectate = [...selectate].filter((id) => snap.memory.some((m) => m.id === id && stareOf(m) !== "arhivata"));

  const toggleSelect = (id: number) => {
    setConfirmaLot(false);
    setSelectate((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  };

  const arhiveazaLot = () => {
    if (!idsSelectate.length) return;
    if (!confirmaLot) { setConfirmaLot(true); return; }
    setConfirmaLot(false);
    const ids = [...idsSelectate];
    ctx.act(async () => {
      const r = await ctx.api.archiveMemory(sid, ids);
      setSelectate(new Set());
      ctx.toast(`${r.arhivate} intrări arhivate.`);
    });
  };

  const verificaAncore = () => {
    ctx.act(async () => {
      const r = await ctx.api.verifyMemoryAnchors(sid);
      ctx.toast(r.de_reverificat.length
        ? `Verificate ${r.verificate} ancore · ${r.de_reverificat.length} de reverificat.`
        : `Verificate ${r.verificate} ancore · toate valide.`);
    });
  };

  return (
    <details className="panel" open>
      <summary><span className="lbl"><Icon name="flag" className="s14" />Memorie proiect — {projName} ({snap.memory.length})</span>
        <button className="btn sm" data-testid="memorie-verifica-ancore"
          onClick={(e) => { e.preventDefault(); verificaAncore(); }}>⟳ Verifică ancore</button>
        <button className="btn pri" onClick={(e) => { e.preventDefault(); ctx.openDialog(<AddMemoryDialog ctx={ctx} />); }}>+ Adaugă</button>
        <Icon name="chd" className="s14 chev" /></summary>
      <div className="pbody">
        <div className="row" style={{ marginTop: 0, flexWrap: "wrap", gap: 6, alignItems: "center" }}>
          <div className="chips" role="group" aria-label="Filtre stare memorie">
            {MEM_STARI.map(([st, lbl]) => {
              const cnt = st === "toate" ? snap.memory.length : snap.memory.filter((m) => stareOf(m) === st).length;
              return (
                <button key={st} type="button" data-testid={`memorie-filtru-${st}`}
                  className={`chip${filtru === st ? " on" : ""}`}
                  aria-pressed={filtru === st}
                  onClick={() => setFiltru(st)}>{lbl} ({cnt})</button>
              );
            })}
          </div>
          {idsSelectate.length > 0 && (
            <button type="button" data-testid="memorie-arhiveaza-lot"
              className={"btn sm" + (confirmaLot ? " confirming" : " warn")}
              aria-pressed={confirmaLot}
              style={{ marginLeft: "auto" }}
              onClick={arhiveazaLot}>
              {confirmaLot ? `Sigur? Arhivează (${idsSelectate.length})` : `Arhivează selectate (${idsSelectate.length})`}
            </button>
          )}
        </div>

        {duplicate.length > 0 && (
          <div data-testid="memorie-duplicate" className="item"
            style={{ marginBottom: 8, borderColor: "color-mix(in srgb,var(--warn) 45%,var(--line))" }}>
            <div className="itmain">
              <div className="ithead">
                <span className="vb warn">Duplicate posibile ({duplicate.length})</span>
                <span style={{ fontSize: 12, color: "var(--dim)" }}>sugestie lexicală — nimic nu se arhivează automat</span>
              </div>
              {duplicate.map(({ a, b, scor }) => (
                <div key={`${a.id}-${b.id}`} style={{ fontSize: 12.5, display: "flex", gap: 6, alignItems: "center", marginTop: 4, flexWrap: "wrap" }}>
                  <span><b>#{a.id}</b> «{a.title}» ↔ <b>#{b.id}</b> «{b.title}» ({Math.round(scor * 100)}%)</span>
                  <button type="button" className="btn sm" onClick={() => toggleSelect(b.id)}>
                    {selectate.has(b.id) ? `Deselectează #${b.id}` : `Selectează #${b.id}`}
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}

        {vizibile.map((m) => {
          const st = stareOf(m);
          return (
            <div key={m.id} className="item" style={st === "arhivata" ? { opacity: 0.65 } : undefined}>
              {st !== "arhivata" && (
                <input type="checkbox" data-testid={`memorie-select-${m.id}`}
                  aria-label={`Selectează intrarea #${m.id} pentru arhivare`}
                  checked={selectate.has(m.id)}
                  onChange={() => toggleSelect(m.id)}
                  style={{ marginRight: 6, alignSelf: "flex-start", marginTop: 4 }} />
              )}
              <div className="itmain">
                <div className="ithead">
                  <span className={`vb ${m.kind === "capcana" ? "warn" : "ok"}`}>
                    {m.kind === "capcana" ? "⚠ capcană" : m.kind === "minoritate" ? "🗣 minoritate"
                      : m.kind === "preferinta" ? "★ preferință" : "📌 decizie"}</span>
                  {st === "de_reverificat" && <span className="vb warn">⟳ de reverificat</span>}
                  {st === "arhivata" && <span className="vb">arhivată</span>}
                  {m.ancora && <code className="cmd" style={{ fontSize: 11.5 }}>{m.ancora}</code>}
                  <b>{m.title}</b><time>{rel(m.at)}</time></div>
                <div className="ittxt"><Fmt text={m.text} /></div>
              </div>
              {st === "arhivata" && (
                <button type="button" className="btn sm" data-testid={`memorie-dezarhiveaza-${m.id}`}
                  onClick={() => ctx.act(async () => {
                    await ctx.api.unarchiveMemory(sid, [m.id]);
                    ctx.toast(`Intrarea #${m.id} a fost reactivată.`);
                  })}>Dezarhivează</button>
              )}
              <ButonConfirmat className="btn bad" ariaLabel={`Șterge intrarea «${m.title}»`} title="Șterge intrarea (a doua apăsare confirmă)"
                onConfirm={() => ctx.act(() => ctx.api.deleteMemory(sid, m.id), "Intrare ștearsă.")}>✕</ButonConfirmat>
            </div>
          );
        })}
        {!vizibile.length && (
          <div style={{ color: "var(--dim)", fontSize: 13.5 }}>
            {snap.memory.length
              ? "Nicio intrare de memorie în starea selectată."
              : "Nicio decizie/capcană salvată încă. Poți promova orice mesaj de tip „decizie” din chat cu 📌 Memorie."}
          </div>
        )}
      </div>
    </details>
  );
}

/** Lot 9 — arhiva sesiunilor șterse: documentele + rezumatul (fără AI) rămân aici;
 *  ștergerea definitivă e pentru owner, cu confirmare în doi pași. */
function ArhivaPanel({ ctx }: { ctx: ViewProps }) {
  const [entries, setEntries] = React.useState<ArhivaEntry[] | null>(null);
  const [detId, setDetId] = React.useState<string | null>(null);
  const [det, setDet] = React.useState<ArhivaDetaliu | null>(null);
  const [doc, setDoc] = React.useState<{ name: string; text: string } | null>(null);
  const [confirma, setConfirma] = React.useState<string | null>(null);
  const load = React.useCallback(() => {
    ctx.api.arhiva().then(setEntries).catch(() => setEntries([]));
  }, [ctx.api]);
  React.useEffect(() => { load(); }, [load]);
  const deschide = (id: string) => {
    setDetId(id); setDoc(null); setConfirma(null);
    ctx.api.arhivaDetaliu(id).then(setDet).catch((e) => ctx.toast((e as Error).message));
  };
  const sterge = async (id: string) => {
    if (confirma !== id) { setConfirma(id); return; }
    await ctx.act(async () => {
      await ctx.api.arhivaSterge(id);
      setDetId(null); setDet(null); setConfirma(null); load();
    }, "Arhiva a fost ștearsă definitiv.");
  };
  return (
    <details className="panel">
      <summary><span className="lbl"><Icon name="file" className="s14" />📁 Arhivă sesiuni ({entries?.length ?? "…"})</span>
        <span className="cnt">documente + rezumat rămase după ștergerea sesiunilor</span>
        <Icon name="chd" className="s14 chev" /></summary>
      <div className="pbody" style={{ paddingTop: 6 }}>
        {!entries?.length && <div style={{ color: "var(--dim)", fontSize: 13.5 }}>
          Nicio sesiune ștearsă arhivată. Când ștergi o sesiune, documentele și rezumatul ei rămân aici.</div>}
        {(entries || []).map((e) => (
          <div key={e.id} className="item" style={{ cursor: "pointer" }} onClick={() => deschide(e.id)}>
            <div className="itmain">
              <div className="ithead">
                <b>{e.name}</b>
                <span className="vb">{e.documente.length} documente</span>
                <time>ștearsă {rel(e.deleted_at)}</time>
              </div>
              {e.goal && <div className="ittxt" style={{ color: "var(--dim)" }}>{e.goal}</div>}
            </div>
          </div>
        ))}
        {det && detId === det.id && (
          <div className="acard" style={{ marginTop: 8 }}>
            <div className="acard-h"><b>{det.name}</b>
              <button className="btn sm" style={{ marginLeft: "auto" }} onClick={() => setDetId(null)}>✕ Închide</button></div>
            <div className="atxt mdtext" style={{ maxHeight: 260, overflow: "auto" }}>
              <Fmt text={det.rezumat} /></div>
            <div style={{ marginTop: 6 }}>
              {det.documente.map((d) => (
                <button key={d} className="btn sm" style={{ marginRight: 6 }} onClick={async () => {
                  setDoc(await ctx.api.arhivaDocument(det.id, d));
                }}>📄 {d}</button>
              ))}
            </div>
            {doc && <pre className="diffpre" style={{ maxHeight: 220, overflow: "auto" }}>{doc.text}</pre>}
            <div className="acard-act">
              <button className="btn bad" onClick={() => sterge(det.id)}>
                {confirma === det.id ? "Sigur? Șterge definitiv" : "🗑 Șterge definitiv din arhivă"}</button>
            </div>
          </div>
        )}
      </div>
    </details>
  );
}

/** Lot 10 — numele afișat al owner-ului: global (toate sesiunile), doar de afișare;
 *  identitatea internă rămâne „owner” la trimitere. Gol = revine la „owner”. */
function OwnerNumeField({ ctx }: { ctx: ViewProps }) {
  const [nume, setNume] = React.useState(ctx.snap.ownerNume || "");
  const salvat = React.useRef(false);
  React.useEffect(() => {
    if (!salvat.current) setNume(ctx.snap.ownerNume || "");
    salvat.current = false;
  }, [ctx.snap.ownerNume]);
  return (
    <div className="row" style={{ marginBottom: 8 }}>
      <label title="Numele afișat în loc de „owner”">Numele tău afișat</label>
      <input className="inp" style={{ flex: 1, minWidth: 160, fontSize: 13 }} value={nume}
        placeholder="owner"
        onChange={(e) => { salvat.current = true; setNume(e.target.value); }}
        onKeyDown={(e) => {
          if (e.key === "Enter") ctx.act(async () => {
            await ctx.api.setOwnerNume(nume.trim()); ctx.refresh();
          }, "Nume afișat salvat.");
        }} />
      <button className="btn sm" disabled={nume.trim() === (ctx.snap.ownerNume || "")}
        onClick={() => ctx.act(async () => {
          await ctx.api.setOwnerNume(nume.trim()); ctx.refresh();
        }, "Nume afișat salvat.")}>Salvează</button>
    </div>
  );
}
