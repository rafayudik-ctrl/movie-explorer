import { FLAG_LAYOUT } from '../../config/app.config.js';

export const BORDER_CLASSES = Object.freeze(['tier-1', 'tier-2', 'tier-3', 'tier-popular']);

/**
 * Maps catalog flag bits to the card border class. The "most popular" bit
 * (sanguine red) takes precedence over the rating/Metascore tier in bits 0–1.
 */
export function borderTierClassFromFlags(flags) {
  if (!Number.isInteger(flags) || flags < 0 || flags > 0xff) return '';
  if ((flags & FLAG_LAYOUT.popularMask) !== 0) return 'tier-popular';
  const tier = flags & FLAG_LAYOUT.borderMask;
  return tier === 0 ? '' : `tier-${tier}`;
}
