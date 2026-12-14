# HookFlow

HookFlow is a webhook delivery service for app-to-app notifications. An application sends an event to HookFlow once, and HookFlow stores it, queues a delivery for every active endpoint belonging to that user, signs each outbound request, retries failures with backoff, and keeps a record of every attempt.

The project contains an Express + TypeScript API, a Redis-backed background worker, a PostgreSQL schema, and a React dashboard.

## How it works

```text
Sender app --POST /api/events--> Express API --> PostgreSQL (event + delivery rows)
                                      |
                                      +--> Redis ready list --> Worker --> signed POST --> Receiver
                                                                  |
                                              failed and retries left? --> Redis delayed set
```

1. The sender registers an account, logs in, and receives a JWT.
2. The sender posts an event with an idempotency key. The API applies a per-user rate limit, then in one database transaction stores the event and creates one delivery for each active endpoint.
3. Delivery ids are pushed to a Redis list. Worker processes pop them, build the webhook request, sign it, and POST it to the endpoint URL.
4. Every response, timeout, or network error is saved in `delivery_attempts`. A 2xx response marks the delivery `delivered`.
5. Any other result schedules a retry in a Redis sorted set using exponential backoff with jitter. When the attempt limit is reached the delivery is marked `dead` and can be replayed later.

More detail, including the delivery state machine, is in [docs/architecture.md](docs/architecture.md).

## Features

- **Accounts and authentication**: email/password registration and login, bcrypt password hashing, JWT bearer tokens, and per-user data isolation on every endpoint.
- **Webhook endpoint management**: create, list, view, update, and delete endpoints. Each endpoint gets a `whsec_...` signing secret that can be rotated, and can be paused or re-enabled without deleting it.
- **Idempotent event ingestion**: an idempotency key can be sent in the request body or the `Idempotency-Key` header. A duplicate key returns the original event and its existing deliveries without creating new ones, and the uniqueness rule is enforced by PostgreSQL.
- **Reliable delivery pipeline**: Redis ready list, a pool of concurrent workers, a retry promoter for delayed jobs, configurable per-attempt timeout, exponential backoff with jitter, and a dead-letter state.
- **HMAC-SHA256 signing**: every outbound request includes a timestamped signature header that receivers can verify in constant time.
- **Replay**: retry a single delivery immediately, or replay every dead delivery for the account (optionally filtered by endpoint). Replaying resets the attempt count so the delivery gets a fresh retry budget.
- **Per-user rate limiting**: a Redis token bucket protects event ingestion and returns standard rate-limit headers and `429` responses.
- **Analytics**: event totals, endpoint counts, delivery status breakdown, success rate, average response time, and P95 receiver latency.
- **Dashboard**: a React console for managing endpoints, sending test events, inspecting deliveries and attempts, replaying failures, and viewing analytics.
- **Local tooling**: Docker Compose for Postgres and Redis (plus an optional full-stack profile), a load-test script, a chaos/recovery script, and a GitHub Actions workflow.

## Tech stack

| Layer | Tools |
|---|---|
| Backend | Node.js 22, TypeScript 5, Express 5, Zod, pg, ioredis, bcryptjs, jsonwebtoken |
| Worker | Node.js, Redis lists and sorted sets, Lua scripts, `fetch` with `AbortController` |
| Database | PostgreSQL 16 (schema requires 13+ for `gen_random_uuid()`) |
| Frontend | React 19, TypeScript, Vite 6, lucide-react |
| Tests | Jest, ts-jest, Supertest |
| Infrastructure | Docker, Docker Compose, nginx, GitHub Actions |

## Project structure

