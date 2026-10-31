export { encode, decode } from './shared/catalog-format.js';
export { buildTitleIndex, getTitleRange } from './shared/title-index.js';
export { isVisible } from './domain/visibility.js';
export { getBorderTier } from './domain/borders.js';
export { compareMovies, rankMovies } from './domain/ranking.js';
export { getAgeGroup } from './domain/age-groups.js';
export {
  buildGenreTable,
  genresToMask,
  maskToGenres,
  hasAnyGenre,
  hasGenre,
} from './domain/genres.js';
export { isSequelByCollection, isSequelByTitle } from './domain/sequel.js';
export { isAvailableAtHome } from './domain/home-availability.js';
export { filterIndices, compileFilters, normalizeFilterState, createDefaultFilterState } from './domain/filters/engine.js';
export { FILTERS } from './domain/filters/registry.js';
export { createCatalogLoader, CatalogLoadError, CATALOG_LOAD_ERROR_CODES } from './data/catalog-loader.js';
export { createStore } from './core/store.js';
export { createUrlState, parseFilterState, serializeFilterState, validateFilterState } from './core/url-state.js';
export { debounce } from './utils/debounce.js';

export { createMovieGrid, computeGridGeometry, borderTierClassFromFlags, LruCache } from './components/movie-grid/index.js';
export { createFiltersPanel } from './components/filters/index.js';
export { GENRE_LABELS_PT_BR, getGenreLabelPtBr } from './config/i18n-pt-br.js';
