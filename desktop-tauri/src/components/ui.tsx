import React from "react";
import { colorFor } from "../lib/format";
import type { AgentStatus } from "../api/types";

export function Avatar({ handle, size = 22 }: { handle: string; size?: number }) {
  return (
    <span className="avatar" style={{ width: size, height: size, background: colorFor(handle), fontSize: size * 0.48 }}
      title={handle}>
      {handle.replace(/^@/, "").slice(0, 2).toUpperCase()}
    </span>
  );
}

export function Badge({ tone = "neutral", children, title }: {
  tone?: "neutral" | "ok" | "warn" | "bad" | "info" | "accent"; children: React.ReactNode; title?: string;
}) {
  return <span className={`badge badge-${tone}`} title={title}>{children}</span>;
}

export const STATUS_LABEL: Record<AgentStatus, string> = {
  pornire: "pornește", liber: "liber", lucreaza: "lucrează",
  "asteapta-permisiune": "așteaptă permisiune", "asteapta-raspuns": "așteaptă răspuns",
  autentificare: "autentificare necesară", oprit: "oprit", eroare: "eroare", mort: "supervizor mort",
};

export function StatusDot({ status }: { status: AgentStatus }) {
  return <span className={`dot dot-${status}`} title={STATUS_LABEL[status]} />;
}

export function Bar({ fraction, tone }: { fraction: number; tone?: "ok" | "warn" | "bad" | "accent" }) {
  const pct = Math.min(100, Math.max(0, fraction * 100));
  const t = tone ?? (fraction >= 1 ? "bad" : fraction >= 0.8 ? "warn" : "accent");
  return (
    <span className="bar" role="progressbar" aria-valuenow={Math.round(pct)}>
      <span className={`bar-fill bar-${t}`} style={{ width: `${pct}%` }} />
    </span>
  );
}

export function Modal({ title, onClose, children, wide }: {
  title: string; onClose: () => void; children: React.ReactNode; wide?: boolean;
}) {
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div className="modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className={`modal ${wide ? "modal-wide" : ""}`} role="dialog" aria-label={title}>
        <div className="modal-head"><strong>{title}</strong>
          <button className="icon-btn" onClick={onClose} aria-label="Închide">✕</button></div>
        <div className="modal-body">{children}</div>
      </div>
    </div>
  );
}

export function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return <label className="field"><span>{label}</span>{children}</label>;
}

export function Empty({ children }: { children: React.ReactNode }) {
  return <div className="empty">{children}</div>;
}

export function SectionTitle({ children, right }: { children: React.ReactNode; right?: React.ReactNode }) {
  return <div className="section-title"><h3>{children}</h3>{right}</div>;
}
