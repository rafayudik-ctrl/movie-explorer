import test from 'node:test';
import assert from 'node:assert/strict';
import { getBorderTier } from '../../src/domain/borders.js';

test('golden threshold is inclusive', () => {
  assert.equal(getBorderTier(7.5, 75), 3);
});

test('purple is selected immediately below the golden metascore boundary', () => {
  assert.equal(getBorderTier(7.5, 74), 2);
  assert.equal(getBorderTier(7.4, 90), 2);
});

test('white-gray threshold is inclusive and applies until a higher tier is met', () => {
  assert.equal(getBorderTier(5.5, 55), 1);
  assert.equal(getBorderTier(6.4, 64), 1);
  assert.equal(getBorderTier(6.5, 65), 2);
  assert.equal(getBorderTier(6.4, 90), 1);
  assert.equal(getBorderTier(8.0, 60), 1);
});

test('a better score never receives a lower border tier than a worse one', () => {
  for (let rating = 0; rating <= 10; rating += 0.1) {
    for (let metascore = 1; metascore <= 100; metascore += 1) {
      const tier = getBorderTier(rating, metascore);
      assert.ok(getBorderTier(Math.min(10, rating + 0.1), metascore) >= tier, `${rating}/${metascore}`);
      assert.ok(getBorderTier(rating, Math.min(100, metascore + 1)) >= tier, `${rating}/${metascore}`);
    }
  }
});

test('missing metascore and insufficient scores produce no border', () => {
  assert.equal(getBorderTier(9.0, 0), 0);
  assert.equal(getBorderTier(9.0, Number.NaN), 0);
  assert.equal(getBorderTier(5.4, 90), 0);
  assert.equal(getBorderTier(8.0, 54), 0);
});
