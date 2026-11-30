-- ADR-0134: el Porcentaje de recargo por defecto es configuración del comercio.
-- Default 3000 bp (30%) para no romper filas existentes ni comercios sin fila.
ALTER TABLE "price_settings" ADD COLUMN IF NOT EXISTS "markup_defecto_bp" integer DEFAULT 3000 NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS "price_settings_tenant_uq" ON "price_settings" ("tenant_id");
