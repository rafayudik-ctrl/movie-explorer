import { BORDER_TIERS } from '../config/app.config.js';

/**
 * Returns 0 (none), 1 (white-gray), 2 (purple), or 3 (golden).
 * Tiers are checked from the highest down; the first tier whose rating and
 * Metascore minimums are both met wins.
 */
export function getBorderTier(rating, metascore) {
  if (!Number.isFinite(rating) || !Number.isFinite(metascore) || metascore <= 0) {
    return 0;
  }

  for (const tier of BORDER_TIERS) {
    if (rating >= tier.minRating && metascore >= tier.minMetascore) return tier.code;
  }

  return 0;
}
