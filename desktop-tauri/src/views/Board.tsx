import React from "react";
import type { ViewProps } from "../components/context";
import { Avatar, Badge, Empty, Field, Modal, SectionTitle } from "../components/ui";
import { fmtTime } from "../lib/format";

const STATES = ["propusa", "in_lucru", "blocata", "in_recenzie", "facuta"] as const;
const STATE_LABEL: Record<string, string> = {
  propusa: "Propuse", in_lucru: "În lucru", blocata: "Blocate",
  in_recenzie: "În recenzie", facuta: "Făcute", facut: "Făcute",
};

/** Tablou sarcini/recenzii + rezervări (ce avea panoul web, în nativ). */
export function BoardView({ snap, api, sid, act }: ViewProps) {
  const [showNew, setShowNew] = React.useState(false);
  const [id, setId] = React.useState("");
  const [title, setTitle] = React.useState("");
  const [lane, setLane] = React.useState("");
  const [text, setText] = React.useState("");
  const byState = (s: string) => snap.tasks.filter((t) => (t.state === "facut" ? "facuta" : t.state) === s);

  return (
    <div>
      <div className="row">
        <div className="grow">
          <h2 className="view-title">Tablou</h2>
          <p className="view-sub" style={{ margin: 0 }}>Sarcini, recenzii încrucișate și rezervări de fișiere.</p>
        </div>
        <button className="btn primary" onClick={() => setShowNew(true)}>+ Sarcină nouă</button>
      </div>

      <div className="kanban" style={{ marginTop: 12 }}>
        {STATES.map((s) => (
          <div key={s} className="kanban-col">
            <h4>{STATE_LABEL[s]} · {byState(s).length}</h4>
            {byState(s).map((t) => (
              <div key={t.id} className="task-card">
                <div className="row" style={{ gap: 5 }}>
                  <Badge tone={s === "blocata" ? "bad" : s === "facuta" ? "ok" : "neutral"}>{t.id}</Badge>
                  {t.lane && <span className="faint small">{t.lane}</span>}
                  <span className="grow" />
                  {t.owner && <Avatar handle={t.owner} size={18} />}
                </div>
                <div style={{ fontWeight: 600, margin: "4px 0" }}>{t.title}</div>
                {t.text && <div className="dim small">{t.text}</div>}
                {t.notes.slice(-2).map((n, i) => (
                  <div key={i} className="faint small">↳ {n.by}: {n.text}</div>
                ))}
                <div className="row" style={{ marginTop: 6 }}>
                  <select aria-label={`Starea sarcinii ${t.id}`} value={t.state === "facut" ? "facuta" : t.state}
                    onChange={(e) => void act(() => api.setTaskState(sid, t.id, e.target.value), `${t.id} → ${STATE_LABEL[e.target.value]}`)}>
                    {STATES.map((x) => <option key={x} value={x}>{STATE_LABEL[x]}</option>)}
                  </select>
                </div>
              </div>
            ))}
            {byState(s).length === 0 && <div className="faint small">—</div>}
          </div>
        ))}
      </div>

      <SectionTitle>Cross-review A → B → C</SectionTitle>
      <CrossReview snap={snap} api={api} sid={sid} act={act} />
      <SectionTitle>Recenzii încrucișate</SectionTitle>
      {snap.reviews.length === 0 && <Empty>Nicio recenzie încă.</Empty>}
      <div className="grid grid-2">
        {snap.reviews.map((r) => (
          <div key={r.id} className="card">
            <div className="row">
              <Avatar handle={r.by} size={20} /><strong>{r.by}</strong>
              <span className="dim small">despre {r.about}{r.task ? ` · ${r.task}` : ""}</span>
              <Badge tone={r.verdict === "de_acord" || r.verdict === "ok" ? "ok" : r.verdict === "obiectie" || r.verdict === "obiecții" ? "warn" : "bad"}>{r.verdict}</Badge>
              {r.resolved && <Badge tone="ok">rezolvată</Badge>}
              <span className="grow" /><span className="faint small">{fmtTime(r.at)}</span>
            </div>
            <p style={{ margin: "6px 0 0" }}>{r.text}</p>
          </div>
        ))}
      </div>

      <SectionTitle>Rezervări de fișiere</SectionTitle>
      {snap.reservations.length === 0 && <Empty>Nicio rezervare activă.</Empty>}
      {snap.reservations.map((r) => (
        <div key={r.handle} className="card row" style={{ marginBottom: 8 }}>
          <Avatar handle={r.handle} size={22} /><strong>{r.handle}</strong>
          <span className="dim small">{r.scope}</span>
          <span className="grow mono small">{r.paths.join(" · ")}</span>
          <button className="btn sm" onClick={() => void act(() => api.releaseReservations(sid, r.handle), `Rezervările lui ${r.handle} eliberate`)}>
            Eliberează
          </button>
        </div>
      ))}

      {showNew && (
        <Modal title="Sarcină nouă" onClose={() => setShowNew(false)}>
          <div className="invite-form">
            <Field label="Id"><input type="text" value={id} placeholder="B9" onChange={(e) => setId(e.target.value)} /></Field>
            <Field label="Pistă"><input type="text" value={lane} placeholder="handle participant (opțional)" onChange={(e) => setLane(e.target.value)} /></Field>
            <div className="wide"><Field label="Titlu"><input type="text" value={title} onChange={(e) => setTitle(e.target.value)} /></Field></div>
            <div className="wide"><Field label="Detalii"><textarea rows={3} value={text} onChange={(e) => setText(e.target.value)} /></Field></div>
          </div>
          <div className="row" style={{ marginTop: 12 }}>
            <button className="btn primary" disabled={!id.trim() || !title.trim()}
              onClick={() => { void act(() => api.addTask(sid, id.trim(), title.trim(), lane, text), "Sarcină adăugată"); setShowNew(false); }}>
              Adaugă
            </button>
            <button className="btn" onClick={() => setShowNew(false)}>Anulează</button>
          </div>
        </Modal>
      )}
    </div>
  );
}

