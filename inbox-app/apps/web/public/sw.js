// The app's service worker. It shows notifications, and one page when there is no connection.
// It keeps no mail: nothing but that one page is ever stored on the device.
const OFFLINE = "/offline.html";
const STORE = "offline-1";

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(STORE).then((store) => store.add(new Request(OFFLINE, { cache: "reload" }))).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (event) => {
  event.waitUntil(caches.keys().then((names) => Promise.all(names.filter((name) => name !== STORE).map((name) => caches.delete(name)))).then(() => self.clients.claim()));
});
self.addEventListener("fetch", (event) => {
  if (event.request.mode !== "navigate") return;
  event.respondWith(fetch(event.request).catch(async () => (await caches.match(OFFLINE)) ?? Response.error()));
});

self.addEventListener("push", (event) => {
  let message = {};
  try {
    message = event.data.json();
  } catch {
    // Shown all the same: a browser takes the permission away from an app that stays silent.
  }
  event.waitUntil(self.registration.showNotification(message.title || "Something is waiting for you", {
    body: message.body || "", tag: message.tag, icon: "/icons/app-192.png", badge: "/icons/badge-96.png", data: { path: message.path || "/" },
  }));
});
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  // Only ever an address of this app.
  const asked = new URL(event.notification.data?.path || "/", self.location.origin);
  const url = asked.origin === self.location.origin ? asked.href : self.location.origin;
  event.waitUntil((async () => {
    const open = (await self.clients.matchAll({ type: "window", includeUncontrolled: true }))[0];
    if (!open) return self.clients.openWindow(url);
    await open.focus();
    return open.navigate(url).catch(() => self.clients.openWindow(url));
  })());
});
