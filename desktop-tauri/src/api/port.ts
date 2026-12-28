/** Portul nucleului local — contract FIX (review 181f5092, pct. 22).
 *  Nu există configurare din mediu pe partea desktop: `CANAL_PORT` a fost
 *  scos din Rust pentru că frontendul și CSP-ul (tauri.conf.json) sunt
 *  statice și variabila setată rupea UI-ul în tăcere. Sursa de adevăr:
 *  `CORE_PORT` din src/main.rs + această oglindă + `connect-src` din
 *  tauri.conf.json; schimbarea cere modificarea coordonată a celor trei
 *  (plus implicitul Python/CLI/extensie, în afara desktop-ului). */
export const CORE_PORT = 8766;
const BAZA_LOCALA = `http://127.0.0.1:${CORE_PORT}`;

export interface LocPagina { protocol: string; hostname: string; port: string; origin: string }

/** Unde e nucleul, după locul de unde a fost servită pagina:
 *  - aplicația Tauri (tauri:) și dezvoltarea (vite) → 127.0.0.1:8766;
 *  - pagina servită chiar de portal (http://127.0.0.1:8766 sau https://…ts.net prin `tailscale serve`)
 *    → aceeași origine. `remote` = vine de la distanță (nu de pe acest calculator). */
export function bazaNucleului(loc?: LocPagina): { base: string; remote: boolean } {
  if (!loc) return { base: BAZA_LOCALA, remote: false };
  const local = loc.hostname === "127.0.0.1" || loc.hostname === "localhost" || loc.hostname.endsWith(".localhost");
  if (loc.protocol === "https:" && !local) return { base: loc.origin, remote: true };
  if (loc.protocol === "http:" && local && loc.port === String(CORE_PORT)) {
    return { base: loc.origin, remote: false };
  }
  return { base: BAZA_LOCALA, remote: false };
}

const _baza = bazaNucleului(typeof location !== "undefined" ? location : undefined);
export const CORE_BASE = _baza.base;
/** Interfața rulează într-un browser, de la distanță (prin Tailscale), nu pe acest calculator. */
export const IN_REMOTE = _baza.remote;
