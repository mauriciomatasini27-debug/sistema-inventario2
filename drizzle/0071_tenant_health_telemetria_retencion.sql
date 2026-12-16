-- ADR-0140: telemetría agregada de retención en tenant_health_signals (sin FK a tablas de negocio).
ALTER TABLE "tenant_health_signals"
  ADD COLUMN IF NOT EXISTS "ultima_actividad_at" timestamp,
  ADD COLUMN IF NOT EXISTS "cantidad_productos" integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "bots_activos" integer NOT NULL DEFAULT 0;
