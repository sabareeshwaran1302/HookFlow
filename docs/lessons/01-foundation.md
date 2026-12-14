# Lesson 01: Foundation

Goal: a running API with one endpoint, a passing test and local Postgres and Redis.

## 1. Why this layout

```
hookflow/
├── backend/
│   ├── src/
│   │   ├── config.ts    reads environment variables in one place
│   │   ├── app.ts       builds the Express app (no port opened)
│   │   └── server.ts    opens the port; the only file that starts the server
│   └── tests/
├── docker-compose.yml   Postgres + Redis for local development
└── docs/
```

The key idea is splitting `app.ts` from `server.ts`. A test can import `createApp()` and send fake requests to it without binding to a real port. That makes tests fast and avoids port conflicts. You will use this pattern in every later lesson.

## 2. TypeScript in one paragraph (from a C++ view)

TypeScript is JavaScript plus a compile-time type checker. `tsc` checks types and then emits plain JavaScript into `dist/`. `strict: true` turns on the checks you actually want, such as no implicit `any` and null-safety. During development, `tsx` runs `.ts` files directly so you skip the build step.

## 3. Request flow

A request to `GET /health` goes: HTTP server → `express.json()` middleware (parses bodies) → route handler → `res.json(...)`. A middleware is just a function `(req, res, next)`; you will write your own for auth and rate limiting later.

## 4. Run it

```bash
cd backend
cp .env.example .env
npm install
npm run dev          # API on http://localhost:3000
curl localhost:3000/health
npm test             # Jest + Supertest
docker compose up -d # from the repo root: Postgres and Redis
```

## 5. Exercises (do these before Lesson 02)

1. Add a `GET /version` route that returns `{ "version": "0.1.0" }` and write a test for it.
2. Change the port with `PORT=4000 npm run dev` and confirm `config.ts` picks it up.
3. Break a type on purpose (assign a string to a number) and read the `tsc` error.

## 6. Interview questions this lesson prepares you for

- Why separate the app from the server startup?
- What does `strict` mode protect you from?
- Why keep configuration in environment variables?
