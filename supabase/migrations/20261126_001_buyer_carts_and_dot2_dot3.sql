-- ==============================================================================
-- HINEX BUYER CARTS (SERVER-OWNED CROSS-DEVICE CART) + DOT 2 & DOT 3 COLUMNS
-- Safe & idempotent: CREATE TABLE IF NOT EXISTS / ADD COLUMN IF NOT EXISTS.
-- ==============================================================================

CREATE TABLE IF NOT EXISTS buyer_carts (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  store_id TEXT NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  items JSONB NOT NULL DEFAULT '[]'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (user_id, store_id)
);
CREATE INDEX IF NOT EXISTS idx_buyer_carts_user_id ON buyer_carts(user_id);

-- Dot 2: personal QR image URL persisted directly on payment_accounts & buyer payment claims on orders
ALTER TABLE payment_accounts ADD COLUMN IF NOT EXISTS qr_image_url TEXT;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS payment_claim JSONB;
