// Opens the site without a signal: pages, pictures and the last wall seen come from the cache.
// The network always wins when there is one. Videos and full photos are never cached here.
const CACHE = "selafaz-8";

// Saved on the first visit, so a guest who loses signal can still reopen the page to an unsent wish.
const SHELL = [
  "/",
  "/app.css",
  ...["api", "app", "camera", "config", "draft", "html", "scatter"].map((name) => `/js/${name}.js`),
  "/theme/theme.css",
  "/theme/theme.js",
  ...["cosmos", "daisy", "fern", "hibiscus", "leaf", "marigold", "peony", "sprig"].map((name) => `/theme/flowers/${name}.svg`),
  "/theme/fonts/kalnia-latin-wght-normal.woff2",
  "/theme/fonts/hanken-grotesk-latin-wght-normal.woff2",
];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((names) => Promise.all(names.filter((name) => name !== CACHE).map((name) => caches.delete(name))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== location.origin || url.pathname.endsWith("/media")) return;
  event.respondWith(fromNetwork(request));
});

async function fromNetwork(request) {
  const cache = await caches.open(CACHE);
  try {
    const response = await fetch(request);
    if (response.ok) cache.put(request, response.clone()).catch(() => {});
    return response;
  } catch (error) {
    const saved = await cache.match(request.mode === "navigate" ? "/" : request);
    if (saved) return saved;
    throw error;
  }
}
