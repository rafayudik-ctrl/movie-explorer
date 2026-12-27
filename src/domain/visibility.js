import { ALWAYS_SHOW_VOTES, VISIBILITY_RULES } from '../config/app.config.js';

function hasMetascore(value) {
  return Number.isFinite(value) && value > 0;
}

/**
 * The shape every visibility decision requires. `metascore` must be present
 * as a property (null when OMDb has none): a bare IMDb candidate does not
 * carry it, and silently treating "absent" as "missing" once let the build
 * filter and the artifact validator disagree (the tt5595168 failure).
 *
 * @typedef {object} VisibilityInput
 * @property {number} votes IMDb vote count.
 * @property {number} rating IMDb rating on the 0-10 scale.
 * @property {number|null} metascore Metascore, or null when unavailable.
 */

/** Pure visibility decision. User-selected filters are intentionally separate. */
export function isVisible(movie, { isTopPopular = false } = {}) {
  if (!movie || typeof movie !== 'object') {
    throw new TypeError('isVisible() expects a movie-like object.');
  }
  if (!Object.hasOwn(movie, 'metascore')
    || !Number.isFinite(movie.votes)
    || !Number.isFinite(movie.rating)) {
    throw new TypeError(
      'isVisible() expects { votes, rating, metascore } with metascore present '
      + '(null when unavailable); a bare IMDb candidate is not enough.',
    );
  }

  const votes = movie.votes;
  const rating = movie.rating;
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
