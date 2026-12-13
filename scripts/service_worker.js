/* The Pages build prepends the cache name and the public asset allowlist. */
const scope = new URL(self.registration.scope);
const shell = new URL("index.html", scope);
const publicAssets = new Set(files.map((file) => new URL(file, scope).href));

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(cacheName).then((cache) =>
    cache.addAll([...publicAssets].map((url) => new Request(url, { cache: "reload" })))));
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) {
      if (key.startsWith(cachePrefix) && key !== cacheName) await caches.delete(key);
    }
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  const isEntry = request.mode === "navigate" && url.origin === scope.origin &&
    (url.pathname === scope.pathname || url.pathname === shell.pathname);
  const cachedUrl = isEntry ? shell.href : request.url;
  if (!publicAssets.has(cachedUrl)) return;
  event.respondWith(fetch(request).catch(async () => {
    const cached = await (await caches.open(cacheName)).match(cachedUrl);
    return cached ?? Response.error();
  }));
});

self.addEventListener("push", event => {
  event.waitUntil(self.registration.showNotification("Travel Journal", {
    body: "Open the app to see your updates.",
    icon: new URL("icons/travel-192.png", scope).href,
  }));
});

self.addEventListener("notificationclick", event => {
  event.notification.close();
  event.waitUntil((async () => {
    const target = new URL("./#updates", scope);
    const windows = await self.clients.matchAll({ type: "window" });
    const existing = windows.find(client => {
      const url = new URL(client.url);
      return url.origin === scope.origin && (url.pathname === scope.pathname || url.pathname === shell.pathname);
    });
    if (existing) {
      await existing.navigate(target.href);
      return existing.focus();
    }
    return self.clients.openWindow(target.href);
  })());
});
