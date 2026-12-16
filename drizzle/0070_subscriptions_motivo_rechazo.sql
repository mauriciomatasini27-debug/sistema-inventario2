-- P10-108 (ADR-0092): persistencia durable de motivo_rechazo en subscriptions para la cola de cobros rechazados del panel admin.
ALTER TABLE "subscriptions"
  ADD COLUMN IF NOT EXISTS "motivo_rechazo" text;
