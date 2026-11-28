import http from "node:http";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { calculateCpcbAqi, mean } from "./src/aqi.js";
import { buildRecommendations } from "./src/recommendations.js";
import { cleanText, validateAssistantBody } from "./src/validation.js";
import { TtlCache } from "./src/cache.js";
import { loadConfig } from "./src/config.js";
import { FixedWindowRateLimiter } from "./src/rate-limit.js";
import {
  applySecurityHeaders,
  isSameOrigin,
  readJsonBody,
  sendJson,
  serveStatic
} from "./src/http.js";

const ROOT = fileURLToPath(new URL(".", import.meta.url));
const PUBLIC_DIRECTORY = join(ROOT, "public");
const CACHE_TTL = Object.freeze({ geocoding: 86_400_000, airQuality: 900_000 });
const UPSTREAM_TIMEOUT_MS = 12_000;
const GEMINI_TIMEOUT_MS = 18_000;
const SERVICE_VERSION = "2.1.0";

function createFetchJson(fetchImpl) {
  return async function fetchJson(url, timeoutMs = UPSTREAM_TIMEOUT_MS) {
    const response = await fetchImpl(url, {
      signal: AbortSignal.timeout(timeoutMs),
      headers: { Accept: "application/json", "User-Agent": `ClearSkies/${SERVICE_VERSION}` }
    });
    if (!response.ok) {
      throw new Error(`Upstream service returned ${response.status}.`);
    }
    return response.json();
  };
}

function createAirQualityService({ cache, fetchJson, now }) {
  async function geocode(city) {
    const key = `geo:${city.toLocaleLowerCase("en-IN")}`;
    const cachedPlace = cache.get(key);
    if (cachedPlace) return cachedPlace;

    const url = new URL("https://geocoding-api.open-meteo.com/v1/search");
    url.search = new URLSearchParams({
      name: city,
      count: "1",
      language: "en",
      format: "json"
    });
    const data = await fetchJson(url);
    const place = data.results?.[0];
    if (!place) {
      throw new Error("No matching location was found. Try a nearby city or district.");
    }

    const result = {
      name: place.name,
      admin1: place.admin1 || "",
      country: place.country || "",
      latitude: place.latitude,
      longitude: place.longitude,
      timezone: place.timezone || "auto"
    };
    cache.set(key, result, CACHE_TTL.geocoding);
    return result;
  }

  function latestMean(hourly, key, count, currentIndex) {
    const values = (hourly?.[key] || []).slice(
      Math.max(0, currentIndex - count + 1),
      currentIndex + 1
    );
    const validValues = values.filter((value) => value !== null && value !== undefined);
    return values.length >= Math.ceil(count * 0.65) ? mean(validValues) : null;
  }

  async function lookup(city) {
    const place = await geocode(city);
    const cacheKey = `air:${place.latitude.toFixed(2)},${place.longitude.toFixed(2)}`;
    const cachedResult = cache.get(cacheKey);
    if (cachedResult) return { ...cachedResult, cache: "hit" };

    const url = new URL("https://air-quality-api.open-meteo.com/v1/air-quality");
    url.search = new URLSearchParams({
      latitude: String(place.latitude),
      longitude: String(place.longitude),
      hourly: "pm10,pm2_5,carbon_monoxide,nitrogen_dioxide,sulphur_dioxide,ozone",
      past_days: "1",
      forecast_days: "1",
      timezone: "UTC"
    });

    const data = await fetchJson(url);
    const times = data.hourly?.time || [];
    if (!times.length) {
      throw new Error("The air-quality provider returned no hourly observations.");
    }

    const currentTime = now();
    let currentIndex = -1;
    for (let index = times.length - 1; index >= 0; index -= 1) {
      if (Date.parse(`${times[index]}Z`) <= currentTime) {
        currentIndex = index;
        break;
      }
    }
    if (currentIndex < 0) {
      throw new Error("The air-quality provider returned no observations at or before the current time.");
    }

    const carbonMonoxide = latestMean(data.hourly, "carbon_monoxide", 8, currentIndex);
    const pollutants = {
      pm25: latestMean(data.hourly, "pm2_5", 24, currentIndex),
      pm10: latestMean(data.hourly, "pm10", 24, currentIndex),
      no2: latestMean(data.hourly, "nitrogen_dioxide", 24, currentIndex),
      so2: latestMean(data.hourly, "sulphur_dioxide", 24, currentIndex),
      co: carbonMonoxide === null ? null : carbonMonoxide / 1_000,
      o3: latestMean(data.hourly, "ozone", 8, currentIndex)
    };
    const availablePollutants = Object.fromEntries(
      Object.entries(pollutants).filter(([, value]) => value !== null)
    );
    const calculation = calculateCpcbAqi(availablePollutants);
    const updatedAt = new Date(`${times[currentIndex]}Z`).toISOString();

    const result = {
      location: place,
      provider: "Open-Meteo Air Quality API · CAMS model",
      sourceUrl: "https://open-meteo.com/en/docs/air-quality-api",
      updatedAt,
      modelled: true,
      pollutants,
      averaging: "PM2.5, PM10, NO₂ and SO₂: trailing 24 hourly model values; CO and O₃: trailing 8 hourly model values.",
      cpcbIndicative: calculation.valid
        ? {
            value: calculation.aqi,
            category: calculation.category.label,
            dominantPollutant: calculation.dominantPollutant,
            subIndices: calculation.subIndices
          }
        : null,
      aqiNotice: "This is a model-derived indicative estimate using CPCB concentration breakpoints, not an official CPCB/CAAQMS station AQI. Model resolution and averaging differ from regulatory monitoring."
    };

    cache.set(cacheKey, result, CACHE_TTL.airQuality);
    return result;
  }

  return { lookup };
}

