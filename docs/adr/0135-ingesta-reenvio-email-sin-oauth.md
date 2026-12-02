---
id: ADR-0135
tipo: adr
estado: aceptado
modulos: [compras, ocr, email]
depende_de: [ADR-0102, ADR-0103, ADR-0005, ADR-0089, PRD-GMAIL-01, MOD-05-CONSUMOS-SERVICIOS]
reemplaza: []
reemplazado_por: ""
modifica: []
modificado_por: []
resumen: |
  Ingesta por reenvío de facturas de servicios sin OAuth de Gmail (GGL-S13 / CS1.8).
  Define Resend Inbound detrás de adaptador, Dirección de reenvío opaca por Comercio, validación SPF/DKIM/ARC,
  cola durable sin contenido, prioridad de adjuntos PDF y deduplicación entre canales por sha256.
---
# ADR-0135 - Ingesta por reenvío sin OAuth (GGL-S13)

Estado: aceptado (Mauri aceptó este texto el 2026-12-02). Fecha: 2026-12-02. Fuentes: `docs/diseno/PRD-GMAIL-01-conexion-google-ingesta-gmail-photos.md` (GGL-S13), `docs/05-compras-servicios-pagos/consumos-servicios.md` (CS1.8, CS9), `docs/adr/0103-ingesta-gmail-watch-history.md`, `GLOSSARY.md`, `src/pages/api/email/webhook.ts`, `src/modules/email/entregabilidad.ts`, `src/modules/integraciones/gmail-sync.ts`, `src/modules/utilities/ingesta_gmail.ts`, `src/db/schema-google.ts`, `src/db/schema-servicios.ts`.

## Decisión

1. **Proveedor inbound, adaptador y webhook liviano**:
   - Se usa **Resend Inbound** en un subdominio MX dedicado (`facturas.<dominio>`) como implementación P1, detrás de un adaptador interno desacoplado (`InboundEmailEvent` / `InboundEmailProvider`) para poder migrar a otro proveedor (ej. Cloudflare Email Routing) sin tocar el dominio.
   - El endpoint `POST /api/email/inbound` verifica la firma Svix sobre el `rawBody` reutilizando `verificar_firma_svix` (`src/modules/email/entregabilidad.ts`) con secreto propio `RESEND_INBOUND_WEBHOOK_SECRET` (fallo cerrado con `503` si falta configuración en producción).
   - El webhook `email.received` de Resend entrega únicamente metadatos (`email_id`, `message_id`, `from`, `to`, `received_for`, `subject` y metadatos de adjuntos), sin cuerpo, headers completos ni bytes de adjuntos. El webhook resuelve la ruta, aplica rate-limit, encola un job liviano y responde `202` rápido (`503` solo si la base no está disponible para permitir reintento).

2. **Dirección de reenvío opaca por Comercio y rotación**:
   - Cada **Comercio** tiene como máximo una **Dirección de reenvío** activa con formato `servicios+<token>@<INBOUND_EMAIL_DOMAIN>`, donde `<token>` es un identificador opaco de alta entropía (16 bytes aleatorios en base32 sin caracteres ambiguos), nunca `tenant_id`, `slug` ni CUIT.
   - La base de control persiste únicamente `HMAC-SHA-256(direccion_normalizada, EMAIL_INBOUND_PEPPER)`, `tenant_id`, `activo` y `created_at` en una tabla dedicada (`inbound_email_routes`).
   - Solo el **Dueño** puede habilitar o rotar la Dirección de reenvío desde `/panel`. Al rotar, la dirección anterior queda `activo = false` de inmediato (sin ventana de gracia), sin afectar borradores ni facturas confirmadas.
   - La resolución del destinatario lee `received_for` (envelope recipient, indispensable para reenvío automático donde el header `To` sigue siendo el correo del Dueño) con fallback a `to`/`bcc`, filtrando por `@INBOUND_EMAIL_DOMAIN`. Si coinciden múltiples Direcciones de reenvío activas en un mismo correo, se encola un job independiente por cada Comercio hasta un tope defensivo de `5` destinos. Si no hay ruta activa, responde `200 { ok: true, ignored: true }` sin dar pistas de enumeración.

