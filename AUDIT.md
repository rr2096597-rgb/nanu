# ClearSkies Engineering Audit — Release 2.1.0

## Scope and evidence

This audit was performed against the uploaded `ClearSkies-PromptWars-95.92-to-3D-Footprint-Upgrade.zip`, extracted and executed with Node.js v22.16.0 and npm 10.9.2.

The supplied evaluation baseline is recorded as owner-provided data. The official PromptWars rubric and evaluator are not included, so no new competition score can be independently calculated or promised.

| Dimension | Supplied baseline | Release verification |
|---|---:|---|
| Code Quality | 86 | Improved module boundaries, single-source calculation modules, validated config |
| Security | 99 | Additional HTTP, path, method, body, rate-limit and secret-handling tests |
| Efficiency | 100 | Bounded TTL/LRU cache and bounded rate-limit storage |
| Testing | 98 | 83 tests pass; Node coverage report generated |
| Accessibility | 99 | Existing semantic/keyboard/reduced-motion features preserved; static regression checks added |
| Problem Statement Alignment | 100 | Existing AQI, indoor guidance, household recommendations, transport impact and schematic footprint view preserved |

## Baseline before modifications

The original uploaded archive was executed before editing:

- `npm test`: 59 passed, 0 failed.
- `npm run check`: passed.
- `npm run smoke`: passed; health endpoint returned `ok: true`.
- Runtime: Node.js v22.16.0.
- Gemini was not configured; the no-key fallback path worked.

## Confirmed findings and corrections

### 1. Server responsibilities were concentrated in `server.js`

**Observed:** The original server file implemented HTTP response helpers, security headers, rate limiting, body parsing, upstream fetches, geocoding, AQI aggregation, Gemini calls, fallback responses, static serving and routing in one module.

**Why it mattered:** Multiple unrelated concerns were coupled, which made isolated testing and safe changes harder.

**Correction:** Extracted focused modules:
- `src/config.js`: validates environment configuration.
- `src/http.js`: JSON responses, security headers, same-origin check, bounded JSON body parsing and safe static serving.
- `src/cache.js`: bounded TTL/LRU cache.
- `src/rate-limit.js`: bounded fixed-window request limiter.

`server.js` now composes the service operations and routes requests.

**Verification:** Unit tests cover configuration validation, cache expiry/eviction, rate-limit windows and HTTP hardening; integration tests cover endpoint behaviour.

### 2. Cache lifetime and capacity were not enforced

**Observed:** The original cache accepted a TTL argument but stored no expiry cleanup or maximum entry count. The read path checked expiry only when a key was accessed; expired/unreferenced entries could remain indefinitely.

**Why it mattered:** Distinct user-entered locations could grow the process map without a deterministic bound.

**Correction:** `src/cache.js` implements lazy TTL expiry and LRU eviction with a configurable maximum (default 256 entries). It uses no timer and is deterministic under an injected clock.

**Verification:** `test/cache.test.js` tests expiry, access recency and capacity.

### 3. Rate-limit storage could grow and reset globally

**Observed:** The original limiter swept expired entries only after the map exceeded 5,000 entries, then cleared all remaining entries if still over the threshold.

**Why it mattered:** A burst of distinct client keys could cause unrelated clients to lose their existing rate-limit state.

**Correction:** `src/rate-limit.js` uses bounded fixed-window buckets and evicts oldest keys only when required. It keys requests from the socket peer address and does not trust forwarded headers.

**Verification:** Deterministic clock tests and HTTP `429`/`Retry-After` integration test.

**Deployment caveat:** This remains an in-memory, per-process limiter. Behind a reverse proxy, the socket peer may be the proxy address; a shared store and explicit trusted-proxy policy are needed for accurate multi-instance client identity.

### 4. Static path resolution and malformed paths needed stronger handling

**Observed:** The original implementation decoded and normalized a requested path before checking a string prefix against the public directory. String-prefix checks are not a reliable directory-containment test, and malformed percent-encoding could throw.

