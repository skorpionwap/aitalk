import type { AgentInstance } from "../api/types";

/** Cota abonamentului, pe provider. Date de la adaptorul agentului (extensia `quota/status`);
 *  ce nu raportează adaptorul nu se ghicește: apare mesajul de ce lipsește. */

export interface FereastraCota {
  id: string; eticheta: string; procent: number | null; reset: string;
  /** „reinnoita”: ora reînnoirii a trecut, deci procentul vechi nu mai spune nimic */
  stare: "valabila" | "reinnoita"; vazutLa: string; de: string;
}
export interface CardCota { preset: string; nume: string; agenti: string[]; ferestre: FereastraCota[]; mesaj: string }

const PROVIDERI: { preset: string; nume: string; anunta: boolean }[] = [
  { preset: "claude", nume: "Claude", anunta: true },
  { preset: "codex", nume: "GPT (Codex)", anunta: true },
  { preset: "zcode", nume: "zcode", anunta: false },
  { preset: "antigravity", nume: "Antigravity", anunta: false },
];
const OPRIT = ["oprit", "mort", "eroare"];

export const fereastraTrecuta = (reset: string, acum = Date.now()) => {
  const t = reset ? Date.parse(reset) : NaN;
  return Number.isFinite(t) && t <= acum;
};

export function cotePeProvider(agenti: AgentInstance[], acum = Date.now()): CardCota[] {
  return PROVIDERI.map(({ preset, nume, anunta }) => {
    const ai = agenti.filter((a) => a.preset === preset);
    // pentru fiecare fereastră, valoarea cea mai recentă dintre agenții providerului
    const pe: Record<string, FereastraCota> = {};
    for (const a of ai) {
      for (const f of a.cota?.ferestre ?? []) {
        const vazutLa = a.cota?.ts ?? "";
        const cur = pe[f.id];
        if (cur && Date.parse(cur.vazutLa) >= Date.parse(vazutLa)) continue;
        pe[f.id] = { id: f.id, eticheta: f.eticheta, procent: f.procent, reset: f.reset, vazutLa, de: a.handle,
          stare: fereastraTrecuta(f.reset, acum) ? "reinnoita" : "valabila" };
      }
    }
    const ferestre = Object.values(pe).sort((x, y) => (x.id === "five_hour" ? -1 : y.id === "five_hour" ? 1 : 0));
    const raporteaza = anunta || ai.some((a) => (a.capabilities ?? []).some((c) => /quota/i.test(c)));
    let mesaj = "";
    if (!ai.length) mesaj = `Niciun agent ${nume} în sesiune.`;
    else if (!raporteaza && !ferestre.length) mesaj = "Furnizorul nu raportează cota prin ACP, deci aplicația nu are de unde s-o ia.";
    else if (!ferestre.length) {
      if (ai.some((a) => a.status === "autentificare")) mesaj = `${nume} cere autentificare: conectează-l din pagina Agenți și cota apare.`;
      else if (ai.every((a) => OPRIT.includes(a.status))) mesaj = "Agentul e oprit: pornește-l ca să se citească cota.";
      else mesaj = "Agentul e pornit, dar încă n-a raportat cota: apare după primul lui răspuns.";
    }
    return { preset, nume, agenti: ai.map((a) => a.handle), ferestre, mesaj };
  });
}
