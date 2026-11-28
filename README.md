# ClearSkies — AI Clean Air Companion

**Breathe Smarter. Live Lighter.**

ClearSkies helps households in India make practical decisions about outdoor air-quality conditions, indoor particle sources, everyday travel and transparent transport-emissions estimates.

This release upgrades the original two-file browser prototype into a small Node.js application with server-side Gemini integration, modelled air-quality lookups, a deterministic recommendation engine, transparent calculations, accessibility features and automated tests.

## Product capabilities

- Household profile: city/district, household size, budget, commute, schedule, home type and sensitive household groups.
- Outdoor air-quality lookup using Open-Meteo's CAMS model forecast.
- Pollutant snapshot for PM2.5, PM10, NO₂, SO₂, CO and O₃ when supplied by the provider.
- Clearly labelled model-derived CPCB-breakpoint indicator; not represented as an official CPCB station AQI.
- Personalised priority actions and local fallback assistant.
- Optional server-side Gemini assistant.
- Transport emissions scenario calculator with documented factors and visible assumptions.
- Interactive isometric carbon-footprint scenario map that visualises the selected commute's estimated tailpipe CO₂ totals and scenario difference.
- Indoor-air guidance, family checklist, browser-local progress and shareable reminder.
- Responsive layout, semantic landmarks, keyboard-visible focus, reduced-motion support and live status announcements.

## Architecture

```text
Browser (HTML / CSS / ES modules)
  ├── Household profile + local checklist storage
  ├── Recommendation and impact calculation modules
  └── Same-origin JSON requests
        |
        v
Node.js HTTP server (server.js)
  ├── Input validation + body limits + rate limits
  ├── Security headers + same-origin request check
  ├── Air quality service
  │     ├── Open-Meteo Geocoding API
  │     └── Open-Meteo Air Quality API (CAMS)
  └── Assistant service
        ├── Gemini API (optional, server-side key)
        └── Deterministic local fallback
```

The server uses Node.js built-in modules and `fetch`; no runtime npm dependencies are required.

### Server-side module boundaries

- `src/config.js` validates and freezes deployment configuration at startup.
- `src/http.js` owns JSON responses, request parsing, same-origin checks, security headers and safe static-file resolution.
- `src/cache.js` provides a bounded TTL/LRU cache with lazy expiry (no background timer).
- `src/rate-limit.js` provides a bounded per-process fixed-window limiter.
- `server.js` composes the air-quality and assistant services and routes HTTP requests.
- `public/js/impact.js` and `public/js/recommendations.js` are the single source of truth for browser-safe calculations. The `src/` modules are compatibility re-exports for server/tests, preventing two drifting copies.

## Requirements

- Node.js 20 or later (Node 22 recommended).
- Internet access for Open-Meteo air-quality lookups.
- Optional Gemini API key for generative answers.

## Run locally

```bash
# 1. Extract the project and enter its directory
cd ClearSkies-PromptWars-Upgrade

# 2. Optional: copy environment template
cp .env.example .env

# 3. Start the server
npm start
```

Open `http://127.0.0.1:3000`.

On Windows PowerShell, use `Copy-Item .env.example .env` for step 2. The app works without a `.env` file or Gemini key.

## Configure Gemini (optional)

1. Create a key in Google AI Studio.
2. Put it in the server environment, never in browser code or Git.
3. Set `GEMINI_API_KEY` and optionally `GEMINI_MODEL` (default `gemini-2.5-flash`).
4. Restart the server.

Example PowerShell session:

```powershell
$env:GEMINI_API_KEY="YOUR_KEY"
$env:GEMINI_MODEL="gemini-2.5-flash"
npm start
```

Linux/macOS:

```bash
export GEMINI_API_KEY="YOUR_KEY"
export GEMINI_MODEL="gemini-2.5-flash"
npm start
```

The browser has no API-key input. If Gemini is missing or upstream service fails, the application uses local deterministic guidance. Do not commit secrets.

## Environment variables

| Variable | Default | Purpose |
|---|---|---|
| `HOST` | `127.0.0.1` | Bind address; use `0.0.0.0` in a container platform |
| `PORT` | `3000` | HTTP port |
| `NODE_ENV` | `development` | Runtime environment label |
| `GEMINI_API_KEY` | empty | Optional server-side Gemini key |
| `GEMINI_MODEL` | `gemini-2.5-flash` | Configurable Gemini model |
| `AI_RATE_LIMIT` | `8` | Assistant requests per client per window |
| `AI_RATE_WINDOW_MS` | `600000` | Assistant rate-limit window |
| `AIR_RATE_LIMIT` | `30` | Air-quality lookups per client per window |
| `AIR_RATE_WINDOW_MS` | `60000` | Air lookup rate-limit window |

