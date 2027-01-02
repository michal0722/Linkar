// Lets the opening page work offline. It also replaces the service worker of the older version that lived at this address.
const NAME = 'timetables-home-{{build}}', here = self.registration.scope;
self.addEventListener('install', e => e.waitUntil(caches.open(NAME).then(c => c.add(new Request(here, { cache: 'reload' }))).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil((async () => {
  let old = false;
  for (const n of await caches.keys()) {
    if (n.startsWith('timetables-home-') && n !== NAME) await caches.delete(n);
    if (/^linkar-app-\d{1,3}$/.test(n)) { old = true; await caches.delete(n); }
  }
  if (old) for (const w of await self.clients.matchAll({ type: 'window' })) if (w.url.split('#')[0] === here) w.navigate(here).catch(() => {});
})()));
self.addEventListener('fetch', e => {
  if (e.request.mode === 'navigate' && e.request.url.split(/[?#]/)[0] === here) e.respondWith(caches.open(NAME).then(c => c.match(here)).then(r => r || fetch(e.request)));
});
