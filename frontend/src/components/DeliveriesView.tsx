import { useState } from "react";
import { RotateCcw } from "lucide-react";
import { api } from "../api";
import { Delivery, DeliveryAttempt, DeliveryStatus } from "../types";

interface DeliveriesViewProps {
  deliveries: Delivery[];
  statusFilter: DeliveryStatus | "all";
  onFilterChange: (status: DeliveryStatus | "all") => void;
  onChanged: () => Promise<void>;
}

export function DeliveriesView({
  deliveries,
  statusFilter,
  onFilterChange,
  onChanged,
}: DeliveriesViewProps) {
  const [selected, setSelected] = useState<{ delivery: Delivery; attempts: DeliveryAttempt[] } | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const statuses: Array<DeliveryStatus | "all"> = ["all", "delivered", "retrying", "pending", "dead"];

  async function inspectDelivery(id: string) {
    const detail = await api.getDelivery(id);
    setSelected(detail);
  }

  async function handleReplay(id: string) {
    await api.replayDelivery(id);
    setMessage(`Queued delivery ${id} for immediate replay.`);
    await onChanged();
    if (selected?.delivery.id === id) {
      await inspectDelivery(id);
    }
  }

  async function handleReplayAllDead() {
    const res = await api.replayDeadDeliveries();
    setMessage(`Replayed ${res.replayedCount} dead-letter delivery(s).`);
    await onChanged();
  }

  return (
    <div>
      {message && (
        <div
          className="card"
          style={{ borderColor: "rgba(59,130,246,0.45)", background: "rgba(59,130,246,0.12)", padding: "10px 14px" }}
        >
          {message}
        </div>
      )}

      <div className="card">
        <div className="between" style={{ marginBottom: 14 }}>
          <div className="row">
            {statuses.map((s) => (
              <button
                key={s}
                type="button"
                className={`tab-btn ${statusFilter === s ? "active" : ""}`}
                onClick={() => onFilterChange(s)}
              >
                {s}
              </button>
            ))}
          </div>
          <button type="button" className="btn btn-secondary" onClick={handleReplayAllDead}>
            <RotateCcw size={15} /> Replay All Dead
          </button>
        </div>

        {deliveries.length === 0 ? (
          <div style={{ color: "var(--muted)" }}>No deliveries found for this filter.</div>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Event</th>
                  <th>Endpoint</th>
                  <th>Status</th>
                  <th>Attempts</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {deliveries.map((d) => (
                  <tr key={d.id}>
                    <td>
                      <div className="mono">{d.event_type}</div>
                      <div className="mono" style={{ color: "var(--muted)", fontSize: "0.78rem" }}>
                        key: {d.idempotency_key}
                      </div>
                    </td>
                    <td className="mono">{d.endpoint_url}</td>
                    <td>
                      <span className={`badge ${d.status}`}>{d.status}</span>
                    </td>
                    <td>{d.attempt_count}</td>
                    <td>
                      <div className="row">
                        <button
                          type="button"
                          className="btn btn-secondary"
                          onClick={() => inspectDelivery(d.id)}
                        >
                          Inspect
                        </button>
                        <button
                          type="button"
                          className="btn"
                          onClick={() => handleReplay(d.id)}
                        >
                          <RotateCcw size={14} /> Replay
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {selected && (
        <div className="card">
          <div className="between" style={{ marginBottom: 10 }}>
            <strong>
              Delivery <span className="mono">{selected.delivery.id}</span>
            </strong>
            <button type="button" className="btn btn-secondary" onClick={() => setSelected(null)}>
              Close
            </button>
          </div>

          <pre
            className="mono"
            style={{
              background: "var(--surface-2)",
              padding: 12,
              borderRadius: 8,
              overflowX: "auto",
              marginTop: 0,
            }}
          >
            {JSON.stringify(selected.delivery.payload ?? {}, null, 2)}
          </pre>

          <h4>Attempt History ({selected.attempts.length})</h4>
          {selected.attempts.length === 0 ? (
            <div style={{ color: "var(--muted)" }}>No attempts recorded yet (waiting on worker).</div>
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>#</th>
                    <th>HTTP Status</th>
                    <th>Latency</th>
                    <th>Error</th>
                    <th>Time</th>
                  </tr>
                </thead>
                <tbody>
                  {selected.attempts.map((a) => (
                    <tr key={a.id}>
                      <td>{a.attempt_number}</td>
                      <td>{a.response_status ?? "—"}</td>
                      <td>{a.response_ms !== null ? `${a.response_ms} ms` : "—"}</td>
                      <td style={{ color: a.error ? "#fca5a5" : "var(--muted)" }}>{a.error ?? "OK"}</td>
                      <td>{new Date(a.created_at).toLocaleString()}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
