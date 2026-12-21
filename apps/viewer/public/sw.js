const CACHE_NAME = "kaji-models-v1";

self.addEventListener("install", (event) => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key.startsWith("kaji-models-") && key !== CACHE_NAME)
            .map((key) => caches.delete(key)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  const scopePath = new URL(self.registration.scope).pathname;
  if (!url.pathname.startsWith(scopePath)) return;

  const relPath = url.pathname.slice(scopePath.length);

  // Never cache full 4K raw downloads in Cache Storage to avoid bloating browser quota.
  if (relPath.startsWith("files/")) return;

  // Cache-first for immutable hashed bundles, WebP+Meshopt previews, and static icons.
  if (
    relPath.startsWith("assets/") ||
    relPath.startsWith("preview/") ||
    relPath.endsWith(".png") ||
    relPath.endsWith(".svg")
  ) {
    event.respondWith(
      caches.open(CACHE_NAME).then(async (cache) => {
        const cached = await cache.match(request);
        if (cached && request.cache !== "reload") return cached;
        const response = await fetch(request);
        if (response.ok) {
          void cache.put(request, response.clone());
        }
        return response;
      }),
    );
    return;
  }

  // Network-first for HTML, catalog.json, and webmanifest with offline cache fallback.
  if (
    request.mode === "navigate" ||
    relPath === "" ||
    relPath === "index.html" ||
    relPath === "catalog.json" ||
    relPath === "site.webmanifest"
  ) {
    event.respondWith(
      caches.open(CACHE_NAME).then(async (cache) => {
        try {
          const response = await fetch(request, { cache: "no-cache" });
          if (response.ok) {
            void cache.put(request, response.clone());
          }
          return response;
        } catch {
          const cached = await cache.match(request);
          if (cached) return cached;
          throw new Error("Offline and no cached response available");
        }
      }),
    );
  }
});
