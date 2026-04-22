CREATE TABLE IF NOT EXISTS opt_in_contacts (
  phone TEXT PRIMARY KEY,
  opted_in_at TIMESTAMPTZ,
  opted_out_at TIMESTAMPTZ,
  source TEXT,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS outbound_messages (
  id BIGSERIAL PRIMARY KEY,
  request_id UUID NOT NULL UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  phone TEXT NOT NULL,
  message TEXT NOT NULL,
  zapi_instance_db_id BIGINT,
  zapi_instance_label TEXT,
  zapi_instance_id TEXT,
  campaign_id TEXT,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  http_status INTEGER,
  latency_ms INTEGER,
  request_headers JSONB NOT NULL DEFAULT '{}'::jsonb,
  request_body JSONB NOT NULL DEFAULT '{}'::jsonb,
  response_headers JSONB NOT NULL DEFAULT '{}'::jsonb,
  response_body JSONB NOT NULL DEFAULT '{}'::jsonb,
  error TEXT,
  zapi_zaap_id TEXT,
  zapi_message_id TEXT,
  last_callback_type TEXT,
  last_callback_at TIMESTAMPTZ,
  last_callback_payload JSONB
);

CREATE INDEX IF NOT EXISTS idx_outbound_created_at
  ON outbound_messages (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_outbound_phone
  ON outbound_messages (phone);
CREATE INDEX IF NOT EXISTS idx_outbound_instance_db_id
  ON outbound_messages (zapi_instance_db_id);
CREATE INDEX IF NOT EXISTS idx_outbound_zapi_zaap_id
  ON outbound_messages (zapi_zaap_id);
CREATE INDEX IF NOT EXISTS idx_outbound_zapi_message_id
  ON outbound_messages (zapi_message_id);

CREATE TABLE IF NOT EXISTS webhook_events (
  id BIGSERIAL PRIMARY KEY,
  dedupe_key TEXT NOT NULL UNIQUE,
  received_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  event_type TEXT,
  instance_id TEXT,
  phone TEXT,
  zaap_id TEXT,
  message_id TEXT,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  headers JSONB NOT NULL DEFAULT '{}'::jsonb,
  signature_valid BOOLEAN
);

CREATE INDEX IF NOT EXISTS idx_webhook_received_at
  ON webhook_events (received_at DESC);
CREATE INDEX IF NOT EXISTS idx_webhook_event_type
  ON webhook_events (event_type);
CREATE INDEX IF NOT EXISTS idx_webhook_phone
  ON webhook_events (phone);
CREATE INDEX IF NOT EXISTS idx_webhook_zaap_id
  ON webhook_events (zaap_id);
CREATE INDEX IF NOT EXISTS idx_webhook_message_id
  ON webhook_events (message_id);

CREATE TABLE IF NOT EXISTS zapi_instances (
  id BIGSERIAL PRIMARY KEY,
  label TEXT NOT NULL UNIQUE,
  instance_id TEXT NOT NULL UNIQUE,
  instance_token TEXT NOT NULL,
  client_token TEXT,
  is_active BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_zapi_instances_active
  ON zapi_instances (is_active, created_at DESC);
