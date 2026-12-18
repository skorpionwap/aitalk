import React from "react";
import type { ViewProps } from "../components/context";
import { Avatar, Badge, Bar, Empty, Field, Modal, SectionTitle, StatusDot } from "../components/ui";
import { fmtBytes, fmtNum, fmtTime } from "../lib/format";
import { budgetFraction, budgetLevel, usageTotal } from "../api/types";

export function DocsView({ snap, api, sid, act, openDoc }: ViewProps) {
  const [showNew, setShowNew] = React.useState(false);
  const [name, setName] = React.useState("");
  const [text, setText] = React.useState("");
  const [note, setNote] = React.useState("");
  return (
    <div>
      <div className="row">
        <div className="grow">
          <h2 className="view-title">Documente și planuri</h2>
          <p className="view-sub" style={{ margin: 0 }}>Documentul se deschide în panoul lateral extensibil (ca în panoul web).</p>
        </div>
        <button className="btn primary" onClick={() => setShowNew(true)}>+ Document</button>
      </div>

      <SectionTitle>Planuri (cu poartă de aprobare)</SectionTitle>
      {snap.plans.length === 0 && <Empty>Niciun plan depus.</Empty>}
      {snap.plans.map((p) => (
        <div key={p.doc} className="card" style={{ marginBottom: 9 }}>
          <div className="row">
            <strong>{p.title || p.doc}</strong>
            <Badge>v{p.version}</Badge>
            <Badge tone={p.status === "proceed" || p.status === "aprobat" ? "ok" : p.status === "modificari_cerute" ? "warn" : "info"}>{p.status}</Badge>
            <span className="dim small">de {p.author}</span>
            <span className="grow" />
            <button className="btn sm" onClick={() => openDoc(p.doc)}>Deschide</button>
          </div>
          {p.comments.map((c) => (
            <div key={c.id} className="small dim" style={{ marginTop: 5 }}>
              {c.resolved ? "✓" : "○"} <strong>{c.author}</strong> [{c.section}]: {c.text}
            </div>
          ))}
          <div className="row" style={{ marginTop: 9 }}>
            <input type="text" className="grow" placeholder="Notă pentru decizie…" value={note}
              onChange={(e) => setNote(e.target.value)} />
            <button className="btn sm" onClick={() => void act(() => api.planAction(sid, p.doc, "request_changes", note), "Modificări cerute")}>
              Cere modificări
            </button>
            <button className="btn sm primary" onClick={() => void act(() => api.planAction(sid, p.doc, "proceed", note), "Proceed — plan aprobat")}>
              🚀 Proceed
            </button>
          </div>
        </div>
      ))}

      <SectionTitle>Toate documentele sesiunii</SectionTitle>
      <div className="card" style={{ padding: 0 }}>
        <table>
          <thead><tr><th>Nume</th><th>Mărime</th><th>Modificat</th><th /></tr></thead>
          <tbody>
            {snap.docs.map((d) => (
              <tr key={d.name} className="clickable" onClick={() => openDoc(d.name)}>
                <td className="mono">{d.isPlan ? "📋 " : "📄 "}{d.name}</td>
                <td className="dim">{fmtBytes(d.size)}</td>
                <td className="dim">{fmtTime(d.mtime)}</td>
                <td><button className="btn sm">Deschide</button></td>
              </tr>
            ))}
          </tbody>
        </table>
        {snap.docs.length === 0 && <Empty>Niciun document.</Empty>}
      </div>

      {showNew && (
        <Modal title="Document nou" onClose={() => setShowNew(false)} wide>
          <Field label="Nume (ex. note-decizie.md)"><input type="text" value={name} onChange={(e) => setName(e.target.value)} /></Field>
          <div style={{ marginTop: 9 }}><Field label="Conținut (Markdown)">
            <textarea rows={10} value={text} onChange={(e) => setText(e.target.value)} /></Field></div>
          <div className="row" style={{ marginTop: 11 }}>
            <button className="btn primary" disabled={!name.trim()}
              onClick={() => { void act(() => api.saveDoc(sid, name.trim(), text), "Document salvat"); setShowNew(false); }}>Salvează</button>
            <button className="btn" onClick={() => setShowNew(false)}>Anulează</button>
          </div>
        </Modal>
      )}
    </div>
  );
}

