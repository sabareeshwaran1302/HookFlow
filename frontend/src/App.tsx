import { useCallback, useEffect, useState } from "react";
import { Activity, LogOut, RefreshCw, Server, Webhook } from "lucide-react";
import { api, getStoredToken, setStoredToken } from "./api";
import { AnalyticsView } from "./components/AnalyticsView";
import { AuthForm } from "./components/AuthForm";
import { DeliveriesView } from "./components/DeliveriesView";
import { EndpointsView } from "./components/EndpointsView";
import { AnalyticsSummary, Delivery, DeliveryStatus, Endpoint, User } from "./types";

type Tab = "analytics" | "endpoints" | "deliveries";

export function App() {
  const [user, setUser] = useState<User | null>(null);
  const [checkingAuth, setCheckingAuth] = useState(true);
  const [tab, setTab] = useState<Tab>("analytics");
  const [analytics, setAnalytics] = useState<AnalyticsSummary | null>(null);
  const [endpoints, setEndpoints] = useState<Endpoint[]>([]);
  const [deliveries, setDeliveries] = useState<Delivery[]>([]);
  const [statusFilter, setStatusFilter] = useState<DeliveryStatus | "all">("all");
  const [error, setError] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    try {
      setError(null);
      const [a, e, d] = await Promise.all([
        api.getAnalytics(),
        api.listEndpoints(),
        api.listDeliveries(statusFilter === "all" ? undefined : statusFilter),
      ]);
      setAnalytics(a);
      setEndpoints(e.endpoints);
      setDeliveries(d.deliveries);
    } catch (err) {
      setError((err as Error).message);
    }
  }, [statusFilter]);

  useEffect(() => {
    const token = getStoredToken();
    if (!token) {
      setCheckingAuth(false);
      return;
    }
    api
      .me()
      .then((res) => setUser(res.user))
      .catch(() => setStoredToken(null))
      .finally(() => setCheckingAuth(false));
  }, []);

  useEffect(() => {
    if (user) {
      loadData();
    }
  }, [user, loadData]);

  if (checkingAuth) {
    return <div className="app-shell">Checking session...</div>;
  }

  if (!user) {
    return <AuthForm onSuccess={setUser} />;
  }

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand">
          <div className="brand-badge">
            <Webhook size={18} />
          </div>
          <span>HookFlow</span>
        </div>

        <div className="row">
          <span style={{ color: "var(--muted)", fontSize: "0.9rem" }}>{user.email}</span>
          <button type="button" className="btn btn-secondary" onClick={loadData}>
            <RefreshCw size={15} /> Refresh
          </button>
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => {
              setStoredToken(null);
              setUser(null);
            }}
          >
            <LogOut size={15} /> Sign out
          </button>
        </div>
      </header>

      <nav className="tabs">
        <button
          type="button"
          className={`tab-btn ${tab === "analytics" ? "active" : ""}`}
          onClick={() => setTab("analytics")}
        >
          <Activity size={16} /> Analytics
        </button>
        <button
          type="button"
          className={`tab-btn ${tab === "endpoints" ? "active" : ""}`}
          onClick={() => setTab("endpoints")}
        >
          <Server size={16} /> Endpoints & Test
        </button>
        <button
          type="button"
          className={`tab-btn ${tab === "deliveries" ? "active" : ""}`}
          onClick={() => setTab("deliveries")}
        >
          <Webhook size={16} /> Deliveries & Dead-Letter
        </button>
      </nav>

      {error && <div className="error-box">{error}</div>}

      {tab === "analytics" && <AnalyticsView analytics={analytics} />}
      {tab === "endpoints" && <EndpointsView endpoints={endpoints} onChanged={loadData} />}
      {tab === "deliveries" && (
        <DeliveriesView
          deliveries={deliveries}
          statusFilter={statusFilter}
          onFilterChange={setStatusFilter}
          onChanged={loadData}
        />
      )}
    </div>
  );
}
export default App;
