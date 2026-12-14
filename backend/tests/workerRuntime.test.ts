import { QueryResult, QueryResultRow } from "pg";
import { DbAdapter } from "../src/db";
import { ProcessOutcome } from "../src/deliveryProcessor";
import { DeliveryQueue } from "../src/queue";
import { DeliveryWorker, WorkerLogger } from "../src/workerRuntime";

function makeResult<T extends QueryResultRow>(rows: T[]): QueryResult<T> {
  return { rows, rowCount: rows.length, command: "SELECT", oid: 0, fields: [] };
}

const db: DbAdapter = {
  query: async <T extends QueryResultRow>() => makeResult<T>([]),
  withTransaction: async (fn) => fn(db),
};

function makeLogger(): WorkerLogger {
  return { log: jest.fn(), error: jest.fn() };
}

function makeQueue(overrides: Partial<DeliveryQueue> = {}): DeliveryQueue {
  return {
    enqueueDelivery: async () => {},
    enqueueMany: async () => {},
    scheduleRetry: async () => {},
    popDueRetries: async () => [],
    popDelivery: async () => null,
    depth: async () => ({ ready: 0, delayed: 0 }),
    close: async () => {},
    ...overrides,
  };
}

describe("DeliveryWorker", () => {
  it("waits for an in-flight delivery before stop() resolves", async () => {
    let startedResolve!: () => void;
    const started = new Promise<void>((resolve) => {
      startedResolve = resolve;
    });
    let releaseDelivery!: () => void;
    const release = new Promise<void>((resolve) => {
      releaseDelivery = resolve;
    });

    const queue = makeQueue({
      popDelivery: async () => "del-1",
    });
    const processFn = async (): Promise<ProcessOutcome> => {
      startedResolve();
      await release;
      return "delivered";
    };

    const worker = new DeliveryWorker({
      db,
      queue,
      concurrency: 1,
      retryPollIntervalMs: 5,
      logger: makeLogger(),
      processFn,
    });
    worker.start();
    await started;

    let stopped = false;
    const stopPromise = worker.stop().then(() => {
      stopped = true;
    });
    await new Promise((resolve) => setTimeout(resolve, 25));
    expect(stopped).toBe(false);

    releaseDelivery();
    await stopPromise;
    expect(stopped).toBe(true);
  });

  it("processes queued deliveries and stops cleanly while idle", async () => {
    const processed: string[] = [];
    let polls = 0;
    const queue = makeQueue({
      popDelivery: async () => {
        polls += 1;
        if (polls === 1) return "del-2";
        await new Promise((resolve) => setTimeout(resolve, 10));
        return null;
      },
    });
    const logger = makeLogger();
    const worker = new DeliveryWorker({
      db,
      queue,
      concurrency: 2,
      retryPollIntervalMs: 5,
      logger,
      processFn: async (deliveryId) => {
        processed.push(deliveryId);
        return "delivered";
      },
    });

    worker.start();
    await new Promise((resolve) => setTimeout(resolve, 25));
    await Promise.all([worker.stop(), worker.stop()]);

    expect(processed).toContain("del-2");
    expect(logger.log).toHaveBeenCalledWith("[worker-1] delivery=del-2 outcome=delivered");
  });
});
