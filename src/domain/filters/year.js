import { CLIENT_CONFIG, CLIENT_DEFAULT_FILTERS, MIN_RELEASE_YEAR } from '../../config/app.config.js';

function currentYear() {
  return new Date().getFullYear();
}

export const yearFilter = Object.freeze({
  id: 'year',
  defaults: CLIENT_DEFAULT_FILTERS.year,
  cost: CLIENT_CONFIG.filterCosts.year,
  normalize(state) {
    const fallback = CLIENT_DEFAULT_FILTERS.year;
    if (!state || typeof state !== 'object' || Array.isArray(state)) return { ...fallback };
    const latest = currentYear();
    let min = Number.isInteger(state.min) ? state.min : fallback.min;
    let max = state.max === null || state.max === undefined
      ? null
      : (Number.isInteger(state.max) ? state.max : fallback.max);
    if (min < MIN_RELEASE_YEAR || min > latest) min = fallback.min;
    if (max !== null && (max < MIN_RELEASE_YEAR || max > latest)) max = fallback.max;
    if (max !== null && min > max) return { ...fallback };
    return { min, max };
  },
  isActive(state) {
    return state.year.min > MIN_RELEASE_YEAR || state.year.max !== null;
  },
  compile(state, columns) {
    const { min, max } = state.year;
    if (min <= MIN_RELEASE_YEAR && max === null) return null;
    return (index) => {
      const year = columns.years[index];
      if (min > MIN_RELEASE_YEAR && year < min) return false;
      if (max !== null && year > max) return false;
      return true;
    };
  },
});

export default yearFilter;
