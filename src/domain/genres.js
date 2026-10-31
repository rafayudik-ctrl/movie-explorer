import { GENRE_NAMES } from '../config/app.config.js';

const MAX_GENRES = 32;

function compareGenreNames(a, b) {
  const lowerA = a.toLowerCase();
  const lowerB = b.toLowerCase();
  if (lowerA < lowerB) return -1;
  if (lowerA > lowerB) return 1;
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

function normalizeGenreList(genres) {
  if (!Array.isArray(genres)) throw new TypeError('Genres must be an array of strings.');
  const normalized = genres.map((genre) => {
    if (typeof genre !== 'string' || genre.trim() === '') {
      throw new TypeError('Every genre name must be a non-empty string.');
    }
    return genre.trim();
  });

  const seen = new Set();
  for (const genre of normalized) {
    const key = genre.toLowerCase();
    if (seen.has(key)) throw new Error(`Duplicate genre name: "${genre}".`);
    seen.add(key);
  }

  if (normalized.length > MAX_GENRES) {
    throw new RangeError(`At most ${MAX_GENRES} genres fit in the 32-bit genre mask; received ${normalized.length}.`);
  }

  return normalized.sort(compareGenreNames);
}

/** Builds the stable, alphabetically sorted table used by genre bit positions. */
export function buildGenreTable(genres = GENRE_NAMES) {
  return Object.freeze(normalizeGenreList(genres));
}

function getGenreIndexes(genreTable) {
  const table = Array.isArray(genreTable) ? genreTable : buildGenreTable();
  if (table.length > MAX_GENRES) {
    throw new RangeError(`Genre table cannot contain more than ${MAX_GENRES} entries.`);
  }
  return new Map(table.map((genre, index) => [genre.toLowerCase(), index]));
}

/** OR semantics: each selected genre sets its own bit. */
export function genresToMask(genres, genreTable = buildGenreTable()) {
  if (!Array.isArray(genres)) throw new TypeError('Selected genres must be an array.');
  const indexes = getGenreIndexes(genreTable);
  let mask = 0;

  for (const genre of genres) {
    const index = indexes.get(String(genre).trim().toLowerCase());
    if (index === undefined) throw new Error(`Unknown genre: "${genre}".`);
    mask = (mask | (1 << index)) >>> 0;
  }

  return mask >>> 0;
}

export function maskToGenres(mask, genreTable = buildGenreTable()) {
  if (!Number.isInteger(mask) || mask < 0 || mask > 0xffff_ffff) {
    throw new RangeError('Genre mask must be an unsigned 32-bit integer.');
  }
  const table = Array.isArray(genreTable) ? genreTable : buildGenreTable();
  if (table.length > MAX_GENRES) {
    throw new RangeError(`Genre table cannot contain more than ${MAX_GENRES} entries.`);
  }

  const selected = [];
  for (let index = 0; index < table.length; index += 1) {
    if (((mask >>> index) & 1) === 1) selected.push(table[index]);
  }
  return selected;
}

export function hasAnyGenre(mask, selectedGenres, genreTable = buildGenreTable()) {
  if (selectedGenres.length === 0) return true;
  const selectedMask = genresToMask(selectedGenres, genreTable);
  return ((mask & selectedMask) >>> 0) !== 0;
}

export function hasGenre(mask, genre, genreTable = buildGenreTable()) {
  return hasAnyGenre(mask, [genre], genreTable);
}
