import { CLIENT_CONFIG, GENRE_NAMES, MIN_RELEASE_YEAR } from '../config/app.config.js';
import { createDefaultFilterState, normalizeFilterState } from '../domain/filters/engine.js';

const KNOWN_KEYS = Object.freeze(['g', 'x', 's', 'c', 'n', 'y', 'a', 'q']);
const MAX_YEAR = () => new Date().getFullYear();

function singleValue(params, key) {
  const values = params.getAll(key);
  return values.length === 1 ? { present: true, value: values[0] } : { present: values.length > 0, value: null };
}

function validYear(year) {
  return Number.isInteger(year) && year >= MIN_RELEASE_YEAR && year <= MAX_YEAR();
}

/** Strictly validate untrusted persisted state; invalid filter values use that filter's defaults. */
export function validateFilterState(input) {
  const defaults = createDefaultFilterState();
  if (!input || typeof input !== 'object' || Array.isArray(input)) return defaults;
  const safe = { ...defaults };

  if (Array.isArray(input.genres)
    && input.genres.length <= GENRE_NAMES.length
    && input.genres.every((genre) => typeof genre === 'string' && GENRE_NAMES.includes(genre))) {
    safe.genres = [...new Set(input.genres)];
  }
  if (Array.isArray(input.excludedGenres)
    && input.excludedGenres.length <= GENRE_NAMES.length
    && input.excludedGenres.every((genre) => typeof genre === 'string' && GENRE_NAMES.includes(genre))) {
    safe.excludedGenres = [...new Set(input.excludedGenres)].filter((genre) => !safe.genres.includes(genre));
  }
  if (typeof input.sequels === 'boolean') safe.sequels = input.sequels;
  if (typeof input.antiComedy === 'boolean') safe.antiComedy = input.antiComedy;
  if (typeof input.antiAnimation === 'boolean') safe.antiAnimation = input.antiAnimation;
  if (input.year && typeof input.year === 'object' && !Array.isArray(input.year)
    && validYear(input.year.min)
    && (input.year.max === null || validYear(input.year.max))
    && (input.year.max === null || input.year.min <= input.year.max)) {
    safe.year = { min: input.year.min, max: input.year.max };
  }
  if (input.age && typeof input.age === 'object' && !Array.isArray(input.age)
    && ['free', 'teen', 'adult'].every((key) => typeof input.age[key] === 'boolean')) {
    safe.age = { free: input.age.free, teen: input.age.teen, adult: input.age.adult };
  }
  if (typeof input.search === 'string' && input.search.length <= CLIENT_CONFIG.maxSearchLength) safe.search = input.search;
  return normalizeFilterState(safe);
}

export function serializeFilterState(input) {
  const state = validateFilterState(input);
  const params = new URLSearchParams();
  if (state.genres.length) {
    const indexes = state.genres.map((genre) => GENRE_NAMES.indexOf(genre)).sort((a, b) => a - b);
    params.set('g', indexes.join('.'));
  }
  if (state.excludedGenres.length) {
    const indexes = state.excludedGenres.map((genre) => GENRE_NAMES.indexOf(genre)).sort((a, b) => a - b);
    params.set('x', indexes.join('.'));
  }
  if (!state.sequels) params.set('s', '0'); // sequels on is the default
  if (!state.antiComedy) params.set('c', '0');
  if (!state.antiAnimation) params.set('n', '0');
  if (state.year.min !== MIN_RELEASE_YEAR || state.year.max !== null) {
    params.set('y', `${state.year.min}-${state.year.max ?? ''}`);
  }
  const ageBits = (state.age.free ? 1 : 0) | (state.age.teen ? 2 : 0) | (state.age.adult ? 4 : 0);
  if (ageBits !== 7) params.set('a', String(ageBits));
  if (state.search) params.set('q', state.search);
  return params.toString();
}