## Testing

```bash
npm test
npm run check
npm run smoke
npm run test:coverage
```

Tests use Node's built-in test runner. The suite covers CPCB breakpoint category mapping and sub-index interpolation, input validation, recommendation prioritisation, impact formulas and assumptions, deterministic transport scenarios, all supported mode-pair combinations, HTTP integration, fallback behaviour, Gemini success/failure cases, Open-Meteo integration with deterministic mocked responses, cache expiry/eviction, rate limiting, content-type enforcement, method rejection, path traversal and request-size limits.

Run `npm run test:coverage` to produce Node's built-in coverage output. Coverage is a diagnostic, not a manipulated target or proof that all runtime paths are tested.

The air-quality upstream integration requires network access and is intentionally not mocked as a successful live reading in unit tests. Browser end-to-end tests and real-device assistive-technology testing remain recommended before production launch.

## API

### `GET /api/health`

Returns service version and whether Gemini is configured. Does not return credentials.

### `GET /api/air-quality?city=Visakhapatnam`

Geocodes the city, requests Open-Meteo hourly CAMS pollutant forecasts and returns pollutant values, data timestamp, provider attribution and (when sufficient input exists) an indicative CPCB-breakpoint sub-index calculation.

### `POST /api/assistant`

JSON body:

```json
{
  "question": "How can my family improve indoor air on a low budget?",
  "profile": {
    "city": "Visakhapatnam",
    "householdSize": 4,
    "budget": "low",
    "commute": "two-wheeler",
    "vulnerable": ["children"],
    "schedule": "morning",
    "home": "Apartment",
    "filtration": "none",
    "aqi": null,
    "aqiSource": "Not loaded"
  }
}
```

Returns `{ "mode": "gemini" | "fallback", "answer": "..." }`. Invalid input returns a client error. The Gemini API key is sent to Google only from the server.

## AQI and air-quality methodology

India's National AQI categories are Good (0–50), Satisfactory (51–100), Moderate (101–200), Poor (201–300), Very Poor (301–400) and Severe (401–500). CPCB uses pollutant-specific breakpoints and the maximum valid sub-index to determine AQI.

This implementation uses CPCB concentration bands for PM2.5, PM10, NO₂, SO₂, CO and O₃. It calculates PM2.5, PM10, NO₂ and SO₂ averages over available trailing hourly model values (up to 24 hours) and CO/O₃ over up to 8 hours. CO is converted from µg/m³ to mg/m³ before applying the CPCB concentration bands. A result is shown only when at least three pollutant sub-indices are available and at least one is particulate matter.

**Important limitation:** Open-Meteo returns CAMS model forecasts, not CPCB station measurements. The grid cell may be several kilometres from the requested location. Model temporal resolution and regulatory averaging/validation are not equivalent. The displayed number is therefore called a *model-derived indicative CPCB-breakpoint estimate*, not an official CPCB AQI. For official public advisories, consult CPCB or the relevant State Pollution Control Board. The demo button loads explicitly labelled sample values, not live data.

Sources:
- CPCB, *About National Air Quality Index*: https://app.cpcbccr.com/ccr_docs/About_AQI.pdf
- Open-Meteo Air Quality API: https://open-meteo.com/en/docs/air-quality-api

## Isometric carbon footprint view

The impact section includes a CSS-rendered isometric city scene. It updates from the same transport calculator inputs and displays the estimated monthly tailpipe CO₂ for the current and alternative commute, plus their difference. The map is deliberately labelled schematic and not to scale: it is a visual explanation of a user-entered scenario, not a geospatial emissions inventory. It does not display real roads, neighbourhood emissions, traffic density, pollution plumes, ambient pollutant concentrations or personal inhaled dose. No spatial emissions data is currently collected or available in this release.

## Transport impact methodology

The calculator estimates changes in direct vehicle tailpipe CO₂ using these factors. It also estimates rupee travel savings only from the user's own current/alternative monthly-spend inputs:

| Vehicle class | Factor |
|---|---:|
| Two-wheeler | 29 g CO₂ / vehicle-km |
| Three-wheeler | 78 g CO₂ / vehicle-km |
| Private four-wheeler | 140 g CO₂ / vehicle-km |
| Bus | 788 g CO₂ / vehicle-km |

