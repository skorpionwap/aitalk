import React from "react";
import type { AgentStatus, Snapshot } from "../api/types";
import { initials, md, fmt } from "../lib/md";

/* ── sprite iconițe: SVG monoline 1.7px, currentColor, zero emoji ──
   Copiat 1:1 din prototipul aprobat (prototipuri/canal-agenti-redesign.html). */
export const SPRITE: Record<string, string> = {
  bookmark: '<path d="M6 3h12v18l-6-4-6 4z" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/>',
  img: '<g fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="1.8"/><path d="m21 16-5-5-9 9"/></g>',
  clip: '<path d="m20 11-8.5 8.5a5 5 0 0 1-7-7L13 4a3.3 3.3 0 0 1 4.700 4.7l-8.500 8.5a1.700 1.700 0 0 1-2.400-2.400L14.500 7" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>',
  phone: '<g fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><rect x="7" y="2.5" width="10" height="19" rx="2.5"/><path d="M11 18.5h2"/></g>',
  bell: '<g fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M6 16v-5a6 6 0 0 1 12 0v5l1.5 2h-15z"/><path d="M10 21h4"/></g>',
  star: '<path d="m12 3.5 2.6 5.4 5.9.8-4.3 4.1 1 5.8-5.2-2.8-5.2 2.8 1-5.8-4.3-4.1 5.9-.8z" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>',
  stop: '<rect x="6" y="6" width="12" height="12" rx="2" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>',
  pause: '<path d="M9 5.5v13M15 5.5v13" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>',
  play: '<path d="M7.5 5.5v13l11-6.5z" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>',
  bolt: '<path d="M13 2 4.5 13.5h6.5L10 22l9.5-11.5H13z" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/>',
  bot: '<g fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="7.5" width="16" height="12" rx="2.5"/><path d="M12 3.5v4"/><path d="M9 12.5h.01M15 12.5h.01" stroke-width="2.4"/><path d="M9.5 16h5"/></g>',
  file: '<g fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/><path d="M9 13h6M9 17h4"/></g>',
  kanban: '<g fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16M15 4v16"/></g>',
  bulb: '<g fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M9 18h6M10 21h4"/><path d="M12 3a6 6 0 0 0-3.6 10.8c.7.5 1.1 1.3 1.1 2.2h5c0-.9.4-1.7 1.1-2.2A6 6 0 0 0 12 3z"/></g>',
  pulse: '<path d="M3 12h4l2.5-7 4.5 14 2.5-7H21" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>',
  git: '<g fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><circle cx="6" cy="6" r="2.2"/><circle cx="6" cy="18" r="2.2"/><circle cx="18" cy="8" r="2.2"/><path d="M6 8.2v7.6M18 10.2c0 4-6 3-11 6.2"/></g>',
  pie: '<g fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M12 4a8 8 0 1 0 8 8h-8z"/><path d="M14.5 2.6A8 8 0 0 1 21.4 9.5H14.5z"/></g>',
  sliders: '<g fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><path d="M4 7h16M4 12h16M4 17h16"/><circle cx="9" cy="7" r="2" fill="var(--panel,#fff)"/><circle cx="15" cy="12" r="2" fill="var(--panel,#fff)"/><circle cx="7" cy="17" r="2" fill="var(--panel,#fff)"/></g>',
  chat: '<path d="M21 11.5a8.5 8.5 0 0 1-8.5 8.5c-1.6 0-3.1-.4-4.4-1.2L3 20l1.2-5.1A8.5 8.5 0 1 1 21 11.5z" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/>',
  pl: '<g fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9.5 4v16"/></g>',
  pr: '<g fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M14.5 4v16"/></g>',
  // așezarea panourilor: doar chat, chat + lucru, doar lucru
  vchat: '<g fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M6.5 8.5h11M6.5 12h8M6.5 15.5h10" stroke-linecap="round"/></g>',
  vboth: '<g fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M10 4v16"/><path d="M5.5 8.5h2M5.5 12h2" stroke-linecap="round"/></g>',
  vwork: '<g fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9h18M9 9v11"/></g>',
  search: '<g fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="M20.5 20.5 16 16"/></g>',
  sun: '<g fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><circle cx="12" cy="12" r="4"/><path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5 5l1.4 1.4M17.6 17.6 19 19M19 5l-1.4 1.4M6.4 17.6 5 19"/></g>',
  moon: '<path d="M21 13.2A8.5 8.5 0 1 1 10.8 3a7 7 0 0 0 10.2 10.2z" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/>',
  plus: '<path d="M12 5v14M5 12h14" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/>',
  trash: '<g fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7h16"/><path d="M9 7V5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/><path d="M6.5 7l1 12a2 2 0 0 0 2 1.8h5a2 2 0 0 0 2-1.8l1-12"/></g>',
  shield: '<path d="M12 3l7 2.8v5.7c0 4.4-3 7.6-7 9.5-4-1.9-7-5.1-7-9.5V5.8z" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/>',
  help: '<g fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M9.6 9.2a2.5 2.5 0 0 1 4.9.6c0 1.6-2.5 2.1-2.5 3.6"/><path d="M12 16.8h.01" stroke-width="2.4"/></g>',
  alert: '<g fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3.5 2.8 19.5h18.4z"/><path d="M12 10v4"/><path d="M12 16.6h.01" stroke-width="2.4"/></g>',
  x: '<path d="M6 6l12 12M18 6 6 18" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/>',
  check: '<path d="M4.5 12.5l5 5 10-11" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>',
  send: '<g fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M21.5 2.5 11 13"/><path d="M21.5 2.5 15 21.5l-4-8.5-8.5-4z"/></g>',
  chd: '<path d="M6 9.5l6 6 6-6" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>',
  chr: '<path d="M9.5 6l6 6-6 6" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>',
  "chvs-l": '<path d="M11.5 17l-5-5 5-5M18.5 17l-5-5 5-5" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>',
  "chvs-r": '<path d="M12.5 7l5 5-5 5M5.5 7l5 5-5 5" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>',
  lock: '<g fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><rect x="5" y="11" width="14" height="9.5" rx="2"/><path d="M8.5 11V7.5a3.5 3.5 0 0 1 7 0V11"/></g>',
  folder: '<path d="M3 7a2 2 0 0 1 2-2h4.2l2 2H19a2 2 0 0 1 2 2v8.5a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/>',
  clock: '<g fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/></g>',
  dots: '<g fill="currentColor" stroke="none"><circle cx="5.5" cy="12" r="1.4"/><circle cx="12" cy="12" r="1.4"/><circle cx="18.5" cy="12" r="1.4"/></g>',
  refresh: '<g fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M21 3.5v5.5h-5.5"/><path d="M20.5 9a8.5 8.5 0 1 0 .4 3.5"/></g>',
  power: '<g fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><path d="M12 3v8.5"/><path d="M17.8 6.2a8 8 0 1 1-11.6 0"/></g>',
  users: '<g fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><circle cx="9" cy="8" r="3.4"/><path d="M2.8 20c.8-3.4 3.3-5.3 6.2-5.3s5.4 1.9 6.2 5.3"/><path d="M16 5.2a3.4 3.4 0 0 1 0 5.6"/><path d="M17.8 14.9c2 .6 3.2 2.3 3.7 4.6"/></g>',
  branch: '<g fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><circle cx="6.5" cy="6" r="2.3"/><circle cx="6.5" cy="18" r="2.3"/><circle cx="17.5" cy="8.5" r="2.3"/><path d="M6.5 8.3v7.4"/><path d="M17.5 10.8c0 3.4-4.5 3.7-8.5 4.6"/></g>',
  inbox: '<g fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M22 12.5h-5.5l-2 3h-5l-2-3H2"/><path d="M5.3 5.5h13.4L22 12.5v4.5a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2v-4.5z"/></g>',
  terminal: '<g fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M4 17l6-5-6-5"/><path d="M12 19h8"/></g>',
  flag: '<g fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M5.5 21V4"/><path d="M5.5 4.5h10.5l-2 3.75 2 3.75H5.5"/></g>',
  info: '<g fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 11v5"/><path d="M12 7.8h.01" stroke-width="2.4"/></g>',
  edit: '<g fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M4 20h4L20 8l-4-4L4 16z"/><path d="M13.5 6.5l4 4"/></g>',
  filter: '<path d="M4 5.5h16l-6.2 7.2v5l-3.6 1.8v-6.8z" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/>',
  at: '<g fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="4"/><path d="M16 8v5a3 3 0 0 0 6 0v-1a10 10 0 1 0-3.9 7.9"/></g>',
  copy: '<g fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V4.5A1.5 1.5 0 0 1 6.5 3H17"/></g>',
  up: '<path d="M6 14.5l6-6 6 6" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/>',
};

