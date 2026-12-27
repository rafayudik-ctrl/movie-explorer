import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { validateDataDirectory } from '../../scripts/validate.js';
import { runBuild } from '../../scripts/build-catalog.js';
import { createFixtureProviders } from '../fixtures/providers.js';
import { decode } from '../../src/shared/catalog-format.js';

const now = new Date('2026-10-30T00:00:00.000Z');

test('fixture pipeline filters, enriches, publishes, and validates sorted output', async () => {
  const tempDir = await mkdtemp(path.join(os.tmpdir(), 'ahme-pipeline-test-'));
  const cacheDir = path.join(tempDir, 'cache');
  const dataDir = path.join(tempDir, 'data');
  const logs = [];
  try {
    const report = await runBuild({
      providers: createFixtureProviders(),
      now,
      cacheDir,
      dataDir,
      overrides: { sequel: { tt0000010: true, tt0000020: true }, exclude: new Set() },
      logger: { log: (...args) => logs.push(args.join(' ')), error: (...args) => logs.push(args.join(' ')) },
    });
    assert.equal(report.published, true);
    assert.deepEqual(report.funnel, {
      candidates: 3,
      afterOverrides: 3,
      topPopular: 1,
      enriched: 3,
      availableAtHome: 3,
      visible: 2,
      catalog: 2,
      withSynopsis: 1,
    });
    assert.equal(report.unenriched, 0);

    const validation = await validateDataDirectory(dataDir);
    assert.equal(validation.count, 2);
    const { artifacts } = report;
    const decoded = decode(artifacts.catalogBytes);
    assert.deepEqual([...decoded.ids], [10, 20]);
    assert.deepEqual([...decoded.votes], [30_000, 12_000]);
    // Complete TMDB collection data outranks an explicit override; absent
    // collection data falls through to the override before title heuristics.
    assert.deepEqual([...decoded.flags], [19, 14 | 32]);
    assert.equal(artifacts.manifest.topPopularIds.includes(20), true);
    assert.equal(artifacts.manifest.count, 2);
    // Sidecars: TMDB ids in catalog order and one synopsis shard.
    const tmdbIds = new DataView(artifacts.tmdbIdsBytes.buffer);
    assert.deepEqual([tmdbIds.getUint32(0, true), tmdbIds.getUint32(4, true)], [101, 102]);
    assert.match(artifacts.manifest.files.tmdbIds, /^tmdb-ids\.[a-f0-9]{64}\.bin$/);
    assert.equal(artifacts.manifest.files.synopses.length, 1);
    assert.match(artifacts.manifest.files.synopses[0], /^synopses-0000\.[a-f0-9]{64}\.bin$/);
    assert.equal(report.sizes.catalog.raw > 0, true);
    assert.equal(report.sizes.catalog.gzip > 0, true);
    assert.equal(logs.some((line) => line.includes('Published: yes')), true);
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
});

test('fixture mode can execute the full pipeline without publishing data', async () => {
  const tempDir = await mkdtemp(path.join(os.tmpdir(), 'ahme-pipeline-dry-'));
  try {
    const report = await runBuild({
      providers: createFixtureProviders(),
      now,
      cacheDir: path.join(tempDir, 'cache'),
      dataDir: path.join(tempDir, 'data'),
      overrides: { sequel: {}, exclude: new Set() },
      publish: false,
      logger: { log() {}, error() {} },
    });
    assert.equal(report.published, false);
    assert.equal(report.funnel.catalog, 2);
    assert.ok(report.artifacts.catalogBytes instanceof Uint8Array);
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
});

test('provider failure-rate guard keeps the previous published manifest untouched', async () => {
  const tempDir = await mkdtemp(path.join(os.tmpdir(), 'ahme-pipeline-guard-'));
  const dataDir = path.join(tempDir, 'data');
  const cacheDir = path.join(tempDir, 'cache');
  const { writeFile, readFile, mkdir } = await import('node:fs/promises');
  try {
    await mkdir(dataDir, { recursive: true });
    await writeFile(path.join(dataDir, 'manifest.json'), '{"version":"previous"}\n');
    const providers = createFixtureProviders();
    providers.tmdb.stats.calls = 4;
    providers.tmdb.stats.successes = 1;
    providers.tmdb.stats.failures = 3;
    const report = await runBuild({
      providers,
      now,
      cacheDir,
      dataDir,
      overrides: { sequel: {}, exclude: new Set() },
      logger: { log() {}, error() {} },
    });
    assert.equal(report.aborted, true);
    assert.equal(report.published, false);
    assert.equal(await readFile(path.join(dataDir, 'manifest.json'), 'utf8'), '{"version":"previous"}\n');
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
});

test('an exhausted refresh budget keeps serving cached enrichment instead of shrinking the catalog', async () => {
  const tempDir = await mkdtemp(path.join(os.tmpdir(), 'ahme-pipeline-stale-'));
  const cacheDir = path.join(tempDir, 'cache');
  const { writeFile, mkdir } = await import('node:fs/promises');
  try {
    await mkdir(cacheDir, { recursive: true });
    const stale = '2020-01-01T00:00:00.000Z';
    const fresh = '2026-10-29T00:00:00.000Z';
    // The highest-voted title is past its TTL and the next one is fresh: with no
    // refresh budget left the old pipeline stopped at the first stale entry and
    // dropped every later one, including the fresh entry.
    await writeFile(path.join(cacheDir, 'enrichment.json'), JSON.stringify({
      tt0000010: {
        tmdbId: 101, posterHash: '123456789012345678901234567', collectionId: 900,
        releases: [{ region: 'US', type: 4, date: '2020-01-01' }],
        tmdbFetchedAt: stale, metascore: 80, rated: 'R', omdbFetchedAt: stale,
      },
      tt0000020: {
        tmdbId: 102, posterHash: null, collectionId: null,
        releases: [{ region: 'BR', type: 5, date: '2019-01-01' }],
        tmdbFetchedAt: fresh, metascore: 70, rated: 'PG-13', omdbFetchedAt: fresh,
      },
    }));
    const providers = createFixtureProviders();
    providers.omdb.remainingCalls = 0;
    providers.tmdb.remainingCalls = 0;
    const report = await runBuild({
      providers,
      now,
      cacheDir,
      dataDir: path.join(tempDir, 'data'),
      overrides: { sequel: {}, exclude: new Set() },
      publish: false,
      logger: { log() {}, error() {} },
    });
    assert.equal(report.aborted, false);
    assert.deepEqual([...decode(report.artifacts.catalogBytes).ids], [10, 20]);
    assert.equal(report.staleEnrichment, 1);
    // Only the never-enriched title is left out; no provider call was made.
    assert.equal(report.unenriched, 1);
    assert.equal(providers.omdb.stats.calls, 0);
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
});

test('an exhausted OMDb budget does not replace the catalog with an empty build', async () => {
  const tempDir = await mkdtemp(path.join(os.tmpdir(), 'ahme-pipeline-zero-budget-'));
  const dataDir = path.join(tempDir, 'data');
  const { writeFile, readFile, mkdir } = await import('node:fs/promises');
  try {
    await mkdir(dataDir, { recursive: true });
    await writeFile(path.join(dataDir, 'manifest.json'), '{"version":"previous"}\n');
    const providers = createFixtureProviders();
    providers.omdb.remainingCalls = 0;
    const report = await runBuild({
      providers,
      now,
      cacheDir: path.join(tempDir, 'cache'),
      dataDir,
      overrides: { sequel: {}, exclude: new Set() },
      logger: { log() {}, error() {} },
    });
    assert.equal(report.aborted, true);
    assert.equal(report.unenriched, 3);
    assert.equal(report.published, false);
    assert.equal(await readFile(path.join(dataDir, 'manifest.json'), 'utf8'), '{"version":"previous"}\n');
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
});

test('Hindi originals are excluded before OMDb is called, even when cached', async () => {
  const tempDir = await mkdtemp(path.join(os.tmpdir(), 'ahme-pipeline-hindi-'));
  try {
    const providers = createFixtureProviders();
    const baseTmdb = providers.tmdb.getMovieByImdbId.bind(providers.tmdb);
    providers.tmdb.getMovieByImdbId = async (imdbId) => {
      const result = await baseTmdb(imdbId);
      return imdbId === 'tt0000020' ? { ...result, originalLanguage: 'hi' } : { ...result, originalLanguage: 'en' };
    };
    const omdbCalls = [];
    const baseOmdb = providers.omdb.getMovieByImdbId.bind(providers.omdb);
    providers.omdb.getMovieByImdbId = async (imdbId) => { omdbCalls.push(imdbId); return baseOmdb(imdbId); };
    const options = {
      providers, now, cacheDir: path.join(tempDir, 'cache'), dataDir: path.join(tempDir, 'data'),
      overrides: { sequel: {}, exclude: new Set() }, publish: false, logger: { log() {}, error() {} },
    };
    const report = await runBuild(options);
    assert.deepEqual([...decode(report.artifacts.catalogBytes).ids].sort((a, b) => a - b), [10]);
    assert.equal(report.excludedLanguage, 1);
    assert.equal(omdbCalls.includes('tt0000020'), false);

    // Second run: the cached language is enough, no provider call for the Hindi film.
    const tmdbCallsBefore = providers.tmdb.stats.calls;
    const second = await runBuild(options);
    assert.equal(second.excludedLanguage, 1);
    assert.deepEqual([...decode(second.artifacts.catalogBytes).ids], [10]);
    assert.equal(providers.tmdb.stats.calls - tmdbCallsBefore <= 1, true);
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
});

test('series build publishes its own dataset with the same rules and skips home availability', async () => {
  const tempDir = await mkdtemp(path.join(os.tmpdir(), 'ahme-pipeline-series-'));
  try {
    const providers = createFixtureProviders();
    let collectionCalls = 0;
    const baseCollection = providers.tmdb.getCollection;
    providers.tmdb.getCollection = async (id) => { collectionCalls += 1; return baseCollection(id); };
    const baseTmdb = providers.tmdb.getMovieByImdbId.bind(providers.tmdb);
    // A series whose "release" is in the future/out of region would fail the movie availability rule.
    providers.tmdb.getMovieByImdbId = async (imdbId) => ({ ...(await baseTmdb(imdbId)), collectionId: 900, releases: [] });
    const dataDir = path.join(tempDir, 'data', 'series');
    const cacheDir = path.join(tempDir, 'cache');
    const report = await runBuild({
      kind: 'series', providers, now, cacheDir, dataDir,
      overrides: { sequel: {}, exclude: new Set() }, logger: { log() {}, error() {} },
    });
    assert.equal(report.published, true);
    assert.equal(report.kind, 'series');
    assert.equal(report.artifacts.manifest.kind, 'series');
    // Same visibility rules: the hidden sample is dropped, both visible ones stay even without releases.
    assert.deepEqual([...decode(report.artifacts.catalogBytes).ids].sort((a, b) => a - b), [10, 20]);
    assert.equal(collectionCalls, 0);
    const files = await readdir(dataDir);
    assert.equal(files.includes('manifest.json'), true);
    const cacheFiles = await readdir(cacheDir);
    assert.equal(cacheFiles.includes('enrichment-series.json'), true);
    assert.equal(cacheFiles.includes('enrichment.json'), false);
    // The movie dataset still applies the home-availability rule to the same providers.
    const movieReport = await runBuild({
      providers, now, cacheDir: path.join(tempDir, 'cache-movie'), dataDir: path.join(tempDir, 'data-movie'),
      overrides: { sequel: {}, exclude: new Set() }, publish: false, logger: { log() {}, error() {} },
    });
    assert.equal(movieReport.funnel.availableAtHome, 0);
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
});

for (const kind of ['movie', 'series']) {
  test(`visibility filter uses the enriched metascore, not the bare IMDb candidate (${kind})`, async () => {
    const tempDir = await mkdtemp(path.join(os.tmpdir(), `ahme-pipeline-metascore-${kind}-`));
    try {
      const providers = createFixtureProviders();
      const baseCandidates = providers.imdb.getCandidates.bind(providers.imdb);
      providers.imdb.getCandidates = async () => [
        ...(await baseCandidates()),
        // Regression for tt5595168 (Kingsglaive): enough votes/rating to pass
        // without a metascore, but a very low enriched metascore must hide it.
        { imdbId: 'tt0000040', title: 'Very Low Metascore', year: 2016, genres: ['Animation'], rating: 6.7, votes: 24_000 },
        // The mirror image: few votes, but a healthy enriched metascore shows it.
        { imdbId: 'tt0000050', title: 'Healthy Metascore', year: 2020, genres: ['Drama'], rating: 7.5, votes: 5_000 },
      ];
      const baseTmdb = providers.tmdb.getMovieByImdbId.bind(providers.tmdb);
      providers.tmdb.getMovieByImdbId = async (imdbId) => {
        if (imdbId === 'tt0000040' || imdbId === 'tt0000050') {
          providers.tmdb.stats.calls += 1; providers.tmdb.stats.successes += 1;
          return {
            tmdbId: imdbId === 'tt0000040' ? 104 : 105,
            posterHash: null, collectionId: null, originalLanguage: 'en',
            releases: [{ region: 'US', type: 4, date: '2020-01-01' }],
          };
        }
        return baseTmdb(imdbId);
      };
      const baseOmdb = providers.omdb.getMovieByImdbId.bind(providers.omdb);
      providers.omdb.getMovieByImdbId = async (imdbId) => {
        if (imdbId === 'tt0000040') return { limited: false, metascore: 35, rated: 'PG-13' };
        if (imdbId === 'tt0000050') return { limited: false, metascore: 70, rated: 'PG-13' };
        return baseOmdb(imdbId);
      };
      const report = await runBuild({
        kind, providers, now, cacheDir: path.join(tempDir, 'cache'), dataDir: path.join(tempDir, 'data'),
        overrides: { sequel: {}, exclude: new Set() }, publish: false, logger: { log() {}, error() {} },
      });
      const ids = [...decode(report.artifacts.catalogBytes).ids];
      assert.equal(ids.includes(40), false);
      assert.equal(ids.includes(50), true);
    } finally {
      await rm(tempDir, { recursive: true, force: true });
    }
  });
}
