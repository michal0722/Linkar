// Uloží aplikaci do telefonu, aby se otevřela i bez signálu. Jízdní řády si ukládá app.js.
const NAME = 'linkar-app', FILES = ['./', 'index.html', 'app.js', 'engine.js', 'font.woff2', 'font-ext.woff2', 'manifest.webmanifest', 'icon-192.png', 'icon-512.png'];
self.addEventListener('install', e => e.waitUntil(caches.open(NAME).then(c => c.addAll(FILES)).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin || /\/(data|version)\.json$/.test(u.pathname)) return;
  e.respondWith(caches.open(NAME).then(async c => {
    const old = await c.match(e.request, { ignoreSearch: true });
    const fresh = fetch(e.request).then(r => { if (r.ok) c.put(e.request, r.clone()); return r; });
    if (old) { e.waitUntil(fresh.catch(() => {})); return old; }
    return fresh;
  }));
});
