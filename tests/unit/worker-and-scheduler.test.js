import test from 'node:test';
import assert from 'node:assert/strict';
import { encode } from '../../src/shared/catalog-format.js';
import { createStore } from '../../src/core/store.js';
import { createFilterScheduler } from '../../src/core/filter-scheduler.js';
import { createCatalogWorkerClient } from '../../src/main.js';

function catalogBuffer() {
  const bytes = encode({
    ids: [10, 20],
    votes: [30_000, 12_000],
    genres: [0, 0],
    years: [2020, 2019],
    ratings: [80, 70],
    metascores: [80, 70],
    flags: [0, 0],
  });
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
}

async function loadWorker() {
  const listeners = new Map();
  const posted = [];
  let closed = false;
  const fakeSelf = {
    addEventListener(type, listener) { listeners.set(type, listener); },
    removeEventListener(type) { listeners.delete(type); },
    postMessage(message) { posted.push(message); },
    close() { closed = true; },
  };
  const previousSelf = globalThis.self;
  globalThis.self = fakeSelf;
  await import(`../../src/workers/catalog.worker.js?test=${Date.now()}-${Math.random()}`);
  // The worker module reads the global `self` on every message, so the fake
  // stays installed until restore() at the end of the test.
  const restore = () => {
    if (previousSelf === undefined) delete globalThis.self;
    else globalThis.self = previousSelf;
  };
  const dispatch = (data) => listeners.get('message')?.({ data });
  const waitFor = async (type, requestId) => {
    for (let attempt = 0; attempt < 100; attempt += 1) {
      const message = posted.find((entry) => entry.type === type && entry.requestId === requestId);
      if (message) return message;
      await new Promise((resolve) => { setTimeout(resolve, 1); });
    }
    throw new Error(`Worker never posted ${type} for request ${requestId}: ${JSON.stringify(posted)}`);
  };
  return { dispatch, waitFor, posted, restore, isClosed: () => closed, hasListener: () => listeners.has('message') };
}

test('catalog worker answers init, filter, titles, posters and errors, then destroys', async () => {
  const worker = await loadWorker();

  worker.dispatch({ type: 'filter', requestId: 1, state: {} });
  const earlyError = await worker.waitFor('error', 1);
  assert.match(earlyError.error.message, /not been initialized/);

  const posters = new Uint8Array(54);
  posters.set(new TextEncoder().encode('poster-hash-one'), 0);
  worker.dispatch({
    type: 'init',
    requestId: 2,
    catalogBuffer: catalogBuffer(),
    titlesText: 'Sample One\nSample Two\n',
    postersBuffer: posters.buffer,
  });
  const ready = await worker.waitFor('init:ready', 2);
  assert.deepEqual(
    { count: ready.count, hasTitles: ready.hasTitles, hasPosters: ready.hasPosters },
    { count: 2, hasTitles: true, hasPosters: true },
  );

  worker.dispatch({ type: 'filter', requestId: 3, state: { search: 'two' } });
  const filtered = await worker.waitFor('filter:result', 3);
  assert.deepEqual([...filtered.indices], [1]);

  worker.dispatch({ type: 'getTitles', requestId: 4, indices: [1, 0] });
  const titles = await worker.waitFor('titles:result', 4);
  assert.deepEqual(titles.titles, ['Sample Two', 'Sample One']);

  worker.dispatch({ type: 'getPosters', requestId: 5, indices: [0] });
  const posterResult = await worker.waitFor('posters:result', 5);
  assert.equal(posterResult.bytes.byteLength, 27);
  assert.equal(new TextDecoder().decode(posterResult.bytes.subarray(0, 15)), 'poster-hash-one');

  worker.dispatch({ type: 'getTitles', requestId: 6, indices: [99] });
  const rangeError = await worker.waitFor('error', 6);
  assert.match(rangeError.error.message, /out of range/);

  worker.dispatch({ type: 'getTitles', requestId: 61, range: { start: 0, end: 1 } });
  const titleRange = await worker.waitFor('titles:result', 61);
  assert.deepEqual(titleRange.titles, ['Sample One']);

  worker.dispatch({ type: 'getPosters', requestId: 62, range: [1, 2] });
  const posterRange = await worker.waitFor('posters:result', 62);
  assert.equal(posterRange.count, 1);
  assert.equal(posterRange.bytes.byteLength, 27);

  worker.dispatch({ type: 'init', requestId: 63, postersBuffer: new ArrayBuffer(10) });
  const posterSizeError = await worker.waitFor('error', 63);
  assert.match(posterSizeError.error.message, /posters\.bin has 10 bytes/);

  worker.dispatch({ type: 'nope', requestId: 7 });
  const unknown = await worker.waitFor('error', 7);
  assert.match(unknown.error.message, /Unknown worker message type/);

  worker.dispatch({ type: 'destroy', requestId: 8 });
  await new Promise((resolve) => { setTimeout(resolve, 5); });
  assert.equal(worker.isClosed(), true);
  assert.equal(worker.hasListener(), false);
  worker.restore();
});

