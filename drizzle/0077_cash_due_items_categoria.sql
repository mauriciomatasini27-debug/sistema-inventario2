-- Vencimientos de caja con categoría contable del catálogo cerrado (ADR-0142).
ALTER TABLE "cash_due_items"
  ADD COLUMN IF NOT EXISTS "categoria_id" text NOT NULL DEFAULT 'vencimiento';
