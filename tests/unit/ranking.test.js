import test from 'node:test';
import assert from 'node:assert/strict';
import { compareMovies, rankMovies } from '../../src/domain/ranking.js';

const base = { rating: 8.0, votes: 10_000, metascore: 70 };

test('ranking orders by rating, votes, metascore, then ascending id', () => {
  const movies = [
    { ...base, id: 9, rating: 7.9, votes: 90_000, metascore: 99 },
    { ...base, id: 4, votes: 20_000, metascore: 50 },
    { ...base, id: 3, votes: 20_000, metascore: 80 },
    { ...base, id: 2, votes: 20_000, metascore: 80 },
  ];

  assert.deepEqual(rankMovies(movies).map(({ id }) => id), [2, 3, 4, 9]);
});

test('missing metascore sorts below a present metascore after rating and votes tie', () => {
  assert.equal(compareMovies(
    { id: 1, rating: 8, votes: 10_000, metascore: null },
    { id: 2, rating: 8, votes: 10_000, metascore: 1 },
  ) > 0, true);
});

test('rejects records without a metascore property', () => {
  assert.throws(
    () => compareMovies({ id: 1, rating: 8, votes: 10_000 }, { ...base, id: 2 }),
    /metascore present/,
  );
});
