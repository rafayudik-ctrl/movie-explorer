import { createGunzip } from 'node:zlib';
import { createInterface } from 'node:readline';
import { Readable } from 'node:stream';
import { createHttpClient } from '../lib/http-client.js';
import { CANDIDATE_MIN_VOTES, DATA_PIPELINE_CONFIG, getMediaKind, MIN_CATALOG_YEAR } from '../../src/config/app.config.js';

const DATASET_TIMEOUT_MS = DATA_PIPELINE_CONFIG.datasetTimeoutMs;

const DATASET_URLS = Object.freeze({
  basics: 'https://datasets.imdbws.com/title.basics.tsv.gz',
  ratings: 'https://datasets.imdbws.com/title.ratings.tsv.gz',
});

function parseTsvLine(line) {
  return line.split('\t');
}

/**
 * Stream a gzip-compressed IMDb TSV into row objects. The compressed or
 * decompressed dataset is never buffered as one large string or byte array.
 */
export async function* readGzipTsv(readable) {
  const gunzip = createGunzip();
  const source = readable instanceof Readable ? readable : Readable.from(readable);
  const forwardSourceError = (error) => gunzip.destroy(error);
  source.once('error', forwardSourceError);
  source.pipe(gunzip);
  const lines = createInterface({ input: gunzip, crlfDelay: Infinity });
  let headers = null;

  try {
    for await (const line of lines) {
      if (headers === null) {
        headers = parseTsvLine(line);
        continue;
      }
      if (!line) continue;
      const values = parseTsvLine(line);
      const row = {};
      for (let index = 0; index < headers.length; index += 1) row[headers[index]] = values[index] ?? '';
      yield row;
    }
    if (headers === null) throw new Error('IMDb TSV stream is empty; header row is missing.');
  } finally {
    lines.close();
    source.off('error', forwardSourceError);
    source.destroy();
    gunzip.destroy();
  }
}

/** IMDb dataset provider. Candidate rows are the only retained join output. */
export function createImdbDatasetsProvider({ fetchImpl = globalThis.fetch, urls = DATASET_URLS, kind = 'movie' } = {}) {
  const titleTypes = new Set(getMediaKind(kind).imdbTypes);
  const client = createHttpClient({
    provider: 'IMDb',
    fetchImpl,
    maxConcurrent: 2,
    maxCalls: 2,
    timeoutMs: DATASET_TIMEOUT_MS,
  });
  const stats = client.stats;
  stats.candidates = 0;

  async function getCandidates() {
    // Stream ratings into a compact lookup containing only qualifying vote rows.
    const ratingsById = new Map();
    await client.consumeResponse(urls.ratings, async (response) => {
      ratingsById.clear();
      if (!response.body) throw new Error(`IMDb dataset response has no streaming body: ${urls.ratings}`);
      const stream = Readable.fromWeb(response.body);
      for await (const row of readGzipTsv(stream)) {
        const votes = Number(row.numVotes);
        const rating = Number(row.averageRating);
        if (
          row.tconst?.startsWith('tt')
          && Number.isInteger(votes)
          && votes >= CANDIDATE_MIN_VOTES
          && Number.isFinite(rating)
          && rating >= 0
          && rating <= 10
        ) {
          ratingsById.set(row.tconst, { votes, rating });
        }
      }
    });

    // Stream basics and retain only rows intersecting the qualifying ratings map.
    const candidates = [];
    await client.consumeResponse(urls.basics, async (response) => {
      candidates.length = 0;
      if (!response.body) throw new Error(`IMDb dataset response has no streaming body: ${urls.basics}`);
      const stream = Readable.fromWeb(response.body);
      const currentYear = new Date().getUTCFullYear();
      for await (const row of readGzipTsv(stream)) {
        if (!titleTypes.has(row.titleType) || row.isAdult !== '0') continue;
        const year = Number(row.startYear);
        // Titles older than MIN_CATALOG_YEAR (1965) are never fetched nor listed.
        if (!Number.isInteger(year) || year < MIN_CATALOG_YEAR || year > currentYear) continue;
        const ratingData = ratingsById.get(row.tconst);
        if (!ratingData) continue;
        const rawTitle = row.primaryTitle && row.primaryTitle !== '\\N'
          ? row.primaryTitle
          : row.originalTitle && row.originalTitle !== '\\N' ? row.originalTitle : '';
        const title = rawTitle.replace(/[\r\n]+/g, ' ').trim();
        if (!title) continue;
        candidates.push({
          imdbId: row.tconst,
          title,
          year,
          genres: row.genres && row.genres !== '\\N' ? row.genres.split(',').filter(Boolean) : [],
          rating: ratingData.rating,
          votes: ratingData.votes,
        });
      }
    });
    stats.candidates = candidates.length;
    candidates.sort((a, b) => b.votes - a.votes || a.imdbId.localeCompare(b.imdbId));
    return candidates;
  }

  return Object.freeze({ getCandidates, stats });
}

export { DATASET_URLS };
