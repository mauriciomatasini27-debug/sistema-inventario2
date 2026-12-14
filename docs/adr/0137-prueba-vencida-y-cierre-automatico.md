---
id: ADR-0137
tipo: adr
estado: aceptado
modulos: [planes, tenants, billing]
depende_de: [ADR-0047, ADR-0136]
reemplaza: []
reemplazado_por: ""
modifica: []
modificado_por: []
resumen: |
  Ciclo completo de prueba gratuita (14d → 30d → baja → 90d): corte seco al día 15 en fecha AR
  como Prueba vencida evaluada en tiempo real (separada de tenant.estado = "suspendido" por mora),
  30 días en puerta de pago y baja automática al día 45 para iniciar la retención de 90 días.
---
# ADR-0137 - Prueba vencida y cierre automático (ciclo 14d → 30d → baja → 90d)

Estado: aceptado. Fecha: 2026-12-14. Fuentes: `GLOSSARY.md`, `src/modules/planes/prueba.ts`, `src/lib/plan-panel.ts`, `src/modules/tenants/retencion-clientes.ts`.

## Decisión

El ciclo de vida de un **Tenant (Comercio)** real (`!esDemo`) en prueba gratuita sigue cuatro etapas continuas:

1. **Prueba gratuita (14 días):** desde el aprovisionamiento hasta la fecha civil AR de `trialHasta` inclusive (días 1 a 14).
2. **Prueba vencida / puerta de pago (30 días):** a partir del día 15 en fecha AR (corte seco, sin días de gracia extra), evaluado en tiempo real por una regla única de dominio sin mutar `tenant.estado` a `"suspendido"`. Solo una **Suscripción** (Mercado Pago o Manual) con **Estado de cobro** `activa` o `gracia` evita el estado de **Prueba vencida**; una Suscripción `pendiente` (link de pago generado sin confirmar) no extiende la prueba pero conserva visible su enlace de pago para el **Dueño**.
3. **Baja automática (día 45 / `D+30` post-vencimiento):** tras 30 días en **Prueba vencida** sin regularizar, el job diario pasa el comercio a `estado = "baja"` registrando el evento de ciclo de vida `prueba_vencida_baja`.
4. **Retención (90 días):** a partir de la baja rige la política existente de retención de 90 días antes del borrado definitivo de datos (`retencion-clientes`).

Las notificaciones automáticas al **Dueño** se encolan vía `email_outbox` (stream `cuenta`) en `D-3`, día de vencimiento, `D+23` (7 días antes de la baja) y al pasar a `baja`. El **Empleado** nunca ve avisos de cobro ni enlaces de Mercado Pago y recibe un mensaje neutro cuando el comercio está en **Prueba vencida**.

## Por qué

- **Evaluación en tiempo real vs. reutilizar `tenant.estado = "suspendido"`:** reutilizar `"suspendido"` (propio de mora `PA7` o suspensión manual desde el **Panel admin**) mezclaría dos motivos distintos de bloqueo, impediría distinguir en el panel, APIs y soporte si un comercio debe ir a puerta de pago por fin de prueba o por factura impaga, y requeriría un job síncrono para que el corte ocurra exactamente al cambiar el día en hora AR. Evaluar **Prueba vencida** en tiempo real sobre `esDemo`, `trialHasta` en fecha AR y `estadoCobro` garantiza corte exacto a las 00:00 AR del día 15 sin carreras con cron.
- **Corte seco + `pendiente` no extiende:** evita que generar un link de Mercado Pago sin pagarlo sirva para postergar indefinidamente el vencimiento, manteniendo a la vez la UX de retomar el pago pendiente.

## Qué cambia

- Fuente única de verdad pura para **Prueba vencida** (`esPruebaVencida` / `estadoPrueba`) consumida por el panel, `Ajustes → Plan`, middlewares HTTP, bot de WhatsApp, jobs operativos y **Panel admin**.
- Puerta de pago web y bloqueo de APIs/sync/WhatsApp/jobs diferenciando **Dueño** y **Empleado**.
- Job diario para emails del ciclo de prueba (`D-3`, vencimiento, `D+23`) y baja automática a los 30 días de vencimiento.

## Pendientes

- Implementación progresiva en los tickets locales 01 a 08 de `prueba-vencida-cierre`.
