import {
  DEFAULT_HOME_REGIONS,
  HOME_FALLBACK_DAYS,
  HOME_RELEASE_TYPES,
} from '../config/app.config.js';

const MILLISECONDS_PER_DAY = 86_400_000;

function toEpochDay(value) {
  let year;
  let month;
  let day;

  if (value instanceof Date) {
    if (!Number.isFinite(value.getTime())) return null;
    year = value.getFullYear();
    month = value.getMonth() + 1;
    day = value.getDate();
  } else if (typeof value === 'string') {
    const datePart = /^(\d{4})-(\d{2})-(\d{2})/.exec(value.trim());
    if (datePart) {
      year = Number(datePart[1]);
      month = Number(datePart[2]);
      day = Number(datePart[3]);
    } else {
      const timestamp = Date.parse(value);
      if (!Number.isFinite(timestamp)) return null;
      const parsed = new Date(timestamp);
      year = parsed.getUTCFullYear();
      month = parsed.getUTCMonth() + 1;
      day = parsed.getUTCDate();
    }
  } else {
    return null;
  }

  const timestamp = Date.UTC(year, month - 1, day);
  const parsed = new Date(timestamp);
  if (parsed.getUTCFullYear() !== year || parsed.getUTCMonth() + 1 !== month || parsed.getUTCDate() !== day) {
    return null;
  }
  return Math.floor(timestamp / MILLISECONDS_PER_DAY);
}

function* flattenReleases(releases) {
  if (!Array.isArray(releases)) return;
  for (const release of releases) {
    const region = release?.region ?? release?.country ?? release?.iso_3166_1;
    const nestedDates = release?.release_dates;
    if (Array.isArray(nestedDates)) {
      for (const nested of nestedDates) {
        yield {
          region,
          type: nested?.type ?? nested?.release_type,
          releaseDate: nested?.releaseDate ?? nested?.release_date ?? nested?.date,
        };
      }
      continue;
    }

    yield {
      region,
      type: release?.type ?? release?.release_type,
      releaseDate: release?.releaseDate ?? release?.release_date ?? release?.date,
    };
  }
}

/**
 * Availability is known for home-release types in configured regions. When
 * none exists, a sufficiently old first release uses the configured fallback.
 */
export function isAvailableAtHome({
  releases,
  today = new Date(),
  homeRegions = DEFAULT_HOME_REGIONS,
  fallbackDays = HOME_FALLBACK_DAYS,
} = {}) {
  const todayDay = toEpochDay(today);
  if (todayDay === null) throw new TypeError('today must be a valid Date or date string.');
  if (!Array.isArray(homeRegions)) throw new TypeError('homeRegions must be an array of region codes.');
  if (!Number.isInteger(fallbackDays) || fallbackDays < 0) {
    throw new RangeError('fallbackDays must be a non-negative integer.');
  }

  const allowedRegions = new Set(homeRegions.map((region) => String(region).toUpperCase()));
  let earliestReleaseDay = null;

  for (const release of flattenReleases(releases)) {
    const releaseDay = toEpochDay(release.releaseDate);
    if (releaseDay === null) continue;

    if (earliestReleaseDay === null || releaseDay < earliestReleaseDay) {
      earliestReleaseDay = releaseDay;
    }

    const releaseType = Number(release.type);
    const region = typeof release.region === 'string' ? release.region.toUpperCase() : '';
    if (
      releaseDay <= todayDay
      && allowedRegions.has(region)
      && HOME_RELEASE_TYPES.includes(releaseType)
    ) {
      return true;
    }
  }

  return earliestReleaseDay !== null
    && todayDay - earliestReleaseDay > fallbackDays;
}
