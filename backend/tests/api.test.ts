import crypto from "node:crypto";
import { QueryResult, QueryResultRow } from "pg";
import request from "supertest";
import { createApp } from "../src/app";
import { DbAdapter } from "../src/db";
import { DeliveryQueue } from "../src/queue";
import { RateLimiter } from "../src/rateLimiter";

interface UserRecord {
  id: string;
  email: string;
  password_hash: string;
  created_at: string;
}

interface EndpointRecord {
  id: string;
  user_id: string;
  url: string;
  description: string | null;
  secret: string;
  is_active: boolean;
  created_at: string;
}

interface EventRecord {
  id: string;
  user_id: string;
  type: string;
  payload: Record<string, unknown>;
  idempotency_key: string;
  created_at: string;
}

interface DeliveryRecord {
  id: string;
  event_id: string;
  endpoint_id: string;
  status: "pending" | "delivered" | "retrying" | "dead";
  attempt_count: number;
  next_attempt_at: string | null;
  created_at: string;
}

interface AttemptRecord {
  id: string;
  delivery_id: string;
  attempt_number: number;
  response_status: number | null;
  response_ms: number | null;
  error: string | null;
  created_at: string;
}

function makeResult<T extends QueryResultRow>(rows: T[]): QueryResult<T> {
  return { rows, rowCount: rows.length, command: "SELECT", oid: 0, fields: [] };
}

