import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const SOURCE = await readFile(path.join(ROOT, 'public/sw.js'), 'utf8');

function request(url, { method = 'GET', mode = 'cors' } = {}) {
  return { url: new URL(url, 'https://ahme.test').href, method, mode };
}

function createHarness({ fetchImpl = async () => new Response('network'), initialCaches = {}, setTimeoutImpl = setTimeout } = {}) {
  const listeners = new Map();
  const cacheMap = new Map();
  const messages = [];
  let skipWaitingCalls = 0;

  class MemoryCache {
    constructor(entries = []) {
      this.entries = new Map(entries);
    }

    key(input) {
      return typeof input === 'string' ? input : input.url;
    }

    async match(input) {
      const value = this.entries.get(this.key(input));
      return value?.clone() ?? undefined;
    }

    async put(input, response) {
      this.entries.set(this.key(input), response.clone());
    }

    async keys() {
      return [...this.entries.keys()].map((url) => ({ url }));
    }

    async delete(input) {
      return this.entries.delete(this.key(input));
    }
  }

  for (const [name, entries] of Object.entries(initialCaches)) cacheMap.set(name, new MemoryCache(entries));

  const caches = {
    async open(name) {
      if (!cacheMap.has(name)) cacheMap.set(name, new MemoryCache());
      return cacheMap.get(name);
    },
    async keys() { return [...cacheMap.keys()]; },
    async delete(name) { return cacheMap.delete(name); },
  };
  const self = {
    location: { origin: 'https://ahme.test' },
    clients: {
      async matchAll() { return [{ postMessage(message) { messages.push(message); } }]; },
      async claim() {},
    },
    addEventListener(type, listener) {
      const group = listeners.get(type) ?? [];
      group.push(listener);
      listeners.set(type, group);
    },
    async skipWaiting() { skipWaitingCalls += 1; },
  };

  vm.runInNewContext(SOURCE, {
    self,
    caches,
    fetch: fetchImpl,
    AbortController,
    URL,
    Response,
    setTimeout: setTimeoutImpl,
    clearTimeout,
  }, { filename: 'public/sw.js' });

  function dispatch(type, properties = {}) {
    const waits = [];
    let responsePromise = null;
    const event = {
      ...properties,
      waitUntil(promise) { waits.push(Promise.resolve(promise)); },
      respondWith(promise) { responsePromise = Promise.resolve(promise); },
    };
    for (const listener of listeners.get(type) ?? []) listener(event);
    return { responsePromise, waitUntil: () => Promise.all(waits), event };
  }

  return {
    dispatch,
    caches,
    messages,
    get skipWaitingCalls() { return skipWaitingCalls; },
    get listeners() { return listeners; },
  };
}

test('service worker leaves requests to other origins completely unintercepted', async () => {
  let fetchCalls = 0;
  const harness = createHarness({ fetchImpl: async () => { fetchCalls += 1; return new Response('network'); } });
  const event = harness.dispatch('fetch', { request: { ...request('https://image.tmdb.org/t/p/w342/poster.jpg') } });
  assert.equal(event.responsePromise, null);
  assert.equal(fetchCalls, 0);
});

test('hashed same-origin assets are served cache-first', async () => {
  let fetchCalls = 0;
  const url = 'https://ahme.test/assets/app-0123456789abcdef.js';
  const harness = createHarness({
    fetchImpl: async () => { fetchCalls += 1; return new Response('network'); },
    initialCaches: { 'ahme-immutable-v1': [[url, new Response('cached')]] },
  });
  const event = harness.dispatch('fetch', { request: request(url) });
  assert.equal(await (await event.responsePromise).text(), 'cached');
  assert.equal(fetchCalls, 0);
});

