# HookFlow Architecture

HookFlow is a fault-tolerant webhook delivery platform sitting between event producers and downstream HTTP receivers.

## System Flow

```mermaid
flowchart LR
  Sender["Sender App"] -->|"POST /api/events + Idempotency-Key"| API["Express API"]
  API -->|"Token Bucket Check"| RedisRate["Redis Rate Limiter"]
  API -->|"Transaction: Insert Event + Deliveries"| PG["PostgreSQL"]
  API -->|"RPUSH deliveryId"| RedisQ["Redis Ready Queue"]
  Worker["Worker Pool"] -->|"BLPOP"| RedisQ
  Worker -->|"Signed POST (HMAC-SHA256)"| Receiver["Receiver Endpoint"]
  Worker -->|"Record Attempt + Status"| PG
  Worker -->|"Failed < maxAttempts: ZADD runAtMs"| RedisDelay["Redis Delayed ZSET"]
  RedisDelay -->|"Retry Promoter moves due jobs"| RedisQ
  Dashboard["React Dashboard"] -->|"JWT Auth"| API
```

## Delivery Lifecycle State Machine

```mermaid
stateDiagram-v2
  [*] --> pending: Event ingested (fan-out per active endpoint)
  pending --> delivered: Receiver returns 2xx
  pending --> retrying: Non-2xx / timeout / network error
  retrying --> delivered: Retry returns 2xx
  retrying --> retrying: Failed & attempt_count < maxAttempts
  retrying --> dead: Failed & attempt_count >= maxAttempts
  dead --> pending: Manual replay (POST /api/deliveries/:id/replay)
```

## Key Design Decisions

1. **Database-enforced idempotency:** `events` has `UNIQUE (user_id, idempotency_key)` and ingestion uses `INSERT ... ON CONFLICT DO NOTHING` inside a transaction. Concurrent duplicate requests cannot fan out twice.
2. **Event vs. Delivery separation:** One event can target multiple active endpoints, and each endpoint gets an independent `deliveries` row with its own status, retry schedule, and `delivery_attempts` history.
3. **Exponential backoff with jitter:** `baseDelayMs * 2^(attempt-1)` with ±25% jitter (`calculateBackoffMs` in `backend/src/deliveryProcessor.ts`) prevents thundering-herd retries when a receiver comes back online.
4. **Atomic delayed retries & rate limiting via Redis Lua scripts:** Moving due retries (`ZRANGEBYSCORE` + `ZREM` + `RPUSH`) and consuming token-bucket capacity happen atomically inside Redis.
5. **Cryptographic webhook signing:** Every outbound POST carries `X-HookFlow-Signature: t=<unix_sec>,v1=<hmac_sha256>` computed over `<timestamp>.<body>` and verified with `crypto.timingSafeEqual`.

## Running the Proof Scripts

1. Start infrastructure and services:
   ```powershell
   docker compose up -d
   cd backend
   npm run migrate
   npm run dev
   # In a second terminal:
   npm run dev:worker
   ```
2. Run the chaos/recovery proof (simulates 503 outage -> automatic retries -> 200 recovery):
   ```powershell
   npm run chaos-demo
   ```
3. Run the load test (measures ingestion throughput, p50/p95/p99 latency, and verified HMAC deliveries):
   ```powershell
   npm run load-test
   ```