function createInMemoryDb() {
  const users: UserRecord[] = [];
  const endpoints: EndpointRecord[] = [];
  const events: EventRecord[] = [];
  const deliveries: DeliveryRecord[] = [];
  const attempts: AttemptRecord[] = [];

  const db: DbAdapter = {
    async query<T extends QueryResultRow>(sql: string, params: unknown[] = []): Promise<QueryResult<T>> {
      const normalized = sql.replace(/\s+/g, " ").trim();

      if (normalized.startsWith("INSERT INTO users")) {
        const [email, password_hash] = params as [string, string];
        if (users.some((u) => u.email === email)) {
          const err = new Error("duplicate key") as Error & { code: string };
          err.code = "23505";
          throw err;
        }
        const user: UserRecord = {
          id: crypto.randomUUID(),
          email,
          password_hash,
          created_at: new Date().toISOString(),
        };
        users.push(user);
        return makeResult([{ id: user.id, email: user.email, created_at: user.created_at } as unknown as T]);
      }

      if (normalized.startsWith("SELECT id, email, password_hash, created_at FROM users WHERE email = $1")) {
        const u = users.find((x) => x.email === params[0]);
        return makeResult(u ? [u as unknown as T] : []);
      }

      if (normalized.startsWith("SELECT id, email, created_at FROM users WHERE id = $1")) {
        const u = users.find((x) => x.id === params[0]);
        return makeResult(
          u ? [{ id: u.id, email: u.email, created_at: u.created_at } as unknown as T] : [],
        );
      }

      if (normalized.startsWith("INSERT INTO endpoints")) {
        const [user_id, url, description, secret] = params as [string, string, string | null, string];
        const ep: EndpointRecord = {
          id: crypto.randomUUID(),
          user_id,
          url,
          description,
          secret,
          is_active: true,
          created_at: new Date().toISOString(),
        };
        endpoints.push(ep);
        return makeResult([ep as unknown as T]);
      }

      if (normalized.startsWith("SELECT id, user_id, url, description, secret, is_active, created_at FROM endpoints WHERE user_id = $1")) {
        return makeResult(endpoints.filter((e) => e.user_id === params[0]) as unknown as T[]);
      }

      if (normalized.startsWith("SELECT id, user_id, url, description, secret, is_active, created_at FROM endpoints WHERE id = $1 AND user_id = $2")) {
        const ep = endpoints.find((e) => e.id === params[0] && e.user_id === params[1]);
        return makeResult(ep ? [ep as unknown as T] : []);
      }

      if (normalized.startsWith("UPDATE endpoints SET")) {
        const [url, description, is_active, secret, id, user_id] = params as [
          string,
          string | null,
          boolean,
          string,
          string,
          string,
        ];
        const ep = endpoints.find((e) => e.id === id && e.user_id === user_id);
        if (!ep) return makeResult([]);
        ep.url = url;
        ep.description = description;
        ep.is_active = is_active;
        ep.secret = secret;
        return makeResult([ep as unknown as T]);
      }

      if (normalized.startsWith("DELETE FROM endpoints")) {
        const idx = endpoints.findIndex((e) => e.id === params[0] && e.user_id === params[1]);
        if (idx === -1) return makeResult([]);
        const [removed] = endpoints.splice(idx, 1);
        return makeResult([{ id: removed.id } as unknown as T]);
      }

      if (normalized.startsWith("INSERT INTO events")) {
        const [user_id, type, payloadRaw, idempotency_key] = params as [string, string, string, string];
        if (events.some((e) => e.user_id === user_id && e.idempotency_key === idempotency_key)) {
          return makeResult([]);
        }
        const ev: EventRecord = {
          id: crypto.randomUUID(),
          user_id,
          type,
          payload: JSON.parse(payloadRaw),
          idempotency_key,
          created_at: new Date().toISOString(),
        };
        events.push(ev);
        return makeResult([ev as unknown as T]);
      }

      if (normalized.startsWith("SELECT id, user_id, type, payload, idempotency_key, created_at FROM events WHERE user_id = $1 AND idempotency_key = $2")) {
        const ev = events.find((e) => e.user_id === params[0] && e.idempotency_key === params[1]);
        return makeResult(ev ? [ev as unknown as T] : []);
      }

      if (normalized.startsWith("SELECT id FROM endpoints WHERE user_id = $1 AND is_active = true")) {
        return makeResult(
          endpoints.filter((e) => e.user_id === params[0] && e.is_active).map((e) => ({ id: e.id }) as unknown as T),
        );
      }

      if (normalized.startsWith("INSERT INTO deliveries")) {
        const [event_id, endpoint_id] = params as [string, string];
        const d: DeliveryRecord = {
          id: crypto.randomUUID(),
          event_id,
          endpoint_id,
          status: "pending",
          attempt_count: 0,
          next_attempt_at: new Date().toISOString(),
          created_at: new Date().toISOString(),
        };
        deliveries.push(d);
        return makeResult([d as unknown as T]);
      }

      if (normalized.startsWith("SELECT id, event_id, endpoint_id, status, attempt_count, next_attempt_at, created_at FROM deliveries WHERE event_id = $1")) {
        const rows = deliveries
          .filter((d) => d.event_id === params[0])
          .sort((a, b) => a.created_at.localeCompare(b.created_at));
        return makeResult(rows as unknown as T[]);
      }

      if (normalized.includes("FROM deliveries d JOIN events ev") && normalized.includes("ORDER BY d.created_at DESC")) {
        const userId = params[0];
        let rows = deliveries
          .map((d) => {
            const ev = events.find((e) => e.id === d.event_id)!;
            const ep = endpoints.find((e) => e.id === d.endpoint_id)!;
            return { ...d, event_type: ev.type, idempotency_key: ev.idempotency_key, endpoint_url: ep.url, user_id: ep.user_id };
          })
          .filter((r) => r.user_id === userId);
        if (normalized.includes("d.status = $2")) {
          rows = rows.filter((r) => r.status === params[1]);
        }
        return makeResult(rows as unknown as T[]);
      }

      if (normalized.startsWith("UPDATE deliveries d SET status = 'pending'")) {
        if (normalized.includes("AND d.status = 'dead'")) {
          const userId = params[0];
          const replayed: Array<{ id: string }> = [];
          for (const d of deliveries) {
            const ep = endpoints.find((e) => e.id === d.endpoint_id);
            if (ep?.user_id === userId && d.status === "dead") {
              d.status = "pending";
              d.attempt_count = 0;
              d.next_attempt_at = new Date().toISOString();
              replayed.push({ id: d.id });
            }
          }
          return makeResult(replayed as unknown as T[]);
        }
        const [id, userId] = params as [string, string];
        const d = deliveries.find((x) => x.id === id);
        const ep = d ? endpoints.find((e) => e.id === d.endpoint_id) : undefined;
        if (!d || ep?.user_id !== userId) return makeResult([]);
        d.status = "pending";
        d.attempt_count = 0;
        d.next_attempt_at = new Date().toISOString();
        return makeResult([d as unknown as T]);
      }

      if (normalized.startsWith("SELECT count(*)::int AS count FROM events WHERE user_id = $1")) {
        return makeResult([{ count: events.filter((e) => e.user_id === params[0]).length } as unknown as T]);
      }

      if (normalized.includes("FILTER (WHERE d.status = 'delivered')")) {
        const userId = params[0];
        const userDels = deliveries.filter((d) => endpoints.find((e) => e.id === d.endpoint_id)?.user_id === userId);
        return makeResult([
          {
            total: userDels.length,
            delivered: userDels.filter((d) => d.status === "delivered").length,
            pending: userDels.filter((d) => d.status === "pending").length,
            retrying: userDels.filter((d) => d.status === "retrying").length,
            dead: userDels.filter((d) => d.status === "dead").length,
          } as unknown as T,
        ]);
      }

      if (normalized.includes("FROM delivery_attempts da")) {
        return makeResult([{ avg_ms: 42, p95_ms: 85 } as unknown as T]);
      }

      if (normalized.includes("FILTER (WHERE is_active)")) {
        const userEps = endpoints.filter((e) => e.user_id === params[0]);
        return makeResult([
          { total: userEps.length, active: userEps.filter((e) => e.is_active).length } as unknown as T,
        ]);
      }

      throw new Error(`Unhandled mock SQL: ${normalized}`);
    },
    async withTransaction(fn) {
      return fn(db);
    },
  };

  return { db, deliveries, attempts };
}

