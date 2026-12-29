// Keeps the app's own files, so it opens without internet, and shows alerts sent by Tehila.
const CACHE = "tehila-owner-6";
const FILES = ["./", "app.js", "manage.js", "app.css", "schibsted.woff2", "manifest.webmanifest", "icon-192.png"];
self.addEventListener("install", (e) => e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)).then(() => self.skipWaiting())));
self.addEventListener("activate", (e) => e.waitUntil(caches.keys()
  .then((names) => Promise.all(names.filter((n) => /^tehila-owner-\d+$/.test(n) && n !== CACHE).map((n) => caches.delete(n))))
  .then(() => self.clients.claim())));
self.addEventListener("fetch", (e) => {
  if (e.request.method !== "GET" || new URL(e.request.url).origin !== location.origin) return;
  const keep = (r) => { if (r.ok) { const copy = r.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); } return r; };
  const saved = () => caches.open(CACHE).then((c) => c.match(e.request, { ignoreSearch: true }));
  if (/zxing/.test(e.request.url)) { e.respondWith(saved().then((hit) => hit || fetch(e.request).then(keep))); return; } // large, never changes
  e.respondWith(fetch(e.request).then(keep).catch(() => saved().then((hit) => hit || caches.open(CACHE).then((c) => c.match("./")))));
});
self.addEventListener("push", (e) => {
  let alert = {};
  try { alert = e.data.json(); } catch { /* show the plain message below */ }
  self.clients.matchAll({ type: "window" }).then((open) => open.forEach((c) => c.postMessage("news")));
  e.waitUntil(self.registration.showNotification(alert.title || "Tehila", {
    body: alert.text || "Open Tehila Owner to see what is new.", icon: "icon-192.png", badge: "icon-192.png", tag: alert.topic || "tehila", renotify: true,
  }));
});
self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: "window" }).then((open) => open.length ? open[0].focus() : self.clients.openWindow("./")));
});
