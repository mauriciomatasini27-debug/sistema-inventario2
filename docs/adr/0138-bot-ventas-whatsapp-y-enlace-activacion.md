---
id: ADR-0138
tipo: adr
estado: aceptado
modulos: [whatsapp, planes, tenants, auth]
depende_de: [ADR-0041, ADR-0091, ADR-0092, ADR-0136, ADR-0137]
reemplaza: []
reemplazado_por: ""
modifica: []
modificado_por: []
resumen: |
  Bot de ventas determinístico sobre el número central único de WhatsApp (ADR-0091) con checkout
  directo de Mercado Pago (preapproval + free_trial 14d) y Enlace de activación de un solo uso
  para vincular Google OAuth (Dueño) y el teléfono en whatsapp_identities sin exigir registro previo.
---
# ADR-0138 - Bot de ventas en número central y Enlace de activación hacia Google OAuth

Estado: aceptado. Fecha: 2026-12-15. Fuentes: `GLOSSARY.md`, `ADR-0091`, `ADR-0136`, `ADR-0137`.

## Decisión

1. **Mismo número central de WhatsApp:** el bot de ventas corre sobre el número central único de Meta Cloud API (`ADR-0091`). El comando `VINCULAR` mantiene prioridad para **Dueños** y **Empleados** existentes; cualquier número no vinculado en `whatsapp_identities` entra al flujo comercial como **Prospecto**.
2. **Flujo determinístico con captura de email:** el bot guía con botones interactivos (sin costo de LLM): captura nombre y rubro, envía una demo simulada (alerta de stock + resumen de ventas), ofrece elegir `Básico` o `Plus` (derivando necesidades mayores a **Consulta Pro**), pide el email del titular y genera el `preapproval` de Mercado Pago con `free_trial` de 14 días.
3. **Puente hacia Google OAuth (`Enlace de activación`):** al autorizarse el `preapproval`, el backend crea el **Tenant (Comercio)** pendiente de reclamo con su **Suscripción** y envía por WhatsApp un **Enlace de activación** de un solo uso (mismo patrón que `Invitación de empleado`, `ADR-0136`). Al iniciar sesión con Google OAuth desde ese enlace, el usuario queda vinculado como **Dueño** (`owner_google_sub`) y su número queda pre-vinculado en `whatsapp_identities`.
4. **Convivencia de pruebas y notificaciones:** la prueba gratuita sin tarjeta desde la web (**Prueba vencida**, `ADR-0137`) convive con la prueba respaldada por `preapproval` de MP desde el bot. Los mensajes proactivos fuera de la ventana de 24h (bienvenida tardía y avisos de **Cobro** rechazado) usan plantillas aprobadas categoría `UTILITY` en `WHATSAPP_PLANTILLAS_APROBADAS`. Un job diario (`POST /api/jobs/reconciliar-mp`) y un botón manual en `/admin` ejecutan la misma lógica idempotente del webhook de MP como respaldo.

## Por qué

- **Un único número vs. segunda línea WABA:** evita trámites, webhooks y reputación fragmentada de una segunda línea de WhatsApp Business mientras `VINCULAR` siga teniendo prioridad explícita sobre el flujo comercial.
- **Enlace de activación vs. exigir Google OAuth antes de pagar:** obligar al **Prospecto** a salir de WhatsApp para registrarse en la web antes del checkout rompe la conversión directa del chat; el enlace de un solo uso preserva la autenticación exclusiva por Google OAuth sin sumar contraseñas ni magic links paralelos.
- **Flujo determinístico vs. IA conversacional abierta:** garantiza costo $0 de inferencia por prospecto, tiempos predecibles y medición exacta de cada etapa del embudo.

## Qué cambia

- Entidad **Prospecto** con estado de embudo (`nuevo | demo_vista | link_mp_enviado | prueba_iniciada | convertido | perdido`) y datos de contacto/atribución.
- Soporte de `free_trial` (14 días) en `cuerpoPreaprobacionMp` y soporte de `Tenant (Comercio)` pendiente de reclamo mediante **Enlace de activación**.
- Plantillas `UTILITY` de Meta para bienvenida y **Cobro** rechazado, más job diario y acción manual de reconciliación con Mercado Pago.