describe("HookFlow API integration", () => {
  it("handles auth, endpoints, idempotent event ingestion, replay, analytics, and rate limits", async () => {
    const { db, deliveries } = createInMemoryDb();
    const enqueued: string[] = [];
    const queue: DeliveryQueue = {
      enqueueDelivery: async (id) => {
        enqueued.push(id);
      },
      enqueueMany: async (ids) => {
        enqueued.push(...ids);
      },
      scheduleRetry: async () => {},
      popDueRetries: async () => [],
      popDelivery: async () => null,
      depth: async () => ({ ready: enqueued.length, delayed: 0 }),
      close: async () => {},
    };

    let remaining = 2;
    const rateLimiter: RateLimiter = {
      consume: async () => {
        if (remaining <= 0) {
          return { allowed: false, remaining: 0, limit: 2, retryAfterSec: 1 };
        }
        remaining -= 1;
        return { allowed: true, remaining, limit: 2, retryAfterSec: 0 };
      },
    };

    const app = createApp({ db, queue, rateLimiter });

    // 1. Register & login
    const reg = await request(app)
      .post("/api/auth/register")
      .send({ email: "sabari@example.com", password: "password123" });
    expect(reg.status).toBe(201);
    expect(reg.body.token).toBeTruthy();

    const token = reg.body.token as string;

    const me = await request(app).get("/api/auth/me").set("Authorization", `Bearer ${token}`);
    expect(me.status).toBe(200);
    expect(me.body.user.email).toBe("sabari@example.com");

    // 2. Create endpoint
    const ep = await request(app)
      .post("/api/endpoints")
      .set("Authorization", `Bearer ${token}`)
      .send({ url: "https://example.com/webhooks", description: "Orders hook" });
    expect(ep.status).toBe(201);
    expect(ep.body.endpoint.secret).toMatch(/^whsec_/);

    // 3. Ingest event + idempotency
    const ev1 = await request(app)
      .post("/api/events")
      .set("Authorization", `Bearer ${token}`)
      .send({ type: "payment.succeeded", payload: { amount: 499 }, idempotencyKey: "pay_001" });
    expect(ev1.status).toBe(201);
    expect(ev1.body.duplicate).toBe(false);
    expect(ev1.body.deliveries).toHaveLength(1);
    expect(enqueued).toHaveLength(1);

    const evDup = await request(app)
      .post("/api/events")
      .set("Authorization", `Bearer ${token}`)
      .send({ type: "payment.succeeded", payload: { amount: 499 }, idempotencyKey: "pay_001" });
    expect(evDup.status).toBe(200);
    expect(evDup.body.duplicate).toBe(true);
    expect(evDup.body.deliveries).toHaveLength(1);
    expect(evDup.body.deliveries[0].id).toBe(ev1.body.deliveries[0].id);
    expect(enqueued).toHaveLength(1);

    // 4. Token bucket rate limit (3rd POST /api/events gets 429)
    const evLimited = await request(app)
      .post("/api/events")
      .set("Authorization", `Bearer ${token}`)
      .send({ type: "payment.succeeded", payload: { amount: 100 }, idempotencyKey: "pay_002" });
    expect(evLimited.status).toBe(429);

    // 5. Simulate dead delivery & manual replay
    deliveries[0].status = "dead";
    deliveries[0].attempt_count = 3;
    const deadList = await request(app)
      .get("/api/deliveries?status=dead")
      .set("Authorization", `Bearer ${token}`);
    expect(deadList.status).toBe(200);
    expect(deadList.body.deliveries).toHaveLength(1);

    const replay = await request(app)
      .post(`/api/deliveries/${deliveries[0].id}/replay`)
      .set("Authorization", `Bearer ${token}`);
    expect(replay.status).toBe(200);
    expect(replay.body.delivery.status).toBe("pending");
    expect(replay.body.delivery.attempt_count).toBe(0);
    expect(deliveries[0].attempt_count).toBe(0);
    expect(enqueued).toHaveLength(2);

    // Replaying dead deliveries also resets the attempt budget
    deliveries[0].status = "dead";
    deliveries[0].attempt_count = 5;
    const replayDead = await request(app)
      .post("/api/deliveries/replay-dead")
      .set("Authorization", `Bearer ${token}`)
      .send({});
    expect(replayDead.status).toBe(200);
    expect(replayDead.body.replayedCount).toBe(1);
    expect(deliveries[0].status).toBe("pending");
    expect(deliveries[0].attempt_count).toBe(0);
    expect(enqueued).toHaveLength(3);

    // 6. Analytics summary
    const analytics = await request(app)
      .get("/api/analytics")
      .set("Authorization", `Bearer ${token}`);
    expect(analytics.status).toBe(200);
    expect(analytics.body.totalEvents).toBe(1);
    expect(analytics.body.endpoints.active).toBe(1);
  });
});
