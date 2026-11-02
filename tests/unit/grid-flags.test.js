import test from 'node:test';
import assert from 'node:assert/strict';
import { borderTierClassFromFlags } from '../../src/components/movie-grid/flags.js';

test('border flag codes map to the matching CSS tier classes', () => {
  assert.equal(borderTierClassFromFlags(0), '');
  assert.equal(borderTierClassFromFlags(1), 'tier-1');
  assert.equal(borderTierClassFromFlags(2), 'tier-2');
  assert.equal(borderTierClassFromFlags(3), 'tier-3');
});

test('border tier ignores sequel and age bits but preserves border bits', () => {
  assert.equal(borderTierClassFromFlags(0b00000111), 'tier-3');
  assert.equal(borderTierClassFromFlags(0b00011010), 'tier-2');
  assert.equal(borderTierClassFromFlags(0b00001101), 'tier-1');
});

test('the top-popular bit wins over the rating tier and gives the sanguine class', () => {
  assert.equal(borderTierClassFromFlags(0b00100000), 'tier-popular');
  assert.equal(borderTierClassFromFlags(0b00100011), 'tier-popular');
  assert.equal(borderTierClassFromFlags(0b00000011), 'tier-3');
});

test('invalid flag values do not create a CSS class', () => {
  assert.equal(borderTierClassFromFlags(-1), '');
  assert.equal(borderTierClassFromFlags(256), '');
  assert.equal(borderTierClassFromFlags(1.5), '');
});

test('LRU cache enforces a maximum of 300 combined entries and evicts least-recently-used values', async () => {
  const { LruCache } = await import('../../src/components/movie-grid/lru-cache.js');
  const cache = new LruCache(300);
  for (let index = 0; index < 300; index += 1) cache.set(`movie:${index}`, index);
  assert.equal(cache.size, 300);
  assert.equal(cache.get('movie:0'), 0);
  cache.set('movie:300', 300);
  assert.equal(cache.size, 300);
  assert.equal(cache.has('movie:1'), false);
  assert.equal(cache.has('movie:0'), true);
  assert.throws(() => new LruCache(301), RangeError);
});
