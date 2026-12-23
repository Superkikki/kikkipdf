/* global self, caches, URL, Request, fetch, BUILD_ID, FILES */
// BUILD_ID and FILES are generated from the production bundle.
const scope = self.registration.scope;
const prefix = "kikki-pdf:" + scope + ":";
const version = prefix + BUILD_ID;
const urls = new Set(FILES.map(file => new URL(file, scope).href));
const index = new URL("index.html", scope).href;

self.addEventListener("install", event => {
  // Keep the current version available until the entire update is cached.
  event.waitUntil((async () => {
    const cache = await caches.open(version);
    try {
      for (let i = 0; i < FILES.length; i += 16) {
        await cache.addAll(FILES.slice(i, i + 16).map(file =>
          new Request(new URL(file, scope), { cache: "reload" })));
      }
    } catch (error) {
      await caches.delete(version);
      throw error;
    }
  })());
});

self.addEventListener("activate", event => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) {
      if (key.startsWith(prefix) && key !== version) await caches.delete(key);
    }
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", event => {
  if (event.request.method !== "GET" || event.request.headers.has("Range")) return;
  const url = new URL(event.request.url);
  url.search = "";
  const key = url.href === scope ? index : url.href;
  // Never cache user documents, arbitrary requests, or other apps on the origin.
  if (!urls.has(key)) return;
  event.respondWith((async () => {
    const cache = await caches.open(version);
    return await cache.match(key) ?? fetch(event.request);
  })());
});
