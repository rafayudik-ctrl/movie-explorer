import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import os from 'node:os';
import { gzip as gzipCallback } from 'node:zlib';
import { promisify } from 'node:util';
import {
  BORDER_CODES,
  CATALOG_BINARY,
  DATA_PIPELINE_CONFIG,
  EXCLUDED_ORIGINAL_LANGUAGES,
  FLAG_LAYOUT,
  GENRE_NAMES,
  getMediaKind,
  SYNOPSIS_SHARD_SIZE,
  TMDB_CACHE_SCHEMA,
} from '../src/config/app.config.js';
import { getAgeGroup } from '../src/domain/age-groups.js';
import { getBorderTier } from '../src/domain/borders.js';
import { genresToMask } from '../src/domain/genres.js';
import { isAvailableAtHome } from '../src/domain/home-availability.js';
import { compareMovies } from '../src/domain/ranking.js';
import { isSequelByCollection } from '../src/domain/sequel.js';
import { isVisible } from '../src/domain/visibility.js';
import { encode } from '../src/shared/catalog-format.js';
import { encodeSynopsisShard } from '../src/shared/synopses-format.js';
import { createImdbDatasetsProvider } from './providers/imdb-datasets.js';
import { createTmdbProvider } from './providers/tmdb.js';
import { createOmdbProvider } from './providers/omdb.js';
import { readJsonCache, writeJsonCache, isProviderCacheFresh, mergeEnrichment } from './lib/enrichment-cache.js';
import { validateArtifacts } from './validate.js';

const gzip = promisify(gzipCallback);
const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(SCRIPT_DIR, '..');
const DATA_DIR = path.join(ROOT_DIR, 'public', 'data');
const CACHE_DIR = path.join(ROOT_DIR, 'data-cache');
const OVERRIDES_PATH = path.join(ROOT_DIR, 'data', 'overrides.json');

function sha256(data) {
  return createHash('sha256').update(data).digest('hex');
}

function normalizeImdbId(id) {
  return typeof id === 'string' && /^tt\d+$/.test(id) ? id : null;
}

function numericImdbId(imdbId) {
  const value = Number(imdbId.slice(2));
  if (!Number.isSafeInteger(value) || value < 1 || value > 0xffff_ffff) {
    throw new RangeError(`IMDb id cannot fit in catalog u32: ${imdbId}`);
  }
  return value;
}

function parseArgs(argv) {
  const options = { fixtures: false, kind: 'movie', maxOmdb: DATA_PIPELINE_CONFIG.defaultOmdbBudget, maxTmdb: DATA_PIPELINE_CONFIG.defaultTmdbBudget };
  for (const arg of argv) {
    if (arg === '--fixtures') options.fixtures = true;
    else if (arg.startsWith('--kind=')) options.kind = getMediaKind(arg.slice('--kind='.length)).id;
    else if (arg.startsWith('--max-omdb=')) options.maxOmdb = parseBudget(arg.slice('--max-omdb='.length), 'max-omdb');
    else if (arg.startsWith('--max-tmdb=')) options.maxTmdb = parseBudget(arg.slice('--max-tmdb='.length), 'max-tmdb');
    else throw new Error(`Unknown argument: ${arg}`);
  }
  return options;
}

function parseBudget(raw, name) {
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value < 0) throw new Error(`--${name} must be a non-negative integer.`);
  return value;
}

async function readOverrides() {
  try {
    const data = JSON.parse(await readFile(OVERRIDES_PATH, 'utf8'));
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('overrides.json must contain an object.');
    const sequel = data.sequel ?? {};
    if (!sequel || typeof sequel !== 'object' || Array.isArray(sequel)) throw new Error('overrides.sequel must be an object.');
    for (const [id, value] of Object.entries(sequel)) {
      if (!/^tt\d+$/.test(id) || typeof value !== 'boolean') throw new Error(`Invalid sequel override: ${id}`);
    }
    const exclude = data.exclude ?? [];
    if (!Array.isArray(exclude) || exclude.some((id) => !/^tt\d+$/.test(id))) throw new Error('overrides.exclude must be an array of IMDb ids.');
    return { sequel, exclude: new Set(exclude) };
  } catch (error) {
    if (error.code === 'ENOENT') return { sequel: {}, exclude: new Set() };
    throw error;
  }
}

