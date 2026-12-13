// The app no longer uses a service worker. Browsers that installed the old one
// (Jellyfin-era caching) fetch this file on their next visit: it deletes every cache,
// unregisters itself and reloads open pages so they come straight from the server.
self.addEventListener("install", () => self.skipWaiting());

self.addEventListener("activate", event => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(keys.map(key => caches.delete(key)));
      await self.registration.unregister();
      const pages = await self.clients.matchAll({ type: "window" });
      for (const page of pages) page.navigate(page.url);
    })()
  );
});
