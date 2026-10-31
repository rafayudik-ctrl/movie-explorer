import { genresToMask } from '../genres.js';
import { CLIENT_CONFIG, CLIENT_DEFAULT_FILTERS, GENRE_NAMES } from '../../config/app.config.js';

const KNOWN_GENRES = new Set(GENRE_NAMES);

export const genresFilter = Object.freeze({
  id: 'genres',
  defaults: CLIENT_DEFAULT_FILTERS.genres,
  cost: CLIENT_CONFIG.filterCosts.genres,
  normalize(state) {
    if (!Array.isArray(state)) return [];
    return [...new Set(state.filter((item) => typeof item === 'string').map((item) => item.trim()).filter((item) => KNOWN_GENRES.has(item)))];
  },
  isActive(state) {
    return state.genres.length > 0;
  },
  compile(state, columns) {
    if (state.genres.length === 0) return null;
    const mask = genresToMask(state.genres);
    return (index) => ((columns.genres[index] & mask) >>> 0) !== 0;
  },
});

export default genresFilter;
