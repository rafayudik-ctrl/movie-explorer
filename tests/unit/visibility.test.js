import test from 'node:test';
import assert from 'node:assert/strict';
import { isVisible } from '../../src/domain/visibility.js';
import { movie } from '../fixtures/movies.js';

test('always-show votes wins over all hidden rules', () => {
  assert.equal(isVisible(movie({ votes: 30_000, rating: 4.0, metascore: 30 })), true);
});

test('top popular rating threshold wins over very low metascore', () => {
  assert.equal(isVisible(movie({ votes: 4_000, rating: 6.5, metascore: 40 }), { isTopPopular: true }), true);
});

test('hides low-vote movies without a metascore', () => {
  assert.equal(isVisible(movie({ votes: 5_999, metascore: 0 })), false);
});

test('does not hide low-vote movies when metascore exists and is healthy', () => {
  assert.equal(isVisible(movie({ votes: 5_999, metascore: 70 })), true);
});

test('hides low metascore combined with low rating at inclusive limits', () => {
  assert.equal(isVisible(movie({ votes: 8_000, rating: 5.0, metascore: 50 })), false);
  assert.equal(isVisible(movie({ votes: 8_000, rating: 5.1, metascore: 50 })), true);
});

test('hides low-rated top-popular candidates below the vote threshold', () => {
  assert.equal(isVisible(movie({ votes: 14_999, rating: 5.0, metascore: 70 }), { isTopPopular: true }), false);
  assert.equal(isVisible(movie({ votes: 14_999, rating: 5.0, metascore: 70 })), true);
});

test('hides very low metascore regardless of rating when not rescued by precedence', () => {
  assert.equal(isVisible(movie({ votes: 8_000, rating: 8.0, metascore: 45 })), false);
  assert.equal(isVisible(movie({ votes: 8_000, rating: 8.0, metascore: 46 })), true);
});

test('missing metascore is not evaluated by metascore-specific rules', () => {
  assert.equal(isVisible(movie({ votes: 6_000, rating: 8.0, metascore: null })), true);
});

test('rejects a bare IMDb candidate without a metascore property', () => {
  // Regression guard for tt5595168: absent must not silently mean missing.
  assert.throws(() => isVisible({ votes: 24_000, rating: 6.7 }), /metascore present/);
  assert.throws(() => isVisible({ rating: 6.7, metascore: 35 }), TypeError);
  assert.equal(isVisible({ votes: 24_000, rating: 6.7, metascore: null }), true);
});
