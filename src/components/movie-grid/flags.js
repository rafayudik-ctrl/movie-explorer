import { FLAG_LAYOUT } from '../../config/app.config.js';

/** Maps the low two catalog flag bits directly to the card border tier class. */
export function borderTierClassFromFlags(flags) {
  if (!Number.isInteger(flags) || flags < 0 || flags > 0xff) return '';
  const tier = flags & FLAG_LAYOUT.borderMask;
  return tier === 0 ? '' : `tier-${tier}`;
}
