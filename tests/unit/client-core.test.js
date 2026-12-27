import test from 'node:test';
import assert from 'node:assert/strict';
import { encode } from '../../src/shared/catalog-format.js';
import { buildTitleIndex, getTitleRange } from '../../src/shared/title-index.js';
import { createCatalogLoader, CatalogLoadError, CATALOG_LOAD_ERROR_CODES } from '../../src/data/catalog-loader.js';
import { createStore } from '../../src/core/store.js';
import { GENRE_NAMES } from '../../src/config/app.config.js';
import { debounce } from '../../src/utils/debounce.js';

function oneMovieCatalog() {
  return encode({
    ids: [1], votes: [30_000], genres: [1], years: [2020], ratings: [75], metascores: [80], flags: [0],
  }).buffer;
}

function manifest(formatVersion = 1) {
  return {
    formatVersion,
    version: 'a'.repeat(64),
    generatedAt: '2026-10-30T00:00:00.000Z',
    count: 1,
    genres: GENRE_NAMES,
    files: {
      catalog: 'catalog.test.bin',
      titles: 'titles.test.txt',
      posters: 'posters.test.bin',
    },
  };
}

test('title index stores flat text and offsets and returns requested ranges', () => {
  const index = buildTitleIndex('Amélie\r\nDune\n', 2);
  assert.equal(index.titlesText, 'Amélie\r\nDune\n');
  assert.deepEqual([...getTitleRange(index, { start: 0, end: 2 })], ['Amélie', 'Dune']);
  assert.equal(index.normalizedTitles, 'amelie\ndune\n');
  assert.deepEqual([...index.normalizedTitleOffsets], [0, 7, 12]);
  assert.throws(() => buildTitleIndex('Only one\n', 2), /expected 2/);
});

test('catalog loader fetches manifest no-cache, starts titles low-priority and defers posters', async () => {
  const calls = [];
  const manifestBody = manifest();
  const fetchImpl = async (url, options) => {
    calls.push({ url, options });
    if (url.endsWith('/manifest.json')) return new Response(JSON.stringify(manifestBody));
    if (url.endsWith('catalog.test.bin')) return new Response(oneMovieCatalog());
    if (url.endsWith('titles.test.txt')) return new Response('A Real Film\n');
    if (url.endsWith('posters.test.bin')) return new Response(new Uint8Array(27));
    return new Response('missing', { status: 404 });
  };
  const loader = createCatalogLoader({ baseUrl: '/data/', fetchImpl, idleWindow: null });
  const loaded = await loader.load();
  assert.equal(loaded.columns.count, 1);
  assert.equal(loader.releaseMainThreadCopies(), true);
  assert.equal(calls.find((call) => call.url.endsWith('manifest.json')).options.cache, 'no-cache');
  assert.equal(calls.find((call) => call.url.endsWith('titles.test.txt')).options.priority, 'low');
  assert.equal(calls.some((call) => call.url.endsWith('posters.test.bin')), false);
  const posters = await loader.loadPostersAfterIdle();
  assert.equal(posters.byteLength, 27);
  loader.destroy();
});

test('catalog loader emits typed format and version errors', async () => {
  const incompatible = createCatalogLoader({
    fetchImpl: async () => new Response(JSON.stringify(manifest(999))),
  });
  await assert.rejects(incompatible.load(), (error) => (
    error instanceof CatalogLoadError && error.code === CATALOG_LOAD_ERROR_CODES.VERSION_INCOMPATIBLE
  ));
  incompatible.destroy();

  const invalid = createCatalogLoader({
    fetchImpl: async (url) => {
      if (url.endsWith('manifest.json')) return new Response(JSON.stringify(manifest()));
      if (url.endsWith('catalog.test.bin')) return new Response(new Uint8Array(40));
      return new Response('A Real Film\n');
    },
  });
  await assert.rejects(invalid.load(), (error) => (
    error instanceof CatalogLoadError && error.code === CATALOG_LOAD_ERROR_CODES.FORMAT_INVALID
  ));
  invalid.destroy();
});

test('catalog loader types network failures', async () => {
  const loader = createCatalogLoader({ fetchImpl: async () => { throw new Error('offline'); } });
  await assert.rejects(loader.load(), (error) => (
    error instanceof CatalogLoadError && error.code === CATALOG_LOAD_ERROR_CODES.NETWORK
  ));
  loader.destroy();
});

test('store supports get/set/subscribe and unsubscribe', () => {
  const store = createStore({ value: 1 });
  let observed = 0;
  const unsubscribe = store.subscribe((state) => { observed = state.value; });
  store.set({ value: 2 });
  assert.equal(store.get().value, 2);
  assert.equal(observed, 2);
  unsubscribe();
  store.set({ value: 3 });
  assert.equal(observed, 2);
  store.destroy();
});

