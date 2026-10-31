/** Tiny insertion-ordered LRU. The caller shares one instance across cache types. */
export class LruCache {
  #map = new Map();
  #capacity;

  constructor(capacity = 256) {
    if (!Number.isInteger(capacity) || capacity < 1 || capacity > 300) {
      throw new RangeError('LRU capacity must be between 1 and 300.');
    }
    this.#capacity = capacity;
  }

  get size() { return this.#map.size; }

  has(key) { return this.#map.has(key); }

  get(key) {
    if (!this.#map.has(key)) return undefined;
    const value = this.#map.get(key);
    this.#map.delete(key);
    this.#map.set(key, value);
    return value;
  }

  set(key, value) {
    if (this.#map.has(key)) this.#map.delete(key);
    this.#map.set(key, value);
    if (this.#map.size > this.#capacity) {
      const oldestKey = this.#map.keys().next().value;
      this.#map.delete(oldestKey);
    }
    return this;
  }

  clear() { this.#map.clear(); }
}
