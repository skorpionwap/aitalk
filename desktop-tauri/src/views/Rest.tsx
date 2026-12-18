import React from "react";
import type { ViewProps } from "../components/context";
import { budgetFraction, budgetLevel } from "../api/types";
import { Avatar, Fmt, VL, colorOf, mdClick } from "../components/ui";
import {
  AddMemoryDialog, DeleteSessionDialog, FolderPicker, FreezeDialog, InviteTextDialog, SkillDialog,
} from "../components/Dialogs";
import { esc, fmt, kb, rel } from "../lib/md";

/* 📡 Activitate, 📊 Context/cost/bugete, ⚙ Setări (+ doctor și registru ACP în Setări).
   Activitate/Setări = paritate web; Consum/Doctor = extensiile ACP. */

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
    <div onClick={mdClick(ctx.jumpMsg, ctx.toast)}>
      <div className="chips" style={{ marginBottom: 10 }}>
        {[["all", "Tot"], ["tablou", "Tablou"], ["docs", "Documente"], ["runs", "Rulări teste"], ["decizii", "Decizii"]]
          .map(([k, lbl]) => (
            <button key={k} className={`chip${filter === k ? " on" : ""}`} onClick={() => setFilter(k)}>{lbl}</button>
          ))}
      </div>
      {shown.map((x, i) => (
        <div key={i} className="item" style={{ padding: "7px 10px" }}>
          <Avatar handle={x.who} color={colorOf(snap, x.who)} small />
          <div className="itmain">
            <div className="ithead"><b>{x.who}</b><time>{rel(x.ts)}</time></div>
            <div className="ittxt" dangerouslySetInnerHTML={{ __html: x.html }} />
          </div>
          {x.doc && <button className="btn sm pri" onClick={() => ctx.openDoc(x.doc!)}>📖 Deschide</button>}
        </div>
      ))}
      {!shown.length && <div className="empty">Nicio activitate.</div>}
    </div>
  );
}

const fmtTok = (n: number) => n >= 1_000_000 ? `${(n / 1_000_000).toFixed(2)}M`
  : n >= 1_000 ? `${(n / 1_000).toFixed(1)}k` : String(n);

