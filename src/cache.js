/**
 * Small bounded TTL cache with least-recently-used eviction.
 * Expired entries are removed on access and during insertion; no timer is required.
 */
export class TtlCache {
  #entries = new Map();

  constructor({ maxEntries = 256, now = Date.now } = {}) {
    if (!Number.isInteger(maxEntries) || maxEntries < 1) {
      throw new RangeError("maxEntries must be a positive integer.");
    }
    this.maxEntries = maxEntries;
    this.now = now;
  }

  get(key) {
    const entry = this.#entries.get(key);
    if (!entry) return null;
    if (entry.expiresAt <= this.now()) {
      this.#entries.delete(key);
      return null;
    }

    // Refresh insertion order so the oldest untouched entry is evicted first.
    this.#entries.delete(key);
    this.#entries.set(key, entry);
    return entry.value;
  }

  set(key, value, ttlMs) {
    if (typeof key !== "string" || key.length === 0) {
      throw new TypeError("Cache keys must be non-empty strings.");
    }
    if (!Number.isFinite(ttlMs) || ttlMs <= 0) {
      throw new RangeError("Cache TTL must be a positive finite number.");
    }

    this.#removeExpired();
    this.#entries.delete(key);
    this.#entries.set(key, { value, expiresAt: this.now() + ttlMs });

    while (this.#entries.size > this.maxEntries) {
      const oldestKey = this.#entries.keys().next().value;
      this.#entries.delete(oldestKey);
    }
  }

  get size() {
    this.#removeExpired();
    return this.#entries.size;
  }

  clear() {
    this.#entries.clear();
  }

  #removeExpired() {
    const now = this.now();
    for (const [key, entry] of this.#entries) {
      if (entry.expiresAt <= now) this.#entries.delete(key);
    }
  }
}