function isCompleteCollection(parts, tmdbId) {
  return Array.isArray(parts)
    && parts.length > 0
    && parts.some((part) => Number(part.tmdbId) === Number(tmdbId))
    && parts.every((part) => Number.isSafeInteger(Number(part.tmdbId)) && Number.isFinite(Date.parse(part.releaseDate ?? '')));
}

/**
 * The two record shapes this pipeline joins. They are deliberately distinct:
 * a Candidate has no metascore/poster/age rating, an Enrichment has no
 * title/votes/rating. Domain rules that need both must receive a merged
 * record; isVisible()/compareMovies() throw when metascore is absent.
 *
 * @typedef {object} Candidate IMDb dataset row.
 * @property {string} imdbId
 * @property {string} title
 * @property {number} year
 * @property {string[]} genres
 * @property {number} rating
 * @property {number} votes
 *
 * @typedef {object} Enrichment Cached TMDB + OMDb data for one candidate.
 * @property {number} [tmdbId]
 * @property {string|null} [posterHash]
 * @property {number|null} [collectionId]
 * @property {object[]} [releases]
 * @property {string|null} [originalLanguage]
 * @property {number|null} [metascore]
 * @property {string|null} [rated]
 * @property {string|null} [overview] Synopsis in pt-BR (en-US fallback).
 */

/**
 * The Metascore lives in the OMDb enrichment, never on the IMDb candidate.
 * Every visibility/border decision must read it through here so the build
 * filter and the artifact validator evaluate exactly the same value.
 */
function normalizedMetascore(enrichment) {
  return Number.isInteger(enrichment?.metascore) ? enrichment.metascore : null;
}

function determineSequel(movie, enrichment, collection, overrides) {
  const tmdbId = enrichment.tmdbId;
  const parts = collection?.parts ?? [];
  // A complete TMDB collection is authoritative; when uncertain, explicit
  // per-IMDb-id overrides precede the shared title heuristic.
  if (tmdbId && isCompleteCollection(parts, tmdbId)) {
    return isSequelByCollection(parts, tmdbId, { title: movie.title });
  }
  if (Object.hasOwn(overrides.sequel, movie.imdbId)) return overrides.sequel[movie.imdbId];
  return isSequelByCollection([], tmdbId, { title: movie.title });
}

function makePosterBytes(movies) {
  const bytes = new Uint8Array(movies.length * CATALOG_BINARY.posterRecordBytes);
  for (let index = 0; index < movies.length; index += 1) {
    const hash = movies[index].posterHash;
    if (typeof hash === 'string' && /^[A-Za-z0-9_-]+$/.test(hash) && hash.length >= 1 && hash.length <= CATALOG_BINARY.posterRecordBytes) {
      for (let char = 0; char < hash.length; char += 1) bytes[index * CATALOG_BINARY.posterRecordBytes + char] = hash.charCodeAt(char);
    }
  }
  return bytes;
}