export function ConsumView({ ctx }: { ctx: ViewProps }) {
  const { snap } = ctx;
  const totalCost = snap.agents.reduce((s, a) => s + (a.usage.costUsd || 0), 0);
  return (
    <div>
      <div className="goalbox" style={{ alignItems: "center" }}>
        <div style={{ display: "flex", gap: 14, alignItems: "center", flexWrap: "wrap" }}>
          <b style={{ fontSize: 20 }}>📊 Context, cost &amp; bugete</b>
          <span style={{ fontSize: 13.5, color: "var(--dim)" }}>
            {snap.agents.length} agenți ACP · cost total raportat ${totalCost.toFixed(2)} ·
            avertizare la 80% și 100% din bugetul din contract (bugetul avertizează, nu oprește singur)</span>
          <span style={{ fontSize: 12.5, color: "var(--dim)", flexBasis: "100%" }}>
            Tokenii afișați sunt ocuparea curentă a ferestrei de context
            (usage_update), nu consum cumulat; costul, unde e raportat, e
            cumulat. Procentul de buget e calculat de nucleu din ocuparea
            curentă raportată la bugetul din contract.</span>
        </div>
      </div>
      <div className="agent-grid">
        {snap.agents.map((a) => {
          const frac = budgetFraction(a);
          const lvl = budgetLevel(a);
          const used = a.usage.contextUsed;
          return (
            <div key={a.handle} className="card">
              <h3><span style={{ display: "flex", gap: 7, alignItems: "center" }}>
                <Avatar handle={a.handle} color={colorOf(snap, a.handle)} small />
                <b style={{ color: colorOf(snap, a.handle), textTransform: "none", letterSpacing: 0, fontSize: 14.5 }}>{a.handle}</b>
              </span><span className="vb">{a.appName}{a.model ? ` · ${a.model}` : ""}</span></h3>
              <div style={{ fontSize: 14 }}>
                {used != null
                  ? <><b>{fmtTok(used)}</b> tokeni în context acum</>
                  : <>context neraportat încă</>}
                {a.budgetTokens ? <> · buget contract <b>{fmtTok(a.budgetTokens)}</b> tokeni</> : <> · fără buget în contract</>}
                {a.usage.costUsd != null && <> · cost cumulat <b>${a.usage.costUsd.toFixed(2)}</b></>}
              </div>
              {frac !== null ? (
                <>
                  <div className="usage-bar" style={{ height: 10 }}>
                    <i className={lvl === "depasit" ? "bad" : lvl === "atentie" ? "warn" : ""}
                      style={{ width: `${Math.min(100, frac * 100)}%` }} />
                  </div>
                  <div style={{ fontSize: 13, color: lvl === "ok" ? "var(--dim)" : lvl === "atentie" ? "var(--warn)" : "var(--bad)", fontWeight: 600 }}>
                    {Math.round(frac * 100)}% din buget
                    {lvl === "atentie" && " — pragul de 80% depășit"}
                    {lvl === "depasit" && " — buget depășit (100%+)"}
                  </div>
                </>
              ) : (
                <div style={{ fontSize: 13, color: "var(--dim)" }}>Fără procent — nucleul nu a raportat unul (buget lipsă/necomparabil sau fără usage_update).</div>
              )}
              {a.usage.contextSize ? (
                <div style={{ fontSize: 13, color: "var(--dim)", marginTop: 4 }}>
                  Context: {fmtTok(a.usage.contextUsed || 0)} / {fmtTok(a.usage.contextSize)} tokeni
                  <div className="usage-bar">
                    <i style={{ width: `${Math.min(100, ((a.usage.contextUsed || 0) / a.usage.contextSize) * 100)}%`, background: "var(--a)" }} />
                  </div>
                </div>
              ) : null}
              {a.budgetWarning && (
                <div style={{ marginTop: 6, fontSize: 13, color: "var(--warn)", fontWeight: 600 }}>⚠ {a.budgetWarning}</div>
              )}
              <div className="itact" style={{ display: "flex", gap: 5, marginTop: 8 }}>
                <button className="btn sm" onClick={() => ctx.goTab("agenti")}>🎛 Gestionează</button>
                <button className="btn sm bad" onClick={() => ctx.act(
                  () => ctx.api.stopAgent(ctx.sid, a.handle), `«${a.handle}» oprit.`)}>⏻ Oprește</button>
              </div>
            </div>
          );
        })}
      </div>
      {!snap.agents.length && (
        <div className="empty">Niciun agent ACP în sesiune — contextul și costul apar aici din usage_update-urile agenților.</div>
      )}
    </div>
  );
}

