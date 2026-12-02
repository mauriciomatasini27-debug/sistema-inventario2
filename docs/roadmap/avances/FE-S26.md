---
item: FE-S26
estado: hecho
adr: ADR-0018
prd: PRD-FE-01
fecha: 2026-12-02
---
FE-S26 hecho: persistencia cifrada de `fiscal_computers` y `arca_tokens` (`src/lib/repos/fiscal-control.ts`), endurecimiento ADR-0098 (`.returning`, fallback registrado, ambiente validado, unique `(ambiente, alias)` en migración `0060`) y alertas 60/30/7 + runbooks (`#106` / `P106-1`) implementados en `main`; cablear `leerComputadorFiscal` en el provider pasa a `#63` (CSR/certificado WSASS, diferido con ARCA).