3. **Cola durable dedicada sin contenido (CS11.3)**:
   - Como `gmail_ingestion_jobs` exige `connection_id` y `history_id` `NOT NULL`, la **Ingesta por reenvío** usa una tabla de cola dedicada (`email_inbound_jobs`) que guarda únicamente `tenant_id`, `route_id`, `provider_email_id`, `message_id`, estado e intentos — nunca asunto, cuerpo, remitente en claro ni bytes de adjuntos.
   - El worker consulta al proveedor (`GET /emails/receiving/{email_id}` y API de adjuntos) solo al ejecutar el job.

4. **Autenticación del correo (SPF/DKIM/ARC) y filtro de remitentes**:
   - El worker evalúa los resultados de autenticación calculados por el servidor receptor del proveedor (`SPF`, `DKIM`, `DMARC` y `ARC`).
   - Se falla cerrado: se exige al menos `DKIM = pass`, `SPF = pass` o `ARC = pass`. Si todas las señales fallan o faltan, el correo se descarta y se registra `motivo = "auth_email_fallida"` en `email_ingestion_log` sin contenido.
   - En la **Ingesta por reenvío** no se exige coincidencia dura contra `email_ingestion_filters` (a diferencia de la Ingesta Gmail), porque en un reenvío manual el `From` es la casilla del Dueño y no la del emisor de servicios. Los filtros y `service_accounts` se usan solo para sugerir `account_id`; si no hay coincidencia, el borrador queda con `account_id = null` esperando confirmación obligatoria del Dueño.

5. **Confirmación de reenvío automático de Gmail**:
   - Cuando el Dueño configura reenvío automático en Gmail, Google envía un correo de verificación desde `forwarding-noreply@google.com`.
   - Si el worker recibe un correo de `forwarding-noreply@google.com` con `DKIM = pass` o `SPF = pass` de `google.com`, **no** crea borrador de factura: extrae únicamente el código numérico de confirmación (sin guardar el cuerpo ni seguir links) y lo expone en `/panel` con un TTL de `15 minutos` hasta que se consume o vence.

6. **Límites, prioridad de adjuntos y rate-limit**:
   - Mismos tipos y topes de adjunto que `ADR-0103`: `application/pdf`, `image/jpeg`, `image/png`, `image/webp` y `image/heic`, hasta `10 MB` por adjunto, máximo `5` adjuntos inspeccionados por correo. El MIME se valida por **magic bytes** en el servidor; se rechazan ejecutables, archivos comprimidos, HTML y PDFs protegidos con contraseña.
   - **Selección del adjunto (un correo = un borrador en P1)**: se prioriza siempre `application/pdf` por sobre imágenes, y se descartan imágenes inline con `content_id` (`content_disposition = "inline"`) o logos chicos de firma (p. ej. `< 15 KB`) para evitar que un logo en la firma tape a la factura. Si hay más de un adjunto válido, se procesa el primero según esa prioridad y se registra en el log cuántos se ignoraron.
   - **Correos sin adjunto válido**: paridad con `GGL-S10b` (`gmail-sync.ts`). Se intenta `extraer_comprobante` sobre el cuerpo y **solo** si extrae datos de factura se crea borrador con `pideRevision = true` e imagen saneada; cualquier otro correo de texto (avisos, newsletters) se descarta sin borrador con log mínimo.
   - **Rate-limit sin tormenta de reintentos**: tope de `60 correos/hora` por ruta. Al superarlo, el webhook responde **`200 { ok: true, ignored: true }`** (nunca `429`, que dispararía reintentos exponenciales en Resend/Svix) y registra una alerta en `/panel` sugiriendo al Dueño rotar su Dirección de reenvío.

7. **Deduplicación real entre canales (`gmail`, `reenvio`, `whatsapp`)**:
   - En la Ingesta Gmail actual (`src/modules/integraciones/gmail-sync.ts`), `message_id` guarda el ID interno de la Gmail API y no el header RFC 5322 `Message-ID`. Por eso la deduplicación se divide en tres niveles sin reescribir la Ingesta Gmail:
     - **Nivel 1 (intra-canal / idempotencia de webhook)**: `(tenant_id, message_id)` en `email_inbound_jobs`, `email_ingestion_drafts` y `email_ingestion_log` evita reprocesar entregas duplicadas del mismo webhook.
     - **Nivel 2 (inter-canal por contenido)**: hash `sha256` del adjunto seleccionado (`attachment_sha256`), verificado contra `email_ingestion_drafts` y `utility_bills` del mismo Comercio en una ventana de `90 días`. Cubre tanto un correo que entra por Ingesta Gmail y por Ingesta por reenvío, como un reenvío manual del Dueño (que siempre genera un `Message-ID` nuevo) o un comprobante enviado también por WhatsApp.
     - **Nivel 3 (cruce de negocio CS9)**: validación existente por `(tenant_id, account_id, periodo, monto_centavos)` al confirmar el borrador.

