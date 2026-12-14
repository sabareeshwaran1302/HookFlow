import { NextFunction, Request, Response } from "express";
import Redis from "ioredis";
import { config } from "./config";

export interface RateLimitDecision {
  allowed: boolean;
  remaining: number;
  limit: number;
  retryAfterSec: number;
}

export interface RateLimiter {
  consume(key: string): Promise<RateLimitDecision>;
}

// Atomic token bucket stored as a Redis hash { tokens, ts }.
const TOKEN_BUCKET_LUA = `
local key = KEYS[1]
local capacity = tonumber(ARGV[1])
local refill_per_sec = tonumber(ARGV[2])
local now_ms = tonumber(ARGV[3])
local requested = tonumber(ARGV[4])

local data = redis.call('HMGET', key, 'tokens', 'ts')
local tokens = tonumber(data[1])
local last_ts = tonumber(data[2])

if tokens == nil or last_ts == nil then
  tokens = capacity
  last_ts = now_ms
else
  local elapsed_sec = math.max(0, (now_ms - last_ts) / 1000.0)
  tokens = math.min(capacity, tokens + (elapsed_sec * refill_per_sec))
  last_ts = now_ms
end

local allowed = 0
local retry_after = 0
if tokens >= requested then
  tokens = tokens - requested
  allowed = 1
else
  local deficit = requested - tokens
  if refill_per_sec > 0 then
    retry_after = math.ceil(deficit / refill_per_sec)
  else
    retry_after = 60
  end
end

redis.call('HMSET', key, 'tokens', tokens, 'ts', last_ts)
local ttl = math.max(60, math.ceil(capacity / math.max(refill_per_sec, 0.1)) * 2)
redis.call('EXPIRE', key, ttl)

return { allowed, math.floor(tokens), retry_after }
`;

export class RedisTokenBucketLimiter implements RateLimiter {
  constructor(
    private readonly redis: Redis,
    private readonly capacity: number = config.rateLimitCapacity,
    private readonly refillPerSec: number = config.rateLimitRefillPerSec,
  ) {}

  async consume(key: string): Promise<RateLimitDecision> {
    if (this.redis.status === "wait") {
      await this.redis.connect();
    }
    const result = (await this.redis.eval(
      TOKEN_BUCKET_LUA,
      1,
      `hookflow:ratelimit:${key}`,
      String(this.capacity),
      String(this.refillPerSec),
      String(Date.now()),
      "1",
    )) as [number, number, number];

    return {
      allowed: Number(result[0]) === 1,
      remaining: Number(result[1]),
      limit: this.capacity,
      retryAfterSec: Number(result[2]),
    };
  }
}

export function createRateLimitMiddleware(limiter: RateLimiter) {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const key = req.userId ?? req.ip ?? "anonymous";
    try {
      const decision = await limiter.consume(key);
      res.setHeader("X-RateLimit-Limit", String(decision.limit));
      res.setHeader("X-RateLimit-Remaining", String(decision.remaining));

      if (!decision.allowed) {
        res.setHeader("Retry-After", String(decision.retryAfterSec));
        res.status(429).json({
          error: "Rate limit exceeded. Please retry later.",
          retryAfterSec: decision.retryAfterSec,
        });
        return;
      }
      next();
    } catch (err) {
      // Fail open if Redis is temporarily unavailable so event ingestion isn't blocked by rate-limit infra.
      console.error("Rate limiter error (failing open):", (err as Error).message);
      next();
    }
  };
}
