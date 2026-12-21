import React from "react";
import type { ViewProps } from "../components/context";
import { PHASES_BRAINSTORM } from "../api/types";
import { Avatar, Icon, colorOf, mdClick } from "../components/ui";
import { md, rel } from "../lib/md";

/* 🧠 Brainstorming — anatomia din prototipul aprobat: cardul problemă (.acard cu
   vchip aub), propunerile ca details.panel cu .acard (autor + vchip #id + genealogie
   + „Atacă constructiv” → dialog cu steelman-first), sinteza ca details.panel cu .cmt.
   Fazele stricte, runda oarbă, raportul minoritar, predicțiile și calibrarea Brier
   rămân exact ca înainte; predicțiile se randează doar când există date. */

const TYPE_LABEL: Record<string, string> = {
  propunere: "💡 propunere", contraargument: "⚔ contraargument", steelman: "🛡 steelman",
  hibrid: "🧬 hibrid", sinteza: "🧩 sinteză", raport_minoritar: "🗣 raport minoritar",
  experiment: "🧪 experiment", premortem: "⚰ premortem", pozitie_schimbata: "🔄 poziție schimbată",
};

/** Contraargument din dialog (pattern openDlg): steelman-first în descriere. */
function CounterArgumentDialog({ ctx, bsId, target }: {
  ctx: ViewProps; bsId: number; target: number;
}) {
  const [text, setText] = React.useState("");
  const [evidence, setEvidence] = React.useState("");
  return (
    <div>
      <h3>Contraargument la #{target}</h3>
      <p className="ddesc">Steelman întâi: formulează cel mai puternic argument al adversarului, abia apoi atacul.</p>
      <div className="dbody">
        <div className="frow2">
          <label>Contraargumentul tău</label>
          <textarea rows={3} value={text} autoFocus onChange={(e) => setText(e.target.value)} />
        </div>
        <div className="frow2">
          <label>Dovadă care te-ar convinge de contrariu (opțional)</label>
          <input type="text" value={evidence} onChange={(e) => setEvidence(e.target.value)} />
        </div>
      </div>
      <div className="dfoot">
        <button className="btn ghost" onClick={ctx.closeDialog}>Anulează</button>
        <button className="btn pri" disabled={!text.trim()} onClick={() => ctx.act(async () => {
          await ctx.api.brainstormAddItem(ctx.sid, bsId, "contraargument", text.trim(), target, evidence || undefined);
          ctx.closeDialog();
        }, "Contraargument publicat în brainstorming.")}>Publică contraargumentul</button>
      </div>
    </div>
  );
}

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
  const [problemaTot, setProblemaTot] = React.useState(false);

  const [nou, setNou] = React.useState(false);
  if (!bs || bs.phase === "inchis" && nou) {
    return (
      <div className="view on" data-v="brainstorm">
        <details className="panel" open>
          <summary><span className="lbl"><Icon name="bulb" className="s14" />Brainstorming nou</span><Icon name="chd" className="s14 chev" /></summary>
          <div className="pbody">
            <p style={{ fontSize: 14, color: "var(--dim)", margin: "0 0 8px" }}>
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
                <div className="lbl">Anterioare</div>
                {snap.brainstorms.map((b) => (
                  <div key={b.id} className="item"><div className="itmain">
                    <div className="ithead"><b>{b.title}</b><span className="vb">{b.phase}</span><time>{rel(b.at)}</time></div>
                  </div></div>
                ))}
              </div>
            )}
          </div>
        </details>
      </div>
    );
  }

  const phaseIdx = PHASES_BRAINSTORM.indexOf(bs.phase as never);
  const nextPhase = PHASES_BRAINSTORM[phaseIdx + 1];
  const sealed = bs.items.filter((i) => i.sealed && !i.text);
  const families = [...new Set(bs.items.map((i) => i.family).filter(Boolean))] as string[];
  const revealed = bs.items.filter((i) => i.text);
  const synthesis = revealed.filter((i) => i.type === "sinteza");

  return (
    <div className="view on" data-v="brainstorm" onClick={mdClick(ctx.jumpMsg, ctx.toast)}
      style={{ overflow: "visible" }}>
      {/* Lot 12/13 feedback: blocul de sus (fază, buton de avansare, problemă, pași, contor) rămâne FIX la derulare */}
      <div style={{ position: "sticky", top: 0, zIndex: 10, background: "var(--bg)",
        paddingBottom: 10, borderBottom: "1px solid var(--line)", marginBottom: 10 }}>
      <div className="vhead">
        <h1><Icon name="bulb" className="s20" />Brainstorming</h1>
        <span className="sub">{bs.title} · faza: {bs.phase}</span>
        <span className="sp" />
        {bs.depuneri && (
          <span className="vchip" title="Cine a depus propuneri și cine lipsește (la anonim, doar numerele până după atac)">
            {bs.depuneri.depus != null
              ? `au depus: ${bs.depuneri.depus.join(", ") || "—"}${bs.depuneri.lipsesc?.length ? ` · lipsesc: ${bs.depuneri.lipsesc.join(", ")}` : ""}`
              : `depuneri: ${bs.depuneri.depuse}/${bs.depuneri.asteptate}`}
          </span>
        )}
        {bs.phase === "generare" && (
          <label style={{ display: "flex", gap: 4, alignItems: "center", fontSize: 12.5, color: "var(--dim2)" }}
            title="Când au depus toți participanții, propunerile se dezvăluie singure">
            <input type="checkbox" checked={Boolean(bs.auto)}
              onChange={(e) => ctx.act(() => ctx.api.brainstormAuto(sid, bs.id, e.target.checked),
                e.target.checked ? "Dezvăluire automată pornită." : "Dezvăluire automată oprită.")} />
            automat
          </label>
        )}
        {bs.anonymous && <span className="vchip warn">anonim</span>}
        {bs.threshold != null && <span className="vchip">prag sigilare {bs.threshold}</span>}
        {bs.phase === "inchis" && (
          <button className="btn pri" onClick={() => setNou(true)}>🧠 Brainstorming nou</button>
        )}
        {bs.pasUrmator && bs.phase !== "inchis" && (() => {
          const dep = bs.depuneri;
          const laGenerare = bs.phase === "generare";
          const lipsescNume = dep?.lipsesc?.length ? dep.lipsesc.join(", ") : "";
          const depuneriIncomplete = laGenerare && dep && (dep.lipsesc?.length || (dep.depus == null && dep.depuse < dep.asteptate));
          const contor = laGenerare && dep ? ` (depuse ${dep.depus != null ? dep.depus.length ?? dep.depuse : dep.depuse}/${dep.asteptate})` : "";
          return (
            <button className="btn pri" title={bs.pasUrmator.eticheta + (dep ? contor : "")}
              onClick={() => {
                const pu = bs.pasUrmator!;
                if (pu.actiune === "decide") {
                  document.getElementById("bs-decizie")?.scrollIntoView({ behavior: "smooth", block: "start" });
                  return;
                }
                if (depuneriIncomplete && !confirm(
                  `Nu au depus toți: ${lipsescNume || `doar ${dep!.depuse} din ${dep!.asteptate}`}. Avansezi oricum?`)) return;
                ctx.act(() => ctx.api.brainstormAdvance(sid, bs.id, pu.faza), pu.eticheta);
              }}>▶ {bs.pasUrmator.eticheta}{contor}</button>
          );
        })()}
        {!bs.pasUrmator && nextPhase && bs.phase !== "inchis" && (
          <button className="btn pri"
            title="Fazele se succed strict; trecerea din generare dezvăluie simultan propunerile sigilate"
            onClick={() => ctx.act(() => ctx.api.brainstormAdvance(sid, bs.id, nextPhase),
              `Fază → ${nextPhase}`)}>▶ Avansează la {nextPhase}</button>
        )}
      </div>

      {/* ── problema ── */}
      <div className="acard" style={{ background: "color-mix(in srgb,var(--aub-soft) 55%,var(--panel))", borderColor: "color-mix(in srgb,var(--aub) 28%,var(--line))" }}>
        <div className="acard-h"><span className="vchip aub">problema</span><b>{bs.title}</b>
          {bs.problem.length > 220 && (
            <button className="mic" style={{ marginLeft: "auto", color: "var(--acct)" }}
              onClick={() => setProblemaTot((p) => !p)}>
              {problemaTot ? "mai puțin" : "arată tot"}</button>
          )}</div>
        {bs.problem && (
          <div className="atxt mdtext" style={problemaTot
            ? { maxHeight: "30vh", overflowY: "auto" }
            : { maxHeight: 110, overflow: "hidden" }}
            dangerouslySetInnerHTML={{ __html: md(bs.problem, false, true) }} />)}
        {(bs.constraints || bs.criteria) && (
          <div className="atxt" style={{ color: "var(--dim)", fontSize: 13, marginTop: 4 }}>
            {bs.constraints && <>Constrângeri: {bs.constraints} </>}
            {bs.criteria && <>· Criterii: {bs.criteria}</>}
          </div>
        )}
        <div className="phase-steps" style={{ marginTop: 8 }}>
          {PHASES_BRAINSTORM.map((ph, i) => (
            <React.Fragment key={ph}>
              {i > 0 && <span className="phase-arr">→</span>}
              <span className={`phase-step${i < phaseIdx ? " done" : i === phaseIdx ? " on" : ""}`}>{ph}</span>
            </React.Fragment>
          ))}
        </div>
        {bs.counter && (
          <div style={{ display: "flex", gap: 5, flexWrap: "wrap", marginTop: 6 }}>
            {Object.entries(bs.counter).map(([k, v]) => <span key={k} className="vb">{k}: {v}</span>)}
          </div>
        )}
        {bs.decision && (
          <div className="atxt" style={{ marginTop: 8, padding: "8px 11px", borderRadius: 9, background: "var(--ok-soft)", color: "var(--ok-text)", fontWeight: 600 }}>
            ✔ Decizie: {bs.decision}</div>
        )}
      </div>
      </div>

      {/* ── rundă oarbă ── */}
      {sealed.length > 0 && (
        <details className="panel" open>
          <summary>
            <span className="lbl"><Icon name="lock" className="s14" />Rundă oarbă — {sealed.length} propuneri sigilate</span>
            <span className="vchip warn">dezvăluire simultană la ieșirea din generare</span>
            <Icon name="chd" className="s14 chev" />
          </summary>
          <div className="pbody">
            {sealed.map((i) => (
              <div key={i.id} className="sealed">
                🔒 Propunere sigilată #{i.id}{bs.anonymous ? " (autor ascuns)" : ` · ${i.author}`}
                {" "}— textul apare la dezvăluire, ca nimeni să nu ancoreze pe ceilalți.
              </div>
            ))}
          </div>
        </details>
      )}

      {/* ── propuneri & itemi ── */}
      <details className="panel" open>
        <summary>
          <span className="lbl">Propuneri &amp; itemi ({revealed.length})</span>
          <span className="cnt">{families.length > 0 ? `familii: ${families.join(", ")}` : "fără familii încă"}</span>
          <Icon name="chd" className="s14 chev" />
        </summary>
        <div className="pbody">
          {revealed.map((i) => (
            <div key={i.id} className="acard" style={i.type === "contraargument" ? { margin: "0 0 10px 18px" } : undefined}>
              <div className="acard-h">
                <Avatar handle={i.author} color={colorOf(snap, i.author)} small />
                <b className="actor" style={{ "--c": colorOf(snap, i.author) } as React.CSSProperties}>{i.author}</b>
                <span className={`vchip ${i.type === "raport_minoritar" ? "warn" : i.type === "contraargument" ? "bad" : ""}`}>
                  {TYPE_LABEL[i.type] || i.type}</span>
                <span className="vchip">#{i.id}</span>
                {i.target != null && <span className="note">→ #{i.target}</span>}
                {i.parents?.length ? <span className="note">genealogie: din {i.parents.map((p) => "#" + p).join(" + ")}</span> : null}
                {i.family && <span className="note">{i.family}</span>}
                <time>{rel(i.at)}</time>
              </div>
              <div className="atxt mdtext" dangerouslySetInnerHTML={{ __html: md(i.text, false, true) }} />
              {i.convictionEvidence && (
                <div className="note" style={{ marginTop: 4, fontSize: 13, color: "var(--dim)" }}>
                  Dovadă care m-ar convinge: {i.convictionEvidence}</div>
              )}
              {i.type === "propunere" && bs.phase !== "inchis" && (
                <div className="acard-act">
                  <span className="note">genealogie: {i.family ? i.family : i.parents?.length ? "din " + i.parents.map((p) => "#" + p).join(" + ") : "rădăcină"}</span>
                  <button className="btn ghost" style={{ marginLeft: "auto" }}
                    onClick={() => ctx.openDialog(<CounterArgumentDialog ctx={ctx} bsId={bs.id} target={i.id} />)}>
                    Atacă constructiv</button>
                </div>
              )}
            </div>
          ))}
          {!revealed.length && (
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
      </details>

      {/* ── sinteza de ne-autor ── */}
      <details className="panel">
        <summary>
          <span className="lbl"><Icon name="chat" className="s14" />Sinteză de ne-autor</span>
          <span className="cnt">{synthesis.length ? `${synthesis.length} sinteze` : "încă nimic"}</span>
          <Icon name="chd" className="s14 chev" />
        </summary>
        <div className="pbody">
          {synthesis.map((i) => (
            <div key={i.id} className="cmt">
              <div className="ch"><b style={{ "--c": colorOf(snap, i.author) } as React.CSSProperties}>{i.author}</b>· sinteza de ne-autor · <time>{rel(i.at)}</time></div>
              <div className="cc">{i.text}</div>
            </div>
          ))}
          {!synthesis.length && (
            <div style={{ color: "var(--dim)", fontSize: 13.5 }}>
              Sinteza se scrie la faza de sinteză, de către un participant care nu e autorul variantei câștigătoare.</div>
          )}
        </div>
      </details>

      {/* ── predicții & calibrare (doar cu date) ── */}
      {(bs.predictions.length > 0 || bs.calibration.length > 0) && (
        <details className="panel" open>
          <summary>
            <span className="lbl">Predicții &amp; calibrare</span>
            <span className="cnt">{bs.predictions.length} deschise</span>
            <Icon name="chd" className="s14 chev" />
          </summary>
          <div className="pbody">
            {bs.predictions.map((p) => (
              <div key={p.id} className="acard">
                <div className="acard-h">
                  <Avatar handle={p.author} color={colorOf(snap, p.author)} small />
                  <b className="actor" style={{ "--c": colorOf(snap, p.author) } as React.CSSProperties}>{p.author}</b>
                  <span className="vchip warn">{Math.round(p.probability * 100)}%</span>
                  <span className="note">termen {p.due}</span>
                </div>
                <div className="atxt">{p.text}</div>
              </div>
            ))}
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
        </details>
      )}

      {bs.phase !== "inchis" && (
        <details className="panel" open id="bs-decizie">
          <summary>
            <span className="lbl"><Icon name="check" className="s14" />Decizia owner-ului</span>
            <Icon name="chd" className="s14 chev" />
          </summary>
          <div className="pbody">
            <p style={{ fontSize: 13.5, color: "var(--dim)", margin: "0 0 8px" }}>
              Decizia se scrie în memoria de proiect împreună cu rapoartele minoritare —
              dezacordul nu se șterge, se păstrează cu dovada care l-ar răsturna.</p>
            <div className="row">
              <textarea rows={3} placeholder="Decizia + motivul…" style={{ width: "100%", background: "var(--panel2)", border: "1px solid var(--line)", borderRadius: 8, padding: 8 }}
                value={decision} onChange={(e) => setDecision(e.target.value)} />
            </div>
            <button className="btn pri" disabled={!decision.trim()}
              onClick={() => ctx.act(async () => {
                await ctx.api.brainstormDecide(sid, bs.id, decision.trim());
                setDecision("");
              }, "Decizie înregistrată în memorie.")}>⚖ Decide și închide</button>
          </div>
        </details>
      )}
    </div>
  );
}
