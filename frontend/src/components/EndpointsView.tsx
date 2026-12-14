import { FormEvent, useState } from "react";
import { Copy, Plus, RefreshCw, Send, Trash2 } from "lucide-react";
import { api } from "../api";
import { Endpoint } from "../types";

interface EndpointsViewProps {
  endpoints: Endpoint[];
  onChanged: () => Promise<void>;
}

export function EndpointsView({ endpoints, onChanged }: EndpointsViewProps) {
  const [url, setUrl] = useState("");
  const [description, setDescription] = useState("");
  const [eventType, setEventType] = useState("payment.succeeded");
  const [eventPayload, setEventPayload] = useState('{\n  "amount": 499,\n  "currency": "INR"\n}');
  const [idempotencyKey, setIdempotencyKey] = useState(`evt_${Date.now()}`);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function handleCreateEndpoint(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await api.createEndpoint(url, description);
      setUrl("");
      setDescription("");
      setStatusMessage("Endpoint created with a new HMAC signing secret.");
      await onChanged();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function handleSendEvent(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setStatusMessage(null);
    setBusy(true);
    try {
      const parsedPayload = JSON.parse(eventPayload) as Record<string, unknown>;
      const res = await api.ingestEvent(eventType, parsedPayload, idempotencyKey);
      setStatusMessage(
        res.duplicate
          ? `Idempotency hit: event ${res.event.id} was already ingested.`
          : `Queued ${res.deliveries.length} delivery job(s) for event ${res.event.id}.`,
      );
      setIdempotencyKey(`evt_${Date.now()}`);
      await onChanged();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      {error && <div className="error-box">{error}</div>}
      {statusMessage && (
        <div
          className="card"
          style={{ borderColor: "rgba(16,185,129,0.4)", background: "rgba(16,185,129,0.1)", padding: "10px 14px" }}
        >
          {statusMessage}
        </div>
      )}

      <div className="card">
        <h3 style={{ marginTop: 0 }}>Register Webhook Endpoint</h3>
        <form onSubmit={handleCreateEndpoint} className="row">
          <input
            className="input"
            style={{ flex: "2 1 280px" }}
            type="url"
            required
            placeholder="https://your-app.example.com/webhooks"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
          />
          <input
            className="input"
            style={{ flex: "1 1 180px" }}
            type="text"
            placeholder="Description (optional)"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
          />
          <button className="btn" disabled={busy}>
            <Plus size={16} /> Add Endpoint
          </button>
        </form>
      </div>

      <div className="card">
        <h3 style={{ marginTop: 0 }}>Registered Endpoints ({endpoints.length})</h3>
        {endpoints.length === 0 ? (
          <div style={{ color: "var(--muted)" }}>No endpoints registered yet.</div>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>URL</th>
                  <th>Signing Secret</th>
                  <th>Status</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {endpoints.map((ep) => (
                  <tr key={ep.id}>
                    <td>
                      <div className="mono">{ep.url}</div>
                      {ep.description && (
                        <div style={{ color: "var(--muted)", fontSize: "0.82rem" }}>{ep.description}</div>
                      )}
                    </td>
                    <td className="mono">
                      {ep.secret.slice(0, 14)}...
                      <button
                        type="button"
                        className="btn btn-secondary"
                        style={{ marginLeft: 8, padding: "4px 8px" }}
                        onClick={() => {
                          navigator.clipboard?.writeText(ep.secret);
                          setStatusMessage("Copied endpoint signing secret.");
                        }}
                        title="Copy signing secret"
                      >
                        <Copy size={13} />
                      </button>
                    </td>
                    <td>
                      <span className={`badge ${ep.is_active ? "delivered" : "dead"}`}>
                        {ep.is_active ? "active" : "paused"}
                      </span>
                    </td>
                    <td>
                      <div className="row">
                        <button
                          type="button"
                          className="btn btn-secondary"
                          onClick={async () => {
                            await api.updateEndpoint(ep.id, { isActive: !ep.is_active });
                            await onChanged();
                          }}
                        >
                          {ep.is_active ? "Pause" : "Enable"}
                        </button>
                        <button
                          type="button"
                          className="btn btn-secondary"
                          title="Rotate signing secret"
                          onClick={async () => {
                            await api.updateEndpoint(ep.id, { rotateSecret: true });
                            setStatusMessage("Rotated endpoint signing secret.");
                            await onChanged();
                          }}
                        >
                          <RefreshCw size={14} />
                        </button>
                        <button
                          type="button"
                          className="btn btn-danger"
                          title="Delete endpoint"
                          onClick={async () => {
                            await api.deleteEndpoint(ep.id);
                            await onChanged();
                          }}
                        >
                          <Trash2 size={14} />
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

      <div className="card">
        <h3 style={{ marginTop: 0 }}>Send Test Event</h3>
        <form onSubmit={handleSendEvent}>
          <div className="row" style={{ marginBottom: 10 }}>
            <input
              className="input"
              style={{ flex: "1 1 200px" }}
              required
              value={eventType}
              onChange={(e) => setEventType(e.target.value)}
              placeholder="payment.succeeded"
            />
            <input
              className="input mono"
              style={{ flex: "1 1 220px" }}
              required
              value={idempotencyKey}
              onChange={(e) => setIdempotencyKey(e.target.value)}
              placeholder="Idempotency key"
            />
          </div>
          <textarea
            className="textarea mono"
            rows={4}
            value={eventPayload}
            onChange={(e) => setEventPayload(e.target.value)}
          />
          <div style={{ marginTop: 10 }}>
            <button className="btn" disabled={busy}>
              <Send size={15} /> Ingest Event
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
