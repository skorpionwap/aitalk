import { invoke, isTauri } from "@tauri-apps/api/core";

/** Notificări de sistem: în aplicația Tauri prin comanda nativă, în browser prin API-ul `Notification`
 *  (doar cu permisiune dată de owner, și doar cât pagina e ascunsă — altfel se vede deja în pagină). */
export function notificariDisponibile(): boolean {
  if (isTauri()) return true;
  return typeof Notification !== "undefined" && Notification.permission === "granted";
}

export function notifica(title: string, body: string): void {
  if (isTauri()) { invoke("notify", { title, body }).catch(() => {}); return; }
  if (typeof Notification === "undefined" || Notification.permission !== "granted") return;
  if (document.visibilityState !== "hidden") return;
  try { new Notification(title, { body, tag: title + body }); } catch { /* browser fără suport */ }
}

/** Cerere explicită (gest al owner-ului). Întoarce «granted» | «denied» | «default» | «indisponibil». */
export async function cereNotificari(): Promise<string> {
  if (typeof Notification === "undefined") return "indisponibil";
  try { return await Notification.requestPermission(); } catch { return "indisponibil"; }
}