test('debounce can be cancelled and flushed', async () => {
  let calls = 0;
  const fn = debounce(() => { calls += 1; }, 20);
  fn();
  fn.cancel();
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.equal(calls, 0);
  fn();
  fn.flush();
  assert.equal(calls, 1);
});

test('catalog loader retry starts a fresh attempt after a network failure', async () => {
  let attempt = 0;
  const fetchImpl = async (url) => {
    if (url.endsWith('manifest.json')) {
      attempt += 1;
      if (attempt === 1) throw new Error('temporary offline');
      return new Response(JSON.stringify(manifest()));
    }
    if (url.endsWith('catalog.test.bin')) return new Response(oneMovieCatalog());
    if (url.endsWith('titles.test.txt')) return new Response('A Real Film\n');
    return new Response(new Uint8Array(27));
  };
  const loader = createCatalogLoader({ fetchImpl, idleWindow: null });
  await assert.rejects(loader.load(), (error) => error.code === CATALOG_LOAD_ERROR_CODES.NETWORK);
  const loaded = await loader.retry();
  assert.equal(loaded.columns.count, 1);
  assert.equal(attempt, 2);
  loader.destroy();
});


test('catalog loader aborts all in-flight asset requests', async () => {
  const fetchImpl = async (url, options) => {
    if (url.endsWith('manifest.json')) return new Response(JSON.stringify(manifest()));
    return new Promise((_resolve, reject) => {
      options.signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')), { once: true });
    });
  };
  const loader = createCatalogLoader({ fetchImpl, idleWindow: null });
  const pending = loader.load();
  await new Promise((resolve) => setTimeout(resolve, 0));
  loader.abort();
  await assert.rejects(pending, (error) => error.name === 'AbortError');
  loader.destroy();
});


test('catalog loader rejects manifest genre-bit mismatches as invalid format', async () => {
  const wrongManifest = manifest();
  wrongManifest.genres = ['Comedy'];
  const loader = createCatalogLoader({ fetchImpl: async () => new Response(JSON.stringify(wrongManifest)) });
  await assert.rejects(loader.load(), (error) => (
    error instanceof CatalogLoadError && error.code === CATALOG_LOAD_ERROR_CODES.FORMAT_INVALID
  ));
  loader.destroy();
});

test('catalog loader fetches a synopsis shard lazily and caches it', async () => {
  const { encodeSynopsisShard } = await import('../../src/shared/synopses-format.js');
  const manifestBody = manifest();
  manifestBody.synopsisShardSize = 512;
  manifestBody.files.synopses = ['synopses-0000.test.bin'];
  manifestBody.files.tmdbIds = 'tmdb-ids.test.bin';
  let shardFetches = 0;
  const fetchImpl = async (url) => {
    if (url.endsWith('/manifest.json')) return new Response(JSON.stringify(manifestBody));
    if (url.endsWith('catalog.test.bin')) return new Response(oneMovieCatalog());
    if (url.endsWith('titles.test.txt')) return new Response('A Real Film\n');
    if (url.endsWith('synopses-0000.test.bin')) {
      shardFetches += 1;
      return new Response(encodeSynopsisShard(['Uma sinopse preguiçosa.']));
    }
    return new Response('missing', { status: 404 });
  };
  const loader = createCatalogLoader({ baseUrl: '/data/', fetchImpl, idleWindow: null });
  await loader.load();
  assert.equal(shardFetches, 0);
  assert.equal(await loader.loadSynopsis(0), 'Uma sinopse preguiçosa.');
  assert.equal(await loader.loadSynopsis(0), 'Uma sinopse preguiçosa.');
  assert.equal(shardFetches, 1);
  assert.equal(await loader.loadSynopsis(99), null);
  loader.destroy();
});

test('catalog loader resolves null synopsis for manifests without sidecars', async () => {
  const fetchImpl = async (url) => {
    if (url.endsWith('/manifest.json')) return new Response(JSON.stringify(manifest()));
    if (url.endsWith('catalog.test.bin')) return new Response(oneMovieCatalog());
    if (url.endsWith('titles.test.txt')) return new Response('A Real Film\n');
    return new Response('missing', { status: 404 });
  };
  const loader = createCatalogLoader({ baseUrl: '/data/', fetchImpl, idleWindow: null });
  await loader.load();
  assert.equal(await loader.loadSynopsis(0), null);
  loader.destroy();
});
