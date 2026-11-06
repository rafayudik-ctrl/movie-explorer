import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseFilterState,
  serializeFilterState,
  validateFilterState,
  createUrlState,
} from '../../src/core/url-state.js';
import { createDefaultFilterState } from '../../src/domain/filters/engine.js';
import { createStore } from '../../src/core/store.js';

 test('filter state survives query-string round trip', () => {
  const state = {
    ...createDefaultFilterState(),
    genres: ['Comedy', 'Action'],
    sequels: true,
    antiComedy: false,
    year: { min: 1980, max: 2024 },
    age: { free: true, teen: false, adult: true },
    search: 'Amélie',
  };
  const serialized = serializeFilterState(state);
  const restored = parseFilterState(`?${serialized}`);
  assert.deepEqual(restored, {
    ...createDefaultFilterState(),
    genres: ['Action', 'Comedy'],
    sequels: true,
    antiComedy: false,
    year: { min: 1980, max: 2024 },
    age: { free: true, teen: false, adult: true },
    search: 'amelie',
  });
});

test('malicious and invalid query values fall back to safe defaults', () => {
  const result = parseFilterState('?g=../__proto__.99&s=yes&c=maybe&y=0001-9999&a=8&q=%3Cscript%3E'.replaceAll('&q=', '&q='));
  assert.deepEqual(result.genres, []);
  assert.equal(result.sequels, false);
  assert.equal(result.antiComedy, true);
  assert.deepEqual(result.year, { min: 1965, max: null });
  assert.deepEqual(result.age, { free: true, teen: true, adult: true });
  assert.equal(result.search, '<script>');
  assert.equal(parseFilterState('?s=1&s=0').sequels, false);
  assert.deepEqual(parseFilterState(`?${serializeFilterState({ ...createDefaultFilterState(), year: { min: 1985, max: null } })}`).year, { min: 1985, max: null });
  assert.deepEqual(parseFilterState('?g=1.1').genres, []);
  assert.equal(parseFilterState(`?q=${'x'.repeat(101)}`).search, '');
});

test('unsafe localStorage objects are validated and prototype keys are ignored', () => {
  const parsed = JSON.parse('{"__proto__":{"polluted":true},"sequels":"yes","genres":["NotAGenre"],"year":{"min":1,"max":9999},"age":{"free":true},"search":"x"}');
  const safe = validateFilterState(parsed);
  assert.equal(safe.sequels, false);
  assert.deepEqual(safe.genres, []);
  assert.deepEqual(safe.year, { min: 1965, max: null });
  assert.deepEqual(safe.age, { free: true, teen: true, adult: true });
  assert.equal({}.polluted, undefined);
});

test('URL state sync persists and destroy removes the popstate listener', () => {
  const values = new Map();
  const listeners = new Map();
  const windowRef = {
    location: { search: '', pathname: '/', hash: '' },
    history: { replaceState(_state, _title, url) { this.lastUrl = url; } },
    localStorage: {
      getItem(key) { return values.get(key) ?? null; },
      setItem(key, value) { values.set(key, value); },
    },
    addEventListener(name, fn) { listeners.set(name, fn); },
    removeEventListener(name) { listeners.delete(name); },
  };
  const store = createStore(createDefaultFilterState());
  const urlState = createUrlState(store, { windowRef });
  store.set({ ...store.get(), sequels: true });
  assert.equal(windowRef.history.lastUrl, '/?s=1');
  assert.equal(JSON.parse(values.get('ahme.filters.v1')).sequels, true);
  urlState.destroy();
  assert.equal(listeners.has('popstate'), false);
  store.destroy();
});


test('initial URL state is persisted to localStorage during hydration', () => {
  const values = new Map();
  const windowRef = {
    location: { search: '?s=1&q=Am%C3%A9lie', pathname: '/', hash: '' },
    history: { replaceState(_state, _title, url) { this.lastUrl = url; } },
    localStorage: {
      getItem(key) { return values.get(key) ?? null; },
      setItem(key, value) { values.set(key, value); },
    },
    addEventListener() {},
    removeEventListener() {},
  };
  const store = createStore(createDefaultFilterState());
  const urlState = createUrlState(store, { windowRef });
  const persisted = JSON.parse(values.get('ahme.filters.v1'));
  assert.equal(persisted.sequels, true);
  assert.equal(persisted.search, 'amelie');
  assert.equal(windowRef.history.lastUrl, '/?s=1&q=amelie');
  urlState.destroy();
  store.destroy();
});

test('excluded genres and anti-animation round-trip through the URL and stay valid', () => {
  const state = { ...createDefaultFilterState(), genres: ['Drama'], excludedGenres: ['Horror', 'Comedy'], antiAnimation: false };
  const query = serializeFilterState(state);
  const parsed = parseFilterState(`?${query}`);
  assert.deepEqual(parsed.genres, ['Drama']);
  assert.deepEqual([...parsed.excludedGenres].sort(), ['Comedy', 'Horror']);
  assert.equal(parsed.antiAnimation, false);
  assert.equal(parseFilterState('?x=../__proto__').excludedGenres.length, 0);
  assert.equal(createDefaultFilterState().antiAnimation, true);
  assert.equal(serializeFilterState(createDefaultFilterState()), '');
  // A genre cannot be both included and excluded.
  const overlap = validateFilterState({ genres: ['Drama'], excludedGenres: ['Drama', 'Horror'] });
  assert.deepEqual(overlap.excludedGenres, ['Horror']);
});

test('the selected kind (series) is kept in the URL next to the filters', () => {
  const windowRef = {
    location: { search: '', pathname: '/', hash: '' },
    history: { replaceState(_state, _title, url) { this.lastUrl = url; } },
    localStorage: { getItem() { return null; }, setItem() {} },
    addEventListener() {}, removeEventListener() {},
  };
  let kind = 'movie';
  const store = createStore(createDefaultFilterState());
  const urlState = createUrlState(store, { windowRef, getKind: () => kind });
  assert.equal(windowRef.history.lastUrl, '/');
  kind = 'series';
  urlState.sync();
  assert.equal(windowRef.history.lastUrl, '/?t=s');
  store.set({ ...store.get(), sequels: true });
  assert.match(windowRef.history.lastUrl, /^\/\?(s=1&t=s|t=s&s=1)$/);
  urlState.destroy();
  store.destroy();
});
