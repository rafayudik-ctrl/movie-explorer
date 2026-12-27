import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { gzip as gzipCallback } from 'node:zlib';
import { promisify } from 'node:util';
import {
  BORDER_CODES,
  CANDIDATE_MIN_VOTES,
  CATALOG_BINARY,
  DATA_PIPELINE_CONFIG,
  FLAG_LAYOUT,
  GENRE_NAMES,
  MIN_CATALOG_YEAR,
  SYNOPSIS_MAX_CHARS,
  SYNOPSIS_SHARD_SIZE,
} from '../src/config/app.config.js';
import { getBorderTier } from '../src/domain/borders.js';
import { compareMovies } from '../src/domain/ranking.js';
import { isVisible } from '../src/domain/visibility.js';
import { decode } from '../src/shared/catalog-format.js';
import { decodeSynopsisShard, getSynopsis } from '../src/shared/synopses-format.js';

const gzip = promisify(gzipCallback);
const HASH = /^[a-f0-9]{64}$/;

function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

function assertAssetName(name, prefix, extension) {
  if (typeof name !== 'string' || path.basename(name) !== name) throw new Error(`Invalid asset name: ${String(name)}`);
  const match = new RegExp(`^${prefix}\\.([a-f0-9]{64})\\.${extension}$`).exec(name);
  if (!match || !HASH.test(match[1])) throw new Error(`Invalid content-addressed filename: ${name}`);
  return match[1];
}

function countLines(text) {
  if (text.length === 0) return 0;
  if (text.includes('\r')) throw new Error('titles must use LF line endings.');
  return text.endsWith('\n') ? text.slice(0, -1).split('\n').length : text.split('\n').length;
}

function validatePosterBytes(bytes, count) {
  if (bytes.byteLength !== count * CATALOG_BINARY.posterRecordBytes) {
    throw new Error(`Poster count mismatch: ${bytes.byteLength} bytes for ${count} records.`);
  }
  for (let offset = 0; offset < bytes.length; offset += CATALOG_BINARY.posterRecordBytes) {
    const record = bytes.subarray(offset, offset + CATALOG_BINARY.posterRecordBytes);
    if (record.every((byte) => byte === 0)) continue;
    // Hashes are 26 or 27 characters (older TMDB posters have 26), zero-padded.
    let used = record.length;
    while (used > 0 && record[used - 1] === 0) used -= 1;
    const value = String.fromCharCode(...record.subarray(0, used));
    if (!/^[A-Za-z0-9_-]+$/.test(value)) {
      throw new Error(`Invalid poster hash at record ${offset / CATALOG_BINARY.posterRecordBytes}.`);
    }
  }
}

function assertManifestShape(manifest) {
  if (manifest.formatVersion !== CATALOG_BINARY.formatVersion) throw new Error('Manifest formatVersion mismatch.');
  if (!Number.isInteger(manifest.count) || manifest.count < 0) throw new Error('Invalid manifest count.');
  if (typeof manifest.generatedAt !== 'string' || !/^\d{4}-\d{2}-\d{2}T.+Z$/.test(manifest.generatedAt) || !Number.isFinite(Date.parse(manifest.generatedAt))) {
    throw new Error('Manifest generatedAt must be an ISO-8601 UTC timestamp.');
  }
  if (!Array.isArray(manifest.genres) || JSON.stringify(manifest.genres) !== JSON.stringify(GENRE_NAMES)) {
    throw new Error('Manifest genres do not match the configured bit order.');
  }
  if (!Array.isArray(manifest.topPopularIds) || manifest.topPopularIds.some((id) => !Number.isInteger(id) || id < 1 || id > 0xffff_ffff)) {
    throw new Error('Manifest topPopularIds must be an array of numeric IMDb ids.');
  }
  if (new Set(manifest.topPopularIds).size !== manifest.topPopularIds.length) {
    throw new Error('Manifest topPopularIds must not contain duplicates.');
  }
  if (!manifest.files || typeof manifest.files !== 'object') throw new Error('Manifest files object is missing.');
  const expectedAssignments = {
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
  };
  if (JSON.stringify(manifest.assignments) !== JSON.stringify(expectedAssignments)) {
    throw new Error('Manifest assignments do not match the configured binary contract.');
  }
  assertAssetName(manifest.files.catalog, 'catalog', 'bin');
  assertAssetName(manifest.files.titles, 'titles', 'txt');
  assertAssetName(manifest.files.posters, 'posters', 'bin');
  // Sidecars (Kodi TMDB ids, synopsis shards) are optional so manifests
  // published before them still validate; when present they are strict.
  if (manifest.files.tmdbIds !== undefined) assertAssetName(manifest.files.tmdbIds, 'tmdb-ids', 'bin');
  if (manifest.files.synopses !== undefined) {
    if (manifest.synopsisShardSize !== SYNOPSIS_SHARD_SIZE) {
      throw new Error('Manifest synopsisShardSize does not match the configured shard size.');
    }
    if (!Array.isArray(manifest.files.synopses)) throw new Error('Manifest files.synopses must be an array.');
    manifest.files.synopses.forEach((name, index) => {
      assertAssetName(name, `synopses-${String(index).padStart(4, '0')}`, 'bin');
    });
  }
  if (!HASH.test(manifest.version ?? '')) throw new Error('Manifest version must be a SHA-256 digest.');
}

