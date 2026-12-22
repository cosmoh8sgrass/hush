/**
 * Keeps Hush working with no connection. A page load asks the network first, so nobody is left on
 * an old version, and gets the kept copy when there is no answer. Built files have their content in
 * their name and never change, so those come straight from the copy.
 */
const VERSION = '__VERSION__';
const FILES = ['__FILES__'];
const CACHE = `hush-${VERSION}`;
/** A line this slow is as good as none. */
const PATIENCE_MS = 3000;

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(FILES.map((file) => new Request(file, { cache: file.startsWith('assets/') ? 'default' : 'no-cache' })))));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      for (const name of await caches.keys()) if (name.startsWith('hush-') && name !== CACHE) await caches.delete(name);
      await self.registration.navigationPreload?.enable();
    })(),
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const { origin, pathname } = new URL(request.url);
  if (request.method !== 'GET' || origin !== location.origin) return;
  event.respondWith(pathname.includes('/assets/') ? kept(request) : fresh(event));
});

async function kept(request) {
  return (await caches.match(request)) ?? keep(request, await fetch(request));
}

async function fresh(event) {
  const { request } = event;
  const copy = await caches.match(request, { ignoreSearch: true });
  const answer = (async () => (await event.preloadResponse) ?? (await fetch(request)))().then((response) => keep(request, response));
  if (!copy) return answer;
  const late = new Promise((resolve) => setTimeout(resolve, PATIENCE_MS, copy));
  return Promise.race([answer.catch(() => copy), late]);
}

async function keep(request, response) {
  if (response.ok) {
    const cache = await caches.open(CACHE);
    await cache.put(request, response.clone());
  }
  return response;
}
