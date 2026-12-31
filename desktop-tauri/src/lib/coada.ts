import type { Snapshot } from "../api/types";
import { attKey, pendingAttention } from "../components/ui";

type Atentie = ReturnType<typeof pendingAttention>;

/** Un lucru care așteaptă o decizie de la owner. */
export type Decizie =
  | { fel: "permisiune"; cheie: string; at: string; cine: string; titlu: string; p: Snapshot["permissions"][number] }
  | { fel: "formular"; cheie: string; at: string; cine: string; titlu: string; el: Snapshot["elicitations"][number] }
  | { fel: "intrebare_owner"; cheie: string; at: string; cine: string; titlu: string; q: NonNullable<Snapshot["intrebariOwner"]>[number] }
  | { fel: "autentificare"; cheie: string; at: string; cine: string; titlu: string; agent: Snapshot["agents"][number] }
  | { fel: "plan"; cheie: string; at: string; cine: string; titlu: string; pl: Atentie["plansPending"][number] }
  | { fel: "acord"; cheie: string; at: string; cine: string; titlu: string; ap: Atentie["pendingApprovals"][number] }
  | { fel: "intrebare"; cheie: string; at: string; cine: string; titlu: string; m: Atentie["questions"][number] }
  | { fel: "blocaj"; cheie: string; at: string; cine: string; titlu: string; m: Atentie["blocks"][number] }
  | { fel: "recenzie"; cheie: string; at: string; cine: string; titlu: string; r: Atentie["durRev"][number] }
  | { fel: "sarcina"; cheie: string; at: string; cine: string; titlu: string; t: Atentie["blkTasks"][number] };

export const FEL_DECIZIE: Record<Decizie["fel"], { nume: string; ton: "warn" | "bad" | "aub" | "a" }> = {
  permisiune: { nume: "permisiune ACP", ton: "warn" }, formular: { nume: "elicitation", ton: "aub" },
  intrebare_owner: { nume: "întrebare rapidă", ton: "a" },
  autentificare: { nume: "autentificare", ton: "bad" }, plan: { nume: "plan de aprobat", ton: "a" },
  acord: { nume: "cerere de acord", ton: "warn" }, intrebare: { nume: "întrebare", ton: "warn" },
  blocaj: { nume: "blocaj", ton: "bad" }, recenzie: { nume: "recenzie cu obiecții", ton: "warn" },
  sarcina: { nume: "sarcină blocată", ton: "bad" },
};

const linia = (t: string, max = 110) => {
  const l = (t || "").replace(/[*_`#>]+/g, " ").replace(/\s+/g, " ").trim();
  return l.length > max ? l.slice(0, max) + "…" : l;
};

/** Tot ce te așteaptă, într-un singur rând: întâi ce ține un agent pe loc (permisiuni, formulare,
 *  întrebări interactive, autentificare), apoi planuri, acorduri, întrebări, blocaje și recenzii.
 *  Ce ai amânat (`dismissed`) nu mai apare aici până nu ceri «Amânate». */
export function coadaDecizii(snap: Snapshot, dismissed: Set<string>): { coada: Decizie[]; amanate: number } {
  const att = pendingAttention(snap, dismissed);
  const cereri: Decizie[] = [
    ...snap.permissions.map((p): Decizie => ({ fel: "permisiune", cheie: attKey("perm", p.id), at: p.at, cine: p.handle, titlu: p.title, p })),
    ...snap.elicitations.map((el): Decizie => ({ fel: "formular", cheie: attKey("elic", el.id), at: el.at, cine: el.handle, titlu: linia(el.message), el })),
    ...(snap.intrebariOwner ?? []).filter((q) => q.stare === "asteapta").map((q): Decizie => ({
      fel: "intrebare_owner", cheie: attKey("qow", q.id), at: q.at, cine: q.de, titlu: linia(q.intrebare), q,
    })),
    ...snap.agents.filter((a) => a.status === "autentificare").map((agent): Decizie => ({
      fel: "autentificare", cheie: attKey("auth", `${agent.handle}@${agent.startedAt || agent.ultimContact || ""}`),
      at: agent.ultimContact || agent.startedAt || "", cine: agent.handle,
      titlu: `${agent.handle} cere autentificare în ${agent.appName}`, agent,
    })),
  ];
  const coada: Decizie[] = [
    ...cereri.filter((d) => !dismissed.has(d.cheie)),
    ...att.plansPending.map((pl): Decizie => ({ fel: "plan", cheie: attKey("plan", pl.doc + "@" + pl.version), at: pl.updatedAt || "", cine: pl.author, titlu: linia(pl.title || pl.doc), pl })),
    ...att.pendingApprovals.map((ap): Decizie => ({ fel: "acord", cheie: attKey("ap", ap.id), at: ap.at, cine: ap.by, titlu: linia(ap.reason || `${ap.actionKind}: ${ap.scope}`), ap })),
    ...att.questions.map((m): Decizie => ({ fel: "intrebare", cheie: attKey("msg", m.n), at: m.at, cine: m.from, titlu: linia(m.text), m })),
    ...att.blocks.map((m): Decizie => ({ fel: "blocaj", cheie: attKey("msg", m.n), at: m.at, cine: m.from, titlu: linia(m.text), m })),
    ...att.durRev.map((r): Decizie => ({ fel: "recenzie", cheie: attKey("rev", r.id), at: r.at, cine: r.by, titlu: linia(`${r.task || r.about}: ${r.text || ""}`), r })),
    ...att.blkTasks.map((t): Decizie => ({ fel: "sarcina", cheie: attKey("blk", t.id + "@" + (t.at || "")), at: t.at || "", cine: t.lane || "owner", titlu: linia(`${t.id}: ${t.title}`), t })),
  ];
  return { coada, amanate: att.hiddenCount + cereri.filter((d) => dismissed.has(d.cheie)).length };
}
