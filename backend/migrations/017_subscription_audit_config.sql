ALTER TABLE platform_subscription_audit
  ADD COLUMN previous_config JSONB,
  ADD COLUMN new_config JSONB;
