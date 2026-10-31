import {
  SEQUEL_MIN_PART_NUMBER,
  SEQUEL_OVERRIDES,
  SEQUEL_ROMAN_NUMERALS,
  SEQUEL_TRAILING_DIGITS,
} from '../config/app.config.js';

function toTimestamp(value) {
  if (value instanceof Date) {
    const timestamp = value.getTime();
    return Number.isFinite(timestamp) ? timestamp : null;
  }
  if (typeof value !== 'string' || value.trim() === '') return null;
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) ? timestamp : null;
}

function validTmdbId(value) {
  const id = Number(value);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

function getOverride(overrides, tmdbId) {
  if (overrides instanceof Map) {
    if (overrides.has(tmdbId)) return overrides.get(tmdbId);
    return overrides.has(String(tmdbId)) ? overrides.get(String(tmdbId)) : undefined;
  }
  if (overrides && Object.hasOwn(overrides, String(tmdbId))) {
    return overrides[String(tmdbId)];
  }
  return undefined;
}

/** Conservative title-only fallback for common sequel suffixes. */
export function isSequelByTitle(title) {
  if (typeof title !== 'string' || title.trim() === '') return false;
  const normalized = title.trim();
  const romanPattern = SEQUEL_ROMAN_NUMERALS.join('|');
  const digitPattern = SEQUEL_TRAILING_DIGITS.join('|');
  // A non-empty base title must precede the number, so films named "9" or "II" are not sequels.
  const suffixPattern = new RegExp(`.[\\s:–—-](?:${digitPattern}|${romanPattern})$`, 'i');
  if (suffixPattern.test(normalized)) return true;

  const partMatch = /(?:part|chapter)\s+(\d+)$/i.exec(normalized);
  return Boolean(partMatch && Number(partMatch[1]) >= SEQUEL_MIN_PART_NUMBER);
}

/**
 * Returns true when this collection entry is not the earliest release.
 * Equal release dates are ordered by the smaller TMDB id. If collection data
 * is incomplete or the target is absent, title heuristics are used as fallback.
 * A boolean id override always wins.
 */
export function isSequelByCollection(
  parts,
  tmdbId,
  { overrides = SEQUEL_OVERRIDES, title } = {},
) {
  const targetId = validTmdbId(tmdbId);
  if (targetId === null) return isSequelByTitle(title);

  const override = getOverride(overrides, targetId);
  if (typeof override === 'boolean') return override;

  if (!Array.isArray(parts) || parts.length === 0) return isSequelByTitle(title);

  const normalizedParts = [];
  for (const part of parts) {
    const id = validTmdbId(part?.tmdbId);
    const releaseTimestamp = toTimestamp(part?.releaseDate);
    // Missing collection dates make "oldest" uncertain; do not guess.
    if (id === null || releaseTimestamp === null) return isSequelByTitle(title);
    normalizedParts.push({ id, releaseTimestamp });
  }

  if (!normalizedParts.some((part) => part.id === targetId)) {
    return isSequelByTitle(title);
  }

  normalizedParts.sort((a, b) => (
    a.releaseTimestamp - b.releaseTimestamp || a.id - b.id
  ));
  return normalizedParts[0].id !== targetId;
}
