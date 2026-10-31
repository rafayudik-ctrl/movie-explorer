import test from 'node:test';
import assert from 'node:assert/strict';
import { createTmdbProvider } from '../../scripts/providers/tmdb.js';

test('TMDB uses Bearer auth, maps popular movies to IMDb ids, and summarizes detail/collection data', async () => {
  const calls = [];
  const posterPath = `/${'a'.repeat(27)}.jpg`;
  const fetchImpl = async (url, options) => {
    calls.push({ url: String(url), authorization: options.headers.Authorization });
    const parsed = new URL(url);
    if (parsed.pathname === '/3/movie/popular') {
      return new Response(JSON.stringify({ results: parsed.searchParams.get('page') === '1' ? [{ id: 44 }] : [] }));
    }
    if (parsed.pathname === '/3/movie/44/external_ids') {
      return new Response(JSON.stringify({ imdb_id: 'tt0000044' }));
    }
    if (parsed.pathname === '/3/find/tt0000044') {
      return new Response(JSON.stringify({ movie_results: [{ id: 44 }] }));
    }
    if (parsed.pathname === '/3/movie/44') {
      return new Response(JSON.stringify({
        id: 44,
        poster_path: posterPath,
        belongs_to_collection: { id: 99 },
        release_dates: { results: [{ iso_3166_1: 'BR', release_dates: [{ type: 4, release_date: '2024-03-01T00:00:00.000Z' }] }] },
      }));
    }
    if (parsed.pathname === '/3/collection/99') {
      return new Response(JSON.stringify({ parts: [{ id: 44, release_date: '2024-03-01' }] }));
    }
    throw new Error(`Unexpected fixture URL: ${url}`);
  };
  const provider = createTmdbProvider({ token: 'not-a-real-token', fetchImpl, maxCalls: 20 });
  assert.deepEqual(await provider.getMostPopularImdbIds(), ['tt0000044']);
  const enrichment = await provider.getMovieByImdbId('tt0000044');
  assert.deepEqual(enrichment, {
    tmdbId: 44,
    posterHash: 'a'.repeat(27),
    collectionId: 99,
    releases: [{ region: 'BR', type: 4, date: '2024-03-01' }],
  });
  assert.deepEqual(await provider.getCollection(99), [{ tmdbId: 44, releaseDate: '2024-03-01' }]);
  assert.equal(calls.every((call) => call.authorization === 'Bearer not-a-real-token'), true);
  assert.equal(provider.stats.failures, 0);
});

test('TMDB keeps 26-character poster hashes (older posters, e.g. The Departed)', async () => {
  const hash = 'nT97ifVT2J1yMQmeq20Qblg61T';
  assert.equal(hash.length, 26);
  const fetchImpl = async (url) => {
    const { pathname } = new URL(url);
    if (pathname === '/3/find/tt0407887') return new Response(JSON.stringify({ movie_results: [{ id: 1422 }] }));
    return new Response(JSON.stringify({ id: 1422, poster_path: `/${hash}.jpg`, release_dates: { results: [] } }));
  };
  const provider = createTmdbProvider({ token: 'x', fetchImpl, maxCalls: 5 });
  assert.equal((await provider.getMovieByImdbId('tt0407887')).posterHash, hash);
});
