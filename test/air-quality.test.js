import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "../server.js";

function hourlyFixture() {
  const now = new Date();
  now.setUTCMinutes(0, 0, 0);
  const times = Array.from({ length: 24 }, (_, index) => {
    const stamp = new Date(now.getTime() - (23 - index) * 60 * 60 * 1000);
    return stamp.toISOString().slice(0, 16);
  });
  return {
    hourly: {
      time: times,
      pm2_5: times.map(() => 45),
      pm10: times.map(() => 80),
      nitrogen_dioxide: times.map(() => 20),
      sulphur_dioxide: times.map(() => 10),
      carbon_monoxide: times.map(() => 600),
      ozone: times.map(() => 35)
    }
  };
}

async function startServer(t, fetchImpl) {
  const server = createServer({
    config: {
      host: "127.0.0.1",
      port: 0,
      nodeEnv: "test",
      geminiApiKey: "",
      geminiModel: "gemini-2.5-flash",
      aiRateLimit: 10,
      aiRateWindowMs: 60_000,
      airRateLimit: 10,
      airRateWindowMs: 60_000,
      maxRequestBytes: 12 * 1024,
      cacheEntries: 16
    },
    fetchImpl
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  return `http://127.0.0.1:${server.address().port}`;
}

test("air-quality integration labels modelled data and caches repeated lookups", async (t) => {
  let calls = 0;
  const base = await startServer(t, async (url) => {
    calls += 1;
    if (String(url).includes("geocoding-api")) {
      return Response.json({
        results: [{
          name: "Visakhapatnam",
          admin1: "Andhra Pradesh",
          country: "India",
          latitude: 17.7,
          longitude: 83.3,
          timezone: "Asia/Kolkata"
        }]
      });
    }
    return Response.json(hourlyFixture());
  });

  const first = await fetch(`${base}/api/air-quality?city=Visakhapatnam`);
  assert.equal(first.status, 200);
  const result = await first.json();
  assert.equal(result.modelled, true);
  assert.equal(result.provider, "Open-Meteo Air Quality API · CAMS model");
  assert.equal(result.pollutants.co, 0.6);
  assert.match(result.aqiNotice, /not an official/i);
  assert.ok(result.cpcbIndicative);

  const second = await fetch(`${base}/api/air-quality?city=Visakhapatnam`);
  assert.equal(second.status, 200);
  assert.equal((await second.json()).cache, "hit");
  assert.equal(calls, 2);
});

test("air-quality provider errors return a generic response without upstream detail", async (t) => {
  const base = await startServer(t, async () => {
    throw new Error("upstream secret internal detail");
  });
  const response = await fetch(`${base}/api/air-quality?city=Visakhapatnam`);
  assert.equal(response.status, 503);
  const payload = await response.json();
  assert.equal(payload.detail, "Try again later or use the clearly labelled demo data.");
  assert.equal(JSON.stringify(payload).includes("upstream secret"), false);
});

test("air-quality endpoint rejects too-short location input without upstream calls", async (t) => {
  let calls = 0;
  const base = await startServer(t, async () => {
    calls += 1;
    return Response.json({});
  });
  const response = await fetch(`${base}/api/air-quality?city=x`);
  assert.equal(response.status, 400);
  assert.equal(calls, 0);
});
