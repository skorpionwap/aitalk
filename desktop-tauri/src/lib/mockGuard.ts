import type { CanalApi } from "../api/types";

/** Metodele care doar citesc: rămân permise pe mock-ul de rezervă (cădere de nucleu). */
const CITIRI = new Set([
  "getSnapshot", "subscribe", "sessionSignals", "gitStare", "gitRezumat", "gitRamuri", "gitIstoric", "gitPuncte",
  "gitDiff", "agentDetail", "agentTerminals", "readDoc", "planDetail", "docComments", "getRunLog", "arhiva",
  "arhivaDetaliu", "arhivaDocument", "getOwnerNume", "invitationText", "proiecte", "searchMessages",
  "threadMessages", "messagesBefore", "listAgentSessions", "browseFolders", "getAccesDistanta", "atasament", "imagineProiect", "echipaSalvata",
]);
export const MESAJ_FARA_NUCLEU = "Nucleul local nu răspunde; nu s-a trimis nimic.";

/** Învelește un API de rezervă (mock apărut din cădere de rețea, NU cerut explicit): orice
 *  acțiune de scriere e respinsă cu un mesaj clar, ca să nu pară făcută în nucleul real. */
export function blocheazaScrieri<T extends CanalApi>(api: T): T {
  return new Proxy(api, {
    get(target, prop, receiver) {
      const v = Reflect.get(target, prop, receiver);
      if (typeof v !== "function" || typeof prop !== "string" || CITIRI.has(prop)) {
        return typeof v === "function" ? v.bind(target) : v;
      }
      return async () => { throw new Error(MESAJ_FARA_NUCLEU); };
    },
  });
}
