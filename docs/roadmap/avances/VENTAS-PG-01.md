---
item: VENTAS-PG-01
estado: hecho
adr: ADR-0139
prd: PRD-PLAN-01
fecha: 2026-12-30
---
VENTAS-PG-01: migración 0082 (`tenants.atribucion`, `prospects`, `conversion_outbox` y `mp_webhook_events.detalle`), persistencia Postgres DB-first con falla cerrada (`503`) en `conversion_outbox`, degradación best-effort en `prospects`/`tenants.atribucion` y resolución en frío desde webhook MP y `/admin`.