**Correction:** `src/http.js` decodes the path with explicit error handling, rejects backslashes and NUL bytes, resolves the final path, and checks its relative path remains within the public directory. Dot-prefixed path segments are not served.

**Verification:** `test/http-hardening.test.js` covers encoded traversal and malformed percent escapes. The test also verifies server source is not served as a public asset.

### 5. Request parsing and HTTP method contracts were incomplete

**Observed:** The original assistant route parsed JSON without requiring a JSON content type. Unsupported methods were not consistently reported with an `Allow` header for each known route.

**Correction:** JSON requests require `application/json`; unsupported content encodings are rejected; request bytes are bounded while the request stream is drained; malformed/empty JSON receives a client error; known routes declare allowed methods.

**Verification:** Integration tests cover wrong content type, malformed JSON, oversized body, invalid method and unknown API path.

### 6. Browser and server calculation modules were exact duplicates

**Observed:** `src/recommendations.js` and `public/js/recommendations.js` had identical SHA-256 hashes. The same was true of `src/impact.js` and `public/js/impact.js`.

**Why it mattered:** Future changes could update one copy while leaving the other stale.

**Correction:** The browser-safe modules under `public/js/` are now the single source of truth. The corresponding `src/` modules are compatibility re-exports so existing imports and tests continue to work.

**Verification:** Existing server-side calculation tests and browser module syntax checks pass.

### 7. Gemini failure paths needed deterministic verification

**Observed:** The optional provider integration had a broad fallback path but no test coverage for multiple upstream failure shapes.

**Correction:** Added injected-fetch testing for successful response, invalid key/401, rate limiting/429, provider 500, malformed JSON, empty candidate output, network failure and timeout. Fallback uses the validated profile, and provider errors/credentials are not returned to the client.

**Verification:** `test/assistant-resilience.test.js`.

### 8. Air-quality integration needed isolated verification

**Correction:** Added deterministic mocked Open-Meteo geocoding and hourly data tests. They verify modelled-data attribution, CO unit conversion, indicative CPCB output, cache reuse and generic upstream failure responses.

**Verification:** `test/air-quality.test.js`.

## Architecture after refactoring

```text
Browser
  ├── public/index.html
  ├── public/css/styles.css
  └── public/js/
       ├── app.js
       ├── impact.js              (calculation source of truth)
       └── recommendations.js     (recommendation source of truth)

Node.js HTTP server
  ├── server.js                  (composition and route orchestration)
  └── src/
       ├── config.js              (validated environment configuration)
       ├── http.js                (HTTP/security/body/static helpers)
       ├── cache.js               (bounded TTL/LRU cache)
       ├── rate-limit.js          (bounded fixed-window limiter)
       ├── aqi.js                 (CPCB breakpoint calculations)
       ├── validation.js          (assistant input contract)
       ├── impact.js              (compatibility re-export)
       └── recommendations.js     (compatibility re-export)

test/
  ├── core.test.js
  ├── impact-scenarios.test.js
  ├── server.test.js
  ├── cache.test.js
  ├── http-hardening.test.js
  ├── assistant-resilience.test.js
  ├── air-quality.test.js
  └── smoke.js
```

## Test and coverage results after modifications

Executed against the final working tree:

- `npm test`: 83 passed, 0 failed.
- `npm run check`: passed for server, all source modules and browser modules.
- `npm run smoke`: passed; health endpoint returned `ok: true`, service `ClearSkies`, version `2.1.0`, and `aiConfigured: false`.
- `npm run test:coverage`: passed; 83 tests passed.

Node's coverage summary (includes test files in its all-files aggregate):

| Coverage metric | Reported |
|---|---:|
| Lines | 96.30% |
| Branches | 88.43% |
| Functions | 96.69% |

Coverage is diagnostic and is not a claim of full production-path coverage. Server line coverage was 92.68%; browser DOM interactions are not included in Node's coverage report.

## Security verification

Verified by tests or source inspection:

