SET lock_timeout = '3s';
--> statement-breakpoint
ALTER TABLE "fiscal_settings" ADD COLUMN IF NOT EXISTS "razon_social" text;
--> statement-breakpoint
ALTER TABLE "fiscal_settings" ADD COLUMN IF NOT EXISTS "domicilio_comercial" text;
--> statement-breakpoint
ALTER TABLE "fiscal_settings" ADD COLUMN IF NOT EXISTS "inicio_actividades" text;
--> statement-breakpoint
ALTER TABLE "fiscal_settings" ADD COLUMN IF NOT EXISTS "ingresos_brutos" text;
--> statement-breakpoint
ALTER TABLE "fiscal_documents" ADD COLUMN IF NOT EXISTS "cbtes_asoc_tipo" text;
--> statement-breakpoint
ALTER TABLE "fiscal_documents" ADD COLUMN IF NOT EXISTS "cbtes_asoc_pto_vta" text;
--> statement-breakpoint
ALTER TABLE "fiscal_documents" ADD COLUMN IF NOT EXISTS "cbtes_asoc_nro" bigint;
--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'fiscal_documents_cbtes_asoc_all_or_none'
      AND conrelid = 'public.fiscal_documents'::regclass
  ) THEN
    ALTER TABLE "fiscal_documents"
      ADD CONSTRAINT "fiscal_documents_cbtes_asoc_all_or_none"
      CHECK (
        ("cbtes_asoc_tipo" IS NULL AND "cbtes_asoc_pto_vta" IS NULL AND "cbtes_asoc_nro" IS NULL)
        OR
        (
          "cbtes_asoc_tipo" IS NOT NULL AND btrim("cbtes_asoc_tipo") <> ''
          AND "cbtes_asoc_pto_vta" IS NOT NULL AND btrim("cbtes_asoc_pto_vta") <> ''
          AND "cbtes_asoc_nro" IS NOT NULL AND "cbtes_asoc_nro" > 0
        )
      );
  END IF;
END $$;
--> statement-breakpoint
RESET lock_timeout;
