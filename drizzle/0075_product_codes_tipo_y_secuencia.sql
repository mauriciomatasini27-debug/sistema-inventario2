-- P10-119: tipo y multiplicador en product_codes, índice (tenant_id, sku) y secuencia de códigos internos por comercio.
ALTER TABLE "product_codes" ADD COLUMN IF NOT EXISTS "tipo" text NOT NULL DEFAULT 'unidad';
ALTER TABLE "product_codes" ADD COLUMN IF NOT EXISTS "multiplicador" integer NOT NULL DEFAULT 1;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'product_codes_multiplicador_positivo_chk'
  ) THEN
    ALTER TABLE "product_codes"
      ADD CONSTRAINT "product_codes_multiplicador_positivo_chk" CHECK ("multiplicador" >= 1);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS "product_codes_tenant_sku_idx" ON "product_codes" ("tenant_id", "sku");

CREATE TABLE IF NOT EXISTS "tenant_code_sequences" (
  "tenant_id" uuid PRIMARY KEY,
  "next_code" integer NOT NULL DEFAULT 1001,
  "updated_at" timestamp with time zone NOT NULL DEFAULT now()
);
