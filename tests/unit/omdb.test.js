import test from 'node:test';
import assert from 'node:assert/strict';
import { createOmdbProvider } from '../../scripts/providers/omdb.js';

test('OMDb daily limit is returned as a clean stop and prevents later requests', async () => {
  let calls = 0;
  const provider = createOmdbProvider({
    apiKey: 'fixture-key',
    fetchImpl: async () => {
      calls += 1;
      return new Response(JSON.stringify({ Response: 'False', Error: 'Request limit reached!' }), { status: 200 });
    },
  });
  assert.deepEqual(await provider.getMovieByImdbId('tt0000010'), { limited: true });
  assert.deepEqual(await provider.getMovieByImdbId('tt0000020'), { limited: true });
  assert.equal(provider.dailyLimitReached, true);
  assert.equal(calls, 1);
  assert.equal(provider.stats.failures, 0);
});

test('OMDb converts N/A Metascore and Rated values to null', async () => {
  const provider = createOmdbProvider({
    apiKey: 'fixture-key',
    fetchImpl: async () => new Response(JSON.stringify({ Response: 'True', Metascore: 'N/A', Rated: 'N/A' }), { status: 200 }),
  });
  assert.deepEqual(await provider.getMovieByImdbId('tt0000010'), { limited: false, metascore: null, rated: null });
});

test('OMDb treats a final HTTP 429 as a graceful request-limit stop', async () => {
  const provider = createOmdbProvider({
    apiKey: 'secret-fixture-value',
    fetchImpl: async () => new Response('{}', { status: 429, headers: { 'retry-after': '0' } }),
  });
  assert.deepEqual(await provider.getMovieByImdbId('tt0000010'), { limited: true });
  assert.equal(provider.dailyLimitReached, true);
  assert.equal(provider.stats.failures, 0);
  assert.equal(provider.stats.rateLimitStops, 1);
  assert.equal(provider.stats.errors.some((message) => message.includes('secret-fixture-value')), false);
});

test('OMDb treats HTTP 401 "Request limit reached!" as the daily quota, not a failure', async () => {
  let calls = 0;
  const provider = createOmdbProvider({
    apiKey: 'fixture-key',
    fetchImpl: async () => {
      calls += 1;
      return new Response(JSON.stringify({ Response: 'False', Error: 'Request limit reached!' }), { status: 401 });
    },
  });
  assert.deepEqual(await provider.getMovieByImdbId('tt0000010'), { limited: true });
  assert.deepEqual(await provider.getMovieByImdbId('tt0000020'), { limited: true });
  assert.equal(calls, 1);
  assert.equal(provider.stats.failures, 0);
});

test('OMDb still reports HTTP 401 with an invalid key as a failure', async () => {
  const provider = createOmdbProvider({
    apiKey: 'bad',
    fetchImpl: async () => new Response(JSON.stringify({ Response: 'False', Error: 'Invalid API key!' }), { status: 401 }),
  });
  await assert.rejects(provider.getMovieByImdbId('tt0000010'), /HTTP 401/);
  assert.equal(provider.stats.failures, 1);
});
