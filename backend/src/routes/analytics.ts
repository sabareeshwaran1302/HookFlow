import { Router } from "express";
import { DbAdapter } from "../db";
import { requireAuth } from "../middleware/auth";

interface DeliveryStatsRow {
  total: number;
  delivered: number;
  pending: number;
  retrying: number;
  dead: number;
}

interface LatencyStatsRow {
  avg_ms: number | null;
  p95_ms: number | null;
}

export function createAnalyticsRouter(db: DbAdapter): Router {
  const router = Router();
  router.use(requireAuth);

  router.get("/", async (req, res) => {
    const [eventsRes, deliveryStatsRes, latencyRes, endpointsRes] = await Promise.all([
      db.query<{ count: number }>(
        "SELECT count(*)::int AS count FROM events WHERE user_id = $1",
        [req.userId],
      ),
      db.query<DeliveryStatsRow>(
        `SELECT
           count(*)::int AS total,
           count(*) FILTER (WHERE d.status = 'delivered')::int AS delivered,
           count(*) FILTER (WHERE d.status = 'pending')::int AS pending,
           count(*) FILTER (WHERE d.status = 'retrying')::int AS retrying,
           count(*) FILTER (WHERE d.status = 'dead')::int AS dead
         FROM deliveries d
         JOIN endpoints ep ON ep.id = d.endpoint_id
         WHERE ep.user_id = $1`,
        [req.userId],
      ),
      db.query<LatencyStatsRow>(
        `SELECT
           round(avg(da.response_ms))::int AS avg_ms,
           round(percentile_cont(0.95) WITHIN GROUP (ORDER BY da.response_ms))::int AS p95_ms
         FROM delivery_attempts da
         JOIN deliveries d ON d.id = da.delivery_id
         JOIN endpoints ep ON ep.id = d.endpoint_id
         WHERE ep.user_id = $1 AND da.response_ms IS NOT NULL`,
        [req.userId],
      ),
      db.query<{ total: number; active: number }>(
        `SELECT
           count(*)::int AS total,
           count(*) FILTER (WHERE is_active)::int AS active
         FROM endpoints
         WHERE user_id = $1`,
        [req.userId],
      ),
    ]);

    const deliveries = deliveryStatsRes.rows[0] ?? {
      total: 0,
      delivered: 0,
      pending: 0,
      retrying: 0,
      dead: 0,
    };
    const finished = deliveries.delivered + deliveries.dead;
    const successRate = finished > 0 ? Math.round((deliveries.delivered / finished) * 1000) / 10 : 100;
    const latency = latencyRes.rows[0] ?? { avg_ms: null, p95_ms: null };
    const endpoints = endpointsRes.rows[0] ?? { total: 0, active: 0 };

    res.json({
      totalEvents: eventsRes.rows[0]?.count ?? 0,
      endpoints,
      deliveries,
      successRate,
      avgResponseMs: latency.avg_ms,
      p95ResponseMs: latency.p95_ms,
    });
  });

  return router;
}
