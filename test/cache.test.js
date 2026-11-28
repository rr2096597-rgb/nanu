import test from "node:test";
import assert from "node:assert/strict";
import { TtlCache } from "../src/cache.js";
import { FixedWindowRateLimiter } from "../src/rate-limit.js";
import { loadConfig } from "../src/config.js";

test("TTL cache expires entries using the injected clock", () => {
  let now = 1_000;
  const cache = new TtlCache({ maxEntries: 3, now: () => now });
  cache.set("aqi", { value: 120 }, 500);
  assert.deepEqual(cache.get("aqi"), { value: 120 });
  now = 1_500;
  assert.equal(cache.get("aqi"), null);
  assert.equal(cache.size, 0);
});

test("TTL cache evicts least-recently-used entries and remains bounded", () => {
  const cache = new TtlCache({ maxEntries: 2 });
  cache.set("first", 1, 10_000);
  cache.set("second", 2, 10_000);
  assert.equal(cache.get("first"), 1);
  cache.set("third", 3, 10_000);
  assert.equal(cache.get("first"), 1);
  assert.equal(cache.get("second"), null);
  assert.equal(cache.size, 2);
});

test("fixed-window limiter resets at the boundary and caps stored keys", () => {
  let now = 10_000;
  const limiter = new FixedWindowRateLimiter({ maxEntries: 2, now: () => now });
  assert.equal(limiter.consume("client-a", 1, 1_000).ok, true);
  const blocked = limiter.consume("client-a", 1, 1_000);
  assert.equal(blocked.ok, false);
  assert.equal(blocked.retryAfter, 1);
  now += 1_000;
  assert.equal(limiter.consume("client-a", 1, 1_000).ok, true);
  limiter.consume("client-b", 1, 1_000);
  limiter.consume("client-c", 1, 1_000);
  assert.ok(limiter.size <= 2);
});

test("configuration validates deployment values and retains optional AI defaults", () => {
  const config = loadConfig({ PORT: "8080", HOST: "0.0.0.0" });
  assert.equal(config.port, 8080);
  assert.equal(config.host, "0.0.0.0");
  assert.equal(config.geminiApiKey, "");
  assert.equal(config.cacheEntries, 256);
  assert.throws(() => loadConfig({ PORT: "70000" }), /PORT/);
  assert.throws(() => loadConfig({ AI_RATE_LIMIT: "-1" }), /AI_RATE_LIMIT/);
});