```text
hookflow/
├── backend/
│   ├── migrations/
│   │   └── 001_init.sql          users, endpoints, events, deliveries, delivery_attempts
│   ├── src/
│   │   ├── routes/               auth, endpoints, events, deliveries, analytics
│   │   ├── middleware/           requireAuth and centralized error handling
│   │   ├── app.ts                builds the Express app (no port opened)
│   │   ├── server.ts             API entry point with graceful shutdown
│   │   ├── worker.ts             delivery worker entry point with graceful shutdown
│   │   ├── workerRuntime.ts      worker loops and retry promoter with drain-on-stop
│   │   ├── deliveryProcessor.ts  one delivery attempt, backoff, retry/dead logic
│   │   ├── queue.ts              Redis ready list and delayed retry sorted set
│   │   ├── rateLimiter.ts        token bucket Lua script and middleware
│   │   ├── crypto.ts             password, JWT, endpoint secret, HMAC helpers
│   │   ├── db.ts                 connection pool and transaction helper
│   │   ├── migrate.ts            migration runner
│   │   └── config.ts             environment configuration
│   ├── tests/                    Jest and Supertest suites
│   ├── Dockerfile
│   └── .env.example
├── frontend/
│   ├── src/
│   │   ├── components/           AuthForm, EndpointsView, DeliveriesView, AnalyticsView
│   │   ├── api.ts                typed API client
│   │   ├── types.ts
│   │   ├── App.tsx
│   │   ├── main.tsx
│   │   └── index.css
│   ├── Dockerfile
│   ├── nginx.conf
│   └── vite.config.ts
├── scripts/
│   ├── load-test.ts
│   └── chaos-demo.ts
├── docs/
│   ├── architecture.md
│   ├── roadmap.md
│   └── lessons/
├── .github/workflows/ci.yml
├── docker-compose.yml
└── README.md
```

## Getting started

### Requirements

- Node.js 22 or newer and npm
- Docker with Compose (used here for PostgreSQL and Redis), or your own PostgreSQL 13+ and Redis servers

### Option 1: run everything with Docker

```bash
git clone https://github.com/sabareeshwaran1302/HookFlow.git
cd HookFlow
docker compose --profile full up -d --build
```

| Service | Address |
|---|---|
| Dashboard | http://localhost:5173 |
| API | http://localhost:3000 |
| PostgreSQL | localhost:5433 (`hookflow` / `hookflow`, database `hookflow`) |
| Redis | localhost:6379 |

The API container runs `node dist/migrate.js` before starting the server, so the tables are created on first boot. The worker uses the same backend image, and the frontend is served by nginx, which proxies `/api` and `/health` to the API container.

Useful commands:

```bash
docker compose --profile full logs -f
docker compose --profile full down          # stop
docker compose --profile full down -v       # stop and remove the Postgres volume
```

### Option 2: run the services locally

**1. Start PostgreSQL and Redis**

```bash
docker compose up -d
```

This starts only the two databases: PostgreSQL on host port `5433` and Redis on `6379`.

**2. Start the API**

```bash
cd backend
cp .env.example .env      # Windows: copy .env.example .env
npm install
npm run migrate
npm run dev               # http://localhost:3000
```

**3. Start the worker** (second terminal)

```bash
cd backend
npm run dev:worker
```

**4. Start the dashboard** (third terminal)

```bash
cd frontend
npm install
npm run dev               # http://localhost:5173
```

Vite proxies `/api` and `/health` to `http://localhost:3000`, so the frontend needs no environment file during development.

If you already run PostgreSQL on port `5432`, either keep using it by changing `DATABASE_URL` in `backend/.env`, or use the Compose instance on `5433`. The default values in `.env.example` point to the Compose setup.

## Configuration

All backend settings are read in `backend/src/config.ts`. They can be set in `backend/.env` or in the environment.

