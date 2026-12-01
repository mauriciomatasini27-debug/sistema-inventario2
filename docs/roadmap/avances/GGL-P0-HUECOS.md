---
item: GGL-P0-HUECOS
estado: hecho
adr: ADR-0103
prd: PRD-GMAIL-01
fecha: 2026-12-01
---
GGL-P0-HUECOS hecho: cerrados los cinco huecos P0 de la ingesta Gmail entre ADR-0103 y el código: dedupe por `messageId` en `encolarIngesta` (`src/lib/repos/gmail-cola.ts`), evento `filtros_actualizados` en `gmail_connection_events` (`src/lib/repos/gmail-ingesta.ts:100`), labels configurables para `users.watch` (`src/jobs/gmail.ts`), rechazo temprano 409 de casilla ya activa en otro comercio (`src/lib/repos/gmail-watch.ts`) y schedulers de `gmail-watch-renewer` cada 24 h y `gmail-poll` cada 15 min (`.github/workflows/gmail-watch-renewer.yml`, `.github/workflows/gmail-poll.yml`).
