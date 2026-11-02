import test from 'node:test';
import assert from 'node:assert/strict';
import { filterIndices, createDefaultFilterState, compileFilters } from '../../src/domain/filters/engine.js';
import { buildTitleIndex } from '../../src/shared/title-index.js';
import { genresToMask } from '../../src/domain/genres.js';
import { makeClientCatalog, makeLargeClientCatalog } from '../fixtures/client-catalog.js';

function makeState(overrides = {}) {
  return { ...createDefaultFilterState(), antiComedy: false, sequels: true, ...overrides };
}

async function run(columns, overrides = {}) {
  return filterIndices(columns, makeState(overrides));
}

test('genres uses OR semantics and empty selection means every movie', async () => {
  const { columns } = makeClientCatalog();
  const selected = await run(columns, { genres: ['Drama', 'Sci-Fi'] });
  assert.deepEqual([...selected], [0, 3, 4]);
  const all = await run(columns, { genres: [] });
  assert.deepEqual([...all], [0, 1, 2, 3, 4, 5]);
});

test('sequels are hidden by default and shown when explicitly enabled', async () => {
  const { columns } = makeClientCatalog();
  const defaults = await filterIndices(columns, { ...createDefaultFilterState(), antiComedy: false });
  assert.deepEqual([...defaults], [0, 1, 3, 4]);
  const shown = await run(columns, { sequels: true });
  assert.deepEqual([...shown], [0, 1, 2, 3, 4, 5]);
});

test('anti-comedy excludes Comedy only when Comedy is not selected', async () => {
  const { columns } = makeClientCatalog();
  const enabled = await filterIndices(columns, { ...makeState(), antiComedy: true, genres: [] });
  assert.deepEqual([...enabled], [0, 3, 4, 5]);
  const comedySelected = await filterIndices(columns, {
    ...makeState(), antiComedy: true, genres: ['Comedy'],
  });
  assert.deepEqual([...comedySelected], [1, 2]);
  const disabled = await filterIndices(columns, { ...makeState(), antiComedy: false, genres: [] });
  assert.deepEqual([...disabled], [0, 1, 2, 3, 4, 5]);
});

test('year lower endpoint (1965) means no lower bound; higher endpoint applies a lower bound', async () => {
  const { columns } = makeClientCatalog();
  columns.years[3] = 1965;
  const allYears = await run(columns, { year: { min: 1965, max: null } });
  assert.deepEqual([...allYears], [0, 1, 2, 3, 4, 5]);
  const from1966 = await run(columns, { year: { min: 1966, max: null } });
  assert.deepEqual([...from1966], [0, 1, 2, 4, 5]);
  const through1965 = await run(columns, { year: { min: 1965, max: 1965 } });
  assert.deepEqual([...through1965], [3]);
});

test('age filter includes only enabled age groups', async () => {
  const { columns } = makeClientCatalog();
  const free = await run(columns, { age: { free: true, teen: false, adult: false } });
  assert.deepEqual([...free], [0, 3]);
  const teenAndAdult = await run(columns, { age: { free: false, teen: true, adult: true } });
  assert.deepEqual([...teenAndAdult], [1, 2, 4, 5]);
});

test('search is case- and accent-insensitive substring matching', async () => {
  const { columns, titles } = makeClientCatalog();
  const index = buildTitleIndex(`${titles.join('\n')}\n`, columns.count);
  const augmented = { ...columns, normalizedTitles: index.normalizedTitles, normalizedTitleOffsets: index.normalizedTitleOffsets };
  const results = await filterIndices(augmented, makeState({ search: 'amelie' }));
  assert.deepEqual([...results], [0]);
  const club = await filterIndices(augmented, makeState({ search: 'COMEDY' }));
  assert.deepEqual([...club], [1, 2]);
});


