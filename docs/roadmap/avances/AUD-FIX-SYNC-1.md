---
item: AUD-FIX-SYNC-1
estado: hecho
adr: ADR-0023
prd: PRD-SYNC-01
fecha: 2026-12-21
---
AUD-FIX-SYNC-1: `deviceTieneGrantRevocado` levanta el wipe solo ante un grant activo posterior al último `revocado_en`, y `POST /api/sync/offline-grants` exige desbloqueo y rol dueño con reauth reciente para re-enrolar dispositivos revocados.
