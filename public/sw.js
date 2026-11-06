/* At Home Movie Explorer service worker. Bump CACHE_VERSION when cache rules change. */
const CACHE_PREFIX = 'ahme-';
const CACHE_VERSION = 'v1';
const SHELL_CACHE = `${CACHE_PREFIX}shell-${CACHE_VERSION}`;
const IMMUTABLE_CACHE = `${CACHE_PREFIX}immutable-${CACHE_VERSION}`;
const MANIFEST_CACHE = `${CACHE_PREFIX}manifest-${CACHE_VERSION}`;
const MAX_SHELL_ENTRIES = 40;
const MAX_IMMUTABLE_ENTRIES = 160;
const NAVIGATION_TIMEOUT_MS = 3000;

function isSameOrigin(request) {
  return new URL(request.url).origin === self.location.origin;
}

function isHashedAsset(url) {
  return url.pathname.startsWith('/assets/')
    || (/^\/data\/.+\.(?:bin|txt)$/.test(url.pathname)
      && /\.[a-f0-9]{64}\.(?:bin|txt)$/.test(url.pathname));
}

async function trimCache(cache, maxEntries) {
  const keys = await cache.keys();
  const excess = keys.length - maxEntries;
  for (let index = 0; index < excess; index += 1) {
    await cache.delete(keys[index]);
  }
}

async function cacheSuccessfulResponse(cacheName, request, response, maxEntries) {
  if (!response || !response.ok) return response;
  const cache = await caches.open(cacheName);
  await cache.put(request, response.clone());
  await trimCache(cache, maxEntries);
  return response;
}

async function fetchWithTimeout(request, timeoutMs) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(new Error('Navigation network timeout.')), timeoutMs);
  try {
    return await fetch(request, { signal: controller.signal });
  } finally {
    clearTimeout(timeout);
  }
}

async function networkFirstNavigation(request) {
  const cache = await caches.open(SHELL_CACHE);
  try {
    const response = await fetchWithTimeout(request, NAVIGATION_TIMEOUT_MS);
    if (!response.ok && response.status >= 500) {
      throw new Error(`Navigation server error (${response.status}).`);
    }
    if (response.ok) {
      await cache.put(new URL('/index.html', self.location.origin).href, response.clone());
      await cacheSuccessfulResponse(SHELL_CACHE, request, response.clone(), MAX_SHELL_ENTRIES);
    }
    return response;
  } catch {
    const cached = await cache.match(request)
      ?? await cache.match(new URL('/index.html', self.location.origin).href);
    if (cached) return cached;
    return new Response('Você está offline e a página ainda não está disponível no cache.', {
      status: 503,
      headers: { 'Content-Type': 'text/plain; charset=utf-8' },
    });
  }
}

async function refreshManifest(request) {
  const cache = await caches.open(MANIFEST_CACHE);
  const previousResponse = await cache.match(request);
  const response = await fetch(request, { cache: 'no-cache' });
  if (!response.ok) return response;

  let nextManifest;
  try {
    nextManifest = await response.clone().json();
  } catch {
    return response;
  }
  if (typeof nextManifest?.version !== 'string') return response;

  let previousVersion = null;
  if (previousResponse) {
    try {
      previousVersion = (await previousResponse.clone().json()).version ?? null;
    } catch {
      previousVersion = null;
    }
  }

  await cache.put(request, response.clone());
  await trimCache(cache, 2); // movie and series manifests

  if (previousVersion && previousVersion !== nextManifest.version) {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const client of windows) {
      client.postMessage({ type: 'CATALOG_UPDATE_AVAILABLE', version: nextManifest.version });
    }
  }
  return response;
}


async function precacheShell() {
  const cache = await caches.open(SHELL_CACHE);
  const indexUrl = new URL('/index.html', self.location.origin).href;
  const response = await fetch(indexUrl, { cache: 'no-cache' });
  if (!response.ok) throw new Error(`Unable to precache index.html (${response.status}).`);
  const html = await response.clone().text();
  await cache.put(indexUrl, response.clone());
  await cache.put(new URL('/', self.location.origin).href, response.clone());

  const refs = new Set();
  for (const match of html.matchAll(/(?:src|href)=["']([^"']+)["']/g)) {
    const value = match[1];
    if (!value.startsWith('/') || value.startsWith('//')) continue;
    const url = new URL(value, self.location.origin);
    if (url.origin === self.location.origin && (url.pathname.startsWith('/assets/'))) {
      refs.add(url.href);
    }
  }
  const immutable = await caches.open(IMMUTABLE_CACHE);
  await Promise.all([...refs].map(async (url) => {
    try {
      const asset = await fetch(url);
      if (asset.ok) await immutable.put(url, asset);
    } catch {
      // A later same-origin request will populate the bounded cache.
    }
  }));
  await trimCache(cache, MAX_SHELL_ENTRIES);
  await trimCache(immutable, MAX_IMMUTABLE_ENTRIES);
}

self.addEventListener('install', (event) => {
  event.waitUntil(precacheShell());
  // Deliberately do not call skipWaiting() here. The page asks only after consent.
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const current = new Set([SHELL_CACHE, IMMUTABLE_CACHE, MANIFEST_CACHE]);
    const names = await caches.keys();
    await Promise.all(names
      .filter((name) => name.startsWith(CACHE_PREFIX) && !current.has(name))
      .map((name) => caches.delete(name)));
    await self.clients.claim();
  })());
});

self.addEventListener('message', (event) => {
  if (event.data?.type === 'SKIP_WAITING') {
    // This message is sent only after the user presses the update button.
    event.waitUntil(self.skipWaiting());
  }
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET' || !isSameOrigin(request)) return;

  const url = new URL(request.url);
  if (request.mode === 'navigate') {
    event.respondWith(networkFirstNavigation(request));
    return;
  }
  if (url.pathname === '/data/manifest.json' || url.pathname === '/data/series/manifest.json') {
    const refresh = refreshManifest(request).catch(() => null);
    event.waitUntil(refresh.then(() => undefined));
    event.respondWith((async () => {
      const cache = await caches.open(MANIFEST_CACHE);
      const cached = await cache.match(request);
      if (cached) return cached;
      const fresh = await refresh;
      return fresh ?? new Response('Manifesto indisponível.', {
        status: 503,
        headers: { 'Content-Type': 'text/plain; charset=utf-8' },
      });
    })());
    return;
  }
  if (isHashedAsset(url)) {
    event.respondWith((async () => {
      const cache = await caches.open(IMMUTABLE_CACHE);
      const cached = await cache.match(request);
      if (cached) return cached;
      const response = await fetch(request);
      return cacheSuccessfulResponse(IMMUTABLE_CACHE, request, response, MAX_IMMUTABLE_ENTRIES);
    })());
  }
});
