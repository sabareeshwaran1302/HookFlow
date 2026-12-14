import Redis from "ioredis";
import { config } from "./config";

export const QUEUE_KEY = "hookflow:deliveries:ready";
export const RETRY_ZSET_KEY = "hookflow:deliveries:delayed";

export interface DeliveryQueue {
  enqueueDelivery(deliveryId: string): Promise<void>;
  enqueueMany(deliveryIds: string[]): Promise<void>;
  scheduleRetry(deliveryId: string, runAtMs: number): Promise<void>;
  popDueRetries(nowMs?: number, limit?: number): Promise<string[]>;
  popDelivery(timeoutSec?: number): Promise<string | null>;
  depth(): Promise<{ ready: number; delayed: number }>;
  close(): Promise<void>;
}

export function createRedisClient(url: string = config.redisUrl): Redis {
  return new Redis(url, {
    maxRetriesPerRequest: 3,
    enableReadyCheck: true,
    lazyConnect: true,
  });
}

// Atomically move due delayed retries from the sorted set into the ready list.
const MOVE_DUE_RETRIES_LUA = `
local due = redis.call('ZRANGEBYSCORE', KEYS[1], '-inf', ARGV[1], 'LIMIT', 0, tonumber(ARGV[2]))
if #due > 0 then
  redis.call('ZREM', KEYS[1], unpack(due))
  redis.call('RPUSH', KEYS[2], unpack(due))
end
return due
`;

export class RedisDeliveryQueue implements DeliveryQueue {
  private readonly redis: Redis;

  constructor(redis: Redis = createRedisClient()) {
    this.redis = redis;
  }

  private async ensureConnected(): Promise<void> {
    if (this.redis.status === "wait") {
      await this.redis.connect();
    }
  }

  async enqueueDelivery(deliveryId: string): Promise<void> {
    await this.ensureConnected();
    await this.redis.rpush(QUEUE_KEY, deliveryId);
  }

  async enqueueMany(deliveryIds: string[]): Promise<void> {
    if (deliveryIds.length === 0) return;
    await this.ensureConnected();
    await this.redis.rpush(QUEUE_KEY, ...deliveryIds);
  }

  async scheduleRetry(deliveryId: string, runAtMs: number): Promise<void> {
    await this.ensureConnected();
    await this.redis.zadd(RETRY_ZSET_KEY, runAtMs, deliveryId);
  }

  async popDueRetries(nowMs: number = Date.now(), limit: number = 50): Promise<string[]> {
    await this.ensureConnected();
    const moved = await this.redis.eval(
      MOVE_DUE_RETRIES_LUA,
      2,
      RETRY_ZSET_KEY,
      QUEUE_KEY,
      String(nowMs),
      String(limit),
    );
    return Array.isArray(moved) ? moved.map(String) : [];
  }

  async popDelivery(timeoutSec: number = 2): Promise<string | null> {
    await this.ensureConnected();
    if (timeoutSec <= 0) {
      return this.redis.lpop(QUEUE_KEY);
    }
    const res = await this.redis.blpop(QUEUE_KEY, timeoutSec);
    return res ? res[1] : null;
  }

  async depth(): Promise<{ ready: number; delayed: number }> {
    await this.ensureConnected();
    const [ready, delayed] = await Promise.all([
      this.redis.llen(QUEUE_KEY),
      this.redis.zcard(RETRY_ZSET_KEY),
    ]);
    return { ready, delayed };
  }

  async close(): Promise<void> {
    if (this.redis.status !== "end") {
      await this.redis.quit().catch(() => this.redis.disconnect());
    }
  }
}
