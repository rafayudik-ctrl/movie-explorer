import { RANKING_MISSING_METASCORE } from '../config/app.config.js';

function assertRankable(movie) {
  if (!movie || typeof movie !== 'object' || !Object.hasOwn(movie, 'metascore')) {
    throw new TypeError(
      'compareMovies() expects records with metascore present (null when unavailable); '
      + 'a bare IMDb candidate is not enough.',
    );
  }
}

/** Deterministic ordering: IMDb rating, votes, metascore (missing = -1), then id. */
export function compareMovies(a, b) {
  assertRankable(a);
  assertRankable(b);
  const ratingA = Number.isFinite(a.rating) ? a.rating : RANKING_MISSING_METASCORE;
  const ratingB = Number.isFinite(b.rating) ? b.rating : RANKING_MISSING_METASCORE;
  if (ratingA !== ratingB) return ratingB - ratingA;

  const votesA = Number.isFinite(a.votes) ? a.votes : RANKING_MISSING_METASCORE;
  const votesB = Number.isFinite(b.votes) ? b.votes : RANKING_MISSING_METASCORE;
  if (votesA !== votesB) return votesB - votesA;

  const metascoreA = Number.isFinite(a.metascore) && a.metascore > 0
    ? a.metascore
    : RANKING_MISSING_METASCORE;
  const metascoreB = Number.isFinite(b.metascore) && b.metascore > 0
    ? b.metascore
    : RANKING_MISSING_METASCORE;
  if (metascoreA !== metascoreB) return metascoreB - metascoreA;

  const idA = Number.isFinite(a.id) ? a.id : Number.MAX_SAFE_INTEGER;
  const idB = Number.isFinite(b.id) ? b.id : Number.MAX_SAFE_INTEGER;
  return idA - idB;
}

export function rankMovies(movies) {
  return [...movies].sort(compareMovies);
}
