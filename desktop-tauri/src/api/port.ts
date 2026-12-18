/** Portul nucleului local — contract FIX (review 181f5092, pct. 22).
 *  Nu există configurare din mediu pe partea desktop: `CANAL_PORT` a fost
 *  scos din Rust pentru că frontendul și CSP-ul (tauri.conf.json) sunt
 *  statice și variabila setată rupea UI-ul în tăcere. Sursa de adevăr:
 *  `CORE_PORT` din src/main.rs + această oglindă + `connect-src` din
 *  tauri.conf.json; schimbarea cere modificarea coordonată a celor trei
 *  (plus implicitul Python/CLI/extensie, în afara desktop-ului). */
export const CORE_PORT = 8766;
export const CORE_BASE = `http://127.0.0.1:${CORE_PORT}`;
