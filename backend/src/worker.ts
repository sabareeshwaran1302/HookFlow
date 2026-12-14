import { config } from "./config";
import { closeDb, defaultDb } from "./db";
import { RedisDeliveryQueue } from "./queue";
import { DeliveryWorker } from "./workerRuntime";

const queue = new RedisDeliveryQueue();
const worker = new DeliveryWorker({
  db: defaultDb,
  queue,
  concurrency: config.workerConcurrency,
});

let shuttingDown = false;

async function shutdown(): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  await worker.stop();
  await Promise.all([queue.close(), closeDb()]);
  process.exit(0);
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);

worker.start();
