// Keeps the app working without signal, which is when travellers need it.
// The app's own code is fetched fresh when online; map data is kept once loaded.
const CACHE = "gone-abroad-2";

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil((async () => {
  for (const key of await caches.keys()) if (key.startsWith("gone-abroad-") && key !== CACHE) await caches.delete(key);
  await self.clients.claim();
  // Everything but states and cities, which are kept as each area is opened.
  const c = await caches.open(CACHE);
  await Promise.allSettled(["./", "css/styles.css", "vendor/geo.js", "data/places.json", "data/gems.json", "data/world.json", "data/world-small.json", "data/world-detail.json",
    "fonts/gabarito-latin-wght-normal.woff2", ...["app", "art", "config", "globe", "places", "store-cloud", "store-demo", "ui"].map((n) => `js/${n}.js`)].map((u) => c.add(u)));
})()));

self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== location.origin) return;
  const keep = /\/(data|fonts)\//.test(url.pathname);
  e.respondWith((async () => {
    const cache = await caches.open(CACHE), old = await cache.match(e.request, { ignoreSearch: true });
    if (keep && old) return old;
    try {
      const fresh = await fetch(e.request);
      if (fresh.ok) await cache.put(e.request, fresh.clone());
      return fresh;
    } catch (err) {
      if (old) return old;
      throw err;
    }
  })());
});
