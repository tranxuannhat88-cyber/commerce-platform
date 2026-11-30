-- ==============================================================================
-- HINEX DOT 1 - BILLING IDEMPOTENCY & ROW LOCKING SUPPORT
-- ==============================================================================

-- Ensure at most one invoice can ever be issued per billing_order_id
CREATE UNIQUE INDEX IF NOT EXISTS idx_billing_invoices_order_id_unique
  ON billing_invoices(billing_order_id)
  WHERE billing_order_id IS NOT NULL;

-- Supporting index for locking and querying actor billing orders by payment_status
CREATE INDEX IF NOT EXISTS idx_billing_orders_actor_status
  ON billing_orders(actor_id, payment_status);