test('search matches the naive per-title substring test for rare, absent and boundary queries', async () => {
  const words = ['the', 'night', 'dark', 'love', 'war', 'king', 'a', 'secret', 'house', 'ça', 'é', 'end'];
  let seed = 7;
  const random = () => {
    seed = (seed * 1_103_515_245 + 12_345) & 0x7fff_ffff;
    return seed / 0x7fff_ffff;
  };
  const titles = Array.from({ length: 400 }, (_, position) => {
    const parts = Array.from({ length: 1 + Math.floor(random() * 4) }, () => words[Math.floor(random() * words.length)]);
    return `${parts.join(' ')} ${position}`;
  });
  const count = titles.length;
  const big = {
    count,
    genres: new Uint32Array(count),
    flags: new Uint8Array(count),
    years: new Uint16Array(count).fill(2000),
  };
  const index = buildTitleIndex(`${titles.join('\n')}\n`, count);
  const augmented = { ...big, normalizedTitles: index.normalizedTitles, normalizedTitleOffsets: index.normalizedTitleOffsets };
  const descending = Uint32Array.from({ length: count }, (_, position) => count - 1 - position);
  for (const query of ['zzzz', 'dark night', 'secret house 3', 'end', 'e', '399', '0', ' 1', 'the', 'ca', 'a']) {
    const normalizedQuery = query.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
    const expected = [];
    for (let position = 0; position < count; position += 1) {
      const normalizedTitle = titles[position].normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
      if (normalizedTitle.includes(normalizedQuery.trim())) expected.push(position);
    }
    const ascending = await filterIndices(augmented, makeState({ search: query }));
    assert.deepEqual([...ascending], expected, `ascending search "${query}"`);
    // A non-ascending scan must not reuse a cached position that lies behind it.
    const reversed = await filterIndices(augmented, makeState({ search: query }), { indices: descending });
    assert.deepEqual([...reversed], [...expected].reverse(), `descending search "${query}"`);
  }
});

test('engine retains the incoming catalog index order and never sorts', async () => {
  const { columns } = makeClientCatalog();
  const order = Uint32Array.from([4, 0, 3]);
  const results = await filterIndices(columns, makeState(), { indices: order });
  assert.deepEqual([...results], [4, 0, 3]);
  assert.equal(results.buffer.byteLength, results.length * Uint32Array.BYTES_PER_ELEMENT);
});

test('filter compilation sorts active predicates from cheaper to more expensive', () => {
  const { columns } = makeClientCatalog();
  const compiled = compileFilters(makeState({
    search: 'one',
    genres: ['Action'],
    year: { min: 1980, max: 2024 },
    age: { free: false, teen: true, adult: true },
  }), { ...columns, normalizedTitles: '', normalizedTitleOffsets: new Uint32Array(columns.count + 1) });
  assert.deepEqual(compiled.map((entry) => entry.id), ['genres', 'antiAnimation', 'age', 'year', 'search']);
});

test('30,000-record catalog filtering reports elapsed time without a brittle threshold', async () => {
  const { columns, titlesText } = makeLargeClientCatalog(30_000);
  const index = buildTitleIndex(titlesText, columns.count);
  const augmented = { ...columns, normalizedTitles: index.normalizedTitles, normalizedTitleOffsets: index.normalizedTitleOffsets };
  const state = makeState({ genres: ['Action'], year: { min: 1990, max: 2024 }, search: 'cafe' });
  const startedAt = performance.now();
  const result = await filterIndices(augmented, state);
  const elapsedMs = performance.now() - startedAt;
  console.log(`30k catalog filtering: ${elapsedMs.toFixed(2)} ms; ${result.length} results`);
  assert.ok(result instanceof Uint32Array);
  assert.ok(result.length > 0);
  for (let index = 1; index < result.length; index += 1) assert.ok(result[index] > result[index - 1]);
});

test('anti-animation hides Animation unless Animation is selected', async () => {
  const { columns } = makeClientCatalog();
  columns.genres[4] |= genresToMask(['Animation']);
  const on = await run(columns, { antiAnimation: true });
  assert.deepEqual([...on], [0, 1, 2, 3, 5]);
  const off = await run(columns, { antiAnimation: false });
  assert.deepEqual([...off], [0, 1, 2, 3, 4, 5]);
  const selected = await run(columns, { antiAnimation: true, genres: ['Animation'] });
  assert.deepEqual([...selected], [4]);
  assert.equal(createDefaultFilterState().antiAnimation, true);
});

test('excluded genres hide every movie that has any of them', async () => {
  const { columns } = makeClientCatalog();
  const result = await run(columns, { excludedGenres: ['Drama', 'Comedy'] });
  assert.deepEqual([...result], [4, 5]);
  // A genre that is also selected is never excluded.
  const both = await run(columns, { genres: ['Drama'], excludedGenres: ['Drama'] });
  assert.deepEqual([...both], [0, 3]);
  assert.deepEqual([...(await run(columns, { excludedGenres: [] }))], [0, 1, 2, 3, 4, 5]);
});
