# NotBitly — Full-Stack URL Shortener & Analytics Platform

A production-deployed URL shortener and click-analytics platform built with **Node.js**, **Express**, **PostgreSQL (Supabase)**, and **Redis (Upstash)**. Users sign in with Google to shorten URLs, manage their links, and inspect click engagement over time, by OS/platform, and by country.

**Live Demo:** https://url-shortner-api-theta.vercel.app/

<!-- TODO: Replace with updated screenshots/GIF of the Converter + Analytics Dashboard -->
![NotBitly Demo](Output/Output.gif)

---

## Architecture Overview

NotBitly uses a **Hybrid Cache-Aside** architecture on serverless infrastructure: PostgreSQL is the durable source of truth for links and click events, while Upstash Redis serves the hot redirect path with low latency.

```text
                        ┌───────────────────────────────┐
                        │   Browser (Vanilla JS + GSI)  │
                        │  Converter  │  Dashboard +    │
                        │             │  Chart.js       │
                        └──────────────┬────────────────┘
                                       │ HTTPS (Bearer ID Token)
                                       ▼
                        ┌───────────────────────────────┐
                        │   Vercel Reverse Proxy (1x)   │
                        └──────────────┬────────────────┘
                                       │
                                       ▼
┌─────────────────────────────────────────────────────────────────────────┐
│                     Express Server (Node.js ESM)                        │
│  Helmet (CSP + COOP) ─► Static Files ─► Auth ─► Rate Limiter ─► Routes  │
└───────────────┬─────────────────────────────────────────┬───────────────┘
                │ Cache-Aside Read / Write / Invalidate   │ Source of Truth
                ▼                                         ▼
     ┌─────────────────────┐                   ┌──────────────────────────┐
     │    Upstash Redis    │                   │  Supabase PostgreSQL     │
     │ short_id -> url     │                   │  (Transaction Pooler)    │
     │ (Fast Redirects)    │                   │  • links (owner_id idx)  │
     └─────────────────────┘                   │  • clicks (CASCADE FK)   │
                                               └──────────────────────────┘
```

### Request Flows

1. **Create Link (`POST /api/conversion`):** Verifies Google ID token → enforces per-user rate limit → validates `http:`/`https:` URL (≤ 2048 chars) → generates `nanoid(8)` with Postgres `23505` collision retry → writes to PostgreSQL and populates Redis.
2. **Redirect & Track (`GET /:shortID`):** Checks Redis first. On a cache miss, queries PostgreSQL and warms Redis. Parses `User-Agent` (`ua-parser-js`) and IP country (`geoip-lite`), logs the click inside a non-blocking `try/catch`, and responds with an HTTP `302` redirect.
3. **Analytics (`GET /api/links/:shortID/analytics`):** Verifies Google ID token and link ownership, then executes three `GROUP BY` aggregations (`overTime`, `platforms`, `countries`) concurrently via `Promise.all`.
4. **Delete Link (`DELETE /api/links/:shortID`):** Atomically deletes the link in PostgreSQL scoped to `owner_id` (`ON DELETE CASCADE` removes associated clicks), then invalidates the Redis key so deleted links immediately stop redirecting.

---

## Features

- **Google OAuth Authentication:** Sign in via Google Identity Services (`google-auth-library` token verification on the backend, Bearer tokens on protected endpoints).
- **Hybrid Cache-Aside Redirects:** Sub-millisecond cache hits via Upstash Redis with automatic PostgreSQL fallback and cache warming.
- **Click Analytics Dashboard:** Interactive Chart.js visualizations for **Clicks Over Time** (line), **Platforms / OS** (doughnut), and **Locations / Country** (bar).
- **Full Link Management:** View all owned links in a scrollable sidebar, copy short URLs with one click, inspect long destination URLs in a contained horizontal scroll box, and permanently delete links with cache invalidation.
- **Defense-in-Depth Security:** Helmet HTTP headers with strict Content Security Policy (CSP), COOP configured for OAuth popups, per-user rate limiting, IDOR protection, and XSS-safe DOM rendering.

---

## Tech Stack

| Layer | Technology | Role |
| :--- | :--- | :--- |
| **Runtime & Server** | Node.js (ES Modules), Express.js | REST API, static hosting, redirect handler |
| **Primary Database** | Supabase PostgreSQL (`pg`) | Persistent storage for `links` and `clicks` via Transaction Pooler |
| **Cache Layer** | Upstash Redis (`@upstash/redis`) | Cache-aside key-value store for fast redirects |
| **Auth** | Google Identity Services, `google-auth-library` | OAuth sign-in and server-side ID token verification |
| **Security** | `helmet`, `express-rate-limit` | CSP/COOP security headers and per-user rate limiting |
| **Analytics & Parsing** | `ua-parser-js`, `geoip-lite`, Chart.js | OS/platform parsing, IP geolocation, and dashboard charts |
| **ID Generation** | `nanoid` | URL-safe 8-character short IDs |
| **Frontend** | Vanilla HTML, CSS, JS, Web Components | Zero-build UI with shared `<main-header>` / `<main-footer>` |
| **Deployment** | Vercel | Serverless hosting |

