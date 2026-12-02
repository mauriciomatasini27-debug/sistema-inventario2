-- #292: persistir auditoría de asignación de ubicaciones (antes solo en memoria).
-- Idempotente y aditiva; tenant_id obligatorio (ADR-0116).
CREATE TABLE IF NOT EXISTS "location_audit_log" (
	"tenant_id" uuid NOT NULL,
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"sku" text NOT NULL,
	"antes" uuid,
	"despues" uuid NOT NULL,
	"actor" text NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);

CREATE INDEX IF NOT EXISTS "location_audit_log_tenant_sku_idx" ON "location_audit_log" ("tenant_id", "sku", "created_at");
