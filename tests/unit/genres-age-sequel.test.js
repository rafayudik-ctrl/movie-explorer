import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildGenreTable,
  genresToMask,
  hasAnyGenre,
  maskToGenres,
} from '../../src/domain/genres.js';
import { getAgeGroup } from '../../src/domain/age-groups.js';
import { isSequelByCollection, isSequelByTitle } from '../../src/domain/sequel.js';

test('genre table is alphabetic and masks use OR semantics', () => {
  const table = buildGenreTable(['Drama', 'Action', 'Comedy']);
  assert.deepEqual(table, ['Action', 'Comedy', 'Drama']);
  const mask = genresToMask(['Drama', 'Action'], table);
  assert.deepEqual(maskToGenres(mask, table), ['Action', 'Drama']);
  assert.equal(hasAnyGenre(mask, ['Comedy', 'Drama'], table), true);
  assert.equal(hasAnyGenre(mask, ['Comedy'], table), false);
});

test('genre mask supports bit 31 and rejects more than 32 genres', () => {
  const names = Array.from({ length: 32 }, (_, index) => `Genre ${String(index).padStart(2, '0')}`);
  const table = buildGenreTable(names);
  const mask = genresToMask([table[31]], table);
  assert.equal(mask, 0x8000_0000);
  assert.deepEqual(maskToGenres(mask, table), [table[31]]);
  assert.throws(() => buildGenreTable([...names, 'Overflow']), /32-bit genre mask/);
});

test('age ratings map to free, teen, adult and configurable unknown fallback', () => {
  assert.equal(getAgeGroup('G'), 'free');
  assert.equal(getAgeGroup('TV-Y7-FV'), 'free');
  assert.equal(getAgeGroup('PG-13'), 'teen');
  assert.equal(getAgeGroup('TV-14'), 'teen');
  assert.equal(getAgeGroup('R'), 'adult');
  assert.equal(getAgeGroup('Not Rated'), 'adult');
  assert.equal(getAgeGroup('unmapped rating'), 'adult');
});

test('collection sequence detection uses oldest date and id tie-break', () => {
  const parts = [
    { tmdbId: 30, releaseDate: '2020-01-01' },
    { tmdbId: 10, releaseDate: '2018-01-01' },
    { tmdbId: 20, releaseDate: '2018-01-01' },
  ];
  assert.equal(isSequelByCollection(parts, 10), false);
  assert.equal(isSequelByCollection(parts, 20), true);
  assert.equal(isSequelByCollection(parts, 30), true);
});

test('sequel title heuristic is conservative and id overrides win', () => {
  assert.equal(isSequelByTitle('Example Film 2'), true);
  assert.equal(isSequelByTitle('Example Film IX'), true);
  assert.equal(isSequelByTitle('Example Film Part 3'), true);
  assert.equal(isSequelByTitle('Example Film Chapter 4'), true);
  assert.equal(isSequelByTitle('Example Film 1'), false);
  assert.equal(isSequelByTitle('Example Film'), false);
  assert.equal(isSequelByTitle('Rocky V'), true);
  // Names and bare numerals are not sequel numbers.
  assert.equal(isSequelByTitle('Malcolm X'), false);
  assert.equal(isSequelByTitle('Project X'), false);
  assert.equal(isSequelByTitle('9'), false);
  assert.equal(isSequelByTitle('II'), false);
  assert.equal(isSequelByCollection([], 123, { title: 'Example Film 2', overrides: { 123: false } }), false);
  assert.equal(isSequelByCollection([], 124, { title: 'Example Film', overrides: { 124: true } }), true);
  assert.equal(isSequelByCollection([], 125, { overrides: new Map([[125, true]]) }), true);
});
