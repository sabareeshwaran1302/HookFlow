import { AnalyticsSummary, Delivery, DeliveryAttempt, DeliveryStatus, Endpoint, User } from "./types";

const TOKEN_KEY = "hookflow_token";

export function getStoredToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}

export function setStoredToken(token: string | null): void {
  if (token) {
    localStorage.setItem(TOKEN_KEY, token);
  } else {
    localStorage.removeItem(TOKEN_KEY);
  }
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = getStoredToken();
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...(init.headers as Record<string, string> | undefined),
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  const res = await fetch(path, { ...init, headers });
  if (res.status === 204) {
    return undefined as T;
  }

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error ?? `Request failed (${res.status})`);
  }
  return data as T;
}

export const api = {
  register: (email: string, password: string) =>
    request<{ token: string; user: User }>("/api/auth/register", {
      method: "POST",
      body: JSON.stringify({ email, password }),
    }),

  login: (email: string, password: string) =>
    request<{ token: string; user: User }>("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ email, password }),
    }),

  me: () => request<{ user: User }>("/api/auth/me"),

  listEndpoints: () => request<{ endpoints: Endpoint[] }>("/api/endpoints"),

  createEndpoint: (url: string, description?: string) =>
    request<{ endpoint: Endpoint }>("/api/endpoints", {
      method: "POST",
      body: JSON.stringify({ url, description: description || undefined }),
    }),

  updateEndpoint: (id: string, patch: { isActive?: boolean; rotateSecret?: boolean }) =>
    request<{ endpoint: Endpoint }>(`/api/endpoints/${id}`, {
      method: "PATCH",
      body: JSON.stringify(patch),
    }),

  deleteEndpoint: (id: string) =>
    request<void>(`/api/endpoints/${id}`, { method: "DELETE" }),

  ingestEvent: (type: string, payload: Record<string, unknown>, idempotencyKey: string) =>
    request<{ event: { id: string }; deliveries: Delivery[]; duplicate: boolean }>("/api/events", {
      method: "POST",
      body: JSON.stringify({ type, payload, idempotencyKey }),
    }),

  listDeliveries: (status?: DeliveryStatus) => {
    const query = status ? `?status=${status}` : "";
    return request<{ deliveries: Delivery[] }>(`/api/deliveries${query}`);
  },

  getDelivery: (id: string) =>
    request<{ delivery: Delivery; attempts: DeliveryAttempt[] }>(`/api/deliveries/${id}`),

  replayDelivery: (id: string) =>
    request<{ delivery: Delivery }>(`/api/deliveries/${id}/replay`, { method: "POST" }),

  replayDeadDeliveries: () =>
    request<{ replayedCount: number }>("/api/deliveries/replay-dead", {
      method: "POST",
      body: JSON.stringify({}),
    }),

  getAnalytics: () => request<AnalyticsSummary>("/api/analytics"),
};
