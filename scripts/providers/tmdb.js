import { CATALOG_BINARY, DATA_PIPELINE_CONFIG, EXCLUDED_ORIGINAL_LANGUAGES, getMediaKind, SYNOPSIS_MAX_CHARS, TOP_N_POPULAR } from '../../src/config/app.config.js';
import { createHttpClient, RequestBudgetExceededError } from '../lib/http-client.js';

const API_BASE = 'https://api.themoviedb.org/3';

function recordApplicationFailure(stats, message) {
  stats.successes = Math.max(0, stats.successes - 1);
  stats.failures += 1;
  if (stats.errors.length < 20) stats.errors.push(message);
}

function cleanPosterPath(posterPath) {
  if (typeof posterPath !== 'string') return null;
  const value = posterPath.replace(/^\//, '').replace(/\.jpg$/i, '');
  return /^[A-Za-z0-9_-]+$/.test(value) && value.length >= 1 && value.length <= CATALOG_BINARY.posterRecordBytes ? value : null;
}

function cleanOverview(value) {
  if (typeof value !== 'string') return null;
  const text = value.replace(/\s+/g, ' ').trim();
  if (!text) return null;
  return text.length > SYNOPSIS_MAX_CHARS ? `${text.slice(0, SYNOPSIS_MAX_CHARS - 1).trimEnd()}…` : text;
}

function summarizeReleases(results = []) {
  const releases = [];
  for (const region of results) {
    const regionCode = region?.iso_3166_1;
    if (!Array.isArray(region?.release_dates)) continue;
    for (const release of region.release_dates) {
      const date = release?.release_date?.slice(0, 10);
      const type = Number(release?.type);
      if (typeof regionCode === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date ?? '') && Number.isInteger(type)) {
        releases.push({ region: regionCode, type, date });
      }
    }
  }
  return releases;
}

export function createTmdbProvider({
  token = process.env.TMDB_TOKEN,
  fetchImpl = globalThis.fetch,
  maxCalls = DATA_PIPELINE_CONFIG.defaultTmdbBudget,
  maxConcurrent = DATA_PIPELINE_CONFIG.concurrency,
  kind = 'movie',
} = {}) {
  const mediaKind = getMediaKind(kind);
  const tmdbPath = mediaKind.tmdbPath;
  if (!token) throw new Error('TMDB_TOKEN is required in the environment to use the TMDB provider.');
  const client = createHttpClient({
    provider: 'TMDB',
    fetchImpl,
    maxCalls,
    maxConcurrent,
    headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
  });

  async function getMostPopularImdbIds() {
    const tmdbIds = [];
    for (let page = 1; page <= DATA_PIPELINE_CONFIG.popularPages; page += 1) {
      let data;
      try {
        data = await client.getJson(`${API_BASE}/${tmdbPath}/popular?page=${page}`);
      } catch (error) {
        if (error instanceof RequestBudgetExceededError) break;
        throw error;
      }
      if (!Array.isArray(data.results)) {
        const message = `TMDB popular page ${page} response is missing results.`;
        recordApplicationFailure(client.stats, message);
        throw new Error(message);
      }
      for (const movie of data.results) {
        if (Number.isSafeInteger(movie.id) && !tmdbIds.includes(movie.id)) tmdbIds.push(movie.id);
      }
      if (tmdbIds.length >= TOP_N_POPULAR) break;
    }

    const imdbIds = [];
    for (const tmdbId of tmdbIds) {
      if (imdbIds.length >= TOP_N_POPULAR || client.remainingCalls <= 0) break;
      try {
        const external = await client.getJson(`${API_BASE}/${tmdbPath}/${tmdbId}/external_ids`);
        if (typeof external.imdb_id === 'string' && /^tt\d+$/.test(external.imdb_id)) imdbIds.push(external.imdb_id);
      } catch (error) {
        if (error instanceof RequestBudgetExceededError) break;
        // One popular-title mapping failure must not discard other popular ids.
      }
    }
    return [...new Set(imdbIds)].slice(0, TOP_N_POPULAR);
  }

  async function getMovieByImdbId(imdbId) {
    const find = await client.getJson(`${API_BASE}/find/${encodeURIComponent(imdbId)}?external_source=imdb_id`);
    const findResults = find[mediaKind.tmdbFindKey];
    if (!Array.isArray(findResults)) {
      const message = `TMDB find response is missing ${mediaKind.tmdbFindKey} for ${imdbId}.`;
      recordApplicationFailure(client.stats, message);
      throw new Error(message);
    }
    const match = findResults[0];
    if (!match || !Number.isSafeInteger(match.id)) return null;

    const originalLanguage = typeof match.original_language === 'string' ? match.original_language.toLowerCase() : null;
    if (originalLanguage && EXCLUDED_ORIGINAL_LANGUAGES.includes(originalLanguage)) {
      // Excluded language: the film is dropped, so the details call is skipped.
      return { tmdbId: match.id, originalLanguage, posterHash: null, collectionId: null, releases: [], overview: null };
    }

    // The synopsis rides on this same details call, in pt-BR; titles without
    // a Portuguese overview fall back to English with one extra call.
    const detailsQuery = mediaKind.hasCollections
      ? '?language=pt-BR&append_to_response=release_dates'
      : '?language=pt-BR';
    const details = await client.getJson(`${API_BASE}/${tmdbPath}/${match.id}${detailsQuery}`);
    if (!Number.isSafeInteger(details.id) || details.id !== match.id) {
      const message = `TMDB movie details returned an invalid id for ${imdbId}.`;
      recordApplicationFailure(client.stats, message);
      throw new Error(message);
    }
    const collectionId = mediaKind.hasCollections && Number.isSafeInteger(details.belongs_to_collection?.id)
      ? details.belongs_to_collection.id
      : null;
    const releases = summarizeReleases(details.release_dates?.results ?? []);
    const releaseDate = details.release_date ?? details.first_air_date;
    if (typeof releaseDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(releaseDate)) {
      releases.push({ region: '', type: 0, date: releaseDate });
    }
    let overview = cleanOverview(details.overview);
    if (!overview && client.remainingCalls > 0) {
      try {
        const english = await client.getJson(`${API_BASE}/${tmdbPath}/${match.id}?language=en-US`);
        overview = cleanOverview(english.overview);
      } catch (error) {
        if (error.name !== 'RequestBudgetExceededError') throw error;
      }
    }
    return {
      tmdbId: details.id,
      originalLanguage: originalLanguage ?? (typeof details.original_language === 'string' ? details.original_language.toLowerCase() : null),
      posterHash: cleanPosterPath(details.poster_path),
      collectionId,
      releases,
      overview,
    };
  }

  async function getCollection(collectionId) {
    const data = await client.getJson(`${API_BASE}/collection/${collectionId}`);
    if (!Array.isArray(data.parts)) {
      const message = `TMDB collection ${collectionId} response is missing parts.`;
      recordApplicationFailure(client.stats, message);
      throw new Error(message);
    }
    return data.parts.map((part) => ({
      tmdbId: part.id,
      releaseDate: part.release_date || null,
    }));
  }

  return Object.freeze({
    getMostPopularImdbIds,
    getMovieByImdbId,
    getCollection,
    stats: client.stats,
    get remainingCalls() { return client.remainingCalls; },
  });
}
