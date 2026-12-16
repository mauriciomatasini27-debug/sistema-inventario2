---
id: ADR-0139
tipo: adr
estado: aceptado
modulos: [billing, marketing, whatsapp, admin]
depende_de: [ADR-0092, ADR-0138]
reemplaza: []
reemplazado_por: ""
modifica: []
modificado_por: []
resumen: |
  Captura persistente de atribución (ctwa_clid en webhook WhatsApp + cookie first-party 90d en web)
  y despacho asíncrono vía outbox en DB hacia Meta CAPI y Google Data Manager API con doble señal
  de conversión: StartTrial al autorizar preapproval y Subscribe/Purchase al acreditarse el primer Cobro real.
---
# ADR-0139 - Outbox asíncrono de conversiones (Meta CAPI y Google Data Manager API) con doble señal

Estado: aceptado. Fecha: 2026-12-15. Fuentes: `GLOSSARY.md`, `ADR-0138`.

## Decisión

1. **Persistencia de atribución en dos vías:**
   - **Click-to-WhatsApp (Meta):** el webhook de WhatsApp Cloud API extrae `message.referral.ctwa_clid` (y metadatos del anuncio) al crear o actualizar el **Prospecto**.
   - **Web / Google Ads / Google Business Profile:** la landing persiste `utm_*`, `gclid` y `fbclid` en una cookie first-party de 90 días y los asocia al **Prospecto** o al **Tenant (Comercio)** al registrarse por Google OAuth.
2. **Doble señal de conversión frente al `free_trial` de 14 días:**
   - `StartTrial`: se encola al autorizarse el `preapproval` de Mercado Pago (señal rápida de volumen dentro de la ventana de atribución de 7 días de Meta y para acelerar Smart Bidding).
   - `Subscribe` / `Purchase`: se encola con el monto real y datos hasheados del titular (`ctwa_clid` / `gclid` / email / teléfono) únicamente cuando se acredita el primer **Cobro** real aprobado en Mercado Pago.
3. **Outbox asíncrono desacoplado del webhook de MP:** el webhook de Mercado Pago nunca llama de forma síncrona a Meta CAPI ni a Google Data Manager API. En su lugar persiste el evento en una tabla outbox de conversiones; un despachador asíncrono con job de reintentos y backoff procesa la cola y expone los fallos (junto con errores de `mp_webhook_events`) en el **Panel admin**.

## Por qué

- **Doble señal vs. solo Cobro real:** con 14 días de prueba gratuita, el primer **Cobro** real cae fuera de la ventana de atribución por defecto de 7 días en Meta y retrasa el aprendizaje de campañas en Google Ads; emitir `StartTrial` + `Subscribe`/`Purchase` separa optimización temprana de valor real cobrado.
- **Outbox en DB vs. llamada directa en el webhook de MP:** los webhooks de Mercado Pago tienen timeouts estrictos; cualquier lentitud o caída de Meta/Google provocaría reintentos innecesarios de MP o pérdida silenciosa de conversiones, y dificultaría auditar y reintentar fallos desde `/admin`.

## Qué cambia

- Tabla outbox de conversiones con estado, intentos, último error y payload normalizado para Meta CAPI y Google Data Manager API.
- Instalación de Google Tag con Conversiones Mejoradas y cookie first-party de atribución (90 días) en la web.
- Job de despacho/reintento de conversiones y vista de errores + reintento manual en `/admin`.
