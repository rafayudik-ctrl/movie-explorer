import { CLIENT_CONFIG, CLIENT_DEFAULT_FILTERS, GENRE_NAMES } from '../../config/app.config.js';

const ANIMATION_INDEX = GENRE_NAMES.indexOf('Animation');
const ANIMATION_MASK = (1 << ANIMATION_INDEX) >>> 0;

/** Same idea as anti-comedy: hides Animation unless Animation is explicitly selected. */
export const antiAnimationFilter = Object.freeze({
  id: 'antiAnimation',
  defaults: CLIENT_DEFAULT_FILTERS.antiAnimation,
  cost: CLIENT_CONFIG.filterCosts.antiAnimation,
  normalize(state) {
    return state !== false;
  },
  isActive(state) {
    return state.antiAnimation && !state.genres.includes('Animation');
  },
  compile(state, columns) {
    if (!state.antiAnimation || state.genres.includes('Animation')) return null;
    return (index) => ((columns.genres[index] & ANIMATION_MASK) >>> 0) === 0;
  },
});

export default antiAnimationFilter;
