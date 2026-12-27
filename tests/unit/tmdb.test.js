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
        overview: '  Uma   sinopse\n em português.  ',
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
    originalLanguage: null,
    collectionId: 99,
    releases: [{ region: 'BR', type: 4, date: '2024-03-01' }],
    overview: 'Uma sinopse em português.',
  });
  assert.equal(calls.some((call) => call.url.includes('language=pt-BR')), true);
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

test('TMDB skips the details call and flags Hindi originals', async () => {
  const paths = [];
  const fetchImpl = async (url) => {
    paths.push(new URL(url).pathname);
    return new Response(JSON.stringify({ movie_results: [{ id: 77, original_language: 'hi' }] }));
  };
  const provider = createTmdbProvider({ token: 'x', fetchImpl, maxCalls: 5 });
  const result = await provider.getMovieByImdbId('tt0000077');
  assert.equal(result.originalLanguage, 'hi');
  assert.equal(result.posterHash, null);
  assert.deepEqual(paths, ['/3/find/tt0000077']);
});

test('TMDB records the original language of other films normally', async () => {
  const fetchImpl = async (url) => {
    const { pathname } = new URL(url);
    if (pathname.startsWith('/3/find/')) return new Response(JSON.stringify({ movie_results: [{ id: 5, original_language: 'en' }] }));
    return new Response(JSON.stringify({ id: 5, poster_path: '/abc.jpg', release_dates: { results: [] } }));
  };
  const provider = createTmdbProvider({ token: 'x', fetchImpl, maxCalls: 5 });
  const result = await provider.getMovieByImdbId('tt0000005');
  assert.equal(result.originalLanguage, 'en');
  assert.equal(result.posterHash, 'abc');
});

test('every Indian-language original is excluded without a details call', async () => {
  for (const language of ['hi', 'ta', 'te', 'kn', 'ml', 'bn', 'mr', 'pa', 'gu']) {
    const paths = [];
    const fetchImpl = async (url) => { paths.push(new URL(url).pathname); return new Response(JSON.stringify({ movie_results: [{ id: 9, original_language: language }] })); };
    const provider = createTmdbProvider({ token: 'x', fetchImpl, maxCalls: 5 });
    const result = await provider.getMovieByImdbId('tt0000009');
    assert.equal(result.originalLanguage, language);
    assert.equal(paths.length, 1);
  }
});

test('TMDB series mode uses the tv endpoints, tv_results and no collection or release_dates', async () => {
  const paths = [];
  const fetchImpl = async (url) => {
    const parsed = new URL(url);
    paths.push(`${parsed.pathname}${parsed.search}`);
    if (parsed.pathname === '/3/tv/popular') return new Response(JSON.stringify({ results: parsed.searchParams.get('page') === '1' ? [{ id: 7 }] : [] }));
    if (parsed.pathname === '/3/tv/7/external_ids') return new Response(JSON.stringify({ imdb_id: 'tt0000007' }));
    if (parsed.pathname === '/3/find/tt0000007') return new Response(JSON.stringify({ tv_results: [{ id: 7, original_language: 'en' }] }));
    if (parsed.pathname === '/3/tv/7') return new Response(JSON.stringify({ id: 7, poster_path: '/abc.jpg', first_air_date: '2015-05-01', belongs_to_collection: { id: 5 } }));
    throw new Error(`Unexpected fixture URL: ${url}`);
  };
  const provider = createTmdbProvider({ token: 'x', fetchImpl, maxCalls: 20, kind: 'series' });
  assert.deepEqual(await provider.getMostPopularImdbIds(), ['tt0000007']);
  const result = await provider.getMovieByImdbId('tt0000007');
  assert.equal(result.tmdbId, 7);
  assert.equal(result.posterHash, 'abc');
  assert.equal(result.collectionId, null);
  assert.deepEqual(result.releases, [{ region: '', type: 0, date: '2015-05-01' }]);
  assert.equal(paths.some((entry) => entry.includes('append_to_response')), false);
  assert.equal(paths.some((entry) => entry.startsWith('/3/movie')), false);
});

test('TMDB series mode skips Indian-language originals too', async () => {
  const fetchImpl = async () => new Response(JSON.stringify({ tv_results: [{ id: 8, original_language: 'ta' }] }));
  const provider = createTmdbProvider({ token: 'x', fetchImpl, maxCalls: 5, kind: 'series' });
  const result = await provider.getMovieByImdbId('tt0000008');
  assert.equal(result.originalLanguage, 'ta');
});

test('TMDB falls back to the English overview when pt-BR has none', async () => {
  const urls = [];
  const fetchImpl = async (url) => {
    urls.push(String(url));
    const parsed = new URL(url);
    if (parsed.pathname.startsWith('/3/find/')) {
      return new Response(JSON.stringify({ movie_results: [{ id: 5, original_language: 'en' }] }));
    }
    const overview = parsed.searchParams.get('language') === 'pt-BR' ? '' : 'An English synopsis.';
    return new Response(JSON.stringify({ id: 5, poster_path: '/abc.jpg', overview, release_dates: { results: [] } }));
  };
  const provider = createTmdbProvider({ token: 'x', fetchImpl, maxCalls: 5 });
  const result = await provider.getMovieByImdbId('tt0000005');
  assert.equal(result.overview, 'An English synopsis.');
  assert.equal(urls.filter((url) => url.includes('/3/movie/5')).length, 2);
});
