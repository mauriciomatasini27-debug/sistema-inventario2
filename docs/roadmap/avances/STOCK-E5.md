---
item: STOCK-E5
estado: hecho
adr: ADR-0114
prd: PRD-STOCK-01
fecha: 2026-12-02
---
STOCK-E5 hecho: alta de códigos en `/panel/stock` (STOCK-S19), edición/baja inline en `TablaCatalogo` y `PATCH /api/products` con `codigo` (dedupe por PK `(tenant_id, codigo)` con 409 y normalización a mayúsculas, `""` limpia) y validación de dígito verificador EAN-8/EAN-13 en cliente y API (`tests/stock-e5-codigo-edicion.test.ts`).
