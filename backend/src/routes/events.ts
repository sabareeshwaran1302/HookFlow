import { RequestHandler, Router } from "express";
import { z } from "zod";
import { DbAdapter } from "../db";
import { DeliveryQueue } from "../queue";
import { requireAuth } from "../middleware/auth";
import { HttpError } from "../middleware/errorHandler";

const ingestEventSchema = z.object({
  type: z.string().trim().min(1, "Event type is required").max(120),
  payload: z.record(z.string(), z.unknown()),
  idempotencyKey: z.string().trim().min(1).max(200).optional(),
});

const paginationSchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(25),
  offset: z.coerce.number().int().min(0).default(0),
});

const uuidSchema = z.string().uuid("Invalid event id");

export interface EventRow {
  id: string;
  user_id: string;
  type: string;
  payload: Record<string, unknown>;
  idempotency_key: string;
  created_at: string;
}

export interface DeliverySummaryRow {
  id: string;
  event_id: string;
  endpoint_id: string;
  status: string;
  attempt_count: number;
  next_attempt_at: string | null;
  created_at: string;
}

export function createEventsRouter(
  db: DbAdapter,
  queue: DeliveryQueue,
  rateLimitMiddleware?: RequestHandler,
): Router {
  const router = Router();
  router.use(requireAuth);

  const postMiddlewares: RequestHandler[] = rateLimitMiddleware ? [rateLimitMiddleware] : [];

  router.post("/", ...postMiddlewares, async (req, res) => {
    const parsed = ingestEventSchema.parse(req.body);
    const headerKey = req.header("Idempotency-Key")?.trim();
    const idempotencyKey = parsed.idempotencyKey ?? headerKey;
    if (!idempotencyKey) {
      throw new HttpError(400, "idempotencyKey (or Idempotency-Key header) is required");
    }

    const txResult = await db.withTransaction(async (client) => {
      const insertEvent = await client.query<EventRow>(
        `INSERT INTO events (user_id, type, payload, idempotency_key)
         VALUES ($1, $2, $3::jsonb, $4)
         ON CONFLICT (user_id, idempotency_key) DO NOTHING
         RETURNING id, user_id, type, payload, idempotency_key, created_at`,
        [req.userId, parsed.type, JSON.stringify(parsed.payload), idempotencyKey],
      );

      if (insertEvent.rows.length === 0) {
        const existing = await client.query<EventRow>(
          `SELECT id, user_id, type, payload, idempotency_key, created_at
           FROM events
           WHERE user_id = $1 AND idempotency_key = $2`,
          [req.userId, idempotencyKey],
        );
        const event = existing.rows[0];
        const existingDeliveries = await client.query<DeliverySummaryRow>(
          `SELECT id, event_id, endpoint_id, status, attempt_count, next_attempt_at, created_at
           FROM deliveries
           WHERE event_id = $1
           ORDER BY created_at ASC`,
          [event.id],
        );
        return { event, deliveries: existingDeliveries.rows, duplicate: true };
      }

      const event = insertEvent.rows[0];
      const activeEndpoints = await client.query<{ id: string }>(
        "SELECT id FROM endpoints WHERE user_id = $1 AND is_active = true",
        [req.userId],
      );

      const deliveries: DeliverySummaryRow[] = [];
      for (const ep of activeEndpoints.rows) {
        const del = await client.query<DeliverySummaryRow>(
          `INSERT INTO deliveries (event_id, endpoint_id, status, next_attempt_at)
           VALUES ($1, $2, 'pending', now())
           RETURNING id, event_id, endpoint_id, status, attempt_count, next_attempt_at, created_at`,
          [event.id, ep.id],
        );
        deliveries.push(del.rows[0]);
      }

      return { event, deliveries, duplicate: false };
    });

    if (!txResult.duplicate && txResult.deliveries.length > 0) {
      await queue.enqueueMany(txResult.deliveries.map((d) => d.id));
    }

    res.status(txResult.duplicate ? 200 : 201).json(txResult);
  });

  router.get("/", async (req, res) => {
    const { limit, offset } = paginationSchema.parse(req.query);
    const result = await db.query<EventRow>(
      `SELECT id, user_id, type, payload, idempotency_key, created_at
       FROM events
       WHERE user_id = $1
       ORDER BY created_at DESC
       LIMIT $2 OFFSET $3`,
      [req.userId, limit, offset],
    );
    res.json({ events: result.rows, limit, offset });
  });

  router.get("/:id", async (req, res) => {
    const id = uuidSchema.parse(req.params.id);
    const eventResult = await db.query<EventRow>(
      `SELECT id, user_id, type, payload, idempotency_key, created_at
       FROM events
       WHERE id = $1 AND user_id = $2`,
      [id, req.userId],
    );
    const event = eventResult.rows[0];
    if (!event) {
      throw new HttpError(404, "Event not found");
    }

    const deliveries = await db.query<DeliverySummaryRow>(
      `SELECT id, event_id, endpoint_id, status, attempt_count, next_attempt_at, created_at
       FROM deliveries
       WHERE event_id = $1
       ORDER BY created_at ASC`,
      [event.id],
    );
    res.json({ event, deliveries: deliveries.rows });
  });

  return router;
}
