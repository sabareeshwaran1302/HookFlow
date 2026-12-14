/**
 * Load test & proof script for HookFlow.
 * Prerequisites: HookFlow API + Worker running (`npm run dev` and `npm run dev:worker`).
 * Usage: `npm run load-test` (from backend/) with optional TOTAL_EVENTS=200 CONCURRENCY=20
 */
import http from "node:http";
import { verifyWebhookSignature } from "../backend/src/crypto";

const API_URL = process.env.API_URL ?? "http://localhost:3000";
const TOTAL_EVENTS = Number(process.env.TOTAL_EVENTS ?? 100);
const CONCURRENCY = Number(process.env.CONCURRENCY ?? 10);

async function apiJson<T>(path: string, init: RequestInit = {}, token?: string): Promise<T> {
  const res = await fetch(`${API_URL}${path}`, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(init.headers as Record<string, string> | undefined),
    },
  });
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(`${path} failed (${res.status}): ${data.error ?? "unknown"}`);
  return data;
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length));
  return sorted[idx];
}

async function main() {
  let received = 0;
  let validSignatures = 0;
  let endpointSecret = "";

  const receiver = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      const body = Buffer.concat(chunks).toString("utf8");
      const sig = String(req.headers["x-hookflow-signature"] ?? "");
      if (endpointSecret && verifyWebhookSignature(endpointSecret, sig, body)) {
        validSignatures += 1;
      }
      received += 1;
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end('{"ok":true}');
    });
  });

  await new Promise<void>((resolve) => receiver.listen(0, "127.0.0.1", resolve));
  const addr = receiver.address();
  if (!addr || typeof addr === "string") throw new Error("Failed to bind receiver");
  const receiverUrl = `http://127.0.0.1:${addr.port}/webhook`;

  try {
    const email = `load_${Date.now()}@example.com`;
    const auth = await apiJson<{ token: string }>("/api/auth/register", {
      method: "POST",
      body: JSON.stringify({ email, password: "loadtest-password-123" }),
    });

    const ep = await apiJson<{ endpoint: { secret: string } }>(
      "/api/endpoints",
      { method: "POST", body: JSON.stringify({ url: receiverUrl, description: "Load test receiver" }) },
      auth.token,
    );
    endpointSecret = ep.endpoint.secret;

    const latencies: number[] = [];
    let rateLimited = 0;
    let nextIndex = 0;
    const runId = Date.now();
    const startedAt = Date.now();

    async function worker() {
      while (true) {
        const i = nextIndex++;
        if (i >= TOTAL_EVENTS) return;
        const t0 = Date.now();
        const res = await fetch(`${API_URL}/api/events`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${auth.token}`,
          },
          body: JSON.stringify({
            type: "load.test",
            idempotencyKey: `load_${runId}_${i}`,
            payload: { seq: i, ts: t0 },
          }),
        });
        if (res.status === 429) {
          rateLimited += 1;
        } else if (res.ok) {
          latencies.push(Date.now() - t0);
        }
      }
    }

    await Promise.all(Array.from({ length: CONCURRENCY }, () => worker()));
    const ingestMs = Date.now() - startedAt;
    const accepted = latencies.length;

    const deadline = Date.now() + 15000;
    while (received < accepted && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 100));
    }

    latencies.sort((a, b) => a - b);
    console.log("\n=== HookFlow Load Test Results ===");
    console.log(`Target API:         ${API_URL}`);
    console.log(`Requested events:   ${TOTAL_EVENTS} (concurrency=${CONCURRENCY})`);
    console.log(`Accepted (201):     ${accepted}`);
    console.log(`Rate limited (429): ${rateLimited}`);
    console.log(`Ingestion time:     ${ingestMs} ms (${((accepted / Math.max(ingestMs, 1)) * 1000).toFixed(1)} req/s)`);
    console.log(`Ingest latency:     p50=${percentile(latencies, 50)}ms p95=${percentile(latencies, 95)}ms p99=${percentile(latencies, 99)}ms`);
    console.log(`Delivered to hook:  ${received}/${accepted}`);
    console.log(`Valid HMAC sigs:    ${validSignatures}/${received}`);
  } finally {
    receiver.close();
  }
}

main().catch((err) => {
  console.error("Load test failed:", err.message);
  process.exit(1);
});
