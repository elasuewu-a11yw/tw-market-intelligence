const CACHE_NAME = "twmi-pwa-v3.4";
const CORE_SHELL = ["/"];

self.addEventListener("install", (event) => {
  self.skipWaiting();
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(CORE_SHELL))
      .catch(() => null)
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener("message", (event) => {
  const msgType = event.data && event.data.type;
  if (msgType === "SKIP_WAITING") {
    self.skipWaiting();
  } else if (msgType === "PURGE_RUNTIME_CACHE") {
    event.waitUntil(
      caches
        .keys()
        .then((keys) => Promise.all(keys.map((k) => caches.delete(k))))
        .then(() => caches.open(CACHE_NAME))
        .catch(() => null)
    );
  }
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  const isSnapshotApi =
    url.pathname.startsWith("/api/edge-snapshot") ||
    url.pathname.startsWith("/api/v1/market/overview") ||
    url.pathname.startsWith("/api/v1/market/chart/") ||
    url.pathname.startsWith("/api/v1/predictions/featured-replays");

  // 1. JSON Snapshot APIs: Network-first; offline fallback marks `X-TWMI-Sw-Cached: 1` and NEVER returns HTML `/`!
  if (isSnapshotApi) {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res && res.status === 200) {
            const copy = res.clone();
            caches
              .open(CACHE_NAME)
              .then((cache) => cache.put(req, copy))
              .catch(() => null);
          }
          return res;
        })
        .catch(async () => {
          const cached = await caches.match(req);
          if (!cached) {
            return new Response(
              JSON.stringify({
                code: "OFFLINE_NO_CACHE",
                message: "目前處於離線狀態且無本地快取資料。",
              }),
              {
                status: 503,
                headers: { "Content-Type": "application/json; charset=utf-8" },
              }
            );
          }
          const headers = new Headers(cached.headers);
          headers.set("X-TWMI-Sw-Cached", "1");
          headers.set("Cache-Control", "no-store");
          const body = await cached.arrayBuffer();
          return new Response(body, {
            status: cached.status,
            statusText: cached.statusText,
            headers,
          });
        })
    );
    return;
  }

  // 2. HTML Navigation Requests: Network-first with App Shell fallback
  if (req.mode === "navigate") {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res && res.status === 200) {
            const copy = res.clone();
            caches
              .open(CACHE_NAME)
              .then((cache) => cache.put(req, copy))
              .catch(() => null);
          }
          return res;
        })
        .catch(() => caches.match(req).then((cached) => cached || caches.match("/")))
    );
  }
});
