/* Pages stamps SHELL_REVISION with a digest of deployed assets. */
const SHELL_REVISION = "1.0.0-dev";
const scope = self.registration.scope;
const cachePrefix = "quiet-desk-shell:" + scope + ":";
const cacheName = cachePrefix + SHELL_REVISION;
const shellFiles = [
  "index.html", "styles.css", "favicon.svg", "manifest.webmanifest",
  "audio-mixer.js", "timer.js", "store.js", "app.js",
];
const urlFor = (path) => new URL(path, scope).href;
const shellUrls = new Set(shellFiles.map(urlFor));

self.addEventListener("install", (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(cacheName);
    await Promise.all(shellFiles.map(async (path) => {
      const response = await fetch(new Request(urlFor(path), { cache: "reload" }));
      if (!response.ok) throw new Error("Failed to cache " + path);
      await cache.put(urlFor(path), response);
    }));
  })());
});

self.addEventListener("message", (event) => {
  if (event.data && event.data.type === "SKIP_WAITING") {
    self.skipWaiting();
  }
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((key) => key.startsWith(cachePrefix) && key !== cacheName).map((key) => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (request.mode === "navigate" && url.href.startsWith(scope)) {
    event.respondWith(caches.match(urlFor("index.html")).then((hit) => hit || fetch(request)));
    return;
  }
  if (shellUrls.has(url.href)) {
    event.respondWith(caches.match(url.href).then((hit) => hit || fetch(request)));
  }
});