export type IconName = keyof typeof SPRITE;

/** Iconiță monoline din sprite-ul aprobat. Mărimea claxei .ic (17px) sau .s14/.s15/.s20. */
export function Icon({ name, className }: { name: IconName | string; className?: string }) {
  return (
    <svg className={"ic" + (className ? " " + className : "")} aria-hidden="true"
      viewBox="0 0 24 24" dangerouslySetInnerHTML={{ __html: SPRITE[name] || "" }} />
  );
}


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
  de_verificat: { icon: "🔎", label: "de verificat" },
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
    // fără sarcină: o închide un «ok» ulterior pe aceeași țintă, dat de owner sau de cel care a obiectat
    const fixed = snap.reviews.some((o) => o.id > r.id && o.verdict === "ok" && (r.task
      ? o.task === r.task
      : !o.task && o.about === r.about && (o.by === "owner" || o.by === r.by)));
    if (!fixed) out.push(r);
  }
  return out;
}

export const attKey = (kind: string, id: string | number) => kind + ":" + id;

/** Lot 10: numele afișat — pentru „owner” se arată numele personal (dacă e pus),
 *  identitatea internă rămâne „owner” la trimitere. */
export const numeAfisat = (snap: Snapshot, handle: string): string =>
  handle === "owner" && snap.ownerNume ? snap.ownerNume : handle;

