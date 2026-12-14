import { Router } from "express";
import { z } from "zod";
import { DbAdapter } from "../db";
import { DeliveryQueue } from "../queue";
import { requireAuth } from "../middleware/auth";
import { HttpError } from "../middleware/errorHandler";

const listDeliveriesSchema = z.object({
  status: z.enum(["pending", "delivered", "retrying", "dead"]).optional(),
  endpointId: z.string().uuid().optional(),
  eventId: z.string().uuid().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(25),
  offset: z.coerce.number().int().min(0).default(0),
});

const uuidSchema = z.string().uuid("Invalid delivery id");

const replayDeadSchema = z.object({
  endpointId: z.string().uuid().optional(),
});

export interface DeliveryListRow {
  id: string;
  event_id: string;
  endpoint_id: string;
  status: "pending" | "delivered" | "retrying" | "dead";
  attempt_count: number;
  next_attempt_at: string | null;
  created_at: string;
  event_type: string;
  idempotency_key: string;
  endpoint_url: string;
}

export interface DeliveryAttemptRow {
  id: string;
  delivery_id: string;
  attempt_number: number;
  response_status: number | null;
  response_ms: number | null;
  error: string | null;
  created_at: string;
}

export function createDeliveriesRouter(db: DbAdapter, queue: DeliveryQueue): Router {
  const router = Router();
  router.use(requireAuth);

  router.get("/", async (req, res) => {
    const { status, endpointId, eventId, limit, offset } = listDeliveriesSchema.parse(req.query);

    const conditions = ["ep.user_id = $1"];
    const params: unknown[] = [req.userId];

    if (status) {
      params.push(status);
      conditions.push(`d.status = $${params.length}`);
    }
    if (endpointId) {
      params.push(endpointId);
      conditions.push(`d.endpoint_id = $${params.length}`);
    }
    if (eventId) {
      params.push(eventId);
      conditions.push(`d.event_id = $${params.length}`);
    }

    params.push(limit, offset);
    const limitIdx = params.length - 1;
    const offsetIdx = params.length;

    const result = await db.query<DeliveryListRow>(
      `SELECT d.id, d.event_id, d.endpoint_id, d.status, d.attempt_count, d.next_attempt_at, d.created_at,
              ev.type AS event_type, ev.idempotency_key, ep.url AS endpoint_url
       FROM deliveries d
       JOIN events ev ON ev.id = d.event_id
       JOIN endpoints ep ON ep.id = d.endpoint_id
       WHERE ${conditions.join(" AND ")}
       ORDER BY d.created_at DESC
       LIMIT $${limitIdx} OFFSET $${offsetIdx}`,
      params,
    );

    res.json({ deliveries: result.rows, limit, offset });
  });

  router.post("/replay-dead", async (req, res) => {
    const { endpointId } = replayDeadSchema.parse(req.body ?? {});

    const params: unknown[] = [req.userId];
    let endpointFilter = "";
    if (endpointId) {
      params.push(endpointId);
      endpointFilter = `AND d.endpoint_id = $${params.length}`;
    }

    const updated = await db.query<{ id: string }>(
      `UPDATE deliveries d
       SET status = 'pending', attempt_count = 0, next_attempt_at = now()
       FROM endpoints ep
       WHERE d.endpoint_id = ep.id
         AND ep.user_id = $1
         AND d.status = 'dead'
         ${endpointFilter}
       RETURNING d.id`,
      params,
    );

    const deliveryIds = updated.rows.map((r) => r.id);
    if (deliveryIds.length > 0) {
      await queue.enqueueMany(deliveryIds);
    }

    res.json({ replayedCount: deliveryIds.length, deliveryIds });
  });

  router.get("/:id", async (req, res) => {
    const id = uuidSchema.parse(req.params.id);
    const deliveryResult = await db.query<DeliveryListRow & { payload: Record<string, unknown> }>(
      `SELECT d.id, d.event_id, d.endpoint_id, d.status, d.attempt_count, d.next_attempt_at, d.created_at,
              ev.type AS event_type, ev.idempotency_key, ev.payload, ep.url AS endpoint_url
       FROM deliveries d
       JOIN events ev ON ev.id = d.event_id
       JOIN endpoints ep ON ep.id = d.endpoint_id
       WHERE d.id = $1 AND ep.user_id = $2`,
      [id, req.userId],
    );
    const delivery = deliveryResult.rows[0];
    if (!delivery) {
      throw new HttpError(404, "Delivery not found");
    }

    const attempts = await db.query<DeliveryAttemptRow>(
      `SELECT id, delivery_id, attempt_number, response_status, response_ms, error, created_at
       FROM delivery_attempts
       WHERE delivery_id = $1
       ORDER BY attempt_number ASC`,
      [id],
    );

    res.json({ delivery, attempts: attempts.rows });
  });

  router.post("/:id/replay", async (req, res) => {
    const id = uuidSchema.parse(req.params.id);
    const updated = await db.query<{
      id: string;
      event_id: string;
      endpoint_id: string;
      status: string;
      attempt_count: number;
      next_attempt_at: string | null;
      created_at: string;
    }>(
      `UPDATE deliveries d
       SET status = 'pending', attempt_count = 0, next_attempt_at = now()
       FROM endpoints ep
       WHERE d.id = $1
         AND d.endpoint_id = ep.id
         AND ep.user_id = $2
       RETURNING d.id, d.event_id, d.endpoint_id, d.status, d.attempt_count, d.next_attempt_at, d.created_at`,
      [id, req.userId],
    );

    const delivery = updated.rows[0];
    if (!delivery) {
      throw new HttpError(404, "Delivery not found");
    }

    await queue.enqueueDelivery(delivery.id);
    res.json({ delivery });
  });

  return router;
}
