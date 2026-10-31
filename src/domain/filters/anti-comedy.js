import { CLIENT_CONFIG, CLIENT_DEFAULT_FILTERS, GENRE_NAMES } from '../../config/app.config.js';

const COMEDY_INDEX = GENRE_NAMES.indexOf('Comedy');
const COMEDY_MASK = (1 << COMEDY_INDEX) >>> 0;

export const antiComedyFilter = Object.freeze({
  id: 'antiComedy',
  defaults: CLIENT_DEFAULT_FILTERS.antiComedy,
  cost: CLIENT_CONFIG.filterCosts.antiComedy,
  normalize(state) {
    return state !== false;
  },
  isActive(state) {
    return state.antiComedy && !state.genres.includes('Comedy');
  },
  compile(state, columns) {
    if (!state.antiComedy || state.genres.includes('Comedy')) return null;
    return (index) => ((columns.genres[index] & COMEDY_MASK) >>> 0) === 0;
  },
});

export default antiComedyFilter;
