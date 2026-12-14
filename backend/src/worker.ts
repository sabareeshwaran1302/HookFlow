import { config } from "./config";
import { closeDb, defaultDb } from "./db";
import { processDelivery } from "./deliveryProcessor";
import { RedisDeliveryQueue } from "./queue";

const queue = new RedisDeliveryQueue();
let stopping = false;

async function runWorkerLoop(workerId: number): Promise<void> {
  while (!stopping) {
    try {
      const deliveryId = await queue.popDelivery(2);
      if (!deliveryId) continue;

      const outcome = await processDelivery(deliveryId, defaultDb, queue);
      console.log(`[worker-${workerId}] delivery=${deliveryId} outcome=${outcome}`);
    } catch (err) {
      if (!stopping) {
        console.error(`[worker-${workerId}] error:`, (err as Error).message);
        await new Promise((r) => setTimeout(r, 1000));
      }
    }
  }
}

async function runRetryPromoter(): Promise<void> {
  while (!stopping) {
    try {
      const moved = await queue.popDueRetries(Date.now(), 100);
      if (moved.length > 0) {
        console.log(`[retry-promoter] moved ${moved.length} due deliveries to ready queue`);
      }
    } catch (err) {
      if (!stopping) {
        console.error("[retry-promoter] error:", (err as Error).message);
      }
    }
    await new Promise((r) => setTimeout(r, 500));
  }
}

async function start(): Promise<void> {
  console.log(`HookFlow worker starting (concurrency=${config.workerConcurrency})...`);
  const workers = Array.from({ length: config.workerConcurrency }, (_, idx) => runWorkerLoop(idx + 1));
  await Promise.all([runRetryPromoter(), ...workers]);
}

async function shutdown(): Promise<void> {
  if (stopping) return;
  stopping = true;
  console.log("HookFlow worker shutting down...");
  await Promise.all([queue.close(), closeDb()]);
  process.exit(0);
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);

start().catch((err) => {
  console.error("Worker fatal error:", err);
  process.exit(1);
});