export async function validateArtifacts(artifacts, { enforceSize = true } = {}) {
  const { manifest, catalogBytes, titlesBytes, postersBytes, tmdbIdsBytes, synopsisShards } = artifacts;
  assertManifestShape(manifest);
  const decoded = decode(catalogBytes);
  if (decoded.count !== manifest.count) throw new Error('Catalog count does not match manifest count.');
  const titles = new TextDecoder('utf-8', { fatal: true }).decode(titlesBytes);
  if (countLines(titles) !== manifest.count) throw new Error('Titles line count does not match manifest count.');
  validatePosterBytes(postersBytes, manifest.count);

  const expectedHashes = {
    catalog: assertAssetName(manifest.files.catalog, 'catalog', 'bin'),
    titles: assertAssetName(manifest.files.titles, 'titles', 'txt'),
    posters: assertAssetName(manifest.files.posters, 'posters', 'bin'),
  };
  for (const [label, bytes] of Object.entries({ catalog: catalogBytes, titles: titlesBytes, posters: postersBytes })) {
    if (sha256(bytes) !== expectedHashes[label]) throw new Error(`${label} content hash does not match its filename.`);
  }

  const hasTmdbIds = manifest.files.tmdbIds !== undefined;
  const hasSynopses = manifest.files.synopses !== undefined;
  if (hasTmdbIds) {
    if (!tmdbIdsBytes || tmdbIdsBytes.byteLength !== manifest.count * 4) {
      throw new Error(`tmdb-ids size mismatch: ${tmdbIdsBytes?.byteLength} bytes for ${manifest.count} records.`);
    }
    if (sha256(tmdbIdsBytes) !== assertAssetName(manifest.files.tmdbIds, 'tmdb-ids', 'bin')) {
      throw new Error('tmdb-ids content hash does not match its filename.');
    }
    const view = new DataView(tmdbIdsBytes.buffer, tmdbIdsBytes.byteOffset, tmdbIdsBytes.byteLength);
    const seenTmdbIds = new Set();
    for (let index = 0; index < manifest.count; index += 1) {
      const tmdbId = view.getUint32(index * 4, true);
      if (tmdbId !== 0 && seenTmdbIds.has(tmdbId)) throw new Error(`Duplicate TMDB id ${tmdbId} at index ${index}.`);
      seenTmdbIds.add(tmdbId);
    }
  }
  if (hasSynopses) {
    const expectedShards = Math.ceil(manifest.count / SYNOPSIS_SHARD_SIZE);
    if (!Array.isArray(synopsisShards) || synopsisShards.length !== expectedShards
      || manifest.files.synopses.length !== expectedShards) {
      throw new Error(`Synopsis shard count mismatch: expected ${expectedShards} shards for ${manifest.count} records.`);
    }
    for (let shardIndex = 0; shardIndex < expectedShards; shardIndex += 1) {
      const bytes = synopsisShards[shardIndex];
      const name = `synopses-${String(shardIndex).padStart(4, '0')}`;
      if (sha256(bytes) !== assertAssetName(manifest.files.synopses[shardIndex], name, 'bin')) {
        throw new Error(`${name} content hash does not match its filename.`);
      }
      const shard = decodeSynopsisShard(bytes);
      const expectedCount = Math.min(SYNOPSIS_SHARD_SIZE, manifest.count - shardIndex * SYNOPSIS_SHARD_SIZE);
      if (shard.count !== expectedCount) {
        throw new Error(`${name} has ${shard.count} records; expected ${expectedCount}.`);
      }
      for (let local = 0; local < shard.count; local += 1) {
        const text = getSynopsis(shard, local);
        if (text !== null && (text.includes('\0') || text.length > SYNOPSIS_MAX_CHARS)) {
          throw new Error(`Invalid synopsis at shard ${shardIndex} index ${local}.`);
        }
      }
    }
  }

  const versionBuilder = createHash('sha256')
    .update('catalog\0').update(catalogBytes)
    .update('titles\0').update(titlesBytes)
    .update('posters\0').update(postersBytes);
  if (hasTmdbIds) versionBuilder.update('tmdb-ids\0').update(tmdbIdsBytes);
  if (hasSynopses) for (const bytes of synopsisShards) versionBuilder.update('synopses\0').update(bytes);
  const version = versionBuilder.digest('hex');
  if (version !== manifest.version) throw new Error('Manifest version does not match the combined content hash.');

  const popularIds = new Set(manifest.topPopularIds);
  const maxGenreMask = GENRE_NAMES.length === 32 ? 0xffff_ffff : (2 ** GENRE_NAMES.length) - 1;
  let previous = null;
  const seen = new Set();
  for (let index = 0; index < decoded.count; index += 1) {
    const movie = {
      id: decoded.ids[index],
      votes: decoded.votes[index],
      rating: decoded.ratings[index] / 10,
      metascore: decoded.metascores[index] || null,
    };
    if (movie.id === 0 || seen.has(movie.id)) throw new Error(`Invalid or duplicate IMDb numeric id at index ${index}.`);
    seen.add(movie.id);
    if (movie.votes < CANDIDATE_MIN_VOTES) throw new Error(`Votes below candidate threshold at index ${index}.`);
    if (decoded.years[index] < MIN_CATALOG_YEAR || decoded.years[index] > new Date().getUTCFullYear()) {
      throw new Error(`Year outside allowed range at index ${index}.`);
    }
    if (decoded.ratings[index] > 100) throw new Error(`IMDb rating outside 0–10 at index ${index}.`);
    if (decoded.metascores[index] > 100) throw new Error(`Metascore outside 0–100 at index ${index}.`);
    if ((decoded.genres[index] & ~maxGenreMask) !== 0) throw new Error(`Unknown genre bits at index ${index}.`);

    const flags = decoded.flags[index];
    if ((flags & 0b1100_0000) !== 0) throw new Error(`Reserved flag bits are set at index ${index}.`);
    const border = flags & FLAG_LAYOUT.borderMask;
    const ageCode = (flags & FLAG_LAYOUT.ageGroupMask) >> FLAG_LAYOUT.ageGroupShift;
    if (border > BORDER_CODES.golden || ageCode > FLAG_LAYOUT.ageGroupCodes.adult) {
      throw new Error(`Invalid packed flag value at index ${index}.`);
    }
    if (border !== getBorderTier(movie.rating, movie.metascore)) {
      throw new Error(`Border flag mismatch at index ${index}.`);
    }
    if (!isVisible(movie, { isTopPopular: popularIds.has(movie.id) })) {
      throw new Error(
        `Hidden-rule violation at index ${index} (IMDb id ${movie.id}, votes ${movie.votes}, `
        + `rating ${movie.rating.toFixed(1)}, metascore ${movie.metascore ?? 'none'}, `
        + `topPopular ${popularIds.has(movie.id)}).`,
      );
    }
    if (previous && compareMovies(previous, movie) > 0) throw new Error(`Catalog is not sorted at index ${index}.`);
    previous = movie;
  }

  const [catalogGzip, titlesGzip, postersGzip] = await Promise.all([
    gzip(catalogBytes), gzip(titlesBytes), gzip(postersBytes),
  ]);
  const sizes = {
    catalog: { raw: catalogBytes.byteLength, gzip: catalogGzip.byteLength },
    titles: { raw: titlesBytes.byteLength, gzip: titlesGzip.byteLength },
    posters: { raw: postersBytes.byteLength, gzip: postersGzip.byteLength },
    catalogAndTitlesGzip: catalogGzip.byteLength + titlesGzip.byteLength,
  };
  if (hasTmdbIds) {
    sizes.tmdbIds = { raw: tmdbIdsBytes.byteLength, gzip: (await gzip(tmdbIdsBytes)).byteLength };
  }
  if (hasSynopses) {
    const shardGzips = await Promise.all(synopsisShards.map((bytes) => gzip(bytes)));
    sizes.synopses = {
      shards: synopsisShards.length,
      raw: synopsisShards.reduce((sum, bytes) => sum + bytes.byteLength, 0),
      gzip: shardGzips.reduce((sum, bytes) => sum + bytes.byteLength, 0),
      largestShardGzip: Math.max(0, ...shardGzips.map((bytes) => bytes.byteLength)),
    };
  }
  if (sizes.catalogAndTitlesGzip > DATA_PIPELINE_CONFIG.compressedLimitBytes && enforceSize) {
    throw new Error(`Compressed catalog + titles exceed ${DATA_PIPELINE_CONFIG.compressedLimitBytes} bytes.`);
  }
  sizes.warning = sizes.catalogAndTitlesGzip > DATA_PIPELINE_CONFIG.compressedWarningBytes;
  return { count: decoded.count, sizes };
}

