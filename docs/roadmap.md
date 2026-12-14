# HookFlow Roadmap

HookFlow receives events from applications and reliably delivers them to registered webhook URLs, with retries, signing and delivery tracking.

Stack: TypeScript, Node.js, Express, PostgreSQL, Redis, React, Docker, GitHub Actions.

| Lesson | Topic | Outcome | Status |
|---|---|---|---|
| 01 | Foundation | Project layout, TypeScript, Express, Jest/Supertest | Done |
| 02 | Database design | `001_init.sql` with five tables | Done |
| 03 | Connect to Postgres | Connection pool, migrations, `/health/db` | Done |
| 04 | Auth | Password hashing, JWT, `requireAuth` middleware | Done |
| 05 | Endpoints API | CRUD for webhook endpoints with secret rotation | Done |
| 06 | Event ingestion | Idempotency keys, transactional fan-out | Done |
| 07 | Queue and worker | Redis ready queue + concurrent worker pool | Done |
| 08 | Retries | Exponential backoff with jitter, dead-letter list | Done |
| 09 | Signing | HMAC-SHA256 signing & `timingSafeEqual` verification | Done |
| 10 | Replay and history | Pagination, attempt inspection, single & bulk replay | Done |
| 11 | Rate limiting | Atomic token bucket in Redis Lua | Done |
| 12 | Dashboard | React + TypeScript console for endpoints & deliveries | Done |
| 13 | Analytics | Aggregation queries (`avg`/`p95` latency, success rate) & chart | Done |
| 14 | Production | Dockerfiles, Compose full profile, GitHub Actions CI | Done |
| 15 | Proof | Load test, chaos/recovery demo, architecture doc | Done |
