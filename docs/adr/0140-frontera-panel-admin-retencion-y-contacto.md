---
id: ADR-0140
tipo: adr
estado: aceptado
modulos: [admin, tenants, billing, whatsapp]
depende_de: [ADR-0011, ADR-0137, ADR-0138, ADR-0139]
reemplaza: []
reemplazado_por: ""
modifica: [ADR-0011]
modificado_por: []
resumen: |
  Precisa la frontera de privacidad del Panel admin: se mantienen fuera todos los datos de negocio
  del comercio, pero se habilitan telemetría agregada de retención (timestamps y contadores sin
  contenido comercial) y el teléfono de contacto operativo del Prospecto/Dueño para soporte y cierre.
---
# ADR-0140 - Frontera del Panel admin para telemetría agregada de retención y contacto operativo

Estado: aceptado. Fecha: 2026-12-15. Fuentes: `GLOSSARY.md`, `ADR-0011`, `src/db/schema-admin.ts`.

## Decisión

Se mantiene la frontera estricta que prohíbe al **Panel admin** (`/admin`) acceder a datos de negocio de un **Tenant (Comercio)** (ventas, montos de caja, precios, catálogo de productos, stock detallado o clientes finales del comercio), y se precisan dos alcances operativos permitidos explícitamente:

1. **Telemetría agregada de retención:** el panel puede leer timestamps y contadores agregados sin contenido comercial (`ultima_actividad_at`, `cantidad_productos`, `bots_activos`) sincronizados en almacenamiento operativo del panel sin FK directa a tablas de negocio.
2. **Teléfono de contacto operativo:** el panel puede mostrar el teléfono E.164 de contacto comercial del **Prospecto** y del **Dueño** para habilitar la lista de prospectos calientes y el botón directo de WhatsApp (`wa.me/<e164>`), bajo el mismo control de acceso (`ADMIN_ALLOWLIST_SUBS`) y auditoría (`admin_audit_log`) del resto de `/admin`.
3. **Estructura de `/admin`:** la consola se organiza en 4 pestañas (`Finanzas`, `Comercios y Retención`, `Embudo y Prospectos`, `Salud técnica y Costos`), con métricas de MRR proyectado (`activa` + `gracia`, excluyendo pruebas y demos) vs. MRR cobrado real (mes calendario AR), alertas de consumo de Meta sobre `whatsapp_usage` en 800 / 1.000 mensajes mensuales por comercio, y acciones rápidas (`+7d`/`+15d` de prueba, `WhatsApp` y `Sincronizar con MP`).

## Por qué

- **Telemetría agregada vs. queries directas a tablas de negocio:** calcular retención leyendo `sales` o `products` desde `/admin` rompería el aislamiento de `schema-admin.ts` (`ADR-0011`); proyectar solo timestamps y conteos preserva la privacidad del comerciante y permite detectar abandono (+5 días sin actividad) y adopción real.
- **Teléfono operativo explícito vs. opacidad absoluta:** `/admin` ya expone datos de contacto en **Consulta Pro**; habilitar el teléfono E.164 del **Prospecto** y **Dueño** resuelve soporte ante cobros rechazados y cierre de prospectos calientes sin exponer información financiera ni operativa del kiosco.

## Qué cambia

- Definición actualizada de **Panel admin** en `GLOSSARY.md`.
- Proyección de telemetría agregada de adopción/retención y exposición controlada del teléfono de contacto en las APIs de `/admin`.
- Reorganización de `/admin` en 4 pestañas con las métricas de Finanzas, Embudo, Retención, Salud técnica/Costos y acciones rápidas.
