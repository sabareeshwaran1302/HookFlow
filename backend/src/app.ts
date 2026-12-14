import cors from "cors";
import express from "express";
import { config } from "./config";
import { DbAdapter, defaultDb } from "./db";
import { errorHandler } from "./middleware/errorHandler";
import { createRedisClient, DeliveryQueue, RedisDeliveryQueue } from "./queue";
import { createRateLimitMiddleware, RateLimiter, RedisTokenBucketLimiter } from "./rateLimiter";
import { createAnalyticsRouter } from "./routes/analytics";
import { createAuthRouter } from "./routes/auth";
import { createDeliveriesRouter } from "./routes/deliveries";
import { createEndpointsRouter } from "./routes/endpoints";
import { createEventsRouter } from "./routes/events";

export interface AppDependencies {
  db?: DbAdapter;
  queue?: DeliveryQueue;
  rateLimiter?: RateLimiter | null;
}

// Build the app in a function (no listen() here) so tests can use it without opening a real port.
export function createApp(deps: AppDependencies = {}) {
  const db = deps.db ?? defaultDb;
  const queue = deps.queue ?? new RedisDeliveryQueue();
  const rateLimiter =
    deps.rateLimiter === undefined ? new RedisTokenBucketLimiter(createRedisClient()) : deps.rateLimiter;

  const app = express();
  app.use(cors({ origin: config.corsOrigin }));
  app.use(express.json());

  app.get("/health", (_req, res) => {
    res.json({ status: "ok", service: "hookflow-backend", uptimeSeconds: Math.round(process.uptime()) });
  });

  app.get("/version", (_req, res) => {
    res.json({ version: "0.1.0" });
  });

  // Checks that the database is reachable. 503 means "service unavailable".
  app.get("/health/db", async (_req, res) => {
    try {
      await db.query("SELECT 1");
      res.json({ database: "ok" });
    } catch (err) {
      console.error("Database health check failed:", (err as Error).message);
      res.status(503).json({ database: "unreachable" });
    }
  });

  const rateLimitMiddleware = rateLimiter ? createRateLimitMiddleware(rateLimiter) : undefined;

  app.use("/api/auth", createAuthRouter(db));
  app.use("/api/endpoints", createEndpointsRouter(db));
  app.use("/api/events", createEventsRouter(db, queue, rateLimitMiddleware));
  app.use("/api/deliveries", createDeliveriesRouter(db, queue));
  app.use("/api/analytics", createAnalyticsRouter(db));

  app.use(errorHandler);

  return app;
}
