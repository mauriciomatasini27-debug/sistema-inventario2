---
id: ADR-0141
tipo: adr
estado: aceptado
modulos: [ia, panel, whatsapp, planes]
depende_de: [ADR-0045, ADR-0116]
reemplaza: []
reemplazado_por: ""
modifica: [ADR-0045]
modificado_por: []
resumen: |
  El Asistente IA evoluciona de matching por regex sin estado a tool-calling real de solo lectura
  con conversaciones persistidas por tenant y usuario, manteniendo el drawer lateral global como
  superficie UI y compartiendo un único motor de dominio con el canal WhatsApp.
---
# ADR-0141 - Asistente IA con tool-calling de solo lectura, sesiones persistidas y motor compartido

Estado: aceptado. Fecha: 2026-12-17. Fuentes: `GLOSSARY.md`, `ADR-0045`, `ADR-0116`, `src/modules/ia/`.

## Decisión

Se redefine la arquitectura del **Asistente IA** del **Tenant (Comercio)** bajo cinco límites explícitos:

1. **Tool-calling real de solo lectura (sin mutaciones):** se reemplaza el matcher por regex fijo por function/tool calling tipado sobre un catálogo acotado de herramientas de solo lectura. El LLM extrae parámetros (producto, fechas, límites), validados server-side con `tenantId` y rol (`Dueño` vs `Empleado`) inyectados exclusivamente desde la sesión autenticada (nunca desde el modelo). Las acciones se resuelven mediante deep-links a las pantallas del panel.
2. **Aislamiento multi-tenant y separación por rol:** toda lectura en `TENANT_MODE=shared` (`ADR-0116`) exige filtrado explícito por `tenant_id`. Las herramientas se dividen en **operativas** (`Dueño` + `Empleado`: stock disponible, por vencer, precios de venta, deudores de fiado, caja del día/turno) y **financieras/gerenciales** (solo `Dueño`: ventas históricas/comparativas, costos, márgenes, compras a proveedores y facturas de servicios). **Facturación ARCA** y métricas por **Empleado** quedan fuera de esta etapa.
3. **Conversaciones persistidas y consumo de cupo:** las sesiones del panel se persisten en Postgres (`ai_conversations` + `ai_messages` aisladas por `tenant_id` + `user_id`), enviando una ventana de últimos 8 turnos al LLM y reteniendo historial por 30 días. Cada turno del usuario respondido con éxito consume **1 Consulta IA** (sin importar cuántas herramientas internas ejecute, con tope de 3 rondas); errores técnicos y bloqueos de permiso no descuentan cupo.
4. **Drawer lateral global con streaming:** la superficie sigue siendo el drawer lateral accesible desde cualquier pantalla del panel (sin página separada `/panel/asistente`), con acceso directo de 1 clic en el shell, carga lazy de `/api/asistente`, streaming SSE con eventos de progreso por herramienta, Markdown sanitizado, tarjetas de cifras en todas las herramientas y selector compacto de conversaciones recientes.
5. **Motor único compartido con WhatsApp:** `src/modules/ia` sigue siendo el único motor para el panel y para WhatsApp (`src/pages/api/whatsapp/webhook.ts`), diferenciando únicamente el formateador de salida por canal.

## Por qué

- **Tool-calling acotado vs. SQL libre o regex fijo:** el regex anterior ignoraba parámetros (`{}`) y hacía inútil preguntar por productos o períodos concretos; el SQL libre aumenta el riesgo de fugas cross-tenant y queries costosas. El catálogo tipado de solo lectura con `tenantId` inyectado server-side combina flexibilidad conversacional con aislamiento verificable.
- **Drawer global vs. página dedicada:** el comerciante consulta el **Asistente IA** mientras revisa stock, caja o precios; mantener el drawer (ahora con 1 clic, historial y streaming) evita romper el flujo de trabajo y evita duplicar mantenimiento de UI.
- **Motor compartido vs. pipelines separados:** compartir `src/modules/ia` garantiza que el fix de aislamiento cross-tenant, las reglas por rol y la telemetría completa en `ai_usage` (proveedor, modelo, tokens y costo estimado) protejan tanto al panel como a WhatsApp.
