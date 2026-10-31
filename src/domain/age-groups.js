import {
  AGE_RATING_GROUPS,
  AGE_RATING_PREFIX_GROUPS,
  AGE_UNKNOWN_GROUP,
} from '../config/app.config.js';

const exactRatingGroups = new Map();
for (const [group, ratings] of Object.entries(AGE_RATING_GROUPS)) {
  for (const rating of ratings) exactRatingGroups.set(rating, group);
}

/** Maps a content rating to its configured audience group. */
export function getAgeGroup(certification) {
  const normalized = typeof certification === 'string'
    ? certification.trim().toUpperCase()
    : '';

  const exactGroup = exactRatingGroups.get(normalized);
  if (exactGroup) return exactGroup;

  for (const [group, prefixes] of Object.entries(AGE_RATING_PREFIX_GROUPS)) {
    if (prefixes.some((prefix) => normalized.startsWith(prefix))) return group;
  }

  return AGE_UNKNOWN_GROUP;
}