export async function validateDataDirectory(dataDir = fileURLToPath(new URL('../public/data/', import.meta.url))) {
  const manifest = JSON.parse(await readFile(path.join(dataDir, 'manifest.json'), 'utf8'));
  assertManifestShape(manifest);
  const [catalogBytes, titlesBytes, postersBytes, tmdbIdsBytes, synopsisShards] = await Promise.all([
    readFile(path.join(dataDir, manifest.files.catalog)),
    readFile(path.join(dataDir, manifest.files.titles)),
    readFile(path.join(dataDir, manifest.files.posters)),
    manifest.files.tmdbIds ? readFile(path.join(dataDir, manifest.files.tmdbIds)) : undefined,
    manifest.files.synopses
      ? Promise.all(manifest.files.synopses.map((name) => readFile(path.join(dataDir, name))))
      : undefined,
  ]);
  return validateArtifacts({ manifest, catalogBytes, titlesBytes, postersBytes, tmdbIdsBytes, synopsisShards });
}

async function validateFixtures() {
  const [{ runBuild }, { createFixtureProviders }] = await Promise.all([
    import('./build-catalog.js'),
    import('../tests/fixtures/providers.js'),
  ]);
  const temporaryRoot = await mkdtemp(path.join(os.tmpdir(), 'ahme-fixture-validation-'));
  try {
    const report = await runBuild({
      providers: createFixtureProviders(),
      cacheDir: path.join(temporaryRoot, 'cache'),
      dataDir: path.join(temporaryRoot, 'data'),
      overrides: { sequel: {}, exclude: new Set() },
      publish: false,
      logger: { log() {}, warn() {}, error() {} },
    });
    if (report.aborted || !report.artifacts) throw new Error(report.abortReason ?? 'Fixture pipeline did not produce artifacts.');
    const result = await validateArtifacts(report.artifacts);
    console.log(`Fixture data validation passed: ${result.count} synthetic catalog rows (not published).`);
    console.log('Sizes:', JSON.stringify(result.sizes));
    if (result.sizes.warning) console.warn(`Warning: compressed catalog + titles exceed ${DATA_PIPELINE_CONFIG.compressedWarningBytes} bytes.`);
  } finally {
    await rm(temporaryRoot, { recursive: true, force: true });
  }
}

async function main() {
  const args = process.argv.slice(2);
  if (args.length === 1 && args[0] === '--fixtures') {
    await validateFixtures();
    return;
  }
  if (args.some((arg) => arg.startsWith('--'))) throw new Error(`Unknown validation argument: ${args.join(' ')}`);
  const dataDir = path.resolve(args[0] ?? fileURLToPath(new URL('../public/data/', import.meta.url)));
  const result = await validateDataDirectory(dataDir);
  console.log(`Data validation passed: ${result.count} catalog rows.`);
  console.log('Sizes:', JSON.stringify(result.sizes));
  if (result.sizes.warning) console.warn(`Warning: compressed catalog + titles exceed ${DATA_PIPELINE_CONFIG.compressedWarningBytes} bytes.`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(`Data validation failed: ${error.stack ?? error.message}`);
    process.exitCode = 1;
  });
}
