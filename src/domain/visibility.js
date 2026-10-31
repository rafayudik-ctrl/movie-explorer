import { ALWAYS_SHOW_VOTES, VISIBILITY_RULES } from '../config/app.config.js';

function hasMetascore(value) {
  return Number.isFinite(value) && value > 0;
}

/** Pure visibility decision. User-selected filters are intentionally separate. */
export function isVisible(movie, { isTopPopular = false } = {}) {
  if (!movie || typeof movie !== 'object') {
    throw new TypeError('isVisible() expects a movie-like object.');
  }

  const votes = Number.isFinite(movie.votes) ? movie.votes : 0;
  const rating = Number.isFinite(movie.rating) ? movie.rating : 0;
  const metascoreAvailable = hasMetascore(movie.metascore);
  const metascore = metascoreAvailable ? movie.metascore : null;

  // Positive rules have precedence over every hidden rule.
  if (votes >= ALWAYS_SHOW_VOTES) return true;
  if (isTopPopular && rating >= VISIBILITY_RULES.topPopularVisibleMinRating) return true;

  if (
    votes < VISIBILITY_RULES.missingMetascoreMaxVotesExclusive
    && !metascoreAvailable
  ) {
    return false;
  }

  if (
    metascoreAvailable
    && metascore <= VISIBILITY_RULES.lowMetascoreMaxInclusive
    && rating <= VISIBILITY_RULES.lowRatingMaxInclusive
  ) {
    return false;
  }

  if (
    isTopPopular
    && rating <= VISIBILITY_RULES.lowRatingMaxInclusive
    && votes < VISIBILITY_RULES.topPopularLowRatingMaxVotesExclusive
  ) {
    return false;
  }

  if (
    metascoreAvailable
    && metascore <= VISIBILITY_RULES.veryLowMetascoreMaxInclusive
  ) {
    return false;
  }

  return true;
}
