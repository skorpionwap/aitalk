import type { AgentEvent, AgentInstance, ToolCall } from "../api/types";

/* Ce se vede în fereastra unui agent: starea, avertismentul și liniile, doar din faptele primite de la nucleu. */

export type FelLinie = "gand" | "unealta" | "text" | "rau" | "tu";
export interface LinieFereastra { cheie: string; at: string; fel: FelLinie; text: string; diff?: string; mesaj?: { n: number; text: string } }
export type StareFereastra = "asteapta" | "verifica" | "lucreaza" | "liber";

/** Agent pornit de aplicație care încă trăiește (are ce arăta într-o fereastră). */
export const eViu = (a: AgentInstance) => a.status !== "oprit" && a.status !== "mort" && a.status !== "eroare";
export const eInTur = (a: AgentInstance) => eViu(a) && (!!a.turDe || a.status === "lucreaza" || a.status === "asteapta-permisiune");

/** De câte ori trebuie să eșueze aceeași unealtă într-un tur ca să fie semnalată. */
export const ESECURI_REPETATE = 3;
/** Cât timp fără niciun semn, în plin tur, până la avertisment (ca alerta din nucleu). */
export const FARA_SEMN_MS = 4 * 60_000;

/** `semnLive`: momentul ultimului text primit în direct — scrisul nu lasă evenimente, dar e un semn de viață. */
export function avertisment(a: AgentInstance, unelte: ToolCall[], acum = Date.now(), semnLive = ""): string {
  if (!eViu(a) || !a.turDe) return "";
  const esecuri = new Map<string, number>();
  for (const t of unelte) {
    if (t.status === "failed" && t.at >= a.turDe) esecuri.set(t.title, (esecuri.get(t.title) || 0) + 1);
  }
  const repetat = [...esecuri].find(([, n]) => n >= ESECURI_REPETATE);
  if (repetat) return `«${repetat[0].slice(0, 70)}» a eșuat de ${repetat[1]} ori în turul acesta.`;
  if (a.status === "asteapta-permisiune" || a.status === "asteapta-raspuns") return "";
  const semne = [a.turDe, a.ultimContact || "", semnLive, ...unelte.map((t) => t.at)].map((x) => Date.parse(x)).filter((x) => !Number.isNaN(x));
  const ultim = semne.length ? Math.max(...semne) : acum;
  const min = Math.floor((acum - ultim) / 60_000);
  return acum - ultim >= FARA_SEMN_MS ? `Niciun semn de ${min} min, deși turul e deschis.` : "";
}

/** Evenimente care nu spun nimic despre ce face agentul. */
const ZGOMOT = new Set(["consum", "comenzi_slash", "config", "mod_acp", "sesiune_info", "plan", "cota", "auth", "tool"]);

export function liniiFereastra(unelte: ToolCall[], evenimente: AgentEvent[], mesaje: { n: number; at: string; text: string }[]): LinieFereastra[] {
  const out: LinieFereastra[] = [];
  for (const t of unelte) {
    out.push({
      cheie: "u" + t.id, at: t.at, fel: t.status === "failed" ? "rau" : "unealta",
      text: "▸ " + (t.location && !t.title.includes(t.location) ? `${t.title} — ${t.location}` : t.title)
        + (t.status === "failed" ? " (eșuat)" : t.status === "in_progress" ? " …" : ""),
      diff: t.diff ? `${t.diff.path}  +${t.diff.added} −${t.diff.removed}\n${t.diff.preview}` : undefined,
    });
  }
  for (const e of evenimente) {
    if (ZGOMOT.has(e.type)) continue;
    // turul oprit are deja linia lui («turul a fost oprit»), nu și «încheiat»
    if (e.type === "prompt_gata" && e.text.includes("stopReason=cancelled")) continue;
    const fel: FelLinie = e.type === "gandire" ? "gand" : e.type === "cancel" ? "tu"
      : /eroare|limita|blocaj|esuat/.test(e.type) ? "rau" : "text";
    out.push({
      cheie: "e" + e.id, at: e.at, fel,
      text: e.type === "cancel" ? "■ turul a fost oprit" : e.type === "prompt_gata" ? "✓ tur încheiat" : e.text,
    });
  }
  // mesajele din chat se randează ca în chat: imaginile, documentele și atașamentele se pot deschide
  for (const m of mesaje) out.push({ cheie: "m" + m.n, at: m.at, fel: "text", text: "", mesaj: { n: m.n, text: m.text } });
  return out.sort((x, y) => String(x.at).localeCompare(String(y.at)));
}
