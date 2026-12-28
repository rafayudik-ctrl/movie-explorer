import { CLIENT_CONFIG, CLIENT_DEFAULT_FILTERS, FLAG_LAYOUT } from '../../config/app.config.js';

export const sequelsFilter = Object.freeze({
  id: 'sequels',
  defaults: CLIENT_DEFAULT_FILTERS.sequels,
  cost: CLIENT_CONFIG.filterCosts.sequels,
  normalize(state) {
    return state !== false; // sequels on by default
  },
  isActive(state) {
    return state.sequels === false;
  },
  compile(state, columns) {
    if (state.sequels) return null;
    return (index) => (columns.flags[index] & FLAG_LAYOUT.sequelMask) === 0;
  },
});

export default sequelsFilter;
