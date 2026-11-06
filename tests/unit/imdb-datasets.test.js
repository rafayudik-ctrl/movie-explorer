import test from 'node:test';
import assert from 'node:assert/strict';
import { createReadStream } from 'node:fs';
import { PassThrough } from 'node:stream';
import { gzipSync } from 'node:zlib';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createImdbDatasetsProvider, readGzipTsv } from '../../scripts/providers/imdb-datasets.js';

const FIXTURES = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../fixtures');

test('readGzipTsv parses a small gzip TSV incrementally', async () => {
  const rows = [];
  for await (const row of readGzipTsv(createReadStream(path.join(FIXTURES, 'title.ratings.tsv.gz')))) rows.push(row);
  assert.equal(rows.length, 6);
  assert.deepEqual(rows[0], { tconst: 'tt0000010', averageRating: '8.0', numVotes: '30000' });
});

test('readGzipTsv propagates transfer errors instead of treating truncation as valid data', async () => {
  const input = new PassThrough();
  const consuming = (async () => {
    for await (const row of readGzipTsv(input)) void row;
  })();
  setImmediate(() => input.destroy(new Error('synthetic transfer interruption')));
  await assert.rejects(consuming, /synthetic transfer interruption/);
});

test('IMDb provider drops films released before 1965 and keeps every later year', async () => {
  const tsv = (rows) => gzipSync(`${rows.map((row) => row.join('\t')).join('\n')}\n`);
  const basics = tsv([
    ['tconst', 'titleType', 'primaryTitle', 'originalTitle', 'isAdult', 'startYear', 'endYear', 'runtimeMinutes', 'genres'],
    ['tt0000101', 'movie', 'Old Classic', 'Old Classic', '0', '1964', '\\N', '90', 'Drama'],
    ['tt0000102', 'movie', 'Seventy Two', 'Seventy Two', '0', '1972', '\\N', '120', 'Crime,Drama'],
    ['tt0000103', 'movie', 'Before Cinema', 'Before Cinema', '0', '1850', '\\N', '10', 'Short'],
    ['tt0000104', 'movie', 'No Year', 'No Year', '0', '\\N', '\\N', '10', 'Drama'],
    ['tt0000105', 'movie', 'Modern', 'Modern', '0', '2015', '\\N', '100', 'Action'],
  ]);
  const ratings = tsv([
    ['tconst', 'averageRating', 'numVotes'],
    ['tt0000101', '8.1', '50000'],
    ['tt0000102', '9.0', '900000'],
    ['tt0000103', '7.0', '5000'],
    ['tt0000104', '7.0', '5000'],
    ['tt0000105', '6.0', '10000'],
  ]);
  const fetchImpl = async (url) => new Response(url.endsWith('basics') ? basics : ratings, { status: 200 });
  const provider = createImdbDatasetsProvider({ fetchImpl, urls: { basics: 'https://fixture/basics', ratings: 'https://fixture/ratings' } });
  const candidates = await provider.getCandidates();
  assert.deepEqual(candidates.map((movie) => movie.imdbId), ['tt0000102', 'tt0000105']);
  assert.deepEqual(candidates.map((movie) => movie.year), [1972, 2015]);
});

test('IMDb provider joins streamed datasets and filters to eligible movie candidates', async () => {
  const fetchImpl = async (url) => {
    const fixture = url.endsWith('title.basics.tsv.gz') ? 'title.basics.tsv.gz' : 'title.ratings.tsv.gz';
    const body = (await import('node:stream')).Readable.toWeb(createReadStream(path.join(FIXTURES, fixture)));
    return new Response(body, { status: 200 });
  };
  const provider = createImdbDatasetsProvider({
    fetchImpl,
    urls: { basics: 'https://fixture/title.basics.tsv.gz', ratings: 'https://fixture/title.ratings.tsv.gz' },
  });
  const candidates = await provider.getCandidates();
  // Short and adult titles are excluded; the 1974 film is kept (most votes, so first).
  assert.deepEqual(candidates.map((movie) => movie.imdbId), ['tt0000060', 'tt0000010', 'tt0000020', 'tt0000030']);
  assert.equal(candidates[2].genres[0], 'Comedy');
  assert.equal(provider.stats.calls, 2);
  assert.equal(provider.stats.failures, 0);
});

test('IMDb provider in series mode keeps tvSeries and tvMiniSeries only', async () => {
  const tsv = (rows) => gzipSync(`${rows.map((row) => row.join('\t')).join('\n')}\n`);
  const basics = tsv([
    ['tconst', 'titleType', 'primaryTitle', 'originalTitle', 'isAdult', 'startYear', 'endYear', 'runtimeMinutes', 'genres'],
    ['tt0000201', 'tvSeries', 'Show One', 'Show One', '0', '2008', '2013', '47', 'Crime,Drama'],
    ['tt0000202', 'tvMiniSeries', 'Mini One', 'Mini One', '0', '2019', '2019', '60', 'Drama'],
    ['tt0000203', 'movie', 'A Movie', 'A Movie', '0', '2010', '\\N', '100', 'Action'],
    ['tt0000204', 'tvEpisode', 'An Episode', 'An Episode', '0', '2010', '\\N', '40', 'Drama'],
    ['tt0000205', 'tvSeries', 'Too Old Show', 'Too Old Show', '0', '1960', '1970', '30', 'Comedy'],
  ]);
  const ratings = tsv([
    ['tconst', 'averageRating', 'numVotes'],
    ['tt0000201', '9.0', '900000'], ['tt0000202', '8.0', '50000'], ['tt0000203', '7.0', '50000'],
    ['tt0000204', '7.0', '50000'], ['tt0000205', '8.0', '50000'],
  ]);
  const fetchImpl = async (url) => new Response(url.endsWith('basics') ? basics : ratings, { status: 200 });
  const urls = { basics: 'https://fixture/basics', ratings: 'https://fixture/ratings' };
  const series = await createImdbDatasetsProvider({ fetchImpl, urls, kind: 'series' }).getCandidates();
  assert.deepEqual(series.map((item) => item.imdbId), ['tt0000201', 'tt0000202']);
  const movies = await createImdbDatasetsProvider({ fetchImpl, urls }).getCandidates();
  assert.deepEqual(movies.map((item) => item.imdbId), ['tt0000203']);
});