export function SetariView({ ctx, onSessionDeleted }: { ctx: ViewProps; onSessionDeleted: () => void }) {
  const { snap, sid } = ctx;
  const [proj, setProj] = React.useState(snap.session.projectDir || "");
  const [goal, setGoal] = React.useState(snap.session.goal || "");
  const [rules, setRules] = React.useState(snap.rules || "");
  const [pb, setPb] = React.useState("");
  const dirty = React.useRef({ proj: false, goal: false, rules: false });
  React.useEffect(() => { if (!dirty.current.proj) setProj(snap.session.projectDir || ""); }, [snap.session.projectDir]);
  React.useEffect(() => { if (!dirty.current.goal) setGoal(snap.session.goal || ""); }, [snap.session.goal]);
  React.useEffect(() => { if (!dirty.current.rules) setRules(snap.rules || ""); }, [snap.rules]);

  const projDir = snap.session.projectDir || "";
  const projName = projDir ? projDir.split("/").filter(Boolean).pop() : "implicit";
  const pbs = snap.settings?.playbooks || {};
  const skills = snap.settings?.skills || [];
  const integs = snap.settings?.integrations || [];
  const lbl: React.CSSProperties = { fontSize: 13.5, color: "var(--dim)", minWidth: 60 };
  const taStyle: React.CSSProperties = {
    width: "100%", background: "var(--panel2)", border: "1px solid var(--line)",
    borderRadius: 8, padding: 7,
  };

  return (
    <div className="grid2" onClick={mdClick(ctx.jumpMsg, ctx.toast)}>
      <div className="card">
        <h3><span>⚙ Control sesiune &amp; Playbook</span></h3>
        <div className="row"><label style={lbl}>Fază:</label>
          <select value={snap.session.phase} onChange={(e) => ctx.act(
            () => ctx.api.updateSession(sid, { phase: e.target.value }), "Fază actualizată.")}>
            {["planificare", "analiza", "implementare", "verificare"].map((ph) =>
              <option key={ph} value={ph}>{ph}</option>)}
          </select>
          <button className={`btn sm ${snap.freeze ? "bad" : "warn"}`}
            onClick={() => ctx.openDialog(<FreezeDialog ctx={ctx} />)}>
            {snap.freeze ? "▶ Deblochează build-urile" : "⏸ Îngheață build-urile"}</button>
          <button className="btn sm" onClick={() => ctx.act(
            () => ctx.api.updateSession(sid, { closed: !snap.session.closed }), "Stare sesiune actualizată.")}>
            {snap.session.closed ? "🔓 Redeschide sesiunea" : "🔒 Închide sesiunea"}</button>
          <button className="btn sm bad" onClick={() => ctx.openDialog(
            <DeleteSessionDialog ctx={ctx} sid={sid} name={snap.session.name} onDeleted={onSessionDeleted} />)}>
            🗑 Șterge sesiunea</button>
        </div>
        <div className="row"><label style={lbl}>Mod:</label>
          <select value={snap.session.mode} onChange={(e) => ctx.act(
            () => ctx.api.setSessionMode(sid, e.target.value), "Mod de lucru actualizat.")}>
            {snap.modes.map((m) => <option key={m} value={m}>{m}</option>)}
          </select>
          <span style={{ fontSize: 12.5, color: "var(--dim)" }}>schimbarea e eveniment în canal</span>
        </div>
        {Object.keys(pbs).length > 0 && (
          <div className="row"><label style={lbl}>Playbook:</label>
            <select style={{ flex: 1 }} value={pb} onChange={(e) => setPb(e.target.value)}>
              <option value="">— alege —</option>
              {Object.entries(pbs).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
            </select>
            <button className="btn sm pri" disabled={!pb} onClick={() => ctx.act(
              () => ctx.api.updateSession(sid, { playbook: pb }), "Playbook aplicat.")}>Aplică mod</button>
          </div>
        )}
        <div className="row"><label style={lbl}>Proiect:</label>
          <input className="inp" value={proj} placeholder="Cale folder proiect…"
            style={{ flex: 1, minWidth: 160 }}
            onChange={(e) => { dirty.current.proj = true; setProj(e.target.value); }} />
          <button className="btn sm" onClick={() => ctx.openDialog(
            <FolderPicker ctx={ctx} start={proj || projDir} onSelect={(p) => {
              setProj(p);
              ctx.act(() => ctx.api.updateSession(sid, { projectDir: p }), "Folder proiect actualizat: " + p);
            }} />)}>📁 Răsfoiește</button>
          <button className="btn sm pri" onClick={() => ctx.act(async () => {
            await ctx.api.updateSession(sid, { projectDir: proj }); dirty.current.proj = false;
          }, "Folder proiect actualizat.")}>Salvează</button>
        </div>
        <div className="row">
          <textarea rows={3} style={taStyle} value={goal}
            onChange={(e) => { dirty.current.goal = true; setGoal(e.target.value); }} />
        </div>
        <div className="row">
          <button className="btn sm pri" onClick={() => ctx.act(async () => {
            await ctx.api.updateSession(sid, { goal }); dirty.current.goal = false;
          }, "Scop salvat.")}>Salvează scopul</button>
          <button className="btn sm" onClick={() => ctx.openDialog(<InviteTextDialog ctx={ctx} />)}>
            ✉ Generator invitație agent</button>
        </div>
      </div>

      <div className="card">
        <h3><span>🔒 Fișiere rezervate ({snap.reservations.length})</span>
          {snap.reservations.length > 0 && (
            <button className="btn sm bad" title="Eliberează rezervările TUTUROR participanților"
              onClick={() => {
                if (!window.confirm(`Eliberezi toate cele ${snap.reservations.length} rezervări, ale tuturor participanților?`)) return;
                ctx.act(() => ctx.api.releaseReservations(sid, "owner"), "Toate rezervările eliberate.");
              }}>
              Eliberează tot (ale tuturor)</button>
          )}</h3>
        {snap.reservations.map((r) => (
          <div key={r.path + r.handle} className="item">
            <div className="itmain">
              <code className="cmd">{r.path}</code> · <b style={{ color: colorOf(snap, r.handle) }}>{r.handle}</b>
              <div style={{ fontSize: 12.5, color: "var(--dim)" }}>{r.scope || "—"} · {rel(r.at)}</div>
            </div>
            <button className="btn sm bad" onClick={() => ctx.act(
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

      <div className="card wide">
        <h3><span>📌 Memorie proiect — {projName} ({snap.memory.length})</span>
          <button className="btn sm pri" onClick={() => ctx.openDialog(<AddMemoryDialog ctx={ctx} />)}>+ Adaugă</button></h3>
        {snap.memory.map((m) => (
          <div key={m.id} className="item">
            <div className="itmain">
              <div className="ithead">
                <span className={`vb ${m.kind === "capcana" ? "warn" : "ok"}`}>
                  {m.kind === "capcana" ? "⚠ capcană" : m.kind === "minoritate" ? "🗣 minoritate"
                    : m.kind === "preferinta" ? "★ preferință" : "📌 decizie"}</span>
                <b>{m.title}</b><time>{rel(m.at)}</time></div>
              <div className="ittxt"><Fmt text={m.text} /></div>
            </div>
            <button className="btn sm bad" onClick={() => ctx.act(
              () => ctx.api.deleteMemory(sid, m.id), "Intrare ștearsă.")}>✕</button>
          </div>
        ))}
        {!snap.memory.length && (
          <div style={{ color: "var(--dim)", fontSize: 13.5 }}>
            Nicio decizie/capcană salvată încă. Poți promova orice mesaj de tip „decizie” din chat cu 📌 Memorie.</div>
        )}
      </div>

      <div className="card wide">
        <h3><span>🧩 Setări — Skill-uri (.agents/skills/) &amp; Hook-uri / MCP</span>
          <button className="btn sm" onClick={() => { ctx.refresh(); ctx.toast("Setări reîmprospătate."); }}>↻ Reîmprospătează</button></h3>
        <div className="grid2" style={{ gap: 10 }}>
          <div>
            <div style={{ fontSize: 12, fontWeight: 700, color: "var(--dim)", marginBottom: 6 }}>
              SKILL-URI DISPONIBILE ({skills.length})</div>
            {skills.map((sk) => (
              <div key={sk.id} className="item">
                <div className="itmain">
                  <div className="ithead"><b>{sk.name}</b><code className="cmd">{sk.path}</code>
                    <span style={{ fontSize: 12, color: "var(--dim)" }}>{sk.lines} linii</span></div>
                  <div style={{ fontSize: 13, color: "var(--dim)" }}>{sk.description || "—"}</div>
                </div>
                <button className="btn sm pri" onClick={() => ctx.openDialog(<SkillDialog ctx={ctx} skillId={sk.id} />, true)}>📖 Citește</button>
                <button className="btn sm" onClick={() => ctx.openDialog(<SkillDialog ctx={ctx} skillId={sk.id} edit />, true)}>✏</button>
              </div>
            ))}
            {!skills.length && <div style={{ color: "var(--dim)", fontSize: 13 }}>Se încarcă skill-urile…</div>}
            {snap.localSkills.length > 0 && (
              <>
                <div style={{ fontSize: 12, fontWeight: 700, color: "var(--dim)", margin: "10px 0 6px" }}>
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
            <div style={{ fontSize: 12, fontWeight: 700, color: "var(--dim)", marginBottom: 6 }}>
              INTEGRĂRI HOOK-URI &amp; MCP</div>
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
                    <button className="btn sm pri" onClick={async () => {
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

      <div className="card wide">
        <h3><span>🩺 Doctor &amp; registru ACP</span>
          <span className="vb">{snap.doctor.filter((d) => d.ok === false).length} erori · {snap.doctor.filter((d) => d.ok === null).length} avertismente</span></h3>
        <div className="grid2" style={{ gap: 10 }}>
          <div>
            {snap.doctor.map((d, i) => (
              <div key={i} className="item" style={{ padding: "6px 10px" }}>
                <span className={`vb ${d.ok === true ? "ok" : d.ok === false ? "bad" : "warn"}`}>
                  {d.ok === true ? "✔" : d.ok === false ? "✖" : "⚠"}</span>
                <div className="itmain">
                  <div className="ithead"><b>{d.name}</b></div>
                  <div style={{ fontSize: 13, color: "var(--dim)" }}>{d.detail}</div>
                </div>
              </div>
            ))}
            {!snap.doctor.length && <div style={{ color: "var(--dim)", fontSize: 13.5 }}>Doctorul nu a raportat nimic.</div>}
          </div>
          <div>
            <div style={{ fontSize: 12, fontWeight: 700, color: "var(--dim)", marginBottom: 6 }}>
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
            <div style={{ fontSize: 12, fontWeight: 700, color: "var(--dim)", margin: "10px 0 6px" }}>
              PRESETĂRI ÎNREGISTRATE</div>
            {snap.apps.map((a) => (
              <div key={a.preset} className="item" style={{ padding: "6px 10px" }}>
                <div className="itmain">
                  <div className="ithead"><b>{a.name}</b>
                    <span className={`vb ${a.installed ? "ok" : "bad"}`}>{a.installed ? "instalat" : "lipsă"}</span>
                    <span className="vb">{a.probed ? "sondat" : "nesondat"}</span></div>
                  <div style={{ fontSize: 12.5, color: "var(--dim)" }}><code className="cmd">{a.command}</code></div>
                </div>
                <button className="btn sm" onClick={() => ctx.goTab("agenti")}>Gestionează →</button>
              </div>
            ))}
          </div>
        </div>
      </div>

      <div className="card wide">
        <h3><span>📜 Regulile sesiunii</span>
          <button className="btn sm pri" disabled={snap.rulesLoaded === false}
            title={snap.rulesLoaded === false ? "Regulile nu s-au încărcat — salvarea ar suprascrie regulile reale cu text gol" : ""}
            onClick={() => ctx.act(async () => {
              if (snap.rulesLoaded === false) throw new Error("Regulile nu sunt încărcate; nu le suprascriu.");
              await ctx.api.saveRules(sid, rules); dirty.current.rules = false;
            }, "Reguli salvate.")}>Salvează regulile</button></h3>
        {snap.rulesLoaded === false && (
          <div style={{ color: "var(--bad)", fontSize: 13, marginBottom: 6 }}>
            ⚠ Regulile nu s-au putut încărca de la nucleu — textul de mai jos NU e cel real și salvarea e blocată.</div>
        )}
        <textarea rows={12} value={rules}
          style={{ width: "100%", fontFamily: "var(--mono)", fontSize: 13.5, lineHeight: 1.5, background: "var(--panel2)", border: "1px solid var(--line)", borderRadius: 8, padding: 10 }}
          onChange={(e) => { dirty.current.rules = true; setRules(e.target.value); }} />
      </div>
    </div>
  );
}