function createArtifacts(movies, topPopularIds, generatedAt = new Date(), kind = 'movie') {
  const columns = {
    ids: new Uint32Array(movies.length),
    votes: new Uint32Array(movies.length),
    genres: new Uint32Array(movies.length),
    years: new Uint16Array(movies.length),
    ratings: new Uint8Array(movies.length),
    metascores: new Uint8Array(movies.length),
    flags: new Uint8Array(movies.length),
  };
  const titles = [];
  for (let index = 0; index < movies.length; index += 1) {
    const movie = movies[index];
    columns.ids[index] = numericImdbId(movie.imdbId);
    columns.votes[index] = movie.votes;
    columns.genres[index] = genresToMask(movie.genres);
    columns.years[index] = movie.year;
    columns.ratings[index] = Math.round(movie.rating * 10);
    columns.metascores[index] = movie.metascore ?? 0;
    columns.flags[index] = movie.flags;
    titles.push(movie.title.replace(/[\r\n]+/g, ' ').replace(/\t/g, ' ').trim());
  }
  const catalogBytes = encode(columns);
  const titlesBytes = Buffer.from(titles.length ? `${titles.join('\n')}\n` : '', 'utf8');
  const postersBytes = makePosterBytes(movies);
  // Sidecars for the Kodi add-on and the synopsis hover. The site's initial
  // download ignores them; synopses are sharded so one hover fetches ~one
  // small file, never the whole text.
  const tmdbIdsBytes = new Uint8Array(movies.length * 4);
  const tmdbIdsView = new DataView(tmdbIdsBytes.buffer);
  for (let index = 0; index < movies.length; index += 1) {
    tmdbIdsView.setUint32(index * 4, movies[index].tmdbId ?? 0, true);
  }
  const synopsisShards = [];
  for (let start = 0; start < movies.length; start += SYNOPSIS_SHARD_SIZE) {
    const slice = movies.slice(start, start + SYNOPSIS_SHARD_SIZE);
    synopsisShards.push(encodeSynopsisShard(slice.map((movie) => movie.overview ?? '')));
  }
  const catalogHash = sha256(catalogBytes);
  const titlesHash = sha256(titlesBytes);
  const postersHash = sha256(postersBytes);
  const tmdbIdsHash = sha256(tmdbIdsBytes);
  const synopsisHashes = synopsisShards.map((bytes) => sha256(bytes));
  const versionBuilder = createHash('sha256')
    .update('catalog\0').update(catalogBytes)
    .update('titles\0').update(titlesBytes)
    .update('posters\0').update(postersBytes)
    .update('tmdb-ids\0').update(tmdbIdsBytes);
  for (const bytes of synopsisShards) versionBuilder.update('synopses\0').update(bytes);
  const versionHash = versionBuilder.digest('hex');
  const manifest = {
    formatVersion: CATALOG_BINARY.formatVersion,
    kind,
    version: versionHash,
    generatedAt: generatedAt.toISOString(),
    count: movies.length,
    genres: GENRE_NAMES,
    topPopularIds: [...topPopularIds].sort((a, b) => a - b),
    synopsisShardSize: SYNOPSIS_SHARD_SIZE,
    files: {
      catalog: `catalog.${catalogHash}.bin`,
      titles: `titles.${titlesHash}.txt`,
      posters: `posters.${postersHash}.bin`,
      tmdbIds: `tmdb-ids.${tmdbIdsHash}.bin`,
      synopses: synopsisHashes.map((hash, index) => `synopses-${String(index).padStart(4, '0')}.${hash}.bin`),
    },
    assignments: {
      genreBits: GENRE_NAMES,
      flags: {
        border: {
          none: BORDER_CODES.none,
          'white-gray': BORDER_CODES.whiteGray,
          purple: BORDER_CODES.purple,
          golden: BORDER_CODES.golden,
        },
        sequelBit: Math.log2(FLAG_LAYOUT.sequelMask),
        popularBit: Math.log2(FLAG_LAYOUT.popularMask),
        ageGroupShift: FLAG_LAYOUT.ageGroupShift,
        ageGroups: FLAG_LAYOUT.ageGroupCodes,
      },
    },
  };
  return { manifest, catalogBytes, titlesBytes, postersBytes, tmdbIdsBytes, synopsisShards };
}

