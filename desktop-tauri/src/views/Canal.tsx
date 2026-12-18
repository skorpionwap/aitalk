import React from "react";
import type { ViewProps } from "../components/context";
import { Avatar, Badge, Empty, Field, StatusDot, STATUS_LABEL } from "../components/ui";
import { fmtTime } from "../lib/format";
import type { Elicitation, Message } from "../api/types";

const TYPES = ["toate", "propunere", "întrebare", "decizie", "info", "blocaj"] as const;

function ElicitationForm({ e, onAnswer }: {
  e: Elicitation;
  onAnswer: (values: Record<string, string>, action: "accept" | "decline" | "cancel") => void;
}) {
  const [values, setValues] = React.useState<Record<string, string>>({});
  return (
    <div className="elic-card">
      <div className="row"><Badge tone="warn">elicitation</Badge><strong>{e.handle}</strong>
        <span className="faint small">{fmtTime(e.at)}</span></div>
      <p style={{ margin: "6px 0" }}>{e.message}</p>
      <div className="invite-form">
        {e.fields.map((f) => (
          <Field key={f.name} label={f.label + (f.required ? " *" : "")}>
            {f.type === "select" ? (
              <select value={values[f.name] ?? ""} onChange={(ev) => setValues({ ...values, [f.name]: ev.target.value })}>
                <option value="">— alege —</option>
                {f.options?.map((o) => <option key={o}>{o}</option>)}
              </select>
            ) : f.type === "boolean" ? (
              <select value={values[f.name] ?? ""} onChange={(ev) => setValues({ ...values, [f.name]: ev.target.value })}>
                <option value="">—</option><option value="true">da</option><option value="false">nu</option>
              </select>
            ) : (
              <input type={f.type === "number" ? "number" : "text"} value={values[f.name] ?? ""}
                onChange={(ev) => setValues({ ...values, [f.name]: ev.target.value })} />
            )}
          </Field>
        ))}
      </div>
      <div className="row" style={{ marginTop: 8 }}>
        <button className="btn primary sm" onClick={() => onAnswer(values, "accept")}>Trimite răspunsul</button>
        <button className="btn sm" onClick={() => onAnswer({}, "decline")}>Refuză</button>
        <button className="btn sm" onClick={() => onAnswer({}, "cancel")}>Anulează</button>
        <span className="faint small">Fără răspuns: anulare implicită la timeout.</span>
      </div>
    </div>
  );
}

