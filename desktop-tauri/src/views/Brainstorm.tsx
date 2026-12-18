import React from "react";
import type { ViewProps } from "../components/context";
import { Avatar, Badge, Bar, Empty, Field, SectionTitle } from "../components/ui";
import { PHASES_BRAINSTORM } from "../api/types";

const PHASE_LABEL: Record<string, string> = {
  incadrare: "Încadrare", generare: "Generare (oarbă)", cartografiere: "Cartografiere",
  atac: "Atac", polenizare: "Polenizare", sinteza: "Sinteză", decizie: "Decizie", inchis: "Închis",
};
const ITEM_LABEL: Record<string, string> = {
  propunere: "propunere", contraargument: "contraargument", steelman: "steelman",
  hibrid: "hibrid", sinteza: "sinteză", raport_minoritar: "raport minoritar",
  experiment: "experiment", premortem: "premortem", pozitie_schimbata: "poziție schimbată",
};

/** Brainstorming pe faze: rundă oarbă sigilată, cartografiere, atacuri, minoritate, calibrare. */
export function BrainstormView({ snap, api, sid, act }: ViewProps) {
  const b = snap.brainstorm;
  const [type, setType] = React.useState("contraargument");
  const [text, setText] = React.useState("");
  const [target, setTarget] = React.useState<number | undefined>(undefined);
  const [predText, setPredText] = React.useState("");
  const [predProb, setPredProb] = React.useState(70);
  const [predDue, setPredDue] = React.useState("");

  if (!b) {
    return (
      <div>
        <h2 className="view-title">Brainstorming</h2>
        <Empty>Niciun brainstorming activ în sesiunea asta. Se deschide din canal/CLI
          (<span className="mono">canal brainstorm deschide</span>) sau de un agent cu rol de moderator.</Empty>
      </div>
    );
  }
  const phaseIdx = PHASES_BRAINSTORM.indexOf(b.phase as typeof PHASES_BRAINSTORM[number]);
  const nextPhase = PHASES_BRAINSTORM[phaseIdx + 1];
  const families = [...new Set(b.items.map((i) => i.family).filter(Boolean))] as string[];
  const minority = b.items.filter((i) => i.type === "raport_minoritar");
  const sealedCount = b.items.filter((i) => i.sealed).length;

  return (
    <div>
      <h2 className="view-title">{b.title}</h2>
      <p className="view-sub">{b.problem}</p>
      <div className="row small dim">
        <span><strong>Constrângeri:</strong> {b.constraints}</span>
        <span><strong>Criterii:</strong> {b.criteria}</span>
      </div>

      <div className="phase-steps" role="list" aria-label="Fazele brainstormingului">
        {PHASES_BRAINSTORM.map((p, i) => (
          <div key={p} role="listitem" className={`phase-step ${i < phaseIdx ? "done" : i === phaseIdx ? "now" : ""}`}>
            {i < phaseIdx ? "✓ " : ""}{PHASE_LABEL[p]}
          </div>
        ))}
      </div>
      <div className="row">
        {b.phase === "generare" && (
          <Badge tone="warn">rundă oarbă: {sealedCount} propuneri sigilate — se dezvăluie simultan la cartografiere</Badge>
        )}
        <span className="grow" />
        {nextPhase && (
          <button className="btn primary" onClick={() => void act(() => api.brainstormAdvance(sid, b.id, nextPhase),
            `Faza → ${PHASE_LABEL[nextPhase]}`)}>
            Avansează la {PHASE_LABEL[nextPhase]} →
          </button>
        )}
      </div>

      {families.length > 0 && (
        <>
          <SectionTitle>Cartografiere — familii de idei</SectionTitle>
          <div className="grid grid-apps">
            {families.map((f) => (
              <div key={f} className="card">
                <strong>{f}</strong>
                <span className="faint small"> · {b.items.filter((i) => i.family === f).length} propuneri</span>
                {b.items.filter((i) => i.family === f).map((i) => (
                  <div key={i.id} className="small dim" style={{ marginTop: 4 }}>
                    <strong>{i.author}:</strong> {i.sealed ? <span className="sealed">sigilat</span> : i.text}
                  </div>
                ))}
              </div>
            ))}
          </div>
        </>
      )}

      <SectionTitle>Dezbaterea</SectionTitle>
      {b.items.map((i) => (
        <div key={i.id} className={`bs-item bs-${i.type}`} style={i.target ? { marginLeft: 26 } : undefined}>
          <div className="row">
            <Avatar handle={i.author || "?"} size={20} />
            <strong>{i.author || "anonim"}</strong>
            <Badge tone={i.type === "raport_minoritar" ? "warn" : i.type === "contraargument" ? "bad" : "neutral"}>
              {ITEM_LABEL[i.type] ?? i.type}
            </Badge>
            {i.family && <Badge>{i.family}</Badge>}
            {i.target && <span className="faint small">→ #{i.target}</span>}
            <span className="grow" /><span className="faint small">#{i.id}</span>
          </div>
          {i.sealed
            ? <p className="sealed" style={{ margin: "6px 0 0" }}>🔒 Propunere sigilată (rundă oarbă) — textul se dezvăluie simultan pentru toți.</p>
            : <p style={{ margin: "6px 0 0" }}>{i.text}</p>}
          {i.convictionEvidence && !i.sealed && (
            <div className="faint small" style={{ marginTop: 4 }}>Dovada convingerii: {i.convictionEvidence}</div>
          )}
        </div>
      ))}
      {minority.length > 0 && (
        <p className="small" style={{ color: "var(--orange)" }}>
          Raportul minoritar ({minority.length}) se păstrează la sinteză/decizie — nu se pierde în consens.
        </p>
      )}
      {b.decision && <div className="card"><strong>Decizie:</strong> {b.decision}</div>}

      <SectionTitle>Adaugă în dezbatere</SectionTitle>
      <div className="card">
        <div className="invite-form">
          <Field label="Tip">
            <select value={type} onChange={(e) => setType(e.target.value)}>
              {Object.entries(ITEM_LABEL).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
          </Field>
          <Field label="Țintă (pentru atac/steelman)">
            <select value={target ?? ""} onChange={(e) => setTarget(e.target.value ? Number(e.target.value) : undefined)}>
              <option value="">—</option>
              {b.items.filter((i) => !i.sealed).map((i) => <option key={i.id} value={i.id}>#{i.id} {i.author}</option>)}
            </select>
          </Field>
          <div className="wide">
            <Field label={b.phase === "generare" && type === "propunere" ? "Text (se sigilează automat)" : "Text"}>
              <textarea rows={2} value={text} onChange={(e) => setText(e.target.value)} />
            </Field>
          </div>
        </div>
        <button className="btn primary" style={{ marginTop: 9 }} disabled={!text.trim()}
          onClick={() => { void act(() => api.brainstormAddItem(sid, b.id, type, text, target), "Adăugat în dezbatere"); setText(""); }}>
          Adaugă
        </button>
      </div>

      <SectionTitle>Predicții și calibrare</SectionTitle>
      <div className="grid grid-2">
        <div className="card">
          <strong>Predicții</strong>
          {b.predictions.map((p) => (
            <div key={p.id} className="row" style={{ marginTop: 7 }}>
              <Avatar handle={p.author} size={18} />
              <span className="grow">{p.text}<span className="faint small"> · {p.author} · termen {p.due}</span></span>
              <Bar fraction={p.probability} tone="accent" />
              <strong className="mono">{Math.round(p.probability * 100)}%</strong>
              {p.outcome != null && <Badge tone={p.outcome ? "ok" : "bad"}>{p.outcome ? "adevărat" : "fals"}</Badge>}
            </div>
          ))}
          <div className="invite-form" style={{ marginTop: 12 }}>
            <div className="wide"><Field label="Predicție nouă">
              <input type="text" value={predText} onChange={(e) => setPredText(e.target.value)} /></Field></div>
            <Field label={`Probabilitate: ${predProb}%`}>
              <input type="range" min={1} max={99} value={predProb} onChange={(e) => setPredProb(Number(e.target.value))} />
            </Field>
            <Field label="Termen"><input type="date" value={predDue} onChange={(e) => setPredDue(e.target.value)} /></Field>
          </div>
          <button className="btn sm" style={{ marginTop: 8 }} disabled={!predText.trim() || !predDue}
            onClick={() => { void act(() => api.addPrediction(sid, predText, predProb / 100, predDue), "Predicție înregistrată"); setPredText(""); }}>
            Înregistrează predicția
          </button>
        </div>
        <div className="card">
          <strong>Calibrare (scor Brier — mai mic = mai bine calibrat)</strong>
          {b.calibration.length === 0 && <p className="faint small">Nicio predicție punctată încă.</p>}
          {b.calibration.slice().sort((x, y) => x.brier - y.brier).map((c) => (
            <div key={c.author} className="row" style={{ marginTop: 7 }}>
              <Avatar handle={c.author} size={18} /><span className="grow">{c.author}</span>
              <Bar fraction={Math.min(1, c.brier * 2)} tone={c.brier < 0.15 ? "ok" : c.brier < 0.25 ? "warn" : "bad"} />
              <strong className="mono">{c.brier.toFixed(2)}</strong>
              <span className="faint small">({c.scored} punctate)</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