test('manifest uses stale-while-revalidate and notifies open pages on version change', async () => {
  const url = 'https://ahme.test/data/manifest.json';
  const harness = createHarness({
    fetchImpl: async () => new Response(JSON.stringify({ version: 'version-2' }), {
      headers: { 'Content-Type': 'application/json' },
    }),
    initialCaches: { 'ahme-manifest-v1': [[url, new Response(JSON.stringify({ version: 'version-1' }))]] },
  });
  const event = harness.dispatch('fetch', { request: request(url) });
  const stale = await event.responsePromise;
  assert.equal(JSON.parse(await stale.text()).version, 'version-1');
  await event.waitUntil();
  assert.equal(harness.messages.length, 1);
  assert.deepEqual(JSON.parse(JSON.stringify(harness.messages[0])), {
    type: 'CATALOG_UPDATE_AVAILABLE', version: 'version-2',
  });
  const cache = await harness.caches.open('ahme-manifest-v1');
  assert.equal(JSON.parse(await (await cache.match(url)).text()).version, 'version-2');
});

test('the series manifest is cached next to the movie manifest and both survive trimming', async () => {
  const movies = 'https://ahme.test/data/manifest.json';
  const series = 'https://ahme.test/data/series/manifest.json';
  const harness = createHarness({
    fetchImpl: async (req) => new Response(JSON.stringify({ version: String(req.url ?? req).includes('series') ? 'series-1' : 'movies-1' })),
  });
  for (const url of [movies, series]) {
    const event = harness.dispatch('fetch', { request: request(url) });
    await event.responsePromise;
    await event.waitUntil();
  }
  const cache = await harness.caches.open('ahme-manifest-v1');
  assert.equal(JSON.parse(await (await cache.match(movies)).text()).version, 'movies-1');
  assert.equal(JSON.parse(await (await cache.match(series)).text()).version, 'series-1');
});

test('navigation falls back to the cached index when the network fails', async () => {
  const url = 'https://ahme.test/';
  const harness = createHarness({
    fetchImpl: async () => { throw new Error('offline'); },
    initialCaches: { 'ahme-shell-v1': [[url, new Response('<h1>cached app</h1>')]] },
  });
  const event = harness.dispatch('fetch', { request: request(url, { mode: 'navigate' }) });
  assert.match(await (await event.responsePromise).text(), /cached app/);
});

test('install does not skip waiting; only explicit SKIP_WAITING message does', async () => {
  const harness = createHarness({ fetchImpl: async () => new Response('<!doctype html><title>AHME</title>') });
  const install = harness.dispatch('install');
  await install.waitUntil();
  assert.equal(harness.skipWaitingCalls, 0);
  const message = harness.dispatch('message', { data: { type: 'SKIP_WAITING' } });
  await message.waitUntil();
  assert.equal(harness.skipWaitingCalls, 1);
});

test('immutable cache is bounded to the configured 160 entries', async () => {
  const harness = createHarness({ fetchImpl: async (url) => new Response(String(url)) });
  for (let index = 0; index < 165; index += 1) {
    const event = harness.dispatch('fetch', { request: request(`https://ahme.test/assets/chunk-${index}.js`) });
    await event.responsePromise;
  }
  const cache = await harness.caches.open('ahme-immutable-v1');
  assert.equal((await cache.keys()).length, 160);
});

test('activate removes previous AHME cache versions but leaves unrelated caches alone', async () => {
  const harness = createHarness({ initialCaches: {
    'ahme-shell-v0': [],
    'ahme-immutable-v0': [],
    'ahme-shell-v1': [],
    'unrelated-cache': [],
  } });
  const event = harness.dispatch('activate');
  await event.waitUntil();
  const names = await harness.caches.keys();
  assert.deepEqual(names.sort(), ['ahme-shell-v1', 'unrelated-cache']);
});

test('navigation network-first timeout is configured for approximately three seconds', async () => {
  let configuredTimeout = null;
  const harness = createHarness({
    fetchImpl: (_request, options) => new Promise((_resolve, reject) => {
      options.signal.addEventListener('abort', () => reject(options.signal.reason), { once: true });
    }),
    setTimeoutImpl(callback, milliseconds) {
      configuredTimeout = milliseconds;
      return setTimeout(callback, 0);
    },
    initialCaches: { 'ahme-shell-v1': [['https://ahme.test/index.html', new Response('<h1>offline shell</h1>')]] },
  });
  const event = harness.dispatch('fetch', { request: request('https://ahme.test/catalog', { mode: 'navigate' }) });
  assert.match(await (await event.responsePromise).text(), /offline shell/);
  assert.equal(configuredTimeout, 3000);
});
