---
item: TRIAL-10D-P2
estado: hecho
fecha: 2026-12-21
---
TRIAL-10D-P2: extensión condicional automática de +4 días al activar el comercio (migración 0078 `tenants.trial_extendido_en`), hardening multi-instancia/MP y alineación de copy y páginas legales a 10 días (+4 días extra).

## Decisión
- Migración `0078_tenants_trial_extendido_en.sql` (con `lock_timeout = '3s'` y entrada sincronizada en `drizzle/meta/_journal.json`) agrega `trial_extendido_en timestamp` a `tenants` para garantizar idempotencia atómica (`WHERE trial_extendido_en IS NULL RETURNING ...`).
- `extenderTrialTenantControl` devuelve una unión discriminada (`extendido` | `ya_extendido` | `sin_db` | `error`) y `rehidratar-membresia.ts` sincroniza `trialHasta` y `trialExtendidoEn` también cuando el tenant ya estaba en caché, evitando split-brain y stale cache multi-instancia.
- Nuevo módulo puro `src/modules/planes/trial-extension.ts` (`evaluarExtensionTrial`): otorga +4 días exactos una sola vez por fecha calendario AR (`FechaAR`) si el comercio está en `estadoCobro === "prueba"` vigente (no demo, sin preapproval MP), exigiendo WhatsApp verificado del comercio + 1 hito adicional (`>= 5` productos o `>= 1` proveedor).
- `GET /api/onboarding/estado` ejecuta la persistencia DB-first solo para `m.rol === "dueno"`, verifica WhatsApp del dueño/comercio y expone `trial_extension` (el banner visual de progreso en el panel queda para el siguiente PR).
- `prueba-ciclo.ts` deduplica `d_menos_3` por tenant+hito para evitar doble email cuando se extiende el trial.
- Se alinea el copy y las páginas legales (`business.ts`, `alta.astro`, `terminos.astro`, `privacidad.astro`, `eliminar-datos.astro`, `plan-panel.ts`, `AjustesPlan.astro`, `bot-ventas.ts`, `provision-prospecto.ts`, `tenant-context.ts`) a `10 días (+4 días extra)` con cortes explícitos Día 11 / Día 15 y bajas Día 41 / Día 45.
