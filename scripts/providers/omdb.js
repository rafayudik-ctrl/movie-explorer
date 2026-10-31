import { DATA_PIPELINE_CONFIG } from '../../src/config/app.config.js';
import { createHttpClient } from '../lib/http-client.js';

function recordApplicationFailure(stats, message) {
  stats.successes = Math.max(0, stats.successes - 1);
  stats.failures += 1;
  if (stats.errors.length < 20) stats.errors.push(message);
}

function nullableValue(value) {
  if (typeof value !== 'string' || value.trim() === '' || value.trim().toUpperCase() === 'N/A') return null;
  return value.trim();
}

export function createOmdbProvider({
  apiKey = process.env.OMDB_KEY,
  fetchImpl = globalThis.fetch,
  maxCalls = DATA_PIPELINE_CONFIG.defaultOmdbBudget,
} = {}) {
  if (!apiKey) throw new Error('OMDB_KEY is required in the environment to use the OMDb provider.');
  const client = createHttpClient({ provider: 'OMDb', fetchImpl, maxCalls });
  client.stats.rateLimitStops = 0;
  let dailyLimitReached = false;

  async function getMovieByImdbId(imdbId) {
    if (dailyLimitReached) return { limited: true };
    const url = new URL('https://www.omdbapi.com/');
    url.searchParams.set('i', imdbId);
    url.searchParams.set('apikey', apiKey);
    try {
      const data = await client.getJson(url.toString());
      if (data.Response === 'False') {
        const message = String(data.Error ?? 'Unknown OMDb error');
        if (/request limit reached|daily limit|limit reached/i.test(message)) {
          dailyLimitReached = true;
          client.stats.rateLimitStops += 1;
          return { limited: true };
        }
        const errorMessage = `OMDb rejected ${imdbId}: ${message}`;
        recordApplicationFailure(client.stats, errorMessage);
        throw new Error(errorMessage);
      }
      const metascoreText = nullableValue(data.Metascore);
      const metascoreValue = metascoreText === null ? null : Number(metascoreText);
      if (metascoreText !== null && (!Number.isInteger(metascoreValue) || metascoreValue < 0 || metascoreValue > 100)) {
        const errorMessage = `OMDb returned an invalid Metascore for ${imdbId}: ${metascoreText}`;
        recordApplicationFailure(client.stats, errorMessage);
        throw new Error(errorMessage);
      }
      return {
        limited: false,
        metascore: Number.isInteger(metascoreValue) && metascoreValue >= 0 && metascoreValue <= 100
          ? metascoreValue
          : null,
        rated: nullableValue(data.Rated),
      };
    } catch (error) {
      // OMDb answers HTTP 401 "Request limit reached!" when the daily quota is
      // spent; a 401 with any other body is a genuinely invalid key.
      const quotaExhausted = error.status === 401 && /limit reached/i.test(error.body ?? '');
      if (error.status === 429 || quotaExhausted) {
        // A final 429 is a graceful provider throttle, not a data/provider failure.
        client.stats.failures = Math.max(0, client.stats.failures - 1);
        if (client.stats.errors.length) client.stats.errors.pop();
        client.stats.rateLimitStops += 1;
        dailyLimitReached = true;
        return { limited: true };
      }
      if (/request limit reached|daily limit|limit reached/i.test(error.message)) {
        client.stats.rateLimitStops += 1;
        dailyLimitReached = true;
        return { limited: true };
      }
      throw error;
    }
  }

  return Object.freeze({
    getMovieByImdbId,
    get dailyLimitReached() { return dailyLimitReached; },
    stats: client.stats,
    get remainingCalls() { return client.remainingCalls; },
  });
}