/** Canalul viu: mesaje pe tipuri, fire, ack, blocaje, permisiuni, elicitation, activitate. */
export function CanalView({ snap, api, sid, act }: ViewProps) {
  const [filter, setFilter] = React.useState<string>("toate");
  const [onlyMine, setOnlyMine] = React.useState(false);
  const [text, setText] = React.useState("");
  const [type, setType] = React.useState("info");
  const [to, setTo] = React.useState("toți");
  const [replyTo, setReplyTo] = React.useState<Message | null>(null);
  const [showActivity, setShowActivity] = React.useState(true);
  const bottomRef = React.useRef<HTMLDivElement>(null);

  const messages = snap.messages.filter((m) =>
    (filter === "toate" || m.type === filter) && (!onlyMine || m.to === "owner" || m.to === "toți"));
  const blockers = snap.messages.filter((m) => m.type === "blocaj" && m.acks.length === 0);

  React.useEffect(() => { bottomRef.current?.scrollIntoView({ block: "end" }); }, [snap.messages.length]);

  const send = () => {
    if (!text.trim()) return;
    void act(() => api.postMessage(sid, text, type, to, replyTo?.n));
    setText(""); setReplyTo(null);
  };

  return (
    <div className="canal-layout">
      <div className="canal-main">
        <div className="filters">
          {TYPES.map((t) => (
            <button key={t} className={`chip ${filter === t ? "on" : ""}`} onClick={() => setFilter(t)}>
              {t}{t === "blocaj" && blockers.length > 0 ? ` (${blockers.length} neconfirmate)` : ""}
            </button>
          ))}
          <button className={`chip ${onlyMine ? "on" : ""}`} onClick={() => setOnlyMine(!onlyMine)}>către mine</button>
          <button className={`chip ${showActivity ? "on" : ""}`} title="Layout flexibil: canal + activitate/decizii"
            onClick={() => setShowActivity(!showActivity)}>activitate</button>
          <span className="grow" />
          <span className="faint small">{snap.participants.filter((p) => p.status === "activ").length} participanți activi ·
            mod <strong>{snap.session.mode}</strong></span>
          <select aria-label="Modul sesiunii" value={snap.session.mode}
            onChange={(e) => void act(() => api.setSessionMode(sid, e.target.value), `Mod → ${e.target.value}`)}>
            {snap.modes.map((m) => <option key={m}>{m}</option>)}
          </select>
        </div>

        <div className="messages">
          {messages.length === 0 && <Empty>Niciun mesaj pe filtrul ăsta.</Empty>}
          {messages.map((m) => (
            <div key={m.n} className={`msg msg-${m.type} ${m.replyTo ? "reply" : ""}`}>
              <Avatar handle={m.from} size={26} />
              <div className="grow">
                <div className="msg-head">
                  <span className="who">{m.from}</span>
                  <span className="faint small">→ {m.to}</span>
                  <Badge tone={m.type === "blocaj" ? "bad" : m.type === "decizie" ? "ok" : m.type === "întrebare" ? "warn" : m.type === "propunere" ? "accent" : "neutral"}>{m.type}</Badge>
                  <span className="faint small">#{m.n}{m.replyTo ? ` · ↪ #${m.replyTo}` : ""} · {fmtTime(m.at)}</span>
                  <span className="msg-actions">
                    <button className="icon-btn" title="Răspunde pe fir" onClick={() => { setReplyTo(m); setTo(m.from); }}>↪ răspunde</button>
                    <button className="icon-btn" title="Confirmă că ai văzut (ack)"
                      onClick={() => void act(() => api.ack(sid, m.n))}>✓ ack</button>
                  </span>
                </div>
                <div className="msg-body">{m.text}</div>
                {m.acks.length > 0 && (
                  <div className="faint small">✓ văzut de {m.acks.map((a) => a.by + (a.note ? ` („${a.note}")` : "")).join(", ")}</div>
                )}
              </div>
            </div>
          ))}
          <div ref={bottomRef} />
        </div>

        <div className="composer">
          {replyTo && (
            <div className="row small dim" style={{ marginBottom: 5 }}>
              Răspunzi la #{replyTo.n} ({replyTo.from}): <span className="truncate grow">{replyTo.text}</span>
              <button className="icon-btn" onClick={() => setReplyTo(null)}>✕</button>
            </div>
          )}
          <div className="row" style={{ alignItems: "flex-end" }}>
            <select aria-label="Tip mesaj" value={type} onChange={(e) => setType(e.target.value)}>
              {TYPES.slice(1).map((t) => <option key={t}>{t}</option>)}
            </select>
            <select aria-label="Către" value={to} onChange={(e) => setTo(e.target.value)}>
              <option>toți</option>
              {snap.participants.filter((p) => p.handle !== "owner").map((p) => <option key={p.handle}>{p.handle}</option>)}
            </select>
            <textarea className="grow" rows={2} value={text} placeholder="Mesaj în canal — îl vede echipa (sursa unică a colaborării). Către un agent anume: prompt direct prin ACP, din ecranul Agenți. Ctrl+Enter trimite"
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) send(); }} />
            <button className="btn primary" onClick={send} disabled={!text.trim()}>Trimite</button>
          </div>
        </div>
      </div>

      {showActivity && <aside className="activity" aria-label="Activitate și decizii în așteptare">
        <strong>Decizii în așteptare</strong>
        {snap.permissions.length === 0 && snap.elicitations.length === 0 && snap.approvals.filter((a) => a.status === "in_asteptare").length === 0 && (
          <p className="faint small">Nimic nu așteaptă decizia ta.</p>
        )}
        {snap.permissions.map((p) => (
          <div key={p.id} className="perm-card">
            <div className="row"><Badge tone="bad">permisiune</Badge><strong>{p.handle}</strong>
              <span className="faint small">{fmtTime(p.at)}</span></div>
            <p style={{ margin: "6px 0" }}><strong>{p.title}</strong></p>
            <p className="dim small" style={{ margin: "0 0 8px" }}>{p.detail}</p>
            <div className="row">
              {p.options.map((o) => (
                <button key={o.id} className={`btn sm ${o.kind.startsWith("allow") ? "primary" : "danger"}`}
                  onClick={() => void act(() => api.decidePermission(sid, p.id, o.id),
                    o.kind.startsWith("allow") ? "Permisiune aprobată (o dată)" : "Permisiune refuzată")}>
                  {o.label}
                </button>
              ))}
            </div>
            <div className="faint small" style={{ marginTop: 5 }}>Fără decizie: refuz implicit la timeout.</div>
          </div>
        ))}
        {snap.elicitations.map((e) => (
          <ElicitationForm key={e.id} e={e}
            onAnswer={(values, action) => void act(() => api.answerElicitation(sid, e.id, values, action), "Răspuns trimis agentului")} />
        ))}
        {snap.approvals.filter((a) => a.status === "in_asteptare").map((a) => (
          <div key={a.id} className="perm-card" style={{ borderColor: "var(--warn)" }}>
            <div className="row"><Badge tone="warn">acord explicit</Badge><strong>{a.by}</strong></div>
            <p style={{ margin: "6px 0" }}>{a.actionKind}: <span className="mono">{a.scope}</span></p>
            <p className="dim small" style={{ margin: "0 0 8px" }}>{a.reason}</p>
            <div className="row">
              <button className="btn sm primary" onClick={() => void act(() => api.decideApproval(sid, a.id, true), "Acord aprobat")}>Aprobă</button>
              <button className="btn sm danger" onClick={() => void act(() => api.decideApproval(sid, a.id, false), "Acord refuzat")}>Refuză</button>
            </div>
          </div>
        ))}

        <strong style={{ display: "block", marginTop: 16 }}>Activitatea agenților</strong>
        {snap.agents.map((a) => (
          <div key={a.handle} style={{ margin: "10px 0" }}>
            <div className="row" style={{ gap: 6 }}>
              <Avatar handle={a.handle} size={20} /><strong>{a.handle}</strong>
              <StatusDot status={a.status} /><span className="dim small">{STATUS_LABEL[a.status]}</span>
            </div>
            {a.thought && <div className="thought small">{a.thought}</div>}
            {a.plan.filter((p) => p.status === "in_progress").map((p, i) => (
              <div key={i} className="plan-step in_progress small"><span>▶</span>{p.text}</div>
            ))}
            {a.toolCalls.slice(-3).reverse().map((t) => (
              <div key={t.id} className="toolcall">
                <div className="row">
                  <Badge tone={t.status === "completed" ? "ok" : t.status === "failed" ? "bad" : "info"}>{t.kind}</Badge>
                  <span className="grow small">{t.title}</span>
                </div>
                {t.diff && <div className="diff"><span className="add">+{t.diff.added}</span> <span className="del">−{t.diff.removed}</span> {t.diff.path}</div>}
              </div>
            ))}
          </div>
        ))}
        {snap.agents.length === 0 && <p className="faint small">Niciun agent ACP pornit.</p>}
      </aside>}
    </div>
  );
}