async function publishArtifacts(artifacts, dataDir = DATA_DIR) {
  await mkdir(dataDir, { recursive: true });
  await writeFile(path.join(dataDir, artifacts.manifest.files.catalog), artifacts.catalogBytes);
  await writeFile(path.join(dataDir, artifacts.manifest.files.titles), artifacts.titlesBytes);
  await writeFile(path.join(dataDir, artifacts.manifest.files.posters), artifacts.postersBytes);
  await writeFile(path.join(dataDir, artifacts.manifest.files.tmdbIds), artifacts.tmdbIdsBytes);
  for (let index = 0; index < artifacts.synopsisShards.length; index += 1) {
    await writeFile(path.join(dataDir, artifacts.manifest.files.synopses[index]), artifacts.synopsisShards[index]);
  }
  const manifestTemp = path.join(dataDir, 'manifest.json.tmp');
  await writeFile(manifestTemp, `${JSON.stringify(artifacts.manifest, null, 2)}\n`, 'utf8');
  await rename(manifestTemp, path.join(dataDir, 'manifest.json'));
}

function providerFailureRate(stats) {
  return stats?.calls ? stats.failures / stats.calls : 0;
}

function addReportError(report, provider, error) {
  report.providerErrors[provider] ??= [];
  report.providerErrors[provider].push(error.message);
}

