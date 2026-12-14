export interface User {
  id: string;
  email: string;
  created_at: string;
}

export interface Endpoint {
  id: string;
  user_id: string;
  url: string;
  description: string | null;
  secret: string;
  is_active: boolean;
  created_at: string;
}

export type DeliveryStatus = "pending" | "delivered" | "retrying" | "dead";

export interface Delivery {
  id: string;
  event_id: string;
  endpoint_id: string;
  status: DeliveryStatus;
  attempt_count: number;
  next_attempt_at: string | null;
  created_at: string;
  event_type: string;
  idempotency_key: string;
  endpoint_url: string;
  payload?: Record<string, unknown>;
}

export interface DeliveryAttempt {
  id: string;
  delivery_id: string;
  attempt_number: number;
  response_status: number | null;
  response_ms: number | null;
  error: string | null;
  created_at: string;
}

export interface AnalyticsSummary {
  totalEvents: number;
  endpoints: { total: number; active: number };
  deliveries: {
    total: number;
    delivered: number;
    pending: number;
    retrying: number;
    dead: number;
  };
  successRate: number;
  avgResponseMs: number | null;
  p95ResponseMs: number | null;
}