test('catalog worker marks a superseded filter request as stale', async () => {
  const worker = await loadWorker();
  worker.dispatch({
    type: 'init', requestId: 1, catalogBuffer: catalogBuffer(), titlesText: 'Sample One\nSample Two\n',
  });
  await worker.waitFor('init:ready', 1);
  worker.dispatch({ type: 'filter', requestId: 2, state: {} });
  worker.dispatch({ type: 'filter', requestId: 3, state: {} });
  await worker.waitFor('filter:stale', 2);
  const latest = await worker.waitFor('filter:result', 3);
  assert.deepEqual([...latest.indices], [0, 1]);
  worker.dispatch({ type: 'destroy', requestId: 4 });
  await new Promise((resolve) => { setTimeout(resolve, 5); });
  worker.restore();
});

test('worker client resolves, rejects on worker error and rejects pending on destroy', async () => {
  const listeners = new Map();
  const sent = [];
  let terminated = false;
  const fakeWorker = {
    addEventListener(type, listener) { listeners.set(type, listener); },
    removeEventListener(type) { listeners.delete(type); },
    postMessage(message) { sent.push(message); },
    terminate() { terminated = true; },
  };
  const client = createCatalogWorkerClient(fakeWorker);

  const ok = client.request('filter', { state: {} });
  listeners.get('message')({ data: { type: 'filter:result', requestId: sent[0].requestId, count: 0 } });
  assert.equal((await ok).count, 0);

  const failing = client.request('filter', { state: {} });
  listeners.get('message')({
    data: {
      type: 'error',
      requestId: sent[1].requestId,
      error: { name: 'RangeError', message: 'boom', code: 'X' },
    },
  });
  await assert.rejects(failing, (error) => error.name === 'RangeError' && error.code === 'X');

  const pending = client.request('filter', { state: {} });
  client.destroy();
  await assert.rejects(pending, /destroyed/);
  assert.equal(terminated, true);
  await assert.rejects(client.request('filter'), /destroyed/);
});

test('filter scheduler debounces search slower than other changes and cancels on destroy', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const store = createStore({ search: '', year: { min: 1965, max: null } });
  const runs = [];
  const scheduler = createFilterScheduler(store, (state) => runs.push(state.search));

  store.set({ search: '', year: { min: 2000, max: null } });
  t.mock.timers.tick(119);
  assert.deepEqual(runs, []);
  t.mock.timers.tick(1);
  assert.deepEqual(runs, ['']);

  store.set({ search: 'dune', year: { min: 2000, max: null } });
  t.mock.timers.tick(120);
  assert.deepEqual(runs, ['']);
  t.mock.timers.tick(180);
  assert.deepEqual(runs, ['', 'dune']);

  store.set({ search: 'alien', year: { min: 2000, max: null } });
  scheduler.destroy();
  t.mock.timers.tick(1_000);
  assert.deepEqual(runs, ['', 'dune']);
  store.destroy();
});