export function parseFilterState(search) {
  const defaults = createDefaultFilterState();
  const raw = String(search ?? '').replace(/^\?/, '');
  if (raw.length > CLIENT_CONFIG.maxUrlQueryLength) return defaults;
  const params = new URLSearchParams(raw);
  const result = { ...defaults };

  for (const key of KNOWN_KEYS) {
    const entry = singleValue(params, key);
    if (!entry.present || entry.value === null) continue;
    const value = entry.value;
    if (key === 'g') {
      if (value === '') continue;
      if (value.length > GENRE_NAMES.length * 3) continue;
      const parts = value.split('.');
      const indexes = parts.map((part) => (/^\d{1,2}$/.test(part) ? Number(part) : -1));
      if (indexes.every((index) => index >= 0 && index < GENRE_NAMES.length)
        && new Set(indexes).size === indexes.length) {
        result.genres = indexes.map((index) => GENRE_NAMES[index]);
      }
    } else if (key === 'x') {
      if (value === '' || value.length > GENRE_NAMES.length * 3) continue;
      const indexes = value.split('.').map((part) => (/^\d{1,2}$/.test(part) ? Number(part) : -1));
      if (indexes.every((index) => index >= 0 && index < GENRE_NAMES.length)
        && new Set(indexes).size === indexes.length) {
        result.excludedGenres = indexes.map((index) => GENRE_NAMES[index]);
      }
    } else if (key === 'n') {
      if (value === '0' || value === '1') result.antiAnimation = value === '1';
    } else if (key === 's') {
      if (value === '0' || value === '1') result.sequels = value === '1';
    } else if (key === 'c') {
      if (value === '0' || value === '1') result.antiComedy = value === '1';
    } else if (key === 'y') {
      const match = /^(\d{4})-(\d{4})?$/.exec(value);
      if (match) {
        const min = Number(match[1]);
        const max = match[2] ? Number(match[2]) : null;
        if (validYear(min) && (max === null || validYear(max)) && (max === null || min <= max)) {
          result.year = { min, max };
        }
      }
    } else if (key === 'a') {
      if (/^[0-7]$/.test(value)) {
        const bits = Number(value);
        result.age = { free: Boolean(bits & 1), teen: Boolean(bits & 2), adult: Boolean(bits & 4) };
      }
    } else if (key === 'q' && value.length <= CLIENT_CONFIG.maxSearchLength) {
      result.search = value;
    }
  }
  result.excludedGenres = result.excludedGenres.filter((genre) => !result.genres.includes(genre));
  return normalizeFilterState(result);
}

function getStorage(windowRef, suppliedStorage) {
  if (suppliedStorage !== undefined) return suppliedStorage;
  try {
    return windowRef?.localStorage ?? null;
  } catch {
    return null;
  }
}

/** Bind store state to a compact query string and localStorage, with safe teardown. */
export function createUrlState(store, {
  windowRef = globalThis.window,
  storage,
  storageKey = CLIENT_CONFIG.urlStateStorageKey,
  getKind = () => 'movie',
} = {}) {
  if (!store || typeof store.get !== 'function' || typeof store.set !== 'function' || typeof store.subscribe !== 'function') {
    throw new TypeError('createUrlState() requires a compatible store.');
  }
  let destroyed = false;
  const localStorageRef = getStorage(windowRef, storage);

  function readPersisted() {
    try {
      const serialized = localStorageRef?.getItem(storageKey);
      if (!serialized || serialized.length > CLIENT_CONFIG.maxPersistedFilterStateLength) return createDefaultFilterState();
      return validateFilterState(JSON.parse(serialized));
    } catch {
      return createDefaultFilterState();
    }
  }

  function hydrate() {
    if (destroyed) return store.get();
    const params = new URLSearchParams(String(windowRef?.location?.search ?? '').replace(/^\?/, ''));
    const hasFilterParams = KNOWN_KEYS.some((key) => params.has(key));
    const state = hasFilterParams
      ? parseFilterState(windowRef.location.search)
      : readPersisted();
    store.set(state);
    return state;
  }

  function sync() {
    if (destroyed) return;
    const state = validateFilterState(store.get());
    try {
      localStorageRef?.setItem(storageKey, JSON.stringify(state));
    } catch {
      // Storage may be disabled or full; URL synchronization remains available.
    }
    try {
      if (windowRef?.history && windowRef.location) {
        const params = new URLSearchParams(serializeFilterState(state));
        if (getKind() === 'series') params.set('t', 's');
        const query = params.toString();
        const nextUrl = `${windowRef.location.pathname}${query ? `?${query}` : ''}${windowRef.location.hash ?? ''}`;
        windowRef.history.replaceState(null, '', nextUrl);
      }
    } catch {
      // Some embedded or sandboxed contexts disallow history updates.
    }
  }

  hydrate();
  const unsubscribe = store.subscribe(sync);
  // Persist URL/localStorage hydration immediately, not only after the next UI change.
  sync();
  const onPopState = () => {
    const next = parseFilterState(windowRef?.location?.search ?? '');
    store.set(next);
  };
  windowRef?.addEventListener?.('popstate', onPopState);

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    unsubscribe();
    windowRef?.removeEventListener?.('popstate', onPopState);
  }

  return Object.freeze({ hydrate, sync, destroy });
}