---

## Database Schema

```sql
CREATE TABLE links (
  short_id     TEXT PRIMARY KEY,
  original_url TEXT NOT NULL,
  owner_id     TEXT NOT NULL,
  created_at   TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX idx_links_owner_id ON links (owner_id);

CREATE TABLE clicks (
  id         BIGSERIAL PRIMARY KEY,
  short_id   TEXT NOT NULL REFERENCES links(short_id) ON DELETE CASCADE,
  platform   TEXT,
  country    TEXT,
  clicked_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX idx_clicks_short_id_clicked_at ON clicks (short_id, clicked_at);
```

- **`idx_links_owner_id`:** Accelerates `GET /api/links` lookups for the signed-in user.
- **`idx_clicks_short_id_clicked_at`:** Composite index tailored for per-link analytics filtering and time-series grouping.
- **`ON DELETE CASCADE`:** Guarantees referential integrity—deleting a link automatically removes all of its click history in the same transaction.

---

## Project Structure

```text
.
├── index.js                  # Express app: security middleware, API routes, redirect handler
├── src/
│   └── config/
│       └── db.js             # PostgreSQL connection pool (Supabase Transaction Pooler)
├── public/                   # Static frontend served by express.static
│   ├── index.html            # Landing page
│   ├── about.html            # Project overview page
│   ├── converter.html        # URL shortener form
│   ├── dashboard.html        # Analytics & link management UI
│   ├── dashboard.js          # Dashboard state, Chart.js rendering, Copy & Delete controls
│   ├── auth.js               # Google Sign-In client & notbitly:auth-change event bus
│   ├── global-layout.js      # <main-header> and <main-footer> Web Components
│   └── style.css             # Shared design system and responsive styles
├── package.json
└── Output/                   # Demo assets
```

---

## API Reference

Protected endpoints require an `Authorization: Bearer <google_id_token>` header verified by `requireGoogleUser`.

| Method | Endpoint | Auth | Rate Limit | Description |
| :--- | :--- | :---: | :---: | :--- |
| `POST` | `/api/conversion` | Required | 10 req/min per user | Validates URL, generates `short_id`, stores in Postgres + Redis |
| `GET` | `/api/links` | Required | — | Returns all links owned by the authenticated user |
| `GET` | `/api/links/:shortID/analytics` | Required (Owner) | — | Returns `overTime`, `platforms`, and `countries` click aggregations |
| `DELETE` | `/api/links/:shortID` | Required (Owner) | — | Deletes link + cascading clicks from Postgres and evicts Redis key |
| `GET` | `/:shortID` | Public | — | Cache-aside lookup, logs click analytics, returns `302` redirect |

### Example: `POST /api/conversion`

**Request**
```json
{
  "originalUrl": "[https://example.com/a/very/long/path?with=query](https://example.com/a/very/long/path?with=query)"
}
```

**Response (`200 OK`)**
```json
{
  "message": "Conversion Completed.",
  "shortLink": "[https://url-shortner-api-theta.vercel.app/V1StGXR8](https://url-shortner-api-theta.vercel.app/V1StGXR8)",
  "original": "[https://example.com/a/very/long/path?with=query](https://example.com/a/very/long/path?with=query)"
}
```

**Error Responses:** `400` (invalid URL or > 2048 chars), `401` (missing/invalid token), `429` (rate limit exceeded, JSON `{ "message": "..." }` + `RateLimit-*` headers).

---

## Engineering Decisions & Tradeoffs

This section documents the reasoning behind the key architectural, security, and UI choices in NotBitly.

### Backend & Data Layer
- **Cache-Aside with Resilient Invalidation:** Redirects are overwhelmingly read-heavy, so Redis sits in front of PostgreSQL. On `DELETE`, PostgreSQL is deleted *first* (verifying ownership atomically), and `redis.del(shortID)` runs afterward inside its own `try/catch`. That way, an unauthorized user can never evict someone else's cache entry, and a transient Redis error won't return a `500` after Postgres has already committed the deletion.
- **Unique Collision Retry (`23505`):** Although `nanoid(8)` collisions are statistically rare, the insert handler catches PostgreSQL unique-violation error code `23505` and retries rather than failing the request.
- **Parallel Analytics Queries (`Promise.all`):** The analytics endpoint runs the three `GROUP BY` queries (`overTime`, `platforms`, `countries`) concurrently instead of sequentially, cutting database round-trip latency roughly in third.
- **Non-Blocking Analytics on Redirects:** Logging to `clicks` is wrapped in a `try/catch` so a database hiccup never breaks the user's `302` redirect.
- **HTTP `302` (Found) over `301` (Moved Permanently):** Browsers aggressively cache `301` redirects locally, which would bypass the server on repeat visits and blind click analytics. `302` ensures every visit hits the server.
- **Catch-All Route Registered Last:** `GET /:shortID` matches any single-segment path, so all `/api/*`, static, and page routes are registered above it.

