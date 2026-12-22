---
item: AUD-FIX-FISCAL-4
estado: hecho
adr: ADR-0127
prd: PRD-AUD-03
fecha: 2026-12-21
---
AUD-FIX-FISCAL-4: corrige el doble `<AlicIva>` y el orden XSD de IVA en `wsfe.ts`, arregla el `ON CONFLICT` de `device_pins` y persiste con aislamiento por tenant la revocación remota leída por `heartbeat.ts`.
