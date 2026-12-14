import { DbAdapter } from "./db";
import { processDelivery, ProcessOutcome } from "./deliveryProcessor";
import { DeliveryQueue } from "./queue";

export interface WorkerLogger {
  log(message: string): void;
  error(message: string, ...args: unknown[]): void;
}

export interface DeliveryWorkerOptions {
  db: DbAdapter;
  queue: DeliveryQueue;
  concurrency: number;
  retryPollIntervalMs?: number;
  errorDelayMs?: number;
  popTimeoutSec?: number;
  logger?: WorkerLogger;
  processFn?: (deliveryId: string, db: DbAdapter, queue: DeliveryQueue) => Promise<ProcessOutcome>;
  sleep?: (ms: number) => Promise<void>;
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export class DeliveryWorker {
  private stopping = false;
  private stopPromise?: Promise<void>;
  private readonly loops: Promise<void>[] = [];
  private readonly db: DbAdapter;
  private readonly queue: DeliveryQueue;
  private readonly concurrency: number;
  private readonly retryPollIntervalMs: number;
  private readonly errorDelayMs: number;
  private readonly popTimeoutSec: number;
  private readonly logger: WorkerLogger;
  private readonly processFn: NonNullable<DeliveryWorkerOptions["processFn"]>;
  private readonly sleep: (ms: number) => Promise<void>;

  constructor(options: DeliveryWorkerOptions) {
    this.db = options.db;
    this.queue = options.queue;
    this.concurrency = Math.max(1, options.concurrency);
    this.retryPollIntervalMs = options.retryPollIntervalMs ?? 500;
    this.errorDelayMs = options.errorDelayMs ?? 1000;
    this.popTimeoutSec = options.popTimeoutSec ?? 2;
    this.logger = options.logger ?? console;
    this.processFn = options.processFn ?? ((id, db, queue) => processDelivery(id, db, queue));
    this.sleep = options.sleep ?? defaultSleep;
  }

  start(): void {
    if (this.stopping || this.loops.length > 0) return;
    this.logger.log(`HookFlow worker starting (concurrency=${this.concurrency})...`);
    this.loops.push(this.runRetryPromoter());
    for (let idx = 0; idx < this.concurrency; idx += 1) {
      this.loops.push(this.runWorkerLoop(idx + 1));
    }
  }

  // Resolves only after every loop has finished its current delivery or poll.
  stop(): Promise<void> {
    if (!this.stopPromise) {
      this.stopping = true;
      this.logger.log("HookFlow worker shutting down...");
      this.stopPromise = Promise.all(this.loops).then(() => undefined);
    }
    return this.stopPromise;
  }

  private async runWorkerLoop(workerId: number): Promise<void> {
    while (!this.stopping) {
      try {
        const deliveryId = await this.queue.popDelivery(this.popTimeoutSec);
        if (!deliveryId) continue;

        const outcome = await this.processFn(deliveryId, this.db, this.queue);
        this.logger.log(`[worker-${workerId}] delivery=${deliveryId} outcome=${outcome}`);
      } catch (err) {
        if (!this.stopping) {
          this.logger.error(`[worker-${workerId}] error:`, (err as Error).message);
          await this.sleep(this.errorDelayMs);
        }
      }
    }
  }

  private async runRetryPromoter(): Promise<void> {
    while (!this.stopping) {
      try {
        const moved = await this.queue.popDueRetries(Date.now(), 100);
        if (moved.length > 0) {
          this.logger.log(`[retry-promoter] moved ${moved.length} due deliveries to ready queue`);
        }
      } catch (err) {
        if (!this.stopping) {
          this.logger.error("[retry-promoter] error:", (err as Error).message);
        }
      }
      await this.sleep(this.retryPollIntervalMs);
    }
  }
}
