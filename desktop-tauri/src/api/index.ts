import type { CanalApi } from "./types";
import { HttpApi } from "./http";
import { MockApi } from "./mock";

export * from "./types";

/**
 * Alegerea adaptorului:
 * - `?mock=1`, VITE_MOCK=1 sau sessionStorage canal-mock → date mock.
 *   CANAL_MOCK=1 la pornirea nativă ajunge prin comanda IPC startup_flags
 *   (App o citește la boot, fără eval din Rust).
 *   Mock-ul NU se persistă în localStorage: o pornire normală ulterioară
 *   nu are voie să rămână pe date false.
 * - altfel → nucleul real; dacă nu răspunde, App cade pe mock cu banner vizibil
 *   (niciodată date mock prezentate ca reale).
 */
export function createApi(): { api: CanalApi; forcedMock: boolean } {
  const params = new URLSearchParams(location.search);
  localStorage.removeItem("canal-mock"); // moștenire veche: nu mai persistăm mock-ul
  const forcedMock = params.get("mock") === "1" || import.meta.env.VITE_MOCK === "1"
    || sessionStorage.getItem("canal-mock") === "1";
  return { api: forcedMock ? new MockApi() : new HttpApi(), forcedMock };
}

export { MockApi, HttpApi };
