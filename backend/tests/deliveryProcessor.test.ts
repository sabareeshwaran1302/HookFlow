import { QueryResult, QueryResultRow } from "pg";
import { verifyWebhookSignature } from "../src/crypto";
import { DbAdapter } from "../src/db";
import { calculateBackoffMs, processDelivery } from "../src/deliveryProcessor";
import { DeliveryQueue } from "../src/queue";

function makeQueueMock(): DeliveryQueue & { scheduled: Array<{ id: string; runAtMs: number }> } {
  const scheduled: Array<{ id: string; runAtMs: number }> = [];
  return {
    scheduled,
    enqueueDelivery: jest.fn(async () => {}),
    enqueueMany: jest.fn(async () => {}),
    scheduleRetry: jest.fn(async (id: string, runAtMs: number) => {
      scheduled.push({ id, runAtMs });
    }),
    popDueRetries: jest.fn(async () => []),
    popDelivery: jest.fn(async () => null),
    depth: jest.fn(async () => ({ ready: 0, delayed: scheduled.length })),
    close: jest.fn(async () => {}),
  };
}

function makeQueryResult<T extends QueryResultRow>(rows: T[]): QueryResult<T> {
  return { rows, rowCount: rows.length, command: "SELECT", oid: 0, fields: [] };
}

describe("deliveryProcessor", () => {
  it("calculates exponential backoff with jitter", () => {
    expect(calculateBackoffMs(1, 1000, () => 0.5)).toBe(1000);
    expect(calculateBackoffMs(2, 1000, () => 0.5)).toBe(2000);
    expect(calculateBackoffMs(3, 1000, () => 0)).toBe(3000); // 4000 * 0.75
    expect(calculateBackoffMs(3, 1000, () => 1)).toBe(5000); // 4000 * 1.25
  });

  it("delivers signed webhook and marks delivery delivered on 2xx", async () => {
    const calls: Array<{ sql: string; params?: unknown[] }> = [];
    const db: DbAdapter = {
      query: async <T extends QueryResultRow>(sql: string, params?: unknown[]) => {
        calls.push({ sql, params });
        if (sql.includes("FROM deliveries d")) {
          return makeQueryResult([
            {
              delivery_id: "del-1",
              attempt_count: 0,
              status: "pending",
              event_id: "evt-1",
              event_type: "payment.succeeded",
              payload: { amount: 499 },
              endpoint_id: "ep-1",
              endpoint_url: "https://receiver.test/hook",
              endpoint_secret: "whsec_testsecret",
              is_active: true,
            } as unknown as T,
          ]);
        }
        return makeQueryResult<T>([]);
      },
      withTransaction: async (fn) => fn(db),
    };

    const queue = makeQueueMock();
    let capturedHeaders: Record<string, string> = {};
    let capturedBody = "";

    const outcome = await processDelivery("del-1", db, queue, {
      nowFn: () => 1_700_000_000_000,
      httpPost: async (_url, body, headers) => {
        capturedBody = body;
        capturedHeaders = headers;
        return { status: 200, responseMs: 18 };
      },
    });

    expect(outcome).toBe("delivered");
    expect(
      verifyWebhookSignature(
        "whsec_testsecret",
        capturedHeaders["X-HookFlow-Signature"],
        capturedBody,
        300,
        1_700_000_000,
      ),
    ).toBe(true);
    expect(calls.some((c) => c.sql.includes("INSERT INTO delivery_attempts"))).toBe(true);
    expect(calls.some((c) => c.sql.includes("SET status = 'delivered'"))).toBe(true);
    expect(queue.scheduled).toHaveLength(0);
  });

  it("schedules retry on 503 before maxAttempts and marks dead at maxAttempts", async () => {
    const makeDbForAttemptCount = (attemptCount: number) => {
      const updates: string[] = [];
      const db: DbAdapter = {
        query: async <T extends QueryResultRow>(sql: string) => {
          updates.push(sql);
          if (sql.includes("FROM deliveries d")) {
            return makeQueryResult([
              {
                delivery_id: "del-2",
                attempt_count: attemptCount,
                status: "retrying",
                event_id: "evt-2",
                event_type: "order.created",
                payload: { orderId: 42 },
                endpoint_id: "ep-2",
                endpoint_url: "https://receiver.test/fail",
                endpoint_secret: "whsec_abc",
                is_active: true,
              } as unknown as T,
            ]);
          }
          return makeQueryResult<T>([]);
        },
        withTransaction: async (fn) => fn(db),
      };
      return { db, updates };
    };

    const queue1 = makeQueueMock();
    const run1 = makeDbForAttemptCount(1);
    const out1 = await processDelivery("del-2", run1.db, queue1, {
      maxAttempts: 3,
      baseDelayMs: 1000,
      randomFn: () => 0.5,
      nowFn: () => 1_700_000_000_000,
      httpPost: async () => ({ status: 503, responseMs: 120 }),
    });
    expect(out1).toBe("retrying");
    expect(queue1.scheduled).toEqual([{ id: "del-2", runAtMs: 1_700_000_002_000 }]);

    const queue2 = makeQueueMock();
    const run2 = makeDbForAttemptCount(2);
    const out2 = await processDelivery("del-2", run2.db, queue2, {
      maxAttempts: 3,
      httpPost: async () => {
        throw new Error("ECONNREFUSED");
      },
    });
    expect(out2).toBe("dead");
    expect(queue2.scheduled).toHaveLength(0);
    expect(run2.updates.some((s) => s.includes("SET status = 'dead'"))).toBe(true);
  });
});
