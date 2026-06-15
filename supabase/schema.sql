-- Order Verify Call – Supabase schema
-- Run this against your Supabase project:
--   psql "$DATABASE_URL" -f supabase/schema.sql
-- or paste it into the Supabase SQL Editor.

-- Shops table (replaces data.shops from the JSON store)
CREATE TABLE IF NOT EXISTS shops (
  shop              TEXT PRIMARY KEY,                    -- e.g. "my-store.myshopify.com"
  access_token_enc  TEXT NOT NULL DEFAULT '',
  installed_at      TIMESTAMPTZ,
  settings          JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Calls table (replaces data.calls from the JSON store)
CREATE TABLE IF NOT EXISTS calls (
  shop                TEXT NOT NULL REFERENCES shops(shop) ON DELETE CASCADE,
  order_id            TEXT NOT NULL,
  status              TEXT NOT NULL DEFAULT '',
  call_id             TEXT DEFAULT '',
  order_name          TEXT DEFAULT '',
  phone               TEXT DEFAULT '',
  requested_at        TIMESTAMPTZ,
  callback_token_hash TEXT DEFAULT '',
  provider_status     TEXT DEFAULT '',
  last_error          TEXT DEFAULT '',
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (shop, order_id)
);

-- OAuth states table (replaces data.oauthStates from the JSON store)
CREATE TABLE IF NOT EXISTS oauth_states (
  state       TEXT PRIMARY KEY,
  shop        TEXT NOT NULL,
  expires_at  BIGINT NOT NULL
);

-- Index for dashboard: list recent calls for a shop
CREATE INDEX IF NOT EXISTS idx_calls_shop_updated ON calls (shop, updated_at DESC);
