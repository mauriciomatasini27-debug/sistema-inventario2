SET lock_timeout = '5s';
--> statement-breakpoint
UPDATE products
  SET unidad_venta = 'kg'
  WHERE por_peso = true AND unidad_venta = 'unidad';
--> statement-breakpoint
UPDATE products
  SET por_peso = (unidad_venta = 'kg')
  WHERE por_peso IS DISTINCT FROM (unidad_venta = 'kg');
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
      AND c.conname = 'products_por_peso_unidad_venta_check'
  ) THEN
    ALTER TABLE products
      ADD CONSTRAINT products_por_peso_unidad_venta_check
      CHECK (por_peso = (unidad_venta = 'kg')) NOT VALID;
  END IF;
END $$;
--> statement-breakpoint
ALTER TABLE products
  VALIDATE CONSTRAINT products_por_peso_unidad_venta_check;
