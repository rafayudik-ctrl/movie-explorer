/**
 * Single source of truth for product thresholds, lookup tables and binary
 * contract constants. Keep business rules and tunable values here.
 */

export const ALWAYS_SHOW_VOTES = 25_000;
export const TOP_N_POPULAR = 100;

/**
 * Kinds of title the site lists. Each kind is its own static dataset (own
 * manifest, own enrichment cache) with the same binary format, filters, borders
 * and hidden rules; only the sources differ.
 */
export const MEDIA_KINDS = Object.freeze({
  movie: Object.freeze({
    id: 'movie',
    imdbTypes: Object.freeze(['movie']),
    tmdbPath: 'movie',
    tmdbFindKey: 'movie_results',
    dataSubdir: '',
    cacheFile: 'enrichment.json',
    hasCollections: true,
    requiresHomeAvailability: true,
  }),
  series: Object.freeze({
    id: 'series',
    imdbTypes: Object.freeze(['tvSeries', 'tvMiniSeries']),
    tmdbPath: 'tv',
    tmdbFindKey: 'tv_results',
    dataSubdir: 'series',
    cacheFile: 'enrichment-series.json',
    hasCollections: false,
    requiresHomeAvailability: false,
  }),
});

export function getMediaKind(kind = 'movie') {
  const config = Object.hasOwn(MEDIA_KINDS, kind) ? MEDIA_KINDS[kind] : null;
  if (!config) throw new RangeError(`Unknown media kind: ${String(kind)}`);
  return config;
}
/** Hover time on a truncated movie title before the full title is shown. */
export const TITLE_TOOLTIP_DELAY_MS = 2_000;
export const CANDIDATE_MIN_VOTES = 3_000;
/** Oldest release year of the catalog: older films are never fetched nor listed. Also the slider's lower end. */
export const MIN_CATALOG_YEAR = 1_965;
/** Lower end of the year slider (its first position means "no lower bound"). */
export const MIN_RELEASE_YEAR = MIN_CATALOG_YEAR;
/**
 * TMDB original languages that are never listed. Not user-controllable: the
 * pipeline neither enriches nor publishes these films. All the languages of
 * India (hi Hindi, ta Tamil, te Telugu, kn Kannada, ml Malayalam, bn Bengali,
 * mr Marathi, pa Punjabi, gu Gujarati, or Odia, as Assamese, ur Urdu,
 * bh Bhojpuri, ne Nepali, sa Sanskrit, si Sinhala).
 */
export const EXCLUDED_ORIGINAL_LANGUAGES = Object.freeze([
  'hi', 'ta', 'te', 'kn', 'ml', 'bn', 'mr', 'pa', 'gu', 'or', 'as', 'ur', 'bh', 'ne', 'sa', 'si',
]);
/** Version of the TMDB data stored in the enrichment cache; older entries are fetched again. Schema 4 adds the pt-BR synopsis (overview). */
export const TMDB_CACHE_SCHEMA = 4;
/** Catalog records per synopsis shard file; one hover/page fetches one shard. */
export const SYNOPSIS_SHARD_SIZE = 512;
/** Stored synopses are capped so one verbose overview cannot bloat a shard. */
export const SYNOPSIS_MAX_CHARS = 700;

export const CATALOG_BINARY = Object.freeze({
  magic: 'AHME',
  formatVersion: 1,
  headerBytes: 32,
  alignmentBytes: 4,
  headerOffsets: Object.freeze({
    formatVersion: 4,
    reserved: 6,
    count: 8,
    reservedTailStart: 12,
  }),
  columns: Object.freeze([
    Object.freeze({ name: 'ids', type: 'u32', bytesPerElement: 4 }),
    Object.freeze({ name: 'votes', type: 'u32', bytesPerElement: 4 }),
    Object.freeze({ name: 'genres', type: 'u32', bytesPerElement: 4 }),
    Object.freeze({ name: 'years', type: 'u16', bytesPerElement: 2 }),
    Object.freeze({ name: 'ratings', type: 'u8', bytesPerElement: 1 }),
    Object.freeze({ name: 'metascores', type: 'u8', bytesPerElement: 1 }),
    Object.freeze({ name: 'flags', type: 'u8', bytesPerElement: 1 }),
  ]),
  posterRecordBytes: 27,
});

export const VISIBILITY_RULES = Object.freeze({
  topPopularVisibleMinRating: 6.5,
  missingMetascoreMaxVotesExclusive: 6_000,
  lowMetascoreMaxInclusive: 50,
  lowRatingMaxInclusive: 5.0,
  topPopularLowRatingMaxVotesExclusive: 15_000,
  veryLowMetascoreMaxInclusive: 45,
});

/**
 * Tiers are evaluated from the highest down and the first one whose IMDb rating
 * AND Metascore minimums are both met wins. Each tier therefore applies "up to
 * the limit of the next border", and a better score can never receive a lower
 * tier than a worse one.
 */
export const BORDER_CODES = Object.freeze({
  none: 0,
  whiteGray: 1,
  purple: 2,
  golden: 3,
});

export const BORDER_TIERS = Object.freeze([
  Object.freeze({
    name: 'golden',
    code: BORDER_CODES.golden,
    minRating: 7.5,
    minMetascore: 75,
  }),
  Object.freeze({
    name: 'purple',
    code: BORDER_CODES.purple,
    minRating: 6.5,
    minMetascore: 65,
  }),
  Object.freeze({
    name: 'white-gray',
    code: BORDER_CODES.whiteGray,
    minRating: 5.5,
    minMetascore: 55,
  }),
]);

