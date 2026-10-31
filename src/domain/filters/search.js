import { CLIENT_CONFIG, CLIENT_DEFAULT_FILTERS } from '../../config/app.config.js';
import { normalizeSearchText } from '../../utils/search-normalize.js';

export const searchFilter = Object.freeze({
  id: 'search',
  defaults: CLIENT_DEFAULT_FILTERS.search,
  cost: CLIENT_CONFIG.filterCosts.search,
  normalize(state) {
    if (typeof state !== 'string') return '';
    const normalized = state.trim();
    if (normalized.length > CLIENT_CONFIG.maxSearchLength) return '';
    return normalizeSearchText(normalized);
  },
  isActive(state) {
    return state.search.length > 0;
  },
  compile(state, columns) {
    const query = state.search;
    if (!query) return null;
    if (typeof columns.normalizedTitles !== 'string'
      || !(columns.normalizedTitleOffsets instanceof Uint32Array)) {
      throw new Error('Title search index is not initialized yet.');
    }
    const text = columns.normalizedTitles;
    const offsets = columns.normalizedTitleOffsets;
    // Remember the next occurrence of the query. Looking it up again for every
    // title would rescan the rest of the whole text each time (quadratic for
    // rare or absent queries); this keeps the scan linear in the text size.
    let searchedFrom = -1;
    let nextMatch = -1;
    return (index) => {
      const start = offsets[index];
      const end = Math.max(start, offsets[index + 1] - 1);
      if (searchedFrom < 0 || start < searchedFrom || (nextMatch !== -1 && nextMatch < start)) {
        searchedFrom = start;
        nextMatch = text.indexOf(query, start);
      }
      return nextMatch !== -1 && nextMatch >= start && nextMatch + query.length <= end;
    };
  },
});

export default searchFilter;