/** Injectable pipeline; fixtures and production use the same orchestration. */
export async function runBuild({
  providers,
  kind = 'movie',
  fixtures = false,
  maxOmdb = DATA_PIPELINE_CONFIG.defaultOmdbBudget,
  maxTmdb = DATA_PIPELINE_CONFIG.defaultTmdbBudget,
  now = new Date(),
  dataDir = null,
  cacheDir = CACHE_DIR,
  overrides = null,
  logger = console,
  publish = true,
} = {}) {
  if (!providers?.imdb || !providers?.tmdb || !providers?.omdb) {
    throw new TypeError('runBuild() requires imdb, tmdb and omdb providers.');
  }
  const mediaKind = getMediaKind(kind);
  const outputDir = dataDir ?? path.join(DATA_DIR, mediaKind.dataSubdir);
  const report = {
    funnel: {},
    unenriched: 0,
    providerErrors: {},
    sizes: {},
    published: false,
    aborted: false,
    kind: mediaKind.id,
  };
  const loadedOverrides = overrides ?? await readOverrides();
  const enrichmentPath = path.join(cacheDir, mediaKind.cacheFile);
  const collectionPath = path.join(cacheDir, 'collections.json');
  const enrichmentCache = await readJsonCache(enrichmentPath);
  const collectionCache = await readJsonCache(collectionPath);
  let enrichmentUpdates = 0;
  let collectionUpdates = 0;
  const checkpointEnrichment = async (force = false) => {
    if (force || enrichmentUpdates >= DATA_PIPELINE_CONFIG.cacheFlushBatchSize) {
      await writeJsonCache(enrichmentPath, enrichmentCache);
      enrichmentUpdates = 0;
    }
  };
  const checkpointCollections = async (force = false) => {
    if (!mediaKind.hasCollections) return;
    if (force || collectionUpdates >= DATA_PIPELINE_CONFIG.cacheFlushBatchSize) {
      await writeJsonCache(collectionPath, collectionCache);
      collectionUpdates = 0;
    }
  };

  let candidates;
  try {
    candidates = await providers.imdb.getCandidates();
  } catch (error) {
    addReportError(report, 'IMDb', error);
    report.aborted = true;
    report.abortReason = `IMDb dataset acquisition failed: ${error.message}`;
    printReport(report, { IMDb: providers.imdb.stats, TMDB: providers.tmdb.stats, OMDb: providers.omdb.stats }, logger);
    return report;
  }
  report.funnel.candidates = candidates.length;
  if (candidates.length === 0) {
    report.aborted = true;
    report.abortReason = 'IMDb datasets produced no qualifying candidates; retaining the previously published catalog.';
    printReport(report, { IMDb: providers.imdb.stats, TMDB: providers.tmdb.stats, OMDb: providers.omdb.stats }, logger);
    return report;
  }
  const filteredCandidates = candidates.filter((movie) => normalizeImdbId(movie.imdbId) && !loadedOverrides.exclude.has(movie.imdbId));
  report.funnel.afterOverrides = filteredCandidates.length;

  let popularImdbIds = [];
  try {
    popularImdbIds = await providers.tmdb.getMostPopularImdbIds();
  } catch (error) {
    addReportError(report, 'TMDB', error);
  }
  const topPopular = new Set(popularImdbIds.filter(normalizeImdbId));
  report.funnel.topPopular = topPopular.size;

  const queue = [...filteredCandidates].sort((a, b) => b.votes - a.votes || a.imdbId.localeCompare(b.imdbId));
  const enriched = [];
  let stopOmdb = Boolean(providers.omdb.dailyLimitReached);
  let stopTmdb = false;
  report.staleEnrichment = 0;
  report.excludedLanguage = 0;

  // Every candidate is visited. A provider budget that runs out only stops
  // further refreshes: entries already in the cache keep being used (even past
  // their TTL) so that an exhausted budget cannot silently shrink the catalog.
  for (const candidate of queue) {
    let cached = enrichmentCache[candidate.imdbId] ?? {};
    // Films in an excluded language (Hindi) are dropped before any further call.
    if (EXCLUDED_ORIGINAL_LANGUAGES.includes(cached.originalLanguage)) {
      report.excludedLanguage += 1;
      continue;
    }
    // Entries cached with an older TMDB schema lack the original language (and,
    // before schema 2, held a null poster for 26-character hashes): fetch again.
    const tmdbFresh = cached.tmdbSchema === TMDB_CACHE_SCHEMA
      && isProviderCacheFresh(cached, 'tmdb', candidate.year, now.getTime());
    const omdbFresh = isProviderCacheFresh(cached, 'omdb', candidate.year, now.getTime());
    const omdbBlocked = stopOmdb || providers.omdb.remainingCalls === 0;
    const tmdbBlocked = stopTmdb || providers.tmdb.remainingCalls === 0;

    // OMDb supplies the Metascore and age rating: a title never enriched by it
    // cannot be completed now, so do not spend TMDB calls on it either.
    if (!cached.omdbFetchedAt && omdbBlocked) {
      report.unenriched += 1;
      continue;
    }

    if (!tmdbFresh && !tmdbBlocked) {
      try {
        const tmdbResult = await providers.tmdb.getMovieByImdbId(candidate.imdbId);
        if (tmdbResult) {
          cached = mergeEnrichment(cached, {
            tmdbId: tmdbResult.tmdbId,
            posterHash: tmdbResult.posterHash,
            collectionId: tmdbResult.collectionId,
            releases: tmdbResult.releases ?? [],
            overview: tmdbResult.overview ?? null,
            tmdbFetchedAt: now.toISOString(),
            originalLanguage: tmdbResult.originalLanguage ?? null,
            tmdbSchema: TMDB_CACHE_SCHEMA,
          }, now);
          enrichmentCache[candidate.imdbId] = cached;
          enrichmentUpdates += 1;
          await checkpointEnrichment();
          if (EXCLUDED_ORIGINAL_LANGUAGES.includes(cached.originalLanguage)) {
            report.excludedLanguage += 1;
            continue;
          }
        }
      } catch (error) {
        if (error.name === 'RequestBudgetExceededError') stopTmdb = true;
        else addReportError(report, 'TMDB', error);
      }
    }

    if (!cached.tmdbId) {
      report.unenriched += 1;
      continue;
    }

    if (!omdbFresh && !omdbBlocked) {
      try {
        const omdbResult = await providers.omdb.getMovieByImdbId(candidate.imdbId);
        if (omdbResult?.limited) {
          stopOmdb = true;
        } else {
          cached = mergeEnrichment(cached, {
            metascore: omdbResult.metascore ?? null,
            rated: omdbResult.rated ?? null,
            omdbFetchedAt: now.toISOString(),
          }, now);
          enrichmentCache[candidate.imdbId] = cached;
          enrichmentUpdates += 1;
          await checkpointEnrichment();
        }
      } catch (error) {
        if (error.name === 'RequestBudgetExceededError') stopOmdb = true;
        else addReportError(report, 'OMDb', error);
      }
    }

    if (!cached.omdbFetchedAt) {
      report.unenriched += 1;
      continue;
    }
    if (!isProviderCacheFresh(cached, 'tmdb', candidate.year, now.getTime())
      || !isProviderCacheFresh(cached, 'omdb', candidate.year, now.getTime())) {
      report.staleEnrichment += 1;
    }
    enriched.push({ candidate, enrichment: cached });

    if (providers.omdb.dailyLimitReached) stopOmdb = true;
  }
  report.funnel.enriched = enriched.length;
  await checkpointEnrichment(true);

  // Series have no theatrical-only window: every enriched series is available.
  const available = mediaKind.requiresHomeAvailability
    ? enriched.filter((item) => isAvailableAtHome({ releases: item.enrichment.releases ?? [], today: now }))
    : enriched;
  report.funnel.availableAtHome = available.length;

  const visible = available.filter(({ candidate, enrichment }) => isVisible(
    { ...candidate, metascore: normalizedMetascore(enrichment) },
    { isTopPopular: topPopular.has(candidate.imdbId) },
  ));
  report.funnel.visible = visible.length;

  const derived = [];
  for (const { candidate, enrichment } of visible) {
    let collection = null;
    if (mediaKind.hasCollections && enrichment.collectionId) {
      if (!collectionCache[enrichment.collectionId]) {
        try {
          const parts = await providers.tmdb.getCollection(enrichment.collectionId);
          collectionCache[enrichment.collectionId] = { fetchedAt: now.toISOString(), parts };
          collectionUpdates += 1;
          await checkpointCollections();
        } catch (error) {
          if (error.name !== 'RequestBudgetExceededError') addReportError(report, 'TMDB', error);
        }
      }
      collection = collectionCache[enrichment.collectionId] ?? null;
    }
    const sequel = determineSequel(candidate, enrichment, collection, loadedOverrides);
    const metascore = normalizedMetascore(enrichment);
    const border = getBorderTier(candidate.rating, metascore);
    const ageGroup = getAgeGroup(enrichment.rated);
    const ageCode = FLAG_LAYOUT.ageGroupCodes[ageGroup];
    const flags = border | (sequel ? FLAG_LAYOUT.sequelMask : 0) | (topPopular.has(candidate.imdbId) ? FLAG_LAYOUT.popularMask : 0) | (ageCode << FLAG_LAYOUT.ageGroupShift);
    derived.push({
      ...candidate,
      id: numericImdbId(candidate.imdbId),
      metascore,
      rated: enrichment.rated,
      posterHash: enrichment.posterHash,
      tmdbId: Number.isSafeInteger(enrichment.tmdbId) ? enrichment.tmdbId : 0,
      overview: typeof enrichment.overview === 'string' && enrichment.overview ? enrichment.overview : null,
      sequel,
      border,
      ageGroup,
      flags,
    });
  }
  await checkpointCollections(true);
  derived.sort(compareMovies);
  report.funnel.catalog = derived.length;
  report.funnel.withSynopsis = derived.filter((movie) => movie.overview).length;

  if (filteredCandidates.length > 0 && report.unenriched === filteredCandidates.length && derived.length === 0) {
    report.aborted = true;
    report.abortReason = 'No candidate completed enrichment; retaining the previously published catalog.';
    printReport(report, { IMDb: providers.imdb.stats, TMDB: providers.tmdb.stats, OMDb: providers.omdb.stats }, logger);
    return report;
  }

  const providerStats = {
    IMDb: providers.imdb.stats,
    TMDB: providers.tmdb.stats,
    OMDb: providers.omdb.stats,
  };
  const rates = Object.fromEntries(Object.entries(providerStats).map(([name, stats]) => [name, providerFailureRate(stats)]));
  report.failureRates = rates;
  const excessiveFailures = Object.entries(rates).filter(([, rate]) => rate > DATA_PIPELINE_CONFIG.maxProviderFailureRate);
  if (excessiveFailures.length > 0) {
    report.aborted = true;
    report.abortReason = `Provider failure rate exceeded ${DATA_PIPELINE_CONFIG.maxProviderFailureRate}: ${excessiveFailures.map(([name, rate]) => `${name} ${(rate * 100).toFixed(1)}%`).join(', ')}`;
    printReport(report, providerStats, logger);
    return report;
  }

  const topPopularNumericIds = [...topPopular].map((imdbId) => numericImdbId(imdbId));
  const artifacts = createArtifacts(derived, topPopularNumericIds, now, mediaKind.id);
  const validation = await validateArtifacts(artifacts, { enforceSize: true });
  report.sizes = validation.sizes;
  if (publish) {
    await publishArtifacts(artifacts, outputDir);
    report.published = true;
  }
  printReport(report, providerStats, logger);
  return { ...report, artifacts };
}

