import type { CanalApi } from "./types";
import { HttpApi } from "./http";
import { MockApi } from "./mock";

export * from "./types";

/**
 * Alegerea adaptorului:
 * - `?mock=1` sau VITE_MOCK=1 → date mock (dezvoltare, teste, capturi)
 * - altfel → nucleul real; dacă nu răspunde, App cade pe mock cu banner vizibil
 *   (niciodată date mock prezentate ca reale).
 */
export function createApi(): { api: CanalApi; forcedMock: boolean } {
  const params = new URLSearchParams(location.search);
  const forcedMock = params.get("mock") === "1" || import.meta.env.VITE_MOCK === "1"
    || localStorage.getItem("canal-mock") === "1"; // CANAL_MOCK=1 la pornirea nativă (dev/capturi)
  return { api: forcedMock ? new MockApi() : new HttpApi(), forcedMock };
}

export { MockApi, HttpApi };
