import React from "react";

export const fmtNum = (n: number): string =>
  n >= 1_000_000 ? `${(n / 1_000_000).toFixed(2)}M`
  : n >= 1_000 ? `${(n / 1_000).toFixed(1)}k`
  : String(n);

export const fmtTime = (iso?: string): string => {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const today = new Date().toDateString() === d.toDateString();
  return today
    ? d.toLocaleTimeString("ro-RO", { hour: "2-digit", minute: "2-digit" })
    : d.toLocaleDateString("ro-RO", { day: "2-digit", month: "short" }) + " " +
      d.toLocaleTimeString("ro-RO", { hour: "2-digit", minute: "2-digit" });
};

export const fmtBytes = (n: number): string =>
  n >= 1024 ? `${(n / 1024).toFixed(1)} KB` : `${n} B`;

/** Markdown minimal și sigur (fără HTML brut): titluri, liste, cod, bold, `cod`. */
export function Markdown({ text }: { text: string }) {
  const blocks = text.split(/\n{2,}/);
  return (
    <div className="md">
      {blocks.map((b, i) => {
        const lines = b.split("\n");
        if (b.startsWith("```")) return <pre key={i} className="md-code">{b.replace(/^```\w*\n?|```$/g, "")}</pre>;
        if (/^#{1,4} /.test(b)) {
          const level = b.match(/^#+/)![0].length;
          const Tag = `h${Math.min(level + 1, 5)}` as "h2";
          return <Tag key={i}>{inline(b.replace(/^#+\s*/, ""))}</Tag>;
        }
        if (lines.every((l) => /^\s*[-*] /.test(l) || l.trim() === "")) {
          return <ul key={i}>{lines.filter((l) => l.trim()).map((l, j) => <li key={j}>{inline(l.replace(/^\s*[-*] /, ""))}</li>)}</ul>;
        }
        if (lines.every((l) => /^\s*\d+\. /.test(l) || l.trim() === "")) {
          return <ol key={i}>{lines.filter((l) => l.trim()).map((l, j) => <li key={j}>{inline(l.replace(/^\s*\d+\. /, ""))}</li>)}</ol>;
        }
        return <p key={i}>{lines.map((l, j) => <React.Fragment key={j}>{inline(l)}{j < lines.length - 1 && <br />}</React.Fragment>)}</p>;
      })}
    </div>
  );
}

function inline(s: string): React.ReactNode[] {
  const parts = s.split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
  return parts.map((p, i) => {
    if (p.startsWith("**")) return <strong key={i}>{p.slice(2, -2)}</strong>;
    if (p.startsWith("`")) return <code key={i}>{p.slice(1, -1)}</code>;
    return <React.Fragment key={i}>{p}</React.Fragment>;
  });
}

const AVATAR_COLORS = ["#7aa2f7", "#9ece6a", "#e0af68", "#f7768e", "#bb9af7", "#7dcfff", "#ff9e64", "#73daca"];
export const colorFor = (handle: string): string => {
  let h = 0;
  for (const c of handle) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return AVATAR_COLORS[h % AVATAR_COLORS.length];
};
