-- Catálogo maestro global de productos (EAN/GTIN-14) de solo lectura para adopción Copy-on-Scan.
CREATE TABLE IF NOT EXISTS "catalog_master_products" (
  "gtin14" text PRIMARY KEY,
  "ean" text NOT NULL,
  "nombre" text NOT NULL,
  "marca" text,
  "descripcion_completa" text,
  "sector" text NOT NULL DEFAULT 'general',
  "contenido_neto" text,
  "controla_vencimiento" boolean NOT NULL DEFAULT false,
  "por_peso" boolean NOT NULL DEFAULT false,
  "rubros" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "fuente" text NOT NULL DEFAULT 'curado',
  "source_url" text,
  "actualizado_en" timestamp with time zone NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS "catalog_master_products_ean_idx" ON "catalog_master_products" ("ean");

-- Tabla aislada para Open Food Facts (licencia ODbL 1.0 / DbCL 1.0) separada de SEPA y datos de tenants.
CREATE TABLE IF NOT EXISTS "catalog_master_off" (
  "gtin14" text PRIMARY KEY,
  "ean" text NOT NULL,
  "nombre" text NOT NULL,
  "marca" text,
  "descripcion_completa" text,
  "sector" text NOT NULL DEFAULT 'general',
  "contenido_neto" text,
  "controla_vencimiento" boolean NOT NULL DEFAULT true,
  "por_peso" boolean NOT NULL DEFAULT false,
  "source_url" text,
  "actualizado_en" timestamp with time zone NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS "catalog_master_off_ean_idx" ON "catalog_master_off" ("ean");