- No Gemini key is embedded in browser source.
- Gemini key is read from server environment only.
- No `.env` file is included in the release archive.
- JSON content type is enforced for assistant POST.
- Request body is bounded (default 12 KiB).
- Malformed JSON is rejected.
- Static path traversal and malformed encoded paths are rejected.
- Security headers include CSP, frame denial, nosniff, referrer and permissions policies.
- Cross-origin requests with a mismatched `Origin` host are rejected.
- Rate limiting is bounded and returns `Retry-After`.
- Unknown API routes and unsupported methods are rejected.
- Upstream Gemini/Air Quality details are not exposed in client error payloads.
- Gemini provider failures return deterministic fallback guidance.

Not independently verified: TLS configuration of a deployed host, multi-instance abuse resistance, external penetration testing, WAF configuration or third-party dependency scanning. There are no declared runtime npm dependencies.

## Performance and efficiency

- Cache maximum: 256 entries by default (`CACHE_MAX_ENTRIES` configurable).
- Geocoding cache TTL: 24 hours.
- Air-quality cache TTL: 15 minutes.
- Expired cache entries are removed lazily; no background timer is created.
- Rate-limit storage is bounded to 5,000 entries by default.
- Upstream requests use `AbortSignal.timeout` (12 seconds for Open-Meteo, 18 seconds for Gemini).
- No runtime dependency or frontend bundler was added.

No formal throughput, latency, memory benchmark or Lighthouse run was available in this environment. Therefore no performance improvement percentage is claimed.

## Accessibility and user experience

The existing semantic HTML, form labels, landmarks, live status regions, visible keyboard focus, responsive layout and reduced-motion CSS were preserved. The 3D-style footprint illustration remains explicitly schematic and includes explanatory text; it is not represented as a real geographic emissions map.

A Playwright-based browser interaction run was attempted using the available Chromium binary, but navigation was blocked by the execution environment with `net::ERR_BLOCKED_BY_ADMINISTRATOR`. Therefore end-to-end browser interaction, manual keyboard testing, screen-reader testing, real-device testing and a full WCAG 2.2 AA contrast audit remain unverified. No browser dependency was added to the project.

## Scientific integrity and problem alignment

Existing product scope was preserved:

- Open-Meteo CAMS data is labelled as modelled, not official CPCB station data.
- CPCB breakpoint output is called indicative, not official AQI.
- Tailpipe CO₂ is distinguished from lifecycle CO₂e.
- The schematic isometric footprint view is not a geospatial inventory.
- No household-to-city AQI reduction or inhaled dose is fabricated.
- Gemini remains optional; deterministic local guidance works without a key.
- Indoor-air guidance remains general educational guidance, not medical advice.

## Deployment and release checks

- Node engine requirement: `>=20`.
- Package version and lockfile version: `2.1.0`.
- `npm ci` is supported; no external runtime dependencies are declared.
- Dockerfile uses Node 22 Alpine and runs as the non-root `node` user.
- Render build command remains `npm test && npm run check`.
- Render start command remains `npm start`.
- `.env` is ignored and `.env.example` is retained.
- Application starts without a `.env` file when Gemini is not configured.

Docker image build and live Render deployment were not executed in this environment. Local startup and HTTP smoke test were executed.

## Remaining limitations / next engineering work

1. Add Playwright browser tests for profile form, air lookup with mocked API, recommendation rendering, scenario updates and mobile navigation.
2. Perform manual keyboard, screen-reader and contrast validation on target browsers/devices.
3. Introduce shared cache/rate-limit storage only if deploying multiple application instances.
4. Add an explicit trusted-proxy configuration before relying on forwarded client IPs.
5. Run external dependency and container image vulnerability scans in CI.
6. Perform formal load testing and measure p50/p95 latency and memory under concurrent use.
7. Independently review emission factors and AQI averaging assumptions against current official documentation before making regulatory or health claims.

## Competition evaluation position

This release addresses specific engineering weaknesses with executable tests and measurable structural changes. It is reasonable to expect the code-quality and test-evidence story to be stronger than the baseline, but the PromptWars evaluator's score is unknown until it evaluates the submitted repository. No 98+/100 result is claimed.