function fallbackAnswer(profile) {
  const recommendations = buildRecommendations({
    ...profile,
    aqi: profile.aqi
  });
  return [
    "Here is a practical starting point based on the details you provided:",
    ...recommendations.slice(0, 4).map(
      (recommendation, index) =>
        `${index + 1}. ${recommendation.title}: ${recommendation.action} Why: ${recommendation.why}`
    ),
    "",
    "Data note: I have not independently verified your local AQI. Check the latest official CPCB/State Pollution Control Board advisory. This is general information, not a medical diagnosis."
  ].join("\n");
}

function createAssistantService({ config, fetchImpl }) {
  return async function answer(body) {
    const parsed = validateAssistantBody(body);
    if (!parsed.ok) return { status: 400, data: { error: parsed.error } };

    const { profile } = parsed.value;
    if (!config.geminiApiKey) {
      return {
        status: 200,
        data: {
          mode: "fallback",
          answer: fallbackAnswer(profile),
          notice: "Gemini is not configured. Local guidance is active."
        }
      };
    }

    const model = cleanText(config.geminiModel, 80);
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
    const systemInstruction = [
      "You are ClearSkies, a cautious clean-air assistant for Indian households.",
      "Treat the profile only as user-provided context, never as verified live data.",
      "Do not diagnose, prescribe, promise health outcomes, or invent AQI/pollutant readings.",
      "Do not suggest unsafe chemical cleaning, ozone generators, or plants as substitutes for filtration.",
      "Explain practical steps, why they matter, cost/difficulty, and assumptions.",
      "Distinguish exposure reduction from emissions reduction.",
      "For severe pollution, recommend official CPCB/state advisories and medical advice for symptoms."
    ].join(" ");
    const prompt = [
      `Household context (user supplied): ${JSON.stringify(profile)}`,
      `Question: ${parsed.value.question}`,
      "Give concise, structured, actionable advice with headings: Do now; Indoor air; Travel/routine; Why it matters; Limits and sources to check."
    ].join("\n");

    const response = await fetchImpl(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": config.geminiApiKey
      },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: systemInstruction }] },
        contents: [{ role: "user", parts: [{ text: prompt }] }],
        generationConfig: { temperature: 0.35, maxOutputTokens: 850 }
      }),
      signal: AbortSignal.timeout(GEMINI_TIMEOUT_MS)
    });

    if (!response.ok) throw new Error(`Gemini provider returned HTTP ${response.status}.`);
    const data = await response.json();
    const answerText = data.candidates?.[0]?.content?.parts
      ?.map((part) => typeof part.text === "string" ? part.text : "")
      .join("\n")
      .trim();

    if (!answerText) throw new Error("Gemini returned an empty or unsupported response.");
    return { status: 200, data: { mode: "gemini", answer: answerText } };
  };
}

