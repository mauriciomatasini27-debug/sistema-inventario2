SET lock_timeout = '5s';
--> statement-breakpoint
ALTER TABLE products
  ADD COLUMN IF NOT EXISTS unidad_venta text NOT NULL DEFAULT 'unidad';
--> statement-breakpoint
UPDATE products
  SET unidad_venta = 'kg'
  WHERE por_peso = true AND unidad_venta = 'unidad';
--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint c
    JOIN pg_class t ON t.oid = c.conrelid
    JOIN pg_namespace n ON n.oid = t.relnamespace
    WHERE n.nspname = current_schema()
      AND t.relname = 'products'
      AND c.conname = 'products_unidad_venta_check'
  ) THEN
    ALTER TABLE products
      ADD CONSTRAINT products_unidad_venta_check
      CHECK (unidad_venta IN ('unidad', 'kg', 'docena')) NOT VALID;
  END IF;
END $$;
--> statement-breakpoint
ALTER TABLE products
  VALIDATE CONSTRAINT products_unidad_venta_check;
--> statement-breakpoint
ALTER TABLE ticket_lines
  ADD COLUMN IF NOT EXISTS unidad_venta text NOT NULL DEFAULT 'unidad';
--> statement-breakpoint
UPDATE ticket_lines tl
  SET unidad_venta = 'kg'
  FROM products p
  WHERE tl.tenant_id = p.tenant_id
    AND tl.product_id = p.id
    AND p.por_peso = true
    AND tl.unidad_venta = 'unidad';
--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint c
    JOIN pg_class t ON t.oid = c.conrelid
    JOIN pg_namespace n ON n.oid = t.relnamespace
    WHERE n.nspname = current_schema()
      AND t.relname = 'ticket_lines'
      AND c.conname = 'ticket_lines_unidad_venta_check'
  ) THEN
    ALTER TABLE ticket_lines
      ADD CONSTRAINT ticket_lines_unidad_venta_check
      CHECK (unidad_venta IN ('unidad', 'kg', 'docena')) NOT VALID;
  END IF;
END $$;
--> statement-breakpoint
ALTER TABLE ticket_lines
  VALIDATE CONSTRAINT ticket_lines_unidad_venta_check;