Passenger emissions are estimated by dividing vehicle-kilometre emissions by an explicit assumed occupancy. The default occupancy assumptions are visible and can be changed. Formula:

`Passenger emissions (g) = (vehicle factor g/km ÷ occupancy) × passenger-km`

`Avoided kg = (baseline emissions g − alternative emissions g) ÷ 1,000`

These are indicative tailpipe CO₂ factors reported in India EV Digest 2023, which cites CPCB/MoHUA appraisal material. They are not full lifecycle CO₂e factors. Actual emissions vary by vehicle age, fuel, load, driving cycle and occupancy. Walking/cycling are treated as zero direct tailpipe emissions only. The calculator does not claim that personal changes reduce city AQI by a calculated amount.

Source: India EV Digest 2023, PIB-hosted document: https://static.pib.gov.in/WriteReadData/specificdocs/documents/2024/mar/doc202431317801.pdf

## AI safety and limitations

- AI output is general educational information, not medical diagnosis or treatment.
- The assistant must not invent live pollutant readings or claim precise health outcomes.
- It should not recommend ozone-generating cleaners, unsafe chemical methods or plants as a substitute for filtration.
- For severe pollution, follow official advisories; seek qualified medical care for symptoms.
- When Gemini is unavailable, deterministic fallback guidance is used.
- Household profile and question are sent to Gemini only when the user submits a question. Avoid sensitive personal or medical details.

Gemini API docs: https://ai.google.dev/gemini-api/docs

## Security

- Gemini key remains server-side.
- Same-origin check for browser requests; no permissive CORS.
- Content Security Policy, `X-Content-Type-Options`, frame protection, referrer and permissions policies.
- Request body byte limit, JSON content-type enforcement, input validation, bounded API rate limiting and upstream timeouts.
- Static asset resolution is constrained to the resolved public directory; malformed encoded paths are rejected.
- Cache entries have TTL expiry and a fixed maximum capacity; rate-limit buckets are also bounded.
- Unsupported methods return explicit `405` responses with `Allow` headers.
- User-generated text is inserted with `textContent` in the UI.
- No API key is accepted or rendered by the frontend.
- `.env` and secret files are ignored by Git.

For multi-instance production deployments, replace the in-memory rate limiter/cache with a shared store (e.g. Redis), add TLS at the reverse proxy/platform, configure trusted proxy handling carefully, and consider an abuse-monitoring strategy. The built-in limiter is per process and intentionally uses the socket peer address rather than trusting `X-Forwarded-For`; behind a reverse proxy this may group clients under the proxy address until a trusted-proxy policy is deliberately configured. It is not a substitute for a managed WAF.

## Accessibility

The interface includes semantic landmarks, skip navigation, labels and fieldsets, keyboard focus styling, live status regions, responsive layout, non-colour-only text labels, and reduced-motion support. Automated checks do not replace manual screen-reader, keyboard-only and contrast testing on target browsers.

## Deployment

Deploy as a Node.js web service, not static-only hosting, because Gemini and air-quality requests are server routes.

- Build command: `npm test && npm run check`
- Start command: `npm start`
- Runtime: Node 20+
- Set `HOST=0.0.0.0` and the platform-provided `PORT`.
- Set `GEMINI_API_KEY` only as a server-side secret if Gemini is desired.
- Health-check path: `/api/health`.
- Configure HTTPS at the hosting platform or reverse proxy.

The included Dockerfile uses `node:22-alpine`, copies only application source and public assets, runs as the non-root `node` user, and does not copy `.env` or `node_modules`.

Windows Command Prompt:
```bat
cd /d C:\path\to\ClearSkies
npm ci
npm test
npm run check
npm run smoke
npm start
```

No `.env` file is required. Gemini is optional and deterministic local guidance remains available without credentials. Do not publish `.env`. GitHub Pages cannot host the server routes; use a Node-compatible host.

## Repository hygiene

`.gitignore` excludes `.env`, dependencies, coverage and generated test artifacts. CI runs tests, syntax checks and a smoke test on pushes and pull requests.

## Future work

- Connect validated official CPCB/State Pollution Control Board station feeds where access and licensing permit.
- Add browser end-to-end and screen-reader tests across supported browsers.
- Use a shared cache/rate-limit store in multi-instance production.
- Add household multi-device sync only with explicit consent and secure authentication.
- Improve emission factors with fleet/region-specific source tables and versioned citations.
"# nanu" 
