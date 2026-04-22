import pg from "pg";
import dotenv from "dotenv";

dotenv.config();

const useSsl = String(process.env.DB_SSL || "false").toLowerCase() === "true";

export const pool = new pg.Pool({
  host: process.env.DB_HOST || "db",
  port: Number(process.env.DB_PORT || 5432),
  database: process.env.DB_NAME || "zapi",
  user: process.env.DB_USER || "zapi",
  password: process.env.DB_PASSWORD || "zapi_pass_change_me",
  ssl: useSsl ? { rejectUnauthorized: false } : false
});

export async function query(text, params = []) {
  return pool.query(text, params);
}

export async function ensureSchema() {
  await query(`
    CREATE TABLE IF NOT EXISTS zapi_instances (
      id BIGSERIAL PRIMARY KEY,
      label TEXT NOT NULL UNIQUE,
      instance_id TEXT NOT NULL UNIQUE,
      instance_token TEXT NOT NULL,
      client_token TEXT,
      is_active BOOLEAN NOT NULL DEFAULT FALSE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);

  await query(`
    CREATE INDEX IF NOT EXISTS idx_zapi_instances_active
    ON zapi_instances (is_active, created_at DESC)
  `);

  await query(`
    ALTER TABLE outbound_messages
    ADD COLUMN IF NOT EXISTS zapi_instance_db_id BIGINT
  `);
  await query(`
    ALTER TABLE outbound_messages
    ADD COLUMN IF NOT EXISTS zapi_instance_label TEXT
  `);
  await query(`
    ALTER TABLE outbound_messages
    ADD COLUMN IF NOT EXISTS zapi_instance_id TEXT
  `);
}
