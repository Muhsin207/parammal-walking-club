const CACHE_NAME = "parammal-walking-club-shell-v3";
const APP_BASE = new URL("./", self.registration?.scope || self.location.href);
const APP_SHELL = [
  APP_BASE.href,
  new URL("./static/manifest.webmanifest", APP_BASE).href,
  new URL("./static/pwa-icon-192.png", APP_BASE).href,
  new URL("./static/pwa-icon-512.png", APP_BASE).href,
  new URL("./static/pwa-icon-180.png", APP_BASE).href
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => cache.addAll(APP_SHELL))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys.filter((key) => key.startsWith("parammal-walking-club-shell-") && key !== CACHE_NAME)
          .map((key) => caches.delete(key))
      ))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET" || request.mode !== "navigate") return;

  event.respondWith(
    fetch(request).then((response) => {
      if (response.ok) {
        const copy = response.clone();
        event.waitUntil(        caches.open(CACHE_NAME).then((cache) => cache.put(APP_BASE.href, copy)));
      }
      return response;
    }).catch(async () => {
      const cachedPage = await caches.match(APP_BASE.href);
      if (cachedPage) return cachedPage;
      throw new Error("The app shell is not available offline.");
    })
  );
});

self.addEventListener("push", (event) => {
  let payload = {};
  if (event.data) {
    try {
      payload = event.data.json();
    } catch {
      payload = { body: event.data.text() };
    }
  }

  const title = String(payload.title || "Parammal Walking Club");
  const options = {
    body: String(payload.body || "നമ്മുടെ നടത്തം രാത്രി 9:15-ന് തുടങ്ങും. തയ്യാറാകൂ!"),
    icon: new URL("./static/posters/parammal-walking-club-logo.jpg", APP_BASE).href,
    badge: new URL("./static/pwa-icon-192.png", APP_BASE).href,
    tag: "pwc-daily-walk-reminder",
    data: { url: APP_BASE.href }
  };
  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil((async () => {
    const clients = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    for (const client of clients) {
      if (new URL(client.url).origin !== self.location.origin) continue;
      await client.focus();
      return;
    }
    await self.clients.openWindow(APP_BASE.href);
  })());
});