function CrossReview({ snap, api, sid, act }: Pick<ViewProps, "snap" | "api" | "sid" | "act">) {
  const handles = snap.participants.filter((p) => p.handle !== "owner").map((p) => p.handle);
  const [a, setA] = React.useState(handles[0] ?? "");
  const [b, setB] = React.useState(handles[1] ?? "");
  const [c, setC] = React.useState(handles[2] ?? "");
  const [task, setTask] = React.useState("");
  const chain = snap.reviews.map((r) => `${r.by} → ${r.about}`);
  const sel = (v: string, set: (x: string) => void, label: string) => (
    <Field label={label}><select value={v} onChange={(e) => set(e.target.value)}>
      <option value="">—</option>{handles.map((h) => <option key={h}>{h}</option>)}
    </select></Field>
  );
  return (
    <div className="card">
      <div className="row small dim" style={{ marginBottom: 8 }}>
        Lanțuri recente: {chain.length ? chain.join(" · ") : "niciunul încă"}
      </div>
      <div className="invite-form">
        {sel(a, setA, "A — autorul")}
        {sel(b, setB, "B — auditează")}
        {sel(c, setC, "C — rafinează")}
        <Field label="Sarcina / subiectul">
          <input type="text" value={task} placeholder="ex. A10 API local" onChange={(e) => setTask(e.target.value)} />
        </Field>
      </div>
      <button className="btn primary" style={{ marginTop: 9 }} disabled={!a || !b || !task.trim()}
        onClick={() => void act(async () => {
          await api.postMessage(sid,
            `Cross-review cerut: ${a} (autor) → ${b} (audit)${c ? ` → ${c} (rafinare)` : ""} pe «${task}». Verdict cu fișier:linie, fără aprobare formală — decizia rămâne la owner.`,
            "întrebare", b);
        }, "Cross-review cerut în canal")}>
        Cere cross-review
      </button>
      <span className="faint small" style={{ marginLeft: 8 }}>
        Spre deosebire de un pipeline închis, lanțul trăiește în canalul comun: fiecare pas e vizibil și contestabil.
      </span>
    </div>
  );
}
