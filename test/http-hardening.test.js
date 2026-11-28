import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "../server.js";

async function withServer(t, options) {
  const server = createServer(options);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  return `http://127.0.0.1:${server.address().port}`;
}

test("API routes reject unsupported methods and unknown API paths", async (t) => {
  const base = await withServer(t);
  const health = await fetch(`${base}/api/health`, { method: "POST" });
  assert.equal(health.status, 405);
  assert.equal(health.headers.get("allow"), "GET");

  const assistant = await fetch(`${base}/api/assistant`, { method: "GET" });
  assert.equal(assistant.status, 405);
  assert.equal(assistant.headers.get("allow"), "POST");

  const missing = await fetch(`${base}/api/not-real`);
  assert.equal(missing.status, 404);
  assert.deepEqual(await missing.json(), { error: "API endpoint not found." });
});

test("assistant endpoint enforces JSON content type and rejects malformed JSON", async (t) => {
  const base = await withServer(t);
  const unsupported = await fetch(`${base}/api/assistant`, {
    method: "POST",
    headers: { "Content-Type": "text/plain" },
    body: "{}"
  });
  assert.equal(unsupported.status, 415);

  const malformed = await fetch(`${base}/api/assistant`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: "{"
  });
  assert.equal(malformed.status, 400);
});

test("static serving rejects encoded traversal and malformed percent escapes", async (t) => {
  const base = await withServer(t);
  const traversal = await fetch(`${base}/%2e%2e%2fserver.js`);
  assert.ok([400, 403, 404].includes(traversal.status));
  assert.notEqual(await traversal.text(), await (await fetch(`${base}/server.js`)).text());

  const malformed = await fetch(`${base}/%`);
  assert.equal(malformed.status, 400);
});

test("rate limiting is bounded and returns Retry-After", async (t) => {
  const base = await withServer(t, {
    config: {
      host: "127.0.0.1",
      port: 0,
      nodeEnv: "test",
      geminiApiKey: "",
      geminiModel: "gemini-2.5-flash",
      aiRateLimit: 1,
      aiRateWindowMs: 60_000,
      airRateLimit: 1,
      airRateWindowMs: 60_000,
      maxRequestBytes: 12 * 1024,
      cacheEntries: 8
    }
  });
  const request = () => fetch(`${base}/api/air-quality?city=Visakhapatnam`);
  const first = await request();
  assert.notEqual(first.status, 429);
  const second = await request();
  assert.equal(second.status, 429);
  assert.equal(second.headers.get("retry-after"), "60");
});
