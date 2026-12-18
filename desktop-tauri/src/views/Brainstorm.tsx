import React from "react";
import type { ViewProps } from "../components/context";
import { PHASES_BRAINSTORM } from "../api/types";
import { Avatar, colorOf, mdClick } from "../components/ui";
import { md, rel } from "../lib/md";

/* 🧠 Brainstorming — faze stricte (încadrare → generare → cartografiere → atac →
   polenizare → sinteză → decizie → închis), rundă oarbă cu propuneri sigilate până la
   dezvăluirea simultană, contraargumente/steelman/hibrizi, raport minoritar,
   experiment/premortem/poziție schimbată, predicții + calibrare (Brier). */

const TYPE_LABEL: Record<string, string> = {
  propunere: "💡 propunere", contraargument: "⚔ contraargument", steelman: "🛡 steelman",
  hibrid: "🧬 hibrid", sinteza: "🧩 sinteză", raport_minoritar: "🗣 raport minoritar",
  experiment: "🧪 experiment", premortem: "⚰ premortem", pozitie_schimbata: "🔄 poziție schimbată",
};

export function BrainstormView({ ctx }: { ctx: ViewProps }) {
  const { snap, sid } = ctx;
  const bs = snap.brainstorm;
  const [title, setTitle] = React.useState("");
  const [problem, setProblem] = React.useState("");
  const [constraints, setConstraints] = React.useState("");
  const [criteria, setCriteria] = React.useState("");
  const [itemType, setItemType] = React.useState("propunere");
  const [itemText, setItemText] = React.useState("");
  const [itemTarget, setItemTarget] = React.useState("");
  const [evidence, setEvidence] = React.useState("");
  const [decision, setDecision] = React.useState("");
  const [predText, setPredText] = React.useState("");
  const [predProb, setPredProb] = React.useState("70");
  const [predDue, setPredDue] = React.useState("");

  const [nou, setNou] = React.useState(false);
  if (!bs || bs.phase === "inchis" && nou) {
    return (
      <div className="card">
        <h3><span>🧠 Brainstorming nou</span></h3>
        <p style={{ fontSize: 14, color: "var(--dim)", marginTop: 0 }}>
          Dezacord structurat, nu consens rapid: rundă oarbă cu propuneri sigilate, cartografiere pe familii,
          atac cu contraargumente și steelman, raport minoritar păstrat în memorie.</p>
        <div className="row"><input className="inp" placeholder="Titlu" style={{ flex: 1 }} value={title}
          onChange={(e) => setTitle(e.target.value)} /></div>
        <div className="row"><textarea rows={2} placeholder="Problema…" style={{ width: "100%", background: "var(--panel2)", border: "1px solid var(--line)", borderRadius: 8, padding: 8 }}
          value={problem} onChange={(e) => setProblem(e.target.value)} /></div>
        <div className="row">
          <input className="inp" placeholder="Constrângeri" style={{ flex: 1 }} value={constraints} onChange={(e) => setConstraints(e.target.value)} />
          <input className="inp" placeholder="Criterii de decizie" style={{ flex: 1 }} value={criteria} onChange={(e) => setCriteria(e.target.value)} />
        </div>
        <div className="row">
          <button className="btn pri" disabled={!title.trim()} onClick={() => ctx.act(
            () => ctx.api.brainstormCreate(sid, title.trim(), problem, constraints, criteria),
            "Brainstorming pornit — faza de încadrare.")}>🧠 Pornește brainstormingul</button>
        </div>
        {snap.brainstorms.length > 0 && (
          <div style={{ marginTop: 12 }}>
            <div style={{ fontSize: 12, fontWeight: 700, color: "var(--dim)", textTransform: "uppercase" }}>Anterioare</div>
            {snap.brainstorms.map((b) => (
              <div key={b.id} className="item"><div className="itmain">
                <div className="ithead"><b>{b.title}</b><span className="vb">{b.phase}</span><time>{rel(b.at)}</time></div>
              </div></div>
            ))}
          </div>
        )}
      </div>
    );
  }

  const phaseIdx = PHASES_BRAINSTORM.indexOf(bs.phase as never);
  const nextPhase = PHASES_BRAINSTORM[phaseIdx + 1];
  const sealed = bs.items.filter((i) => i.sealed && !i.text);
  const families = [...new Set(bs.items.map((i) => i.family).filter(Boolean))] as string[];

  return (
    <div onClick={mdClick(ctx.jumpMsg, ctx.toast)}>
      <div className="goalbox" style={{ display: "block" }}>
        <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
          <b style={{ fontSize: 16 }}>🧠 {bs.title}</b>
          {bs.anonymous && <span className="vb warn">anonim</span>}
          {bs.threshold != null && <span className="vb">prag sigilare {bs.threshold}</span>}
          {bs.phase === "inchis" && (
          <button className="btn sm pri" style={{ marginLeft: "auto" }}
            onClick={() => setNou(true)}>🧠 Brainstorming nou</button>
        )}
        {nextPhase && bs.phase !== "inchis" && (
            <button className="btn sm pri" style={{ marginLeft: "auto" }}
              title="Fazele se succed strict; trecerea din generare dezvăluie simultan propunerile sigilate"
              onClick={() => ctx.act(() => ctx.api.brainstormAdvance(sid, bs.id, nextPhase),
                `Fază → ${nextPhase}`)}>▶ Avansează la {nextPhase}</button>
          )}
        </div>
        <div className="phase-steps">
          {PHASES_BRAINSTORM.map((ph, i) => (
            <React.Fragment key={ph}>
              {i > 0 && <span className="phase-arr">→</span>}
              <span className={`phase-step${i < phaseIdx ? " done" : i === phaseIdx ? " on" : ""}`}>{ph}</span>
            </React.Fragment>
          ))}
        </div>
        {bs.problem && <div className="mdtext" dangerouslySetInnerHTML={{ __html: md(bs.problem, false, true) }} />}
        {(bs.constraints || bs.criteria) && (
          <div style={{ fontSize: 13.5, color: "var(--dim)", marginTop: 4 }}>
            {bs.constraints && <>Constrângeri: {bs.constraints} </>}
            {bs.criteria && <>· Criterii: {bs.criteria}</>}
          </div>
        )}
        {bs.counter && (
          <div style={{ display: "flex", gap: 5, flexWrap: "wrap", marginTop: 8 }}>
            {Object.entries(bs.counter).map(([k, v]) => <span key={k} className="vb">{k}: {v}</span>)}
          </div>
        )}
        {bs.decision && (
          <div style={{ marginTop: 8, padding: "8px 11px", borderRadius: 9, background: "var(--ok-soft)", color: "var(--ok)", fontWeight: 600 }}>
            ✔ Decizie: {bs.decision}</div>
        )}
      </div>

      {sealed.length > 0 && (
        <div className="card" style={{ marginBottom: 12 }}>
          <h3><span>🔒 Rundă oarbă — {sealed.length} propuneri sigilate</span>
            <span className="vb warn">dezvăluire simultană la ieșirea din generare</span></h3>
          {sealed.map((i) => (
            <div key={i.id} className="sealed">
              🔒 Propunere sigilată #{i.id}{bs.anonymous ? " (autor ascuns)" : ` · ${i.author}`}
              {" "}— textul apare la dezvăluire, ca nimeni să nu ancoreze pe ceilalți.
            </div>
          ))}
        </div>
      )}

      <div className="grid2">
        <div className="card wide">
          <h3><span>💡 Itemi ({bs.items.filter((i) => i.text).length})</span>
            {families.length > 0 && <span className="vb">familii: {families.join(", ")}</span>}</h3>
          {bs.items.filter((i) => i.text).map((i) => (
            <div key={i.id} className="item">
              <Avatar handle={i.author} color={colorOf(snap, i.author)} small />
              <div className="itmain">
                <div className="ithead">
                  <b style={{ color: colorOf(snap, i.author) }}>{i.author}</b>
                  <span className={`vb ${i.type === "raport_minoritar" ? "warn" : i.type === "contraargument" ? "bad" : ""}`}>
                    {TYPE_LABEL[i.type] || i.type}</span>
                  <span style={{ fontSize: 12, color: "var(--dim)" }}>#{i.id}</span>
                  {i.target != null && <span className="vb">→ #{i.target}</span>}
                  {i.parents?.length ? <span className="vb">părinți {i.parents.map((p) => "#" + p).join(" + ")}</span> : null}
                  {i.family && <span className="vb">{i.family}</span>}
                  <time>{rel(i.at)}</time>
                </div>
                <div className="ittxt mdtext" dangerouslySetInnerHTML={{ __html: md(i.text, false, true) }} />
                {i.convictionEvidence && (
                  <div style={{ fontSize: 13, color: "var(--dim)", marginTop: 3 }}>
                    Dovadă care m-ar convinge: {i.convictionEvidence}</div>
                )}
              </div>
            </div>
          ))}
          {!bs.items.some((i) => i.text) && (
            <div style={{ color: "var(--dim)", fontSize: 14 }}>Niciun item dezvăluit încă.</div>
          )}

          {bs.phase !== "inchis" && (
            <div style={{ marginTop: 12, borderTop: "1px dashed var(--line)", paddingTop: 10 }}>
              <div className="row">
                <select value={itemType} onChange={(e) => setItemType(e.target.value)}>
                  {Object.entries(TYPE_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                </select>
                {["contraargument", "steelman"].includes(itemType) && (
                  <input className="inp" placeholder="ținta #id" style={{ width: 110 }} value={itemTarget}
                    onChange={(e) => setItemTarget(e.target.value)} />
                )}
              </div>
              <div className="row">
                <textarea rows={3} placeholder="Textul itemului…" style={{ width: "100%", background: "var(--panel2)", border: "1px solid var(--line)", borderRadius: 8, padding: 8 }}
                  value={itemText} onChange={(e) => setItemText(e.target.value)} />
              </div>
              <div className="row">
                <input className="inp" placeholder="Dovadă care te-ar convinge de contrariu (obligatorie la raport minoritar)"
                  style={{ flex: 1 }} value={evidence} onChange={(e) => setEvidence(e.target.value)} />
                <button className="btn pri" disabled={!itemText.trim()} onClick={() => ctx.act(async () => {
                  await ctx.api.brainstormAddItem(sid, bs.id, itemType, itemText.trim(),
                    itemTarget ? +itemTarget.replace("#", "") : undefined, evidence || undefined);
                  setItemText(""); setEvidence("");
                }, "Item adăugat.")}>Adaugă</button>
              </div>
            </div>
          )}
        </div>

        <div className="card">
          <h3><span>🎯 Predicții &amp; calibrare</span>
            <span className="vb">{bs.predictions.length} deschise</span></h3>
          {bs.predictions.map((p) => (
            <div key={p.id} className="item">
              <Avatar handle={p.author} color={colorOf(snap, p.author)} small />
              <div className="itmain">
                <div className="ithead"><b>{p.author}</b>
                  <span className="vb warn">{Math.round(p.probability * 100)}%</span>
                  <span style={{ fontSize: 12.5, color: "var(--dim)" }}>termen {p.due}</span></div>
                <div className="ittxt">{p.text}</div>
                <div className="itact">
                  <button className="btn sm ok" onClick={() => ctx.act(
                    () => ctx.api.scorePrediction(sid, p.id, true), "Punctată: s-a întâmplat ✓")}>✓ S-a întâmplat</button>
                  <button className="btn sm bad" onClick={() => ctx.act(
                    () => ctx.api.scorePrediction(sid, p.id, false), "Punctată: nu s-a întâmplat.")}>✗ Nu</button>
                </div>
              </div>
            </div>
          ))}
          {!bs.predictions.length && <div style={{ color: "var(--dim)", fontSize: 13.5 }}>Nicio predicție deschisă.</div>}
          <div className="row" style={{ marginTop: 10 }}>
            <input className="inp" placeholder="Predicție verificabilă…" style={{ flex: 1 }} value={predText}
              onChange={(e) => setPredText(e.target.value)} />
          </div>
          <div className="row">
            <label style={{ fontSize: 13.5, color: "var(--dim)" }}>Probabilitate %</label>
            <input className="inp" type="number" min={1} max={99} style={{ width: 80 }} value={predProb}
              onChange={(e) => setPredProb(e.target.value)} />
            <input className="inp" type="date" value={predDue} onChange={(e) => setPredDue(e.target.value)} />
            <button className="btn sm pri" disabled={!predText.trim() || !predDue}
              onClick={() => ctx.act(async () => {
                await ctx.api.addPrediction(sid, predText.trim(), +predProb / 100, predDue);
                setPredText("");
              }, "Predicție înregistrată.")}>Adaugă</button>
          </div>
          {bs.calibration.length > 0 && (
            <table className="mx" style={{ marginTop: 10 }}>
              <thead><tr><th>Autor</th><th>Punctate</th><th>Brier ↓</th><th>Prob. medie</th><th>Frecvență reală</th></tr></thead>
              <tbody>
                {bs.calibration.map((c) => (
                  <tr key={c.author}>
                    <td style={{ color: colorOf(snap, c.author), fontWeight: 700 }}>{c.author}</td>
                    <td>{c.scored}</td><td>{c.brier.toFixed(3)}</td>
                    <td>{c.avgProb != null ? Math.round(c.avgProb * 100) + "%" : "—"}</td>
                    <td>{c.realFreq != null ? Math.round(c.realFreq * 100) + "%" : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        {bs.phase !== "inchis" && (
          <div className="card">
            <h3><span>⚖ Decizia owner-ului</span></h3>
            <p style={{ fontSize: 13.5, color: "var(--dim)", marginTop: 0 }}>
              Decizia se scrie în memoria de proiect împreună cu rapoartele minoritare —
              dezacordul nu se șterge, se păstrează cu dovada care l-ar răsturna.</p>
            <div className="row">
              <textarea rows={3} placeholder="Decizia + motivul…" style={{ width: "100%", background: "var(--panel2)", border: "1px solid var(--line)", borderRadius: 8, padding: 8 }}
                value={decision} onChange={(e) => setDecision(e.target.value)} />
            </div>
            <button className="btn proceed" disabled={!decision.trim()}
              onClick={() => ctx.act(async () => {
                await ctx.api.brainstormDecide(sid, bs.id, decision.trim());
                setDecision("");
              }, "Decizie înregistrată în memorie.")}>⚖ Decide și închide</button>
          </div>
        )}
      </div>
    </div>
  );
}
