/** Minimal immutable-reference store. Subscribers receive the new state. */
export function createStore(initialState = {}) {
  let state = initialState;
  let destroyed = false;
  const listeners = new Set();

  function get() {
    return state;
  }

  function set(nextState) {
    if (destroyed) throw new Error('Store has been destroyed.');
    const next = typeof nextState === 'function' ? nextState(state) : nextState;
    if (next === null || typeof next !== 'object') {
      throw new TypeError('Store state must be an object.');
    }
    if (Object.is(next, state)) return state;
    state = next;
    for (const listener of [...listeners]) listener(state);
    return state;
  }

  function subscribe(listener) {
    if (destroyed) throw new Error('Store has been destroyed.');
    if (typeof listener !== 'function') throw new TypeError('Subscriber must be a function.');
    listeners.add(listener);
    return () => listeners.delete(listener);
  }

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    listeners.clear();
  }

  return Object.freeze({ get, set, subscribe, destroy });
}
