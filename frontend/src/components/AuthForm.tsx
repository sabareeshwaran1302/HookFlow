import { FormEvent, useState } from "react";
import { Webhook } from "lucide-react";
import { api, setStoredToken } from "../api";
import { User } from "../types";

interface AuthFormProps {
  onSuccess: (user: User) => void;
}

export function AuthForm({ onSuccess }: AuthFormProps) {
  const [mode, setMode] = useState<"login" | "register">("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const res =
        mode === "login"
          ? await api.login(email, password)
          : await api.register(email, password);
      setStoredToken(res.token);
      onSuccess(res.user);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="auth-wrap">
      <div className="card">
        <div className="row" style={{ marginBottom: 14 }}>
          <div className="brand-badge">
            <Webhook size={18} />
          </div>
          <div>
            <div style={{ fontWeight: 700, fontSize: "1.15rem" }}>HookFlow</div>
            <div style={{ color: "var(--muted)", fontSize: "0.85rem" }}>
              Reliable webhook delivery console
            </div>
          </div>
        </div>

        {error && <div className="error-box">{error}</div>}

        <form onSubmit={handleSubmit}>
          <div style={{ marginBottom: 12 }}>
            <label className="kpi-label" htmlFor="email">
              Email
            </label>
            <input
              id="email"
              className="input"
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@example.com"
            />
          </div>
          <div style={{ marginBottom: 16 }}>
            <label className="kpi-label" htmlFor="password">
              Password (min 8 chars)
            </label>
            <input
              id="password"
              className="input"
              type="password"
              required
              minLength={8}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••"
            />
          </div>
          <button className="btn" style={{ width: "100%", justifyContent: "center" }} disabled={busy}>
            {busy ? "Please wait..." : mode === "login" ? "Sign in" : "Create account"}
          </button>
        </form>

        <div style={{ marginTop: 14, textAlign: "center", fontSize: "0.9rem", color: "var(--muted)" }}>
          {mode === "login" ? "New to HookFlow? " : "Already have an account? "}
          <button
            type="button"
            className="btn-secondary"
            style={{ border: "none", background: "transparent", color: "#60a5fa", cursor: "pointer" }}
            onClick={() => {
              setMode(mode === "login" ? "register" : "login");
              setError(null);
            }}
          >
            {mode === "login" ? "Register" : "Sign in"}
          </button>
        </div>
      </div>
    </div>
  );
}