const MEMORY_KINDS = ["decizie", "capcana", "minoritate", "preferinta"];

export function MemoryView({ snap, api, sid, act }: ViewProps) {
  const [kind, setKind] = React.useState("decizie");
  const [title, setTitle] = React.useState("");
  const [text, setText] = React.useState("");
  const [filter, setFilter] = React.useState("toate");
  const items = snap.memory.filter((m) => filter === "toate" || m.kind === filter);
  return (
    <div>
      <h2 className="view-title">Memorie de proiect</h2>
      <p className="view-sub">Decizii, capcane și preferințe care supraviețuiesc sesiunilor — precedentul pe care îl citește arheologul.</p>
      <div className="filters" style={{ padding: "0 0 10px", border: 0 }}>
        {["toate", ...MEMORY_KINDS].map((k) => (
          <button key={k} className={`chip ${filter === k ? "on" : ""}`} onClick={() => setFilter(k)}>{k}</button>
        ))}
      </div>
      <div className="grid grid-2">
        {items.map((m) => (
          <div key={m.id} className="card">
            <div className="row">
              <Badge tone={m.kind === "decizie" ? "ok" : m.kind === "capcana" ? "bad" : m.kind === "minoritate" ? "warn" : "accent"}>{m.kind}</Badge>
              <strong className="grow">{m.title}</strong>
              <button className="icon-btn" title="Șterge" onClick={() => void act(() => api.deleteMemory(sid, m.id), "Intrare ștearsă")}>🗑</button>
            </div>
            <p className="dim" style={{ margin: "6px 0" }}>{m.text}</p>
            <div className="faint small">{m.author} · {fmtTime(m.at)}</div>
          </div>
        ))}
      </div>
      {items.length === 0 && <Empty>Nimic pe filtrul ăsta.</Empty>}
      <SectionTitle>Adaugă în memorie</SectionTitle>
      <div className="card">
        <div className="invite-form">
          <Field label="Tip"><select value={kind} onChange={(e) => setKind(e.target.value)}>
            {MEMORY_KINDS.map((k) => <option key={k}>{k}</option>)}</select></Field>
          <Field label="Titlu"><input type="text" value={title} onChange={(e) => setTitle(e.target.value)} /></Field>
          <div className="wide"><Field label="Text"><textarea rows={2} value={text} onChange={(e) => setText(e.target.value)} /></Field></div>
        </div>
        <button className="btn primary" style={{ marginTop: 9 }} disabled={!title.trim() || !text.trim()}
          onClick={() => { void act(() => api.addMemory(sid, kind, title, text), "Adăugat în memorie"); setTitle(""); setText(""); }}>
          Adaugă
        </button>
      </div>
    </div>
  );
}