| Variable | Default | Purpose |
|---|---|---|
| `PORT` | `3000` | API port |
| `DATABASE_URL` | `postgres://hookflow:hookflow@localhost:5433/hookflow` | PostgreSQL connection string |
| `REDIS_URL` | `redis://localhost:6379` | Redis connection string |
| `JWT_SECRET` | `hookflow-dev-secret-change-in-prod` | Signing secret for auth tokens; change it outside local development |
| `JWT_EXPIRES_IN` | `7d` | Auth token lifetime |
| `CORS_ORIGIN` | `http://localhost:5173` | Allowed browser origin |
| `MAX_DELIVERY_ATTEMPTS` | `5` | Attempts before a delivery becomes dead |
| `DELIVERY_TIMEOUT_MS` | `5000` | Timeout for each webhook request |
| `RETRY_BASE_DELAY_MS` | `1000` | Base delay for exponential backoff |
| `WORKER_CONCURRENCY` | `5` | Number of delivery workers started by the worker process |
| `RATE_LIMIT_CAPACITY` | `60` | Token bucket size per user |
| `RATE_LIMIT_REFILL_PER_SEC` | `10` | Tokens added per second per user |

## API reference

All `/api` routes except registration and login require an `Authorization: Bearer <token>` header. Request and response bodies are JSON.

Error responses have the shape `{ "error": "message" }`. Validation errors return `400` with `{ "error": "Validation failed", "details": [{ "path": "...", "message": "..." }] }`.

### Health

| Method | Path | Response |
|---|---|---|
| `GET` | `/health` | `{ "status": "ok", "service": "hookflow-backend", "uptimeSeconds": 12 }` |
| `GET` | `/version` | `{ "version": "0.1.0" }` |
| `GET` | `/health/db` | `200 { "database": "ok" }` or `503 { "database": "unreachable" }` |

### Auth

| Method | Path | Body | Notes |
|---|---|---|---|
| `POST` | `/api/auth/register` | `{ "email", "password" }` | Returns `201 { token, user }`. Password must be 8–128 characters. Duplicate email returns `409`. |
| `POST` | `/api/auth/login` | `{ "email", "password" }` | Returns `200 { token, user }` or `401`. |
| `GET` | `/api/auth/me` | — | Returns `{ user }` for the token owner. |

### Endpoints

| Method | Path | Body | Notes |
|---|---|---|---|
| `POST` | `/api/endpoints` | `{ "url", "description"? }` | URL must be `http` or `https`. Returns `201 { endpoint }` including the new `secret`. |
| `GET` | `/api/endpoints` | — | Returns `{ endpoints }`, newest first. |
| `GET` | `/api/endpoints/:id` | — | Returns `{ endpoint }` or `404`. |
| `PATCH` | `/api/endpoints/:id` | `{ "url"?, "description"?, "isActive"?, "rotateSecret"? }` | Updates the endpoint. `isActive: false` pauses deliveries; `rotateSecret: true` issues a new signing secret. |
| `DELETE` | `/api/endpoints/:id` | — | Returns `204`. Deliveries for the endpoint are removed by cascade. |

### Events

| Method | Path | Body / query | Notes |
|---|---|---|---|
| `POST` | `/api/events` | `{ "type", "payload", "idempotencyKey"? }` | The key may also be sent as the `Idempotency-Key` header. Returns `201 { event, deliveries, duplicate: false }`, or `200 { event, deliveries, duplicate: true }` with the existing deliveries for a repeated key. Rate limited (see below). |
| `GET` | `/api/events` | `?limit=25&offset=0` | Returns `{ events, limit, offset }`. `limit` is 1–100. |
| `GET` | `/api/events/:id` | — | Returns `{ event, deliveries }` or `404`. |

### Deliveries

| Method | Path | Body / query | Notes |
|---|---|---|---|
| `GET` | `/api/deliveries` | `?status=&endpointId=&eventId=&limit=25&offset=0` | `status` is one of `pending`, `delivered`, `retrying`, `dead`. Returns `{ deliveries, limit, offset }`. |
| `GET` | `/api/deliveries/:id` | — | Returns `{ delivery, attempts }` with the full attempt history. |
| `POST` | `/api/deliveries/:id/replay` | — | Sets the delivery back to `pending`, resets `attempt_count` to 0, and queues it immediately. Returns `{ delivery }`. |
| `POST` | `/api/deliveries/replay-dead` | `{ "endpointId"? }` | Re-queues every dead delivery for the user with a fresh retry budget, optionally limited to one endpoint. Returns `{ replayedCount, deliveryIds }`. |

