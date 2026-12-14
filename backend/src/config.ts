import "dotenv/config";

// One place that reads environment variables, so the rest of the code never touches process.env.
export const config = {
  port: Number(process.env.PORT ?? 3000),
  databaseUrl: process.env.DATABASE_URL ?? "postgres://hookflow:hookflow@localhost:5433/hookflow",
  redisUrl: process.env.REDIS_URL ?? "redis://localhost:6379",
  jwtSecret: process.env.JWT_SECRET ?? "hookflow-dev-secret-change-in-prod",
  jwtExpiresIn: process.env.JWT_EXPIRES_IN ?? "7d",
  corsOrigin: process.env.CORS_ORIGIN ?? "http://localhost:5173",
  maxDeliveryAttempts: Number(process.env.MAX_DELIVERY_ATTEMPTS ?? 5),
  deliveryTimeoutMs: Number(process.env.DELIVERY_TIMEOUT_MS ?? 5000),
  retryBaseDelayMs: Number(process.env.RETRY_BASE_DELAY_MS ?? 1000),
  workerConcurrency: Number(process.env.WORKER_CONCURRENCY ?? 5),
  rateLimitCapacity: Number(process.env.RATE_LIMIT_CAPACITY ?? 60),
  rateLimitRefillPerSec: Number(process.env.RATE_LIMIT_REFILL_PER_SEC ?? 10),
};