export function UsageView({ snap }: ViewProps) {
  const totalTok = snap.agents.reduce((s, a) => s + usageTotal(a.usage), 0);
  const totalCost = snap.agents.reduce((s, a) => s + (a.usage.costUsd ?? 0), 0);
  const warnings = snap.agents.filter((a) => budgetLevel(a) === "atentie" || budgetLevel(a) === "depasit" || a.budgetWarning);
  return (
    <div>
      <h2 className="view-title">Consum și bugete</h2>
      <p className="view-sub">
        Din <span className="mono">usage_update</span> ACP, față de bugetele din contracte.
        Bugetul avertizează la 80% și 100% — nu oprește agentul singur; oprirea e decizia ta.
      </p>
      <div className="grid grid-apps">
        <div className="card"><div className="faint small">Total sesiune</div>
          <div style={{ fontSize: 22, fontWeight: 700 }}>{fmtNum(totalTok)} tokeni</div>
          {totalCost > 0 && <div className="dim">${totalCost.toFixed(2)} cumulat</div>}</div>
        <div className="card"><div className="faint small">Agenți activi</div>
          <div style={{ fontSize: 22, fontWeight: 700 }}>{snap.agents.filter((a) => a.status !== "oprit").length} / {snap.agents.length}</div></div>
        <div className="card"><div className="faint small">Avertizări de buget</div>
          <div style={{ fontSize: 22, fontWeight: 700, color: warnings.length ? "var(--warn)" : undefined }}>{warnings.length}</div></div>
      </div>

      {warnings.map((a) => (
        <div key={a.handle} className="perm-card" style={{ borderColor: budgetLevel(a) === "depasit" ? "var(--bad)" : "var(--warn)" }}>
          <strong>{a.handle}</strong> — {a.budgetWarning
            ?? (budgetLevel(a) === "depasit" ? "bugetul din contract e depășit" : "peste 80% din bugetul din contract")}
          <span className="dim small"> ({fmtNum(usageTotal(a.usage))}{a.budgetTokens ? ` / ${fmtNum(a.budgetTokens)}` : ""} tokeni)</span>
        </div>
      ))}

      <SectionTitle>Per agent</SectionTitle>
      <div className="card" style={{ padding: 0, overflowX: "auto" }}>
        <table>
          <thead><tr><th>Agent</th><th>Model</th><th>Tokeni</th><th>Cost</th><th>Context</th><th>Buget contract</th></tr></thead>
          <tbody>
            {snap.agents.map((a) => {
              const frac = budgetFraction(a);
              return (
                <tr key={a.handle}>
                  <td><span className="row" style={{ gap: 6 }}><StatusDot status={a.status} /><Avatar handle={a.handle} size={20} /><strong>{a.handle}</strong></span></td>
                  <td className="mono small">{a.model || "implicit"}</td>
                  <td className="mono">{fmtNum(usageTotal(a.usage))}</td>
                  <td className="mono">{a.usage.costUsd != null ? `$${a.usage.costUsd.toFixed(2)}` : "—"}</td>
                  <td>{a.usage.contextSize
                    ? <span className="row" style={{ gap: 5 }}><Bar fraction={(a.usage.contextUsed ?? 0) / a.usage.contextSize} />
                      <span className="faint small">{fmtNum(a.usage.contextUsed ?? 0)}/{fmtNum(a.usage.contextSize)}</span></span>
                    : <span className="faint">necunoscut</span>}</td>
                  <td>{frac !== null
                    ? <span className="row" style={{ gap: 5 }}><Bar fraction={frac} />
                      <strong style={{ color: budgetLevel(a) === "depasit" ? "var(--bad)" : budgetLevel(a) === "atentie" ? "var(--warn)" : undefined }}>
                        {Math.round(frac * 100)}%</strong>
                      {a.budgetTokens && <span className="faint small">din {fmtNum(a.budgetTokens)}</span>}</span>
                    : <span className="faint">fără buget în contract</span>}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {snap.agents.length === 0 && <Empty>Niciun agent — niciun consum.</Empty>}
      </div>
    </div>
  );
}

export function DoctorView({ snap, api, sid, act }: ViewProps) {
  const [freezeReason, setFreezeReason] = React.useState("");
  return (
    <div>
      <h2 className="view-title">Doctor, rulări și poarta serială</h2>
      <p className="view-sub">Starea integrărilor (MCP, hook-uri, portal, punți) și jurnalul de rulări.</p>

      <div className="card row">
        <div className="grow">
          <strong>Poarta serială (build/teste)</strong>
          <div className="dim small">
            {snap.freeze ? `Înghețată: ${snap.freeze}` : snap.runningNow ? `Rulează acum: ${snap.runningNow}` : "Liberă — nimeni nu rulează."}
          </div>
        </div>
        {snap.freeze
          ? <button className="btn primary" onClick={() => void act(() => api.setFreeze(null), "Build-uri deblocate")}>▶ Deblochează</button>
          : <>
              <input type="text" placeholder="motivul înghețării" value={freezeReason} onChange={(e) => setFreezeReason(e.target.value)} />
              <button className="btn" disabled={!freezeReason.trim()}
                onClick={() => void act(() => api.setFreeze(freezeReason), "Build-uri înghețate")}>⏸ Îngheață</button>
            </>}
      </div>

      <SectionTitle>Registru ACP — aplicații descoperite</SectionTitle>
      <div className="card" style={{ padding: 0, overflowX: "auto" }}>
        <table>
          <thead><tr><th>Aplicație</th><th>Comanda de pornire</th><th>Instalat</th><th>Sondat</th><th>Modele anunțate</th><th /></tr></thead>
          <tbody>
            {snap.apps.map((a) => (
              <tr key={a.preset}>
                <td><strong>{a.name}</strong><div className="faint small">{a.description}</div></td>
                <td className="mono small dim">{a.command}</td>
                <td>{a.installed ? <Badge tone="ok">da</Badge> : <Badge tone="bad">nu</Badge>}</td>
                <td>{a.probed ? <Badge tone="ok">da</Badge> : <Badge tone="warn">nu</Badge>}</td>
                <td className="small dim">{a.probed ? (a.models.map((m) => m.label).join(", ") || "implicitul uneltei") : "necunoscut"}</td>
                <td><button className="btn sm" disabled={!a.installed}
                  onClick={() => void act(() => api.connectApp(a.preset), `${a.name} sondat`)}>Sondează</button></td>
              </tr>
            ))}
          </tbody>
        </table>
        {snap.apps.length === 0 && <Empty>Registrul e gol — nucleul nu a expus presetările.</Empty>}
      </div>
      {snap.launchers.length > 0 && (
        <div className="row" style={{ marginTop: 8 }}>
          <span className="dim small">Lansatoare în PATH:</span>
          {snap.launchers.map((l) => (
            <Badge key={l.binary} tone={l.installed ? "ok" : "bad"} title={l.path ?? ""}>
              {l.binary}{l.installed ? "" : " (lipsă)"}
            </Badge>
          ))}
        </div>
      )}
      {snap.localSkills.length > 0 && (
        <div style={{ marginTop: 8 }}>
          <span className="dim small">Skill-uri locale ale proiectului (.agents/skills):</span>
          {snap.localSkills.map((k) => (
            <div key={k.id} className="small" style={{ marginTop: 3 }}>
              <strong>{k.name}</strong> <span className="dim">— {k.description}</span>
              <span className="mono faint"> {k.path}</span>
            </div>
          ))}
        </div>
      )}
      <p className="faint small">Sondarea = initialize fără prompt: descoperă modele/capabilități fără consum de model.
        Autentificarea rămâne a fiecărei unelte; niciun secret nu trece prin canal.</p>

      <SectionTitle>Verificări</SectionTitle>
      <div className="grid grid-2">
        {snap.doctor.map((c, i) => (
          <div key={i} className="card row">
            <span style={{ fontSize: 16 }}>{c.ok === true ? "🟢" : c.ok === false ? "🔴" : "🟡"}</span>
            <div className="grow"><strong>{c.name}</strong><div className="dim small">{c.detail}</div></div>
          </div>
        ))}
        {snap.doctor.length === 0 && <Empty>Nucleul nu a întors raportul doctor.</Empty>}
      </div>

      <SectionTitle>Rulări recente</SectionTitle>
      <div className="card" style={{ padding: 0, overflowX: "auto" }}>
        <table>
          <thead><tr><th>#</th><th>Cine</th><th>Rulare</th><th>Comanda</th><th>Stare</th><th>Durată</th><th>Când</th></tr></thead>
          <tbody>
            {snap.runs.map((r) => (
              <tr key={r.id}>
                <td className="faint">{r.id}</td>
                <td><span className="row" style={{ gap: 5 }}><Avatar handle={r.by} size={18} />{r.by}</span></td>
                <td>{r.name}</td>
                <td className="mono small dim">{r.command}</td>
                <td><Badge tone={r.status === "terminat" ? "ok" : r.status === "esuat" ? "bad" : "info"}>
                  {r.status}{r.exitCode != null ? ` (${r.exitCode})` : ""}</Badge></td>
                <td className="dim">{r.durationS != null ? `${r.durationS}s` : "—"}</td>
                <td className="dim">{fmtTime(r.at)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {snap.runs.length === 0 && <Empty>Nicio rulare înregistrată.</Empty>}
      </div>
      <p className="faint small" style={{ marginTop: 10 }}>
        Sesiune: <span className="mono">{sid}</span> · sursa datelor: {snap.source === "mock" ? "mock (dezvoltare)" : "nucleul real :8766"}
      </p>
    </div>
  );
}
