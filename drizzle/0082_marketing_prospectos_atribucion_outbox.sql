SET lock_timeout = '5s';
--> statement-breakpoint
ALTER TABLE "tenants"
  ADD COLUMN IF NOT EXISTS "atribucion" jsonb;
--> statement-breakpoint
ALTER TABLE "mp_webhook_events"
  ADD COLUMN IF NOT EXISTS "detalle" text;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "prospects" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "telefono_e164" text NOT NULL UNIQUE,
  "estado" text NOT NULL DEFAULT 'nuevo'
    CHECK ("estado" IN ('nuevo', 'demo_vista', 'link_mp_enviado', 'prueba_iniciada', 'convertido', 'perdido')),
  "paso_bot" text NOT NULL DEFAULT 'inicio'
    CHECK ("paso_bot" IN ('inicio', 'esperando_nombre', 'esperando_rubro', 'esperando_demo_resumen', 'demo_completada', 'esperando_email', 'email_capturado', 'link_mp_enviado', 'consulta_pro_enviada')),
  "nombre" text,
  "rubro" text,
  "plan_elegido" text
    CHECK ("plan_elegido" IS NULL OR "plan_elegido" IN ('basico', 'plus', 'pro')),
  "email" text,
  "consulta_pro_id" uuid,
  "preapproval_id" text,
  "preapproval_init_point" text,
  "tenant_id" uuid,
  "ctwa_clid" text,
  "anuncio_metadatos" jsonb,
  "utm_source" text,
  "utm_medium" text,
  "utm_campaign" text,
  "utm_content" text,
  "utm_term" text,
  "gclid" text,
  "fbclid" text,
  "demo_vista_en" timestamp with time zone,
  "primer_contacto_en" timestamp with time zone NOT NULL DEFAULT now(),
  "ultimo_contacto_en" timestamp with time zone NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "prospects_preapproval_id_idx"
  ON "prospects" ("preapproval_id")
  WHERE "preapproval_id" IS NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "prospects_tenant_id_idx"
  ON "prospects" ("tenant_id")
  WHERE "tenant_id" IS NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "prospects_estado_ultimo_contacto_idx"
  ON "prospects" ("estado", "ultimo_contacto_en" DESC);
--> statement-breakpoint
ALTER TABLE "prospects" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "conversion_outbox" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "clave_idempotencia" text NOT NULL UNIQUE,
  "destino" text NOT NULL
    CHECK ("destino" IN ('meta_capi', 'google_data_manager')),
  "tipo_evento" text NOT NULL
    CHECK ("tipo_evento" IN ('StartTrial', 'Subscribe_Purchase')),
  "payload" jsonb NOT NULL,
  "estado" text NOT NULL DEFAULT 'pendiente'
    CHECK ("estado" IN ('pendiente', 'enviado', 'error')),
  "intentos" integer NOT NULL DEFAULT 0,
  "proximo_reintento_en" timestamp with time zone,
  "ultimo_error" text,
  "creado_en" timestamp with time zone NOT NULL DEFAULT now(),
  "actualizado_en" timestamp with time zone NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "conversion_outbox_pendientes_idx"
  ON "conversion_outbox" ("destino", "estado", "proximo_reintento_en", "creado_en");
--> statement-breakpoint
ALTER TABLE "conversion_outbox" ENABLE ROW LEVEL SECURITY;
