const DEFAULTS = Object.freeze({
  host: "127.0.0.1",
  port: 3000,
  aiRateLimit: 8,
  aiRateWindowMs: 600_000,
  airRateLimit: 30,
  airRateWindowMs: 60_000,
  maxRequestBytes: 12 * 1024,
  cacheEntries: 256
});

function positiveInteger(value, fallback, name, maximum = Number.MAX_SAFE_INTEGER) {
  if (value === undefined || value === "") return fallback;
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 1 || parsed > maximum) {
    throw new Error(`${name} must be an integer between 1 and ${maximum}.`);
  }
  return parsed;
}

export function loadConfig(env = process.env) {
  return Object.freeze({
    host: env.HOST || DEFAULTS.host,
    port: positiveInteger(env.PORT, DEFAULTS.port, "PORT", 65_535),
    nodeEnv: env.NODE_ENV || "development",
    geminiApiKey: env.GEMINI_API_KEY || "",
    geminiModel: env.GEMINI_MODEL || "gemini-2.5-flash",
    aiRateLimit: positiveInteger(env.AI_RATE_LIMIT, DEFAULTS.aiRateLimit, "AI_RATE_LIMIT", 100_000),
    aiRateWindowMs: positiveInteger(env.AI_RATE_WINDOW_MS, DEFAULTS.aiRateWindowMs, "AI_RATE_WINDOW_MS", 86_400_000),
    airRateLimit: positiveInteger(env.AIR_RATE_LIMIT, DEFAULTS.airRateLimit, "AIR_RATE_LIMIT", 100_000),
    airRateWindowMs: positiveInteger(env.AIR_RATE_WINDOW_MS, DEFAULTS.airRateWindowMs, "AIR_RATE_WINDOW_MS", 86_400_000),
    maxRequestBytes: positiveInteger(env.MAX_REQUEST_BYTES, DEFAULTS.maxRequestBytes, "MAX_REQUEST_BYTES", 1_048_576),
    cacheEntries: positiveInteger(env.CACHE_MAX_ENTRIES, DEFAULTS.cacheEntries, "CACHE_MAX_ENTRIES", 10_000)
  });
}
