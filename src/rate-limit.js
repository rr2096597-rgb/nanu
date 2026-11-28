/**
 * Per-process fixed-window limiter. Uses the socket peer address only;
 * forwarded headers are deliberately ignored unless a trusted proxy layer
 * is implemented explicitly.
 */
export class FixedWindowRateLimiter {
  #buckets = new Map();

  constructor({ maxEntries = 5_000, now = Date.now } = {}) {
    this.maxEntries = maxEntries;
    this.now = now;
  }

  consume(key, limit, windowMs) {
    const now = this.now();
    let bucket = this.#buckets.get(key);

    if (!bucket || now >= bucket.resetAt) {
      this.#buckets.delete(key);
      bucket = { count: 0, resetAt: now + windowMs };
    }

    bucket.count += 1;
    this.#buckets.delete(key);
    this.#buckets.set(key, bucket);

    if (this.#buckets.size > this.maxEntries) {
      for (const [entryKey, entry] of this.#buckets) {
        if (entry.resetAt <= now) this.#buckets.delete(entryKey);
      }
      while (this.#buckets.size > this.maxEntries) {
        this.#buckets.delete(this.#buckets.keys().next().value);
      }
    }

    return {
      ok: bucket.count <= limit,
      retryAfter: Math.max(1, Math.ceil((bucket.resetAt - now) / 1_000))
    };
  }

  get size() {
    return this.#buckets.size;
  }
}
