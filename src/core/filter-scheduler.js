import { CLIENT_CONFIG } from '../config/app.config.js';
import { debounce } from '../utils/debounce.js';

/** Schedule text changes slower than range/toggle changes; always filter latest state. */
export function createFilterScheduler(store, runFilter) {
  if (!store || typeof store.get !== 'function' || typeof store.subscribe !== 'function') {
    throw new TypeError('Filter scheduler requires a store.');
  }
  if (typeof runFilter !== 'function') throw new TypeError('runFilter must be a function.');
  let previousSearch = store.get().search;
  const runLatest = () => runFilter(store.get());
  const searchRun = debounce(runLatest, CLIENT_CONFIG.searchDebounceMs);
  const regularRun = debounce(runLatest, CLIENT_CONFIG.sliderDebounceMs);
  const unsubscribe = store.subscribe((state) => {
    const searchChanged = state.search !== previousSearch;
    previousSearch = state.search;
    searchRun.cancel();
    regularRun.cancel();
    (searchChanged ? searchRun : regularRun)();
  });

  function destroy() {
    unsubscribe();
    searchRun.cancel();
    regularRun.cancel();
  }
  return Object.freeze({ destroy });
}
