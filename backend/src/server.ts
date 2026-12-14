import { createApp } from "./app";
import { config } from "./config";
import { closeDb, defaultDb } from "./db";
import { createRedisClient, RedisDeliveryQueue } from "./queue";
import { RedisTokenBucketLimiter } from "./rateLimiter";

const queueRedis = createRedisClient();
const limiterRedis = createRedisClient();
const queue = new RedisDeliveryQueue(queueRedis);
const rateLimiter = new RedisTokenBucketLimiter(limiterRedis);

const app = createApp({ db: defaultDb, queue, rateLimiter });

const server = app.listen(config.port, () => {
  console.log(`HookFlow API listening on http://localhost:${config.port}`);
});

async function shutdown(): Promise<void> {
  console.log("HookFlow API shutting down...");
  server.close(async () => {
    await Promise.all([
      queue.close(),
      limiterRedis.status !== "end" ? limiterRedis.quit().catch(() => limiterRedis.disconnect()) : Promise.resolve(),
      closeDb(),
    ]);
    process.exit(0);
  });
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
