import { CLIENT_CONFIG, CLIENT_DEFAULT_FILTERS, FLAG_LAYOUT } from '../../config/app.config.js';

const AGE_CODES = FLAG_LAYOUT.ageGroupCodes;

export const ageFilter = Object.freeze({
  id: 'age',
  defaults: CLIENT_DEFAULT_FILTERS.age,
  cost: CLIENT_CONFIG.filterCosts.age,
  normalize(state) {
    if (!state || typeof state !== 'object' || Array.isArray(state)) return { ...CLIENT_DEFAULT_FILTERS.age };
    return {
      free: state.free !== false,
      teen: state.teen !== false,
      adult: state.adult !== false,
    };
  },
  isActive(state) {
    const age = state.age;
    return !(age.free && age.teen && age.adult);
  },
  compile(state, columns) {
    const age = state.age;
    if (age.free && age.teen && age.adult) return null;
    const allowed = new Uint8Array(4);
    if (age.free) allowed[AGE_CODES.free] = 1;
    if (age.teen) allowed[AGE_CODES.teen] = 1;
    if (age.adult) allowed[AGE_CODES.adult] = 1;
    return (index) => {
      const code = (columns.flags[index] & FLAG_LAYOUT.ageGroupMask) >>> FLAG_LAYOUT.ageGroupShift;
      return allowed[code] === 1;
    };
  },
});

export default ageFilter;