### Security Hardening
- **Atomic IDOR Protection (`404` over `403`):** `DELETE` uses a single query (`WHERE short_id = $1 AND owner_id = $2 RETURNING short_id`) rather than a separate `SELECT` + `DELETE`. Both non-existent links and links owned by another user return `404` so the API does not leak whether a given `short_id` exists.
- **Fail-Fast URL Validation:** `isValidHttpUrl` checks `typeof value === "string"` and `value.length <= 2048` *before* calling `new URL()`, avoiding wasted CPU on oversized payloads, and restricts protocols to `http:` / `https:` to block `javascript:` XSS links.
- **`helmet` Before `express.static`:** Middleware runs top-to-bottom; registering `helmet` before `express.static` ensures HTML pages receive CSP and COOP headers before static responses terminate the pipeline.
- **Strict CSP & COOP Tuning:**
  - `crossOriginOpenerPolicy: { policy: "same-origin-allow-popups" }` preserves cross-origin isolation without breaking Google Sign-In's popup communication.
  - `connectSrc` explicitly allowlists `https://unpkg.com` (in addition to `scriptSrc`) because Ionicons dynamically fetches `.svg` assets at runtime via `fetch()`.
- **Exact Proxy Trust (`app.set("trust proxy", 1)`):** Express trusts exactly one proxy hop (Vercel). Trusting more hops than actually exist would allow clients to spoof `X-Forwarded-For` headers and corrupt `geoip-lite` country analytics.
- **Auth-Keyed Rate Limiting:** `express-rate-limit` runs *after* `requireGoogleUser` and keys on `req.user.id` (10 links/min) instead of IP, preventing shared-NAT false positives while stopping authenticated abuse.

### Frontend Architecture
- **XSS-Safe DOM Construction:** All dynamic UI elements are built with `document.createElement` and `textContent` instead of `innerHTML`.
- **Async Race-Condition Guard:** Switching rapidly between links in the dashboard tracks `activeShortID` and discards stale analytics responses if the user has already selected another link.
- **Contained Scrolling for Extreme Inputs:** CSS Grid defaults to `min-width: auto`, which causes unbroken 2048-character URLs to blow out layouts. Using `minmax(0, 1fr)` with `min-width: 0`, an `overflow-x: auto` URL box, and a `max-height: 62vh` scrollable links sidebar keeps the dashboard locked to a single viewport.
- **Zero-Build Web Components:** `<main-header>` and `<main-footer>` live in `global-layout.js` via `customElements.define`, avoiding duplicated markup across HTML pages without introducing a frontend bundler.

---

## Getting Started

### Prerequisites
- Node.js 18+
- A Supabase PostgreSQL database (Transaction Pooler URI)
- An Upstash Redis database
- A Google Cloud OAuth 2.0 Client ID

### Local Setup

```bash
git clone [https://github.com/buntai-fries/URL_Shortner_API.git](https://github.com/buntai-fries/URL_Shortner_API.git)
cd URL_Shortner_API
npm install
```

Create a `.env` file in the project root:

```env
DATABASE_URL=postgresql://...
UPSTASH_REDIS_REST_URL=https://...
UPSTASH_REDIS_REST_TOKEN=...
GOOGLE_CLIENT_ID=...
BASE_URL=http://localhost:3000
```

Run the schema SQL from the [Database Schema](#database-schema) section in Supabase, then start the server:

```bash
node index.js
```

Open `http://localhost:3000`.

---

## Known Limitations & Roadmap

- **Per-Instance Rate Limiting on Serverless:** `express-rate-limit` currently uses its default in-memory store. On Vercel serverless, each warm instance tracks its own window, making the 10 links/min cap best-effort rather than strictly global. **Next step:** migrate to `@upstash/ratelimit` using the existing Redis instance.
- **Static GeoIP Snapshot:** `geoip-lite` uses a bundled MaxMind dataset rather than a live geolocation service, so accuracy drifts slightly over time until updated.
- **Synchronous Click Insert:** Click logging runs inline inside the redirect handler (guarded by `try/catch`). At higher traffic, offloading writes to a background queue or batching worker would further reduce tail latency.
- **Planned Features:** Custom aliases (with reserved-route validation), optional link expiration TTLs synced between PostgreSQL and Redis, and automated API integration tests (`node:test` + `supertest`).

---

## License

MIT. See [LICENSE](LICENSE).