export const FLAG_LAYOUT = Object.freeze({
  borderMask: 0b00000011,
  sequelMask: 0b00000100,
  ageGroupShift: 3,
  ageGroupMask: 0b00011000,
  /** Film is in the TMDB "most popular" top 100 of the last build: sanguine red border. */
  popularMask: 0b00100000,
  ageGroupCodes: Object.freeze({
    free: 0,
    teen: 1,
    adult: 2,
  }),
});

export const AGE_RATING_GROUPS = Object.freeze({
  free: Object.freeze(['G', 'PG', 'TV-G']),
  teen: Object.freeze(['PG-13', 'TV-14']),
  adult: Object.freeze(['R', 'NC-17', 'TV-MA', 'NOT RATED', 'N/A', 'NA', 'NR', 'UNKNOWN']),
});

export const AGE_RATING_PREFIX_GROUPS = Object.freeze({
  free: Object.freeze(['TV-Y']),
});

export const AGE_UNKNOWN_GROUP = 'adult';

/** IMDb-style genre labels, kept alphabetically for deterministic bit order. */
export const GENRE_NAMES = Object.freeze([
  'Action',
  'Adventure',
  'Animation',
  'Biography',
  'Comedy',
  'Crime',
  'Documentary',
  'Drama',
  'Family',
  'Fantasy',
  'Film-Noir',
  'Game-Show',
  'History',
  'Horror',
  'Music',
  'Musical',
  'Mystery',
  'News',
  'Reality-TV',
  'Romance',
  'Sci-Fi',
  'Short',
  'Sport',
  'Talk-Show',
  'Thriller',
  'War',
  'Western',
]);

export const HOME_RELEASE_TYPES = Object.freeze([4, 5, 6]);
export const DEFAULT_HOME_REGIONS = Object.freeze(['US', 'BR']);
export const HOME_FALLBACK_DAYS = 180;

// "X" is deliberately absent: as a title suffix it is far more often a name
// ("Malcolm X", "Project X") than a sequel number.
export const SEQUEL_ROMAN_NUMERALS = Object.freeze([
  'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX',
]);
export const SEQUEL_TRAILING_DIGITS = Object.freeze(['2', '3', '4', '5', '6', '7', '8', '9']);
export const SEQUEL_MIN_PART_NUMBER = 2;
export const SEQUEL_OVERRIDES = Object.freeze({});

export const RANKING_MISSING_METASCORE = -1;

/** Existing pipeline/filter defaults retained for backward compatibility. */
export const DEFAULT_FILTERS = Object.freeze({
  releaseYear: Object.freeze({
    from: MIN_RELEASE_YEAR,
    to: null,
  }),
  rating: Object.freeze({
    min: 0,
    max: 10,
  }),
  votes: Object.freeze({
    min: 0,
    max: null,
  }),
  genres: Object.freeze([]),
  ageGroups: Object.freeze(['free', 'teen', 'adult']),
  antiComedy: false,
});

/** Browser filter defaults; kept separate from the existing pipeline contract. */
export const CLIENT_DEFAULT_FILTERS = Object.freeze({
  genres: Object.freeze([]),
  excludedGenres: Object.freeze([]),
  sequels: false,
  antiComedy: true,
  antiAnimation: true,
  year: Object.freeze({
    min: MIN_RELEASE_YEAR,
    max: null,
  }),
  age: Object.freeze({
    free: true,
    teen: true,
    adult: true,
  }),
  search: '',
});

/** Build-time transport, cache and publication safeguards. */
export const DATA_PIPELINE_CONFIG = Object.freeze({
  concurrency: 8,
  requestTimeoutMs: 20_000,
  datasetTimeoutMs: 15 * 60 * 1_000,
  retryAttempts: 3,
  retryBaseDelayMs: 500,
  retryMaxDelayMs: 8_000,
  recentReleaseTtlDays: 7,
  oldReleaseTtlDays: 180,
  recentReleaseWindowDays: 365,
  cacheFlushBatchSize: 50,
  maxProviderFailureRate: 0.25,
  compressedWarningBytes: 300 * 1024,
  compressedLimitBytes: 500 * 1024,
  popularPages: 5,
  defaultOmdbBudget: 1_000,
  defaultTmdbBudget: 20_000,
});

/** Browser-side work scheduling and persistence limits. */
export const CLIENT_CONFIG = Object.freeze({
  searchDebounceMs: 300,
  sliderDebounceMs: 120,
  maxSearchLength: 100,
  maxUrlQueryLength: 768,
  maxPersistedFilterStateLength: 2_048,
  filterYieldEvery: 2_048,
  postersIdleTimeoutMs: 1_200,
  urlStateStorageKey: 'ahme.filters.v1',
  filterCosts: Object.freeze({ genres: 10, genresExcluded: 11, antiComedy: 15, antiAnimation: 16, sequels: 20, age: 25, year: 30, search: 100 }),
});

/** Static hosting transfer budgets measured in compressed bytes. */
export const BUILD_BUDGETS = Object.freeze({
  initialJavaScriptGzipBytes: 25 * 1024,
  // Worker/lazy chunks are downloaded by every visitor too; budget them
  // separately so a duplicate or bloated worker chunk cannot slip through.
  lazyJavaScriptGzipBytes: 8 * 1024,
  cssGzipBytes: 10 * 1024,
  catalogTitlesWarningGzipBytes: 300 * 1024,
  catalogTitlesMaxGzipBytes: 500 * 1024,
});
