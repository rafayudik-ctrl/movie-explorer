import { genresFilter } from './genres.js';
import { sequelsFilter } from './sequels.js';
import { antiComedyFilter } from './anti-comedy.js';
import { yearFilter } from './year.js';
import { ageFilter } from './age.js';
import { searchFilter } from './search.js';

/** Add or remove a client filter here; each filter owns its implementation. */
export const FILTERS = Object.freeze([
  genresFilter,
  sequelsFilter,
  antiComedyFilter,
  yearFilter,
  ageFilter,
  searchFilter,
]);
