-- Add an explicit internal provider-cost field for Creator model pricing.
-- Existing retail prices and customer balances are unchanged.
ALTER TABLE public.model_price_settings
  ADD COLUMN IF NOT EXISTS provider_cost_idr BIGINT;

ALTER TABLE public.model_price_settings
  DROP CONSTRAINT IF EXISTS model_price_settings_provider_cost_idr_nonnegative;

ALTER TABLE public.model_price_settings
  ADD CONSTRAINT model_price_settings_provider_cost_idr_nonnegative
  CHECK (provider_cost_idr IS NULL OR provider_cost_idr >= 0);
