import { config } from "./config";
import { signWebhookPayload } from "./crypto";
import { DbAdapter } from "./db";
import { DeliveryQueue } from "./queue";

export interface DeliveryJobRecord {
  delivery_id: string;
  attempt_count: number;
  status: string;
  event_id: string;
  event_type: string;
  payload: Record<string, unknown>;
  endpoint_id: string;
  endpoint_url: string;
  endpoint_secret: string;
  is_active: boolean;
}

export interface HttpPostResult {
  status: number;
  responseMs: number;
}

export type HttpPostFn = (
  url: string,
  body: string,
  headers: Record<string, string>,
  timeoutMs: number,
) => Promise<HttpPostResult>;

export interface ProcessorOptions {
  maxAttempts?: number;
  baseDelayMs?: number;
  timeoutMs?: number;
  randomFn?: () => number;
  nowFn?: () => number;
  httpPost?: HttpPostFn;
}

/**
 * Exponential backoff with full jitter: `baseDelayMs * 2^(attempt-1)` +/- up to 25% jitter.
 */
export function calculateBackoffMs(
  attemptNumber: number,
  baseDelayMs: number = config.retryBaseDelayMs,
  randomFn: () => number = Math.random,
): number {
  const exp = Math.min(attemptNumber - 1, 10);
  const raw = baseDelayMs * 2 ** exp;
  const jitterFactor = 0.75 + randomFn() * 0.5;
  return Math.max(100, Math.round(raw * jitterFactor));
}

export async function defaultHttpPost(
  url: string,
  body: string,
  headers: Record<string, string>,
  timeoutMs: number,
): Promise<HttpPostResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const started = Date.now();
  try {
    const response = await fetch(url, {
      method: "POST",
      headers,
      body,
      signal: controller.signal,
    });
    return {
      status: response.status,
      responseMs: Date.now() - started,
    };
  } finally {
    clearTimeout(timer);
  }
}

export type ProcessOutcome = "delivered" | "retrying" | "dead" | "skipped";

/**
 * Execute one delivery attempt: sign the payload, POST to receiver, record the attempt,
 * and either mark delivered, schedule a retry, or move to the dead-letter list.
 */
export async function processDelivery(
  deliveryId: string,
  db: DbAdapter,
  queue: DeliveryQueue,
  options: ProcessorOptions = {},
): Promise<ProcessOutcome> {
  const maxAttempts = options.maxAttempts ?? config.maxDeliveryAttempts;
  const baseDelayMs = options.baseDelayMs ?? config.retryBaseDelayMs;
  const timeoutMs = options.timeoutMs ?? config.deliveryTimeoutMs;
  const randomFn = options.randomFn ?? Math.random;
  const nowFn = options.nowFn ?? Date.now;
  const httpPost = options.httpPost ?? defaultHttpPost;

  const jobRes = await db.query<DeliveryJobRecord>(
    `SELECT d.id AS delivery_id, d.attempt_count, d.status,
            ev.id AS event_id, ev.type AS event_type, ev.payload,
            ep.id AS endpoint_id, ep.url AS endpoint_url, ep.secret AS endpoint_secret, ep.is_active
     FROM deliveries d
     JOIN events ev ON ev.id = d.event_id
     JOIN endpoints ep ON ep.id = d.endpoint_id
     WHERE d.id = $1`,
    [deliveryId],
  );
  const job = jobRes.rows[0];
  if (!job || !job.is_active || job.status === "delivered") {
    return "skipped";
  }

  const nextAttemptNumber = job.attempt_count + 1;
  const body = JSON.stringify({
    id: job.event_id,
    type: job.event_type,
    data: job.payload,
  });
  const timestampSec = Math.floor(nowFn() / 1000);
  const { header: signatureHeader } = signWebhookPayload(job.endpoint_secret, body, timestampSec);

  let responseStatus: number | null = null;
  let responseMs: number | null = null;
  let errorMessage: string | null = null;

  const started = nowFn();
  try {
    const res = await httpPost(
      job.endpoint_url,
      body,
      {
        "Content-Type": "application/json",
        "X-HookFlow-Event": job.event_type,
        "X-HookFlow-Delivery-Id": job.delivery_id,
        "X-HookFlow-Timestamp": String(timestampSec),
        "X-HookFlow-Signature": signatureHeader,
      },
      timeoutMs,
    );
    responseStatus = res.status;
    responseMs = res.responseMs;
    if (res.status < 200 || res.status >= 300) {
      errorMessage = `Receiver responded with HTTP ${res.status}`;
    }
  } catch (err) {
    responseMs = Math.max(0, nowFn() - started);
    errorMessage = (err as Error).name === "AbortError"
      ? `Request timed out after ${timeoutMs}ms`
      : (err as Error).message;
  }

  await db.query(
    `INSERT INTO delivery_attempts (delivery_id, attempt_number, response_status, response_ms, error)
     VALUES ($1, $2, $3, $4, $5)`,
    [job.delivery_id, nextAttemptNumber, responseStatus, responseMs, errorMessage],
  );

  if (errorMessage === null) {
    await db.query(
      `UPDATE deliveries
       SET status = 'delivered', attempt_count = $1, next_attempt_at = NULL
       WHERE id = $2`,
      [nextAttemptNumber, job.delivery_id],
    );
    return "delivered";
  }

  if (nextAttemptNumber >= maxAttempts) {
    await db.query(
      `UPDATE deliveries
       SET status = 'dead', attempt_count = $1, next_attempt_at = NULL
       WHERE id = $2`,
      [nextAttemptNumber, job.delivery_id],
    );
    return "dead";
  }

  const delayMs = calculateBackoffMs(nextAttemptNumber, baseDelayMs, randomFn);
  const nextAttemptAtMs = nowFn() + delayMs;

  await db.query(
    `UPDATE deliveries
     SET status = 'retrying', attempt_count = $1, next_attempt_at = $2
     WHERE id = $3`,
    [nextAttemptNumber, new Date(nextAttemptAtMs).toISOString(), job.delivery_id],
  );
  await queue.scheduleRetry(job.delivery_id, nextAttemptAtMs);

  return "retrying";
}
