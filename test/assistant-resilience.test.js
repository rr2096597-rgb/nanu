import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "../server.js";

const validBody = {
  question: "How can I reduce indoor pollution at low cost?",
  profile: { householdSize: 3, budget: "low", commute: "bus", vulnerable: [] }
};

async function startServer(t, fetchImpl) {
  const server = createServer({
    config: {
      host: "127.0.0.1",
      port: 0,
      nodeEnv: "test",
      geminiApiKey: "test-key-not-real",
      geminiModel: "gemini-test",
      aiRateLimit: 20,
      aiRateWindowMs: 60_000,
      airRateLimit: 20,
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

async function ask(base) {
  return fetch(`${base}/api/assistant`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(validBody)
  });
}

test("Gemini success returns provider text without exposing credentials", async (t) => {
  let requestOptions;
  const base = await startServer(t, async (_url, options) => {
    requestOptions = options;
    return new Response(JSON.stringify({
      candidates: [{ content: { parts: [{ text: "Use source control and reduce indoor dust." }] } }]
    }), { status: 200, headers: { "Content-Type": "application/json" } });
  });
  const response = await ask(base);
  const payload = await response.json();
  assert.equal(payload.mode, "gemini");
  assert.match(payload.answer, /source control/);
  assert.equal(requestOptions.headers["x-goog-api-key"], "test-key-not-real");
  assert.equal(JSON.stringify(payload).includes("test-key-not-real"), false);
});

for (const scenario of [
  ["invalid key", async () => new Response("{}", { status: 401 })],
  ["rate limited", async () => new Response("{}", { status: 429 })],
  ["provider failure", async () => new Response("{}", { status: 500 })],
  ["malformed provider JSON", async () => new Response("{", { status: 200 })],
  ["empty provider answer", async () => new Response(JSON.stringify({ candidates: [] }), { status: 200 })],
  ["network failure", async () => { throw new TypeError("simulated network failure"); }],
  ["upstream timeout", async () => { throw new DOMException("simulated timeout", "TimeoutError"); }]
]) {
  test(`Gemini ${scenario[0]} uses deterministic fallback`, async (t) => {
    const base = await startServer(t, scenario[1]);
    const response = await ask(base);
    assert.equal(response.status, 200);
    const payload = await response.json();
    assert.equal(payload.mode, "fallback");
    assert.match(payload.answer, /practical starting point/i);
    assert.match(payload.notice, /unavailable/i);
    assert.equal(JSON.stringify(payload).includes("test-key-not-real"), false);
  });
}

test("malformed assistant payload is rejected before contacting Gemini", async (t) => {
  let calls = 0;
  const base = await startServer(t, async () => {
    calls += 1;
    return new Response("{}", { status: 200 });
  });
  const response = await fetch(`${base}/api/assistant`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ question: "x", profile: { householdSize: -1 } })
  });
  assert.equal(response.status, 400);
  assert.equal(calls, 0);
});
