import { genresToMask } from '../genres.js';
import { CLIENT_CONFIG, CLIENT_DEFAULT_FILTERS, GENRE_NAMES } from '../../config/app.config.js';

const KNOWN_GENRES = new Set(GENRE_NAMES);

/** Genres the user turned "STOP red": movies having any of them are hidden. */
export const genresExcludedFilter = Object.freeze({
  id: 'excludedGenres',
  defaults: CLIENT_DEFAULT_FILTERS.excludedGenres,
  cost: CLIENT_CONFIG.filterCosts.genresExcluded,
  normalize(state) {
    if (!Array.isArray(state)) return [];
    return [...new Set(state.filter((item) => typeof item === 'string').map((item) => item.trim()).filter((item) => KNOWN_GENRES.has(item)))];
  },
  isActive(state) {
    return state.excludedGenres.some((genre) => !state.genres.includes(genre));
  },
  compile(state, columns) {
    const effective = state.excludedGenres.filter((genre) => !state.genres.includes(genre));
    if (effective.length === 0) return null;
    const mask = genresToMask(effective);
    return (index) => ((columns.genres[index] & mask) >>> 0) === 0;
  },
});

export default genresExcludedFilter;
