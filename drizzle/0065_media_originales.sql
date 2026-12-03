-- GGL-E4 (ADR-0104): almacenamiento propio de Originales en R2 y estado de Copia en Photos.
CREATE TABLE IF NOT EXISTS "media_originales" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "tenant_id" uuid NOT NULL,
  "sha256" text NOT NULL,
  "content_type" text NOT NULL,
  "bytes" integer NOT NULL CHECK ("bytes" > 0),
  "object_key" text NOT NULL,
  "modulo_origen" text NOT NULL,
  "utility_bill_id" uuid,
  "photos_media_item_id" text,
  "photos_album_id" text,
  "photos_estado" text CHECK ("photos_estado" IS NULL OR "photos_estado" IN ('pendiente', 'copiado', 'fallido', 'omitido')),
  "photos_intentos" integer DEFAULT 0 NOT NULL,
  "photos_ultimo_error" text,
  "created_at" timestamp DEFAULT now() NOT NULL,
  "updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "media_originales_tenant_object_key_unique"
  ON "media_originales" ("tenant_id", "object_key");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "media_originales_tenant_sha256_idx"
  ON "media_originales" ("tenant_id", "sha256");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "media_originales_tenant_utility_bill_idx"
  ON "media_originales" ("tenant_id", "utility_bill_id");