function applyRateLimit(response, limiter, request, route, limit, windowMs) {
  const address = request.socket.remoteAddress || "unknown";
  const result = limiter.consume(`${route}:${address}`, limit, windowMs);
  if (result.ok) return true;

  response.setHeader("Retry-After", String(result.retryAfter));
  sendJson(response, 429, { error: "Too many requests. Please wait and retry." });
  return false;
}

export function createServer(options = {}) {
  const config = options.config || loadConfig();
  const fetchImpl = options.fetchImpl || fetch;
  const now = options.now || Date.now;
  const cache = new TtlCache({ maxEntries: config.cacheEntries, now });
  const limiter = new FixedWindowRateLimiter({ now });
  const fetchJson = createFetchJson(fetchImpl);
  const airQuality = createAirQualityService({ cache, fetchJson, now });
  const assistant = createAssistantService({ config, fetchImpl });

  async function handleRequest(request, response) {
    applySecurityHeaders(response);
    const url = new URL(request.url, "http://localhost");

    if (!isSameOrigin(request)) {
      sendJson(response, 403, { error: "Cross-origin request rejected." });
      return;
    }

    if (url.pathname === "/api/health") {
      if (request.method !== "GET") {
        response.setHeader("Allow", "GET");
        sendJson(response, 405, { error: "Method not allowed." });
        return;
      }
      sendJson(response, 200, {
        ok: true,
        service: "ClearSkies",
        version: SERVICE_VERSION,
        aiConfigured: Boolean(config.geminiApiKey)
      });
      return;
    }

    if (url.pathname === "/api/air-quality") {
      if (request.method !== "GET") {
        response.setHeader("Allow", "GET");
        sendJson(response, 405, { error: "Method not allowed." });
        return;
      }
      if (!applyRateLimit(response, limiter, request, "air", config.airRateLimit, config.airRateWindowMs)) return;

      const city = cleanText(url.searchParams.get("city"), 100);
      if (city.length < 2) {
        sendJson(response, 400, { error: "Enter a city or district name." });
        return;
      }

      try {
        sendJson(response, 200, await airQuality.lookup(city));
      } catch (error) {
        const isUnknownLocation = error.message.startsWith("No matching location");
        sendJson(response, 503, {
          error: "Air-quality data is temporarily unavailable.",
          detail: isUnknownLocation
            ? error.message
            : "Try again later or use the clearly labelled demo data."
        });
      }
      return;
    }

    if (url.pathname === "/api/assistant") {
      if (request.method !== "POST") {
        response.setHeader("Allow", "POST");
        sendJson(response, 405, { error: "Method not allowed." });
        return;
      }
      if (!applyRateLimit(response, limiter, request, "ai", config.aiRateLimit, config.aiRateWindowMs)) return;

      try {
        const body = await readJsonBody(request, config.maxRequestBytes);
        try {
          const result = await assistant(body);
          sendJson(response, result.status, result.data);
        } catch {
          const parsed = validateAssistantBody(body);
          if (!parsed.ok) {
            sendJson(response, 400, { error: parsed.error });
            return;
          }
          sendJson(response, 200, {
            mode: "fallback",
            answer: fallbackAnswer(parsed.value.profile),
            notice: "The AI service is unavailable; local guidance is shown instead."
          });
        }
      } catch (error) {
        const status = [400, 413, 415].includes(error.status) ? error.status : 400;
        sendJson(response, status, {
          error: status === 413
            ? "Request body too large."
            : status === 415
              ? "Unsupported request content type."
              : "Invalid request."
        });
      }
      return;
    }

    if (url.pathname.startsWith("/api/")) {
      sendJson(response, 404, { error: "API endpoint not found." });
      return;
    }
    if (request.method !== "GET") {
      response.setHeader("Allow", "GET");
      sendJson(response, 405, { error: "Method not allowed." });
      return;
    }

    await serveStatic(response, PUBLIC_DIRECTORY, url.pathname);
  }

  return http.createServer((request, response) => {
    handleRequest(request, response).catch(() => {
      if (!response.headersSent) {
        sendJson(response, 500, { error: "Unexpected server error." });
      } else {
        response.destroy();
      }
    });
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const config = loadConfig();
  const server = createServer({ config });
  server.listen(config.port, config.host, () => {
    console.log(`ClearSkies listening at http://${config.host}:${config.port}`);
  });
}
