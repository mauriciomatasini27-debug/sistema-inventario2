---
item: ARCA-PR7-MIGRACION-FISCAL
estado: hecho
adr: ADR-0019
prd: PRD-FE-01
fecha: 2026-12-24
---
ARCA-PR7-MIGRACION-FISCAL: agrega columnas de emisor en `fiscal_settings` (`razon_social`, `domicilio_comercial`, `inicio_actividades`, `ingresos_brutos`) y columnas `cbtes_asoc_*` con constraint `CHECK` todo-o-nada en `fiscal_documents` vía migración idempotente `0079_fiscal_emisor_y_cbtes_asoc.sql` con `--> statement-breakpoint`, las persiste/lee en `fiscal-db.ts`, `fiscal-emitir.ts`, `version-settings.ts`, `settings.ts` y `comprobante.ts`, endurece validación de emisor y suma tests de comportamiento y migración.
