-- P10-108 (ADR-0092): persistencia durable de estado de cobro, próximo cobro, mora y plan_id en vínculo MP.
ALTER TABLE IF EXISTS "subscriptions"
  ADD COLUMN IF NOT EXISTS "estado_cobro" text DEFAULT 'activa' NOT NULL;
--> statement-breakpoint
ALTER TABLE IF EXISTS "subscriptions"
  ADD COLUMN IF NOT EXISTS "proximo_cobro" timestamp;
--> statement-breakpoint
ALTER TABLE IF EXISTS "subscriptions"
  ADD COLUMN IF NOT EXISTS "fecha_primer_rechazo" timestamp;
--> statement-breakpoint
ALTER TABLE IF EXISTS "mp_preapproval_tenants"
  ADD COLUMN IF NOT EXISTS "plan_id" text;