### Analytics

`GET /api/analytics` returns:

```json
{
  "totalEvents": 12,
  "endpoints": { "total": 2, "active": 1 },
  "deliveries": { "total": 20, "delivered": 17, "pending": 0, "retrying": 1, "dead": 2 },
  "successRate": 89.5,
  "avgResponseMs": 142,
  "p95ResponseMs": 310
}
```

`successRate` is `delivered / (delivered + dead)` as a percentage with one decimal, and `100` when no delivery has finished yet. Latency values are `null` until a response has been recorded.

### Example flow

```bash
# Register and copy the token from the response
curl -X POST http://localhost:3000/api/auth/register \
  -H "Content-Type: application/json" \
  -d '{"email":"you@example.com","password":"password123"}'

# Create an endpoint
curl -X POST http://localhost:3000/api/endpoints \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"url":"https://example.com/webhooks","description":"Orders"}'

# Send an event
curl -X POST http://localhost:3000/api/events \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: order-1001" \
  -d '{"type":"order.paid","payload":{"orderId":"1001","amount":499}}'
```

The first event returns `201` with one entry in `deliveries` per active endpoint. Sending the same request again returns `200` with `duplicate: true` and does not create new deliveries.

## Webhook requests and signatures

When the worker attempts a delivery, the receiver gets a request like this:

```http
POST /webhooks HTTP/1.1
Content-Type: application/json
X-HookFlow-Event: order.paid
X-HookFlow-Delivery-Id: 5b0d2a86-2a54-4e2f-b8c1-5a9f1d0e6f21
X-HookFlow-Timestamp: 1765000000
X-HookFlow-Signature: t=1765000000,v1=8f14e45fceea167a5a36dedd4bea2543...

{"id":"b1e4c1a2-9d6f-4a0e-9a51-4b3f7c2d8e11","type":"order.paid","data":{"orderId":"1001","amount":499}}
```

The signature is the hex HMAC-SHA256 of `<timestamp>.<raw body>` using the endpoint's `secret` as the key. To verify a request on the receiver side:

```ts
import { verifyWebhookSignature } from "../backend/src/crypto";

const ok = verifyWebhookSignature(
  endpointSecret,
  req.header("X-HookFlow-Signature") ?? "",
  rawBody, // exact request body text, not a re-serialized object
);
```

`verifyWebhookSignature` rejects missing or malformed headers, timestamps more than 300 seconds away from the current time (adjustable with the `toleranceSec` argument), and mismatched digests. Digests are compared with `crypto.timingSafeEqual`.

A `2xx` response marks the delivery as delivered. Any non-2xx status, timeout (default 5 seconds), or network error is recorded as a failed attempt.

## Delivery states and retries

| Status | Meaning |
|---|---|
| `pending` | Created and waiting for a worker, or re-queued for replay |
| `delivered` | The receiver returned a 2xx response |
| `retrying` | A failed attempt is waiting for its next scheduled try |
| `dead` | All attempts failed; the delivery is kept for inspection or manual replay |

- **Backoff**: after failed attempt `n`, the next attempt is scheduled after `RETRY_BASE_DELAY_MS * 2^(n-1)`, multiplied by a random factor between `0.75` and `1.25`, with a minimum of 100 ms. With the defaults, the four retry delays are roughly 1 s, 2 s, 4 s, and 8 s.
- **Attempt limit**: after `MAX_DELIVERY_ATTEMPTS` failed attempts (5 by default) the delivery moves to `dead`. The attempt count and full attempt history are kept.
- **Retry promoter**: the worker process moves due entries from the delayed sorted set into the ready list every 500 ms using a single Lua script, so a retry is never processed twice.
- **Replay**: replaying sets `status` to `pending` and queues the delivery immediately. Replaying does not reset `attempt_count`; the next failure is compared against the same attempt limit.
- **Idempotency**: `events` has a unique constraint on `(user_id, idempotency_key)`. Ingestion uses `INSERT ... ON CONFLICT DO NOTHING` inside the same transaction that creates deliveries, so concurrent duplicate requests cannot fan out twice.
- **Rate limiting**: `POST /api/events` consumes one token from a per-user bucket stored in Redis. The defaults allow a burst of 60 and refill at 10 tokens per second. Responses include `X-RateLimit-Limit` and `X-RateLimit-Remaining`; when the bucket is empty the API returns `429` with a `Retry-After` header and `{ "error": "...", "retryAfterSec": n }`. If Redis is unavailable the limiter logs the error and lets the request through.

