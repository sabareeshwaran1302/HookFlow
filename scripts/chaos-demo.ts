/**
 * Chaos & recovery demo for HookFlow.
 * Simulates a flaky receiver that returns HTTP 503 for its first 2 attempts, then recovers with 200 OK.
 * Prerequisites: HookFlow API + Worker running (`npm run dev` and `npm run dev:worker`).
 * Usage: `npm run chaos-demo` (from backend/)
 */
import http from "node:http";
import { verifyWebhookSignature } from "../backend/src/crypto";

const API_URL = process.env.API_URL ?? "http://localhost:3000";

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

async function main() {
  let attemptSeen = 0;
  let secret = "";

  const flakyReceiver = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      attemptSeen += 1;
      const body = Buffer.concat(chunks).toString("utf8");
      const sigOk = secret ? verifyWebhookSignature(secret, String(req.headers["x-hookflow-signature"] ?? ""), body) : false;

      if (attemptSeen <= 2) {
        console.log(`[receiver] Attempt #${attemptSeen}: simulating outage -> HTTP 503 (HMAC valid=${sigOk})`);
        res.writeHead(503);
        res.end("Service Unavailable");
        return;
      }

      console.log(`[receiver] Attempt #${attemptSeen}: recovered -> HTTP 200 OK (HMAC valid=${sigOk})`);
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end('{"received":true}');
    });
  });

  await new Promise<void>((resolve) => flakyReceiver.listen(0, "127.0.0.1", resolve));
  const addr = flakyReceiver.address();
  if (!addr || typeof addr === "string") throw new Error("Failed to bind receiver");
  const receiverUrl = `http://127.0.0.1:${addr.port}/flaky`;

  try {
    const auth = await apiJson<{ token: string }>("/api/auth/register", {
      method: "POST",
      body: JSON.stringify({ email: `chaos_${Date.now()}@example.com`, password: "chaos-password-123" }),
    });

    const ep = await apiJson<{ endpoint: { secret: string } }>(
      "/api/endpoints",
      { method: "POST", body: JSON.stringify({ url: receiverUrl, description: "Flaky chaos receiver" }) },
      auth.token,
    );
    secret = ep.endpoint.secret;

    const ingested = await apiJson<{ deliveries: Array<{ id: string }> }>(
      "/api/events",
      {
        method: "POST",
        body: JSON.stringify({
          type: "order.paid",
          idempotencyKey: `chaos_${Date.now()}`,
          payload: { orderId: "ord_9001", amount: 1999 },
        }),
      },
      auth.token,
    );

    const deliveryId = ingested.deliveries[0].id;
    console.log(`[demo] Watching delivery ${deliveryId} recover across retries...`);

    const deadline = Date.now() + 30000;
    while (Date.now() < deadline) {
      const detail = await apiJson<{
        delivery: { status: string; attempt_count: number };
        attempts: Array<{ attempt_number: number; response_status: number | null; response_ms: number | null; error: string | null }>;
      }>(`/api/deliveries/${deliveryId}`, {}, auth.token);

      if (detail.delivery.status === "delivered" || detail.delivery.status === "dead") {
        console.log(`\n[demo] Final delivery status: ${detail.delivery.status} after ${detail.delivery.attempt_count} attempts`);
        console.table(detail.attempts);
        break;
      }
      await new Promise((r) => setTimeout(r, 500));
    }
  } finally {
    flakyReceiver.close();
  }
}

main().catch((err) => {
  console.error("Chaos demo failed:", err.message);
  process.exit(1);
});
