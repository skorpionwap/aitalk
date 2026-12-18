import React from "react";
import type { AgentStatus, Snapshot } from "../api/types";
import { initials, md, fmt } from "../lib/md";

/** Avatar pătrat rotunjit cu inițiale albe pe culoarea agentului — ca în web (32/9, mic 24/7). */
export function Avatar({ handle, color, small }: { handle: string; color?: string; small?: boolean }) {
  return (
    <div className={`avatar${small ? " s" : ""}`} style={{ "--c": color || "#64748b" } as React.CSSProperties} title={handle}>
      {initials(handle)}
    </div>
  );
}

export const colorOf = (snap: Snapshot, handle: string): string =>
  snap.participants.find((p) => p.handle === handle)?.color || "#64748b";

export const isOwner = (snap: Snapshot, handle: string): boolean =>
  snap.participants.find((p) => p.handle === handle)?.kind === "owner" || handle === "owner";

/** Markdown randat ca în web; click-urile pe data-jump/data-copypre sunt delegate de părinte. */
export function Md({ text, className, withIds, forChat, html }: {
  text?: string; className?: string; withIds?: boolean; forChat?: boolean; html?: string;
}) {
  const inner = html ?? md(text ?? "", withIds, forChat);
  return <div className={className ?? "mdtext"} dangerouslySetInnerHTML={{ __html: inner }} />;
}

export function Fmt({ text, className }: { text: string; className?: string }) {
  return <span className={className} dangerouslySetInnerHTML={{ __html: fmt(text) }} />;
}

/** Delegare click pentru HTML-ul markdown: salt #n + copiere cod. */
export function mdClick(onJump: (n: number) => void, toast: (m: string) => void) {
  return (e: React.MouseEvent) => {
    const t = (e.target as HTMLElement).closest<HTMLElement>("[data-jump],[data-copypre]");
    if (!t) return;
    if (t.dataset.jump) { e.preventDefault(); onJump(+t.dataset.jump); }
    if ("copypre" in t.dataset) {
      const code = t.closest("pre")?.querySelector("code")?.textContent || "";
      navigator.clipboard.writeText(code).then(() => toast("Cod copiat.")).catch(() => toast("Nu pot copia automat."));
    }
  };
}

export const ST: Record<string, { icon: string; label: string }> = {
  preluata: { icon: "☐", label: "preluată" },
  in_lucru: { icon: "◐", label: "în lucru" },
  asteapta_descoperire: { icon: "🔍", label: "așteaptă descoperire" },
  facut: { icon: "✔", label: "făcut" },
  blocaj: { icon: "⛔", label: "blocat" },
  reluat: { icon: "↻", label: "reluat" },
  abandonat: { icon: "✕", label: "abandonat" },
};
export const VL: Record<string, string> = { ok: "✓ ok", "obiecții": "⚠ obiecții", de_corectat: "✗ de corectat" };
export const VCLS: Record<string, string> = { ok: "ok", "obiecții": "warn", de_corectat: "bad" };
export const TIPS = ["propunere", "întrebare", "decizie", "blocaj"];

export const STATUS_LABEL: Record<AgentStatus, string> = {
  pornire: "pornește", liber: "liber", lucreaza: "lucrează",
  "asteapta-permisiune": "așteaptă permisiune", "asteapta-raspuns": "așteaptă răspuns",
  autentificare: "autentificare necesară", oprit: "oprit", eroare: "eroare", mort: "supervizor mort",
};

export function progress(list: { state: string }[]) {
  const n = list.length;
  const done = list.filter((t) => t.state === "facut").length;
  const ab = list.filter((t) => t.state === "abandonat").length;
  const wip = list.filter((t) => t.state === "in_lucru" || t.state === "reluat").length;
  const blk = list.filter((t) => t.state === "blocaj").length;
  const eff = n - ab || 1;
  return { n, done, wip, blk, pct: Math.round((100 * (done + 0.5 * wip)) / eff) };
}

export function unresolvedReviews(snap: Snapshot) {
  const out: Snapshot["reviews"] = [];
  for (const r of snap.reviews) {
    if (r.verdict === "ok" || r.by === "owner") continue;
    const fixed = r.task && snap.reviews.some((o) => o.task === r.task && o.id > r.id && o.verdict === "ok");
    if (!fixed) out.push(r);
  }
  return out;
}

export const attKey = (kind: string, id: string | number) => kind + ":" + id;

/** „Cere atenția ta” — aceeași logică de selecție ca în web (pendingAttention). */
export function pendingAttention(snap: Snapshot, dismissed: Set<string>) {
  const answered = new Set(snap.messages.filter((m) => m.replyTo).map((m) => m.replyTo));
  const doneTasks = new Set(snap.tasks.filter((t) => t.state === "facut" || t.state === "abandonat").map((t) => t.id));
  const keep = (k: string) => !dismissed.has(k);
  const plansPending = snap.plans.filter((p) =>
    (p.status === "in_revizie" || p.status === "modificari_cerute") && keep(attKey("plan", p.doc + "@" + p.version)));
  const pendingApprovals = snap.approvals.filter((a) => a.status === "in_asteptare" && keep(attKey("ap", a.id)));
  const forOwner = (m: Snapshot["messages"][number]) => m.to === "owner" || /@owner\b/i.test(m.text || "");
  const allQ = snap.messages.filter((m) => !isOwner(snap, m.from) && !answered.has(m.n) && m.type === "întrebare" && forOwner(m) && keep(attKey("msg", m.n)));
  const allB = snap.messages.filter((m) => !isOwner(snap, m.from) && !answered.has(m.n) && m.type === "blocaj" && keep(attKey("msg", m.n)));
  const allR = unresolvedReviews(snap).filter((r) => (!r.task || !doneTasks.has(r.task)) && keep(attKey("rev", r.id)));
  const blkTasks = snap.tasks.filter((t) => t.state === "blocaj" && keep(attKey("blk", t.id + "@" + (t.at || ""))));
  const liveSet = new Set([
    ...snap.plans.filter((p) => p.status === "in_revizie" || p.status === "modificari_cerute").map((p) => attKey("plan", p.doc + "@" + p.version)),
    ...snap.approvals.filter((a) => a.status === "in_asteptare").map((a) => attKey("ap", a.id)),
    ...snap.messages.filter((m) => !isOwner(snap, m.from) && !answered.has(m.n) &&
      ((m.type === "întrebare" && forOwner(m)) || m.type === "blocaj")).map((m) => attKey("msg", m.n)),
    ...unresolvedReviews(snap).filter((r) => !r.task || !doneTasks.has(r.task)).map((r) => attKey("rev", r.id)),
    ...snap.tasks.filter((t) => t.state === "blocaj").map((t) => attKey("blk", t.id + "@" + (t.at || ""))),
  ]);
  const hiddenCount = [...dismissed].filter((k) => liveSet.has(k)).length;
  const questions = allQ.slice(-8).reverse(), blocks = allB.slice(-6).reverse();
  const durRev = allR.slice(-6).reverse();
  const allKeys = [
    ...plansPending.map((p) => attKey("plan", p.doc + "@" + p.version)),
    ...allQ.map((m) => attKey("msg", m.n)),
    ...allB.map((m) => attKey("msg", m.n)),
    ...allR.map((r) => attKey("rev", r.id)),
    ...blkTasks.map((t) => attKey("blk", t.id + "@" + (t.at || ""))),
  ];
  return {
    plansPending, pendingApprovals, questions, blocks, durRev, blkTasks, allKeys, hiddenCount,
    total: plansPending.length + pendingApprovals.length + questions.length + blocks.length + durRev.length + blkTasks.length,
  };
}

export function isOperationalNoise(m: { type: string; text: string }): boolean {
  const txt = (m.text || "").trim();
  if (m.type === "întrebare" && /^@\S+,\s*verifică canalul$/i.test(txt)) return true;
  if (m.type !== "info") return false;
  return /^(👋\s+\S+\s+a fost (eliminat|dezactivat|reactivat)|Salut!.*am intrat în sesiune|Am reintrat în sesiune)/i.test(txt);
}