## Testing

```bash
cd backend
npm run typecheck
npm test
npm run build

cd ../frontend
npm run typecheck
npm run build
```

Backend test suites:

- `tests/health.test.ts` — `/health`, `/version`, and unknown routes.
- `tests/crypto.test.ts` — password hashing, JWT signing and verification, endpoint secrets, HMAC signing and verification.
- `tests/deliveryProcessor.test.ts` — backoff calculation, successful delivery on 2xx, retry scheduling before the limit, and dead-lettering at the limit.
- `tests/api.test.ts` — full API flow using in-memory database, queue, and limiter adapters: registration, login, endpoint CRUD and secret rotation, idempotent event ingestion, replay, dead-letter replay, analytics, and rate-limit responses.
- `tests/migrate.test.ts` — schema creation, idempotent reruns, duplicate idempotency keys, and the `/health/db` failure path. Tests that need a real database are skipped unless `TEST_DATABASE_URL` is set. Point it at an empty test database because the suite drops and recreates the `public` schema:

```bash
TEST_DATABASE_URL=postgres://hookflow:hookflow@localhost:5433/hookflow_test npm test
```

The CI workflow in `.github/workflows/ci.yml` runs on pushes and pull requests to `main`. The backend job starts PostgreSQL 16 and Redis 7 service containers and runs `npm ci`, `npm run typecheck`, `npm run build`, and `npm test` with `TEST_DATABASE_URL` and `REDIS_URL` configured. The frontend job runs `npm ci`, `npm run typecheck`, and `npm run build`.

## Proof scripts

Both scripts expect the API and worker to be running against PostgreSQL and Redis.

```bash
cd backend

# Simulates a receiver that returns 503 twice, then 200, and follows the retries
npm run chaos-demo

# Sends a burst of events to a receiver that verifies HMAC signatures
npm run load-test
TOTAL_EVENTS=200 CONCURRENCY=20 npm run load-test
```

- `scripts/chaos-demo.ts` registers a user, starts a local receiver that fails its first two requests with `503`, ingests one event, and polls the delivery until it is delivered. It prints each attempt, the final status, and the attempt table. Because of the default backoff, it takes roughly 4–8 seconds.
- `scripts/load-test.ts` registers a user, starts a receiver that checks every signature, and posts `TOTAL_EVENTS` events (default 100) with `CONCURRENCY` parallel clients (default 10). It reports accepted requests, `429` responses, ingestion throughput, p50/p95/p99 ingestion latency, delivered count, and the number of valid signatures. With the default rate limit, some requests may be rate limited when concurrency or volume is high. `API_URL` defaults to `http://localhost:3000`.

## Dashboard

The React dashboard is served at http://localhost:5173 in development (or through the frontend container in the full-stack Compose profile). After signing in, the JWT is stored in `localStorage` under `hookflow_token`.

- **Analytics** shows total events, active endpoints, delivery success rate, dead-letter count, average and P95 receiver latency, and a delivery status breakdown.
- **Endpoints & Test** creates endpoints, displays and copies signing secrets, pauses or resumes endpoints, rotates secrets, deletes endpoints, and sends test events with a custom type, JSON payload, and idempotency key.
- **Deliveries & Dead-Letter** filters deliveries by status, opens a delivery to see its attempt history (status code, latency, error, time), replays a single delivery, and replays all dead deliveries.

## License

MIT — see [LICENSE](LICENSE).