export function printReport(report, providerStats = {}, logger = console) {
  logger.log(`\nAt Home Movie Explorer — build report (${report.kind ?? 'movie'})`);
  logger.log('Funnel:', JSON.stringify(report.funnel));
  logger.log(`Titles without complete enrichment: ${report.unenriched}`);
  if (report.excludedLanguage) logger.log(`Titles skipped because of an excluded original language: ${report.excludedLanguage}`);
  if (report.staleEnrichment) {
    logger.log(`Titles published from enrichment data older than its TTL (refresh budget exhausted or provider failed): ${report.staleEnrichment}`);
  }
  logger.log('Provider stats:', JSON.stringify(providerStats));
  if (report.failureRates) logger.log('Provider failure rates:', JSON.stringify(report.failureRates));
  logger.log('Provider errors:', JSON.stringify(report.providerErrors));
  if (Object.keys(report.sizes).length) {
    logger.log('File sizes:', JSON.stringify(report.sizes));
    if (report.sizes.warning) logger.log(`Warning: compressed catalog + titles exceed ${DATA_PIPELINE_CONFIG.compressedWarningBytes} bytes.`);
  }
  if (report.abortReason) logger.error(`Publication aborted: ${report.abortReason}`);
  logger.log(`Published: ${report.published ? 'yes' : 'no'}`);
}

export async function createProductionProviders(options) {
  const kind = options.kind ?? 'movie';
  return {
    imdb: createImdbDatasetsProvider({ kind }),
    tmdb: createTmdbProvider({ maxCalls: options.maxTmdb, kind }),
    omdb: createOmdbProvider({ maxCalls: options.maxOmdb }),
  };
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  let providers;
  if (options.fixtures) {
    const fixtureModule = await import('../tests/fixtures/providers.js');
    providers = fixtureModule.createFixtureProviders();
    const temporaryCache = await mkdtemp(path.join(os.tmpdir(), 'ahme-fixtures-cache-'));
    try {
      const result = await runBuild({
        ...options,
        providers,
        cacheDir: temporaryCache,
        publish: false,
        overrides: { sequel: {}, exclude: new Set() },
      });
      if (result.aborted) process.exitCode = 1;
    } finally {
      await rm(temporaryCache, { recursive: true, force: true });
    }
    return;
  }
  providers = await createProductionProviders(options);
  const result = await runBuild({ ...options, providers });
  if (result.aborted) process.exitCode = 1;
} 

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(`Catalog build failed: ${error.stack ?? error.message}`);
    process.exitCode = 1;
  });
}
