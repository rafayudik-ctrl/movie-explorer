/** Debounce with an explicit cancel method for deterministic teardown. */
export function debounce(callback, delayMs) {
  if (typeof callback !== 'function') throw new TypeError('debounce() expects a callback.');
  if (!Number.isFinite(delayMs) || delayMs < 0) throw new RangeError('Debounce delay must be non-negative.');
  let timeout = null;
  let lastArgs;
  let lastThis;

  function debounced(...args) {
    lastArgs = args;
    lastThis = this;
    if (timeout !== null) clearTimeout(timeout);
    timeout = setTimeout(() => {
      timeout = null;
      callback.apply(lastThis, lastArgs);
      lastArgs = undefined;
      lastThis = undefined;
    }, delayMs);
  }

  debounced.cancel = () => {
    if (timeout !== null) clearTimeout(timeout);
    timeout = null;
    lastArgs = undefined;
    lastThis = undefined;
  };
  debounced.flush = () => {
    if (timeout === null) return;
    clearTimeout(timeout);
    timeout = null;
    callback.apply(lastThis, lastArgs);
    lastArgs = undefined;
    lastThis = undefined;
  };
  return debounced;
}
