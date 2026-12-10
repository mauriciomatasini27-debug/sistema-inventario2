-- P10-109 (ADR-0136): unificación de planes (basico/plus/pro), Plan Pro a medida, Consultas Pro, invitaciones sin email y turno activo por usuario.
UPDATE "tenants" t
SET "plan" = COALESCE(
  (SELECT s."plan_id" FROM "subscriptions" s WHERE s."tenant_id" = t."id" AND s."estado" = 'activa' LIMIT 1),
  'basico'
)
WHERE t."plan" IN ('demo', 'base');
--> statement-breakpoint
ALTER TABLE "tenants"
  ALTER COLUMN "plan" SET DEFAULT 'basico';
--> statement-breakpoint
ALTER TABLE "subscriptions"
  ADD COLUMN IF NOT EXISTS "precio_mensual_ars_custom" integer;
--> statement-breakpoint
ALTER TABLE "subscriptions"
  ADD COLUMN IF NOT EXISTS "cupo_empleados_custom" integer;
--> statement-breakpoint
ALTER TABLE "subscriptions"
  ADD COLUMN IF NOT EXISTS "mp_init_point_pendiente" text;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "pro_inquiries" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "nombre" varchar(120) NOT NULL,
  "comercio" varchar(120) NOT NULL,
  "telefono" varchar(60),
  "email" varchar(320),
  "mensaje" text NOT NULL,
  "estado" text DEFAULT 'nueva' NOT NULL,
  "notas_admin" text,
  "created_at" timestamp DEFAULT now() NOT NULL,
  "updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "invitations"
  ALTER COLUMN "email" DROP NOT NULL;
--> statement-breakpoint
ALTER TABLE "shift_handovers"
  ADD COLUMN IF NOT EXISTS "abierto_por_sub" text;
--> statement-breakpoint
ALTER TABLE "shift_handovers"
  ADD COLUMN IF NOT EXISTS "cerrado_por_sub" text;
--> statement-breakpoint
ALTER TABLE "shift_handovers"
  ADD COLUMN IF NOT EXISTS "pendiente_cierre_dueno" boolean DEFAULT false NOT NULL;
--> statement-breakpoint
ALTER TABLE "tenants" DROP CONSTRAINT IF EXISTS "tenants_plan_canonico_chk";
--> statement-breakpoint
ALTER TABLE "tenants" ADD CONSTRAINT "tenants_plan_canonico_chk" CHECK ("plan" IN ('basico', 'plus', 'pro'));