8. **Pipeline compartido y trazabilidad**:
   - El worker reutiliza `extraer_comprobante`, `resolver_extraccion` y `procesar_email` (`src/modules/utilities/ingesta_gmail.ts`), guardando `canal = "reenvio"` en `email_ingestion_drafts` y `utility_bills` (ambas columnas son `text`) y `connection_id = null`.
   - Se registra trazabilidad mínima en `email_ingestion_log` (id, dominio del remitente, decisión y motivo, sin contenido) y nunca se confirma una factura ni se crea un egreso sin acción del Dueño.

## Por qué

- **Sin scopes restringidos ni espera de CASA**: permite habilitar ingesta automática y manual de facturas a cualquier Comercio sin depender de la verificación de `gmail.readonly`.
- **Resend Inbound + webhook de metadatos**: evita almacenar cuerpos y adjuntos en la cola, reutiliza `verificar_firma_svix` ya probado en producción y delega la evaluación SPF/DKIM/DMARC al servidor SMTP receptor (protegido contra falsificación de headers).
- **Alias dedicado en vez de filtro duro de remitentes**: hace viable el reenvío manual del Dueño (donde `From` es su propia casilla) sin sacrificar control, porque la confirmación en `/panel` sigue siendo obligatoria y la autenticación SPF/DKIM/ARC falla cerrado.
- **Código de verificación de Gmail con TTL corto**: destraba el reenvío automático de `CS1.8` sin seguir links ni almacenar el contenido del correo.
- **Prioridad a PDF + descarte de logos inline**: evita que firmas corporativas con imágenes chicas opaquen el PDF de la factura bajo la regla de un borrador por correo.
- **`200 ignored` en rate-limit**: corta ráfagas de spam sin provocar tormentas de reintentos Svix.
- **Deduplicación inter-canal por `sha256`**: resuelve la diferencia real entre el ID interno de Gmail API y el `Message-ID` SMTP, y cubre además reenvíos manuales y WhatsApp.

## Qué cambia

- Nuevo endpoint `src/pages/api/email/inbound.ts`, adaptador Resend Inbound y worker de `email_inbound_jobs`.
- Migración SQL nueva (pendiente de aprobación explícita de Mauri al implementar):
  - `inbound_email_routes` en base de control (`email_hmac`, `tenant_id`, `activo`, `created_at`).
  - `email_inbound_jobs` en base de tenant (`tenant_id`, `route_id`, `provider_email_id`, `message_id`, estado, intentos, timestamps).
  - Columna `attachment_sha256` (e índice por `(tenant_id, attachment_sha256)`) en `email_ingestion_drafts` y `utility_bills` (y registro temporal de código de verificación Gmail con TTL de 15 min).
- Ajuste en `guardarBorradorIngesta` (`src/lib/repos/gmail-ingesta.ts`) para aceptar `canal: "gmail" | "reenvio"` y `connectionId: string | null`.
- UI en `/panel` (solo Dueño) para activar/copiar/rotar la Dirección de reenvío, ver el código de verificación de Gmail (TTL 15 min) y mostrar alertas de rate-limit.
- Variables de entorno: `INBOUND_EMAIL_DOMAIN`, `RESEND_INBOUND_WEBHOOK_SECRET`, `EMAIL_INBOUND_PEPPER`.
- Vocabulario canónico agregado en `GLOSSARY.md` (`Dirección de reenvío`, `Ingesta por reenvío`).
- No cambia el flujo de Ingesta Gmail (`ADR-0102`, `ADR-0103`) ni el motor OCR (`ADR-0005`, `ADR-0089`).

## Pendientes

- Configurar el subdominio MX dedicado (`facturas.<dominio>`) y el webhook `email.received` en Resend Inbound antes de habilitar en producción.
- Aprobar la migración SQL (`inbound_email_routes`, `email_inbound_jobs`, `attachment_sha256` y soporte de código de verificación con TTL) al abrir el PR de implementación de `GGL-S13`.
