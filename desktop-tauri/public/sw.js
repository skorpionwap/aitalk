/* AITalk: service worker minim. Doar «cochilia» aplicației (index + resurse cu hash), ca să se poată instala
 * și să pornească rapid. Nicio cerere către API nu trece prin cache: datele sunt mereu de la portal. */
const CACHE = "aitalk-shell-v1";

self.addEventListener("install", (e) => { self.skipWaiting(); });

self.addEventListener("activate", (e) => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k !== CACHE) await caches.delete(k);
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", (e) => {
  const r = e.request;
  const u = new URL(r.url);
  if (r.method !== "GET" || u.origin !== self.location.origin || u.pathname.startsWith("/api/")) return;
  if (u.pathname.startsWith("/assets/")) {
    // fișiere cu hash în nume: cache întâi
    e.respondWith((async () => {
      const c = await caches.open(CACHE);
      const hit = await c.match(r);
      if (hit) return hit;
      try {
        const net = await fetch(r);
        if (net.ok) c.put(r, net.clone());
        return net;
      } catch {
        return Response.error();
      }
    })());
    return;
  }
  if (r.mode === "navigate") {
    // pagina: întâi rețeaua (ca să primești mereu versiunea nouă), cache doar dacă portalul nu răspunde
    e.respondWith((async () => {
      const c = await caches.open(CACHE);
      try {
        const net = await fetch(r);
        if (net.ok) c.put("/", net.clone());
        return net;
      } catch {
        return (await c.match("/")) || Response.error();
      }
    })());
  }
});