/** „Cere atenția ta” — aceeași logică de selecție ca în web (pendingAttention).
 *  Lot 4: la care vin și întrebările/blocajele mai vechi decât fereastra de istoric
 *  (`snap.atentieVechi`, calculate în nucleu — nucleul garantează lipsa dublurilor). */
export function pendingAttention(snap: Snapshot, dismissed: Set<string>) {
  const pool: Snapshot["messages"] = [
    ...(snap.atentieVechi ?? []).map((v) => ({
      n: v.n, from: v.de, to: v.catre, type: v.tip, text: v.text, at: v.ts,
      acks: [] as { by: string; note?: string }[], pentruOwner: v.pentruOwner,
    })),
    // cele noi la urmă: ecranul păstrează ultimele N, deci cele vechi nu le scot pe cele noi
    ...snap.messages,
  ];
  const answered = new Set(pool.filter((m) => m.replyTo).map((m) => m.replyTo));
  const doneTasks = new Set(snap.tasks.filter((t) => t.state === "facut" || t.state === "abandonat").map((t) => t.id));
  const keep = (k: string) => !dismissed.has(k);
  const plansPending = snap.plans.filter((p) =>
    (p.status === "in_revizie" || p.status === "modificari_cerute") && keep(attKey("plan", p.doc + "@" + p.version)));
  const pendingApprovals = snap.approvals.filter((a) => a.status === "in_asteptare" && keep(attKey("ap", a.id)));
  const forOwner = (m: Snapshot["messages"][number]) =>
    m.to === "owner" || m.pentruOwner === true || /@owner\b/i.test(m.text || "");
  const allQ = pool.filter((m) => !isOwner(snap, m.from) && !answered.has(m.n) && m.type === "întrebare" &&
    (m.pentruOwner === true || forOwner(m)) && keep(attKey("msg", m.n)));
  const allB = pool.filter((m) => !isOwner(snap, m.from) && !answered.has(m.n) && m.type === "blocaj" && keep(attKey("msg", m.n)));
  const allR = unresolvedReviews(snap).filter((r) => (!r.task || !doneTasks.has(r.task)) && keep(attKey("rev", r.id)));
  const blkTasks = snap.tasks.filter((t) => t.state === "blocaj" && keep(attKey("blk", t.id + "@" + (t.at || ""))));
  const questions = allQ.slice(-8).reverse(), blocks = allB.slice(-6).reverse();
  const durRev = allR.slice(-6).reverse();
  const liveSet = new Set([
    ...snap.plans.filter((p) => p.status === "in_revizie" || p.status === "modificari_cerute").map((p) => attKey("plan", p.doc + "@" + p.version)),
    ...snap.approvals.filter((a) => a.status === "in_asteptare").map((a) => attKey("ap", a.id)),
    ...pool.filter((m) => !isOwner(snap, m.from) && !answered.has(m.n) &&
      ((m.type === "întrebare" && (m.pentruOwner === true || forOwner(m))) || m.type === "blocaj")).map((m) => attKey("msg", m.n)),
    ...unresolvedReviews(snap).filter((r) => !r.task || !doneTasks.has(r.task)).map((r) => attKey("rev", r.id)),
    ...snap.tasks.filter((t) => t.state === "blocaj").map((t) => attKey("blk", t.id + "@" + (t.at || ""))),
  ]);
  const hiddenCount = [...dismissed].filter((k) => liveSet.has(k)).length;
  // «Curăță tot» amână doar elementele efectiv vizibile acum, nu și cele ascunse după trunchiere
  const allKeys = [
    ...plansPending.map((p) => attKey("plan", p.doc + "@" + p.version)),
    ...questions.map((m) => attKey("msg", m.n)),
    ...blocks.map((m) => attKey("msg", m.n)),
    ...durRev.map((r) => attKey("rev", r.id)),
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
