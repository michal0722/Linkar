// The address of this page used to belong to a single app. Its old service worker is replaced by this one,
// which fetches the new page past the browser cache, removes itself and reloads the open windows.
const here = self.registration.scope;
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil((async () => {
  await self.clients.claim();
  await fetch(here, { cache: 'reload' }).catch(() => {});
  const windows = await self.clients.matchAll({ type: 'window' });
  await self.registration.unregister();
  for (const w of windows) if (w.url.split('#')[0] === here) w.navigate(here).catch(() => {});
})()));
