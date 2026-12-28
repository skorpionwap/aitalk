/** Service worker (instalare ca aplicație pe telefon/laptop) doar când pagina e servită de la distanță, prin HTTPS.
 *  În aplicația Tauri și pe 127.0.0.1 nu se înregistrează: nu are ce căuta acolo. */
export function inregistreazaSw(remote: boolean, nav: Pick<Navigator, "serviceWorker"> | undefined = typeof navigator !== "undefined" ? navigator : undefined): boolean {
  if (!remote || !nav || !("serviceWorker" in nav) || !nav.serviceWorker) return false;
  void nav.serviceWorker.register("/sw.js", { scope: "/" }).catch(() => {});
  return true;
}
