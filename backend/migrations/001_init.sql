-- HookFlow initial schema (PostgreSQL 13+)
-- Read docs/lessons/02-database-design.md for why each table exists.

CREATE TABLE users (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email         TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,                 -- never store the real password
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- A URL where a user wants to receive events.
CREATE TABLE endpoints (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  url         TEXT NOT NULL,
  description TEXT,
  secret      TEXT NOT NULL,                   -- used later to sign requests (HMAC)
  is_active   BOOLEAN NOT NULL DEFAULT true,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_endpoints_user ON endpoints(user_id);

-- Something that happened in the sender's app, e.g. "payment.succeeded".
CREATE TABLE events (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type            TEXT NOT NULL,
  payload         JSONB NOT NULL,              -- the event data, as JSON
  idempotency_key TEXT NOT NULL,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (user_id, idempotency_key)            -- same key twice = same event, stored once
);
CREATE INDEX idx_events_user_created ON events(user_id, created_at DESC);

-- One event going to one endpoint. An event with 3 endpoints has 3 deliveries.
CREATE TABLE deliveries (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id        UUID NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  endpoint_id     UUID NOT NULL REFERENCES endpoints(id) ON DELETE CASCADE,
  status          TEXT NOT NULL DEFAULT 'pending'
                  CHECK (status IN ('pending', 'delivered', 'retrying', 'dead')),
  attempt_count   INTEGER NOT NULL DEFAULT 0,
  next_attempt_at TIMESTAMPTZ,                 -- when the worker should try again
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (event_id, endpoint_id)
);
CREATE INDEX idx_deliveries_due ON deliveries(status, next_attempt_at);

-- Every single try, kept forever so the dashboard can show history.
CREATE TABLE delivery_attempts (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  delivery_id     UUID NOT NULL REFERENCES deliveries(id) ON DELETE CASCADE,
  attempt_number  INTEGER NOT NULL,
  response_status INTEGER,                     -- NULL if the receiver never answered
  response_ms     INTEGER,
  error           TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_attempts_delivery ON delivery_attempts(delivery_id);
