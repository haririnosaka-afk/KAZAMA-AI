-- Add an at-most-once marker for successful QRIS top-up monitoring messages.
ALTER TABLE public.casaku_payment_orders
  ADD COLUMN IF NOT EXISTS monitoring_notified_at timestamptz NULL;
