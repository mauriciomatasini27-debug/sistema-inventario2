-- ADR-0142 (#688): tasas configurables de impuestos y comisiones en puntos base (bp) sobre price_settings por comercio.
ALTER TABLE "price_settings"
  ADD COLUMN IF NOT EXISTS "impuestos_bp" integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "comisiones_bp" integer NOT NULL DEFAULT 0;
