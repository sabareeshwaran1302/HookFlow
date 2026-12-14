import { AnalyticsSummary } from "../types";

interface AnalyticsViewProps {
  analytics: AnalyticsSummary | null;
}

export function AnalyticsView({ analytics }: AnalyticsViewProps) {
  if (!analytics) {
    return <div className="card">Loading analytics...</div>;
  }

  const { deliveries, totalEvents, endpoints, successRate, avgResponseMs, p95ResponseMs } = analytics;
  const total = Math.max(deliveries.total, 1);

  return (
    <div>
      <div className="grid-4">
        <div className="card">
          <div className="kpi-label">Total Events</div>
          <div className="kpi-value">{totalEvents}</div>
          <div className="kpi-label">{endpoints.active} active endpoints</div>
        </div>
        <div className="card">
          <div className="kpi-label">Delivery Success Rate</div>
          <div className="kpi-value" style={{ color: "var(--green)" }}>
            {successRate}%
          </div>
          <div className="kpi-label">
            {deliveries.delivered} delivered / {deliveries.total} total
          </div>
        </div>
        <div className="card">
          <div className="kpi-label">Dead-Letter Queue</div>
          <div className="kpi-value" style={{ color: deliveries.dead > 0 ? "var(--red)" : "var(--text)" }}>
            {deliveries.dead}
          </div>
          <div className="kpi-label">{deliveries.retrying} currently retrying</div>
        </div>
        <div className="card">
          <div className="kpi-label">Receiver Latency</div>
          <div className="kpi-value">{avgResponseMs !== null ? `${avgResponseMs} ms` : "—"}</div>
          <div className="kpi-label">
            p95: {p95ResponseMs !== null ? `${p95ResponseMs} ms` : "—"}
          </div>
        </div>
      </div>

      <div className="card">
        <div className="between">
          <strong>Delivery Status Breakdown</strong>
          <span className="kpi-label">
            Delivered {deliveries.delivered} · Retrying {deliveries.retrying} · Pending {deliveries.pending} · Dead{" "}
            {deliveries.dead}
          </span>
        </div>
        <div className="bar-track" aria-label="Delivery status distribution">
          <div
            style={{ width: `${(deliveries.delivered / total) * 100}%`, background: "var(--green)" }}
            title={`Delivered: ${deliveries.delivered}`}
          />
          <div
            style={{ width: `${(deliveries.retrying / total) * 100}%`, background: "var(--amber)" }}
            title={`Retrying: ${deliveries.retrying}`}
          />
          <div
            style={{ width: `${(deliveries.pending / total) * 100}%`, background: "var(--accent)" }}
            title={`Pending: ${deliveries.pending}`}
          />
          <div
            style={{ width: `${(deliveries.dead / total) * 100}%`, background: "var(--red)" }}
            title={`Dead: ${deliveries.dead}`}
          />
        </div>
      </div>
    </div>
  );
}
