-- GGL-S13 (ADR-0135): ingesta por dirección de reenvío sin OAuth.
CREATE TABLE IF NOT EXISTS "inbound_email_routes" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "email_hmac" text NOT NULL,
  "tenant_id" uuid NOT NULL,
  "activo" boolean DEFAULT true NOT NULL,
  "alerta_rate_limit_at" timestamp,
  "created_at" timestamp DEFAULT now() NOT NULL,
  "updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "inbound_email_routes_email_hmac_activo_idx"
  ON "inbound_email_routes" ("email_hmac")
  WHERE "activo";
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "inbound_email_routes_tenant_activo_idx"
  ON "inbound_email_routes" ("tenant_id")
  WHERE "activo";
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "email_inbound_jobs" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "tenant_id" uuid NOT NULL,
  "route_id" uuid NOT NULL,
  "provider_email_id" text NOT NULL,
  "message_id" text NOT NULL,
  "estado" text DEFAULT 'pendiente' NOT NULL,
  "intentos" integer DEFAULT 0 NOT NULL,
  "run_at" timestamp DEFAULT now() NOT NULL,
  "claimed_at" timestamp,
  "ultimo_error" text,
  "created_at" timestamp DEFAULT now() NOT NULL,
  "updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "email_inbound_jobs_tenant_message_unique"
  ON "email_inbound_jobs" ("tenant_id", "message_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "email_inbound_jobs_route_created_idx"
  ON "email_inbound_jobs" ("route_id", "created_at");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "email_inbound_verification_codes" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "tenant_id" uuid NOT NULL,
  "codigo" text NOT NULL,
  "expira_at" timestamp NOT NULL,
  "consumido_at" timestamp,
  "created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "email_inbound_verification_codes_tenant_idx"
  ON "email_inbound_verification_codes" ("tenant_id", "created_at");
--> statement-breakpoint
ALTER TABLE "email_ingestion_drafts" ADD COLUMN IF NOT EXISTS "attachment_sha256" text;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "email_ingestion_drafts_tenant_sha256_idx"
  ON "email_ingestion_drafts" ("tenant_id", "attachment_sha256");
--> statement-breakpoint
ALTER TABLE "utility_bills" ADD COLUMN IF NOT EXISTS "attachment_sha256" text;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "utility_bills_tenant_sha256_idx"
  ON "utility_bills" ("tenant_id", "attachment_sha256");
