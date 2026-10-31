import test from 'node:test';
import assert from 'node:assert/strict';
import { getCacheTtlMs, isProviderCacheFresh } from '../../scripts/lib/enrichment-cache.js';
import { createHttpClient, RequestBudgetExceededError } from '../../scripts/lib/http-client.js';

const DAY = 86_400_000;
const NOW = Date.parse('2026-10-30T00:00:00.000Z');

test('cache uses the seven-day TTL for releases within one year', () => {
  const entry = { releases: [{ date: '2026-10-20' }] };
  assert.equal(getCacheTtlMs(entry, 2026, NOW), 7 * DAY);
  assert.equal(isProviderCacheFresh({ ...entry, tmdbFetchedAt: new Date(NOW - 6 * DAY).toISOString() }, 'tmdb', 2026, NOW), true);
  assert.equal(isProviderCacheFresh({ ...entry, tmdbFetchedAt: new Date(NOW - 8 * DAY).toISOString() }, 'tmdb', 2026, NOW), false);
});

test('cache uses the 180-day TTL for older releases', () => {
  const entry = { releases: [{ date: '2020-03-01' }] };
  assert.equal(getCacheTtlMs(entry, 2020, NOW), 180 * DAY);
  assert.equal(isProviderCacheFresh({ ...entry, omdbFetchedAt: new Date(NOW - 179 * DAY).toISOString() }, 'omdb', 2020, NOW), true);
  assert.equal(isProviderCacheFresh({ ...entry, omdbFetchedAt: new Date(NOW - 181 * DAY).toISOString() }, 'omdb', 2020, NOW), false);
});

test('HTTP client enforces the per-execution call budget', async () => {
  const client = createHttpClient({ provider: 'test', maxCalls: 1, fetchImpl: async () => new Response('{"ok":true}') });
  assert.deepEqual(await client.getJson('https://example.test/'), { ok: true });
  await assert.rejects(client.getJson('https://example.test/'), RequestBudgetExceededError);
  assert.equal(client.stats.calls, 1);
});

test('HTTP client retries 429 and honours a zero Retry-After header', async () => {
  let calls = 0;
  const client = createHttpClient({
    provider: 'test',
    retryAttempts: 1,
    fetchImpl: async () => {
      calls += 1;
      return calls === 1
        ? new Response('{}', { status: 429, headers: { 'retry-after': '0' } })
        : new Response('{"ready":true}', { status: 200 });
    },
  });
  assert.deepEqual(await client.getJson('https://example.test/'), { ready: true });
  assert.equal(client.stats.retries, 1);
  assert.equal(client.stats.failures, 0);
});

test('a release that reached the one-year boundary uses the older TTL', () => {
  const entry = { releases: [{ date: '2025-10-30' }] };
  assert.equal(getCacheTtlMs(entry, 2025, NOW), 180 * DAY);
});

test('HTTP client caps concurrent requests at the configured limit', async () => {
  let active = 0;
  let peak = 0;
  const client = createHttpClient({
    provider: 'test',
    maxConcurrent: 2,
    fetchImpl: async () => {
      active += 1;
      peak = Math.max(peak, active);
      await new Promise((resolve) => setTimeout(resolve, 5));
      active -= 1;
      return new Response('{"ok":true}');
    },
  });
  await Promise.all(Array.from({ length: 8 }, () => client.getJson('https://example.test/')));
  assert.equal(peak, 2);
  assert.equal(client.stats.successes, 8);
});
