---
id: ADR-0135
tipo: adr
estado: propuesto
modulos: [compras, ocr, email]
depende_de: [ADR-0102, ADR-0103, ADR-0005, ADR-0089, PRD-GMAIL-01, MOD-05-CONSUMOS-SERVICIOS]
reemplaza: []
reemplazado_por: ""
modifica: []
modificado_por: []
resumen: |
  Ingesta de facturas de servicios por dirección de reenvío propia sin OAuth de Gmail (GGL-S13 / CS1.8).
  Define ruta webhook firmada, alias opaco por tenant, validación SPF/DKIM/ARC, límites y deduplicación entre canales.
---
# ADR-0135 - Ingesta por dirección de reenvío sin OAuth (GGL-S13)

Estado: propuesto. Fecha: 2026-12-02. Fuentes: `docs/diseno/PRD-GMAIL-01-conexion-google-ingesta-gmail-photos.md` (GGL-S13), `docs/05-compras-servicios-pagos/consumos-servicios.md` (CS1.8, CS9), `docs/adr/0103-ingesta-gmail-watch-history.md`, `src/pages/api/email/webhook.ts`, `src/modules/email/entregabilidad.ts`, `src/modules/utilities/ingesta_gmail.ts`, `src/db/schema-google.ts`.

## Decisión

1. **Ruta de entrada y proveedor inbound**:
   - Se habilita un endpoint `POST /api/email/inbound` que recibe correos entrantes parseados vía webhook HTTPS desde el proveedor de correo entrante (Resend Inbound por defecto, reutilizando el esquema de verificación Svix de `src/pages/api/email/webhook.ts` y `verificar_firma_svix` en `src/modules/email/entregabilidad.ts` con secreto propio `RESEND_INBOUND_WEBHOOK_SECRET`, fail-closed en producción si falta).
   - El adaptador de entrada normaliza el sobre a un DTO interno (`InboundEmailEvent`: `recipientAlias`, `messageId`, `from`, `subject`, `authenticationResults`, `attachments`, `textBody`) para no acoplar el dominio de ingesta al payload de un proveedor único.
   - Responde `202`/`204` rápido tras validar firma y encolar el job durable; responde `503` si la base no está disponible para que el proveedor reintente.

2. **Alias opaco por tenant y ruteo en base de control**:
   - Cada comercio obtiene una dirección única de reenvío con formato `servicios+<token>@<INBOUND_EMAIL_DOMAIN>` (ej. `facturas.<dominio>`), donde `<token>` es un identificador opaco de alta entropía (16 bytes aleatorios en base32 sin caracteres ambiguos), nunca el `tenant_id`, `slug` ni CUIT.
   - La base de control guarda únicamente `HMAC-SHA-256(alias_normalizado, EMAIL_INBOUND_PEPPER)`, `tenant_id`, `activo` y `created_at` (en una tabla dedicada `inbound_email_routes` o extendiendo `gmail_watch_routes` con `canal`), sin almacenar la dirección completa en claro si se rota.
   - El Dueño puede **rotar** el alias desde `/panel` en un toque: el alias anterior queda `activo = false` de inmediato y el nuevo reemplaza al anterior sin afectar borradores ni facturas ya confirmadas.
   - Si llega un correo a un alias inexistente o revocado, el webhook responde `200 { ok: true, ignored: true }` (sin rebotes ni pistas de enumeración) y no crea job.

3. **Autenticación del correo (SPF, DKIM, DMARC y ARC)**:
   - Un alias opaco filtrado puede recibir spam o spoofing de `From`. Por eso el adaptador evalúa los resultados de autenticación del proveedor (`SPF`, `DKIM`, `DMARC`, `ARC`) antes de aplicar filtros de remitente:
     - **Reenvío automático desde Gmail/proveedor**: suele preservar DKIM del emisor original o traer cadena `ARC = pass` cuando Gmail reenvía; el `From` original se mantiene.
     - **Reenvío manual del Dueño**: el `From` pasa a ser la casilla del Dueño y el `DKIM`/`SPF` validan contra el dominio del Dueño.
   - Regla: se exige al menos `DKIM = pass` o `SPF = pass` (o `ARC = pass` en reenvíos automáticos). Si todas las señales fallan o están ausentes, el correo **no** se procesa automáticamente como remitente confiable: se descarta con registro sin contenido en `email_ingestion_log` (`motivo: "auth_email_fallida"`), o bien (configurable por flag) se crea borrador marcado `pideRevision = true` si vino por un alias activo y trae adjunto válido. En P1 inicial se falla cerrado (`auth_email_fallida`) para evitar inyección de facturas falsas.

4. **Límites, validación de adjuntos y rate-limiting**:
   - Mismos tipos y topes por adjunto que `ADR-0103`: `application/pdf`, `image/jpeg`, `image/png`, `image/webp`, `image/heic`, hasta `10 MB` por adjunto, máximo `5` adjuntos por correo y `25 MB` totales por webhook.
   - El MIME se valida por **magic bytes** en el servidor, nunca solo por `Content-Type` o extensión; se rechazan ejecutables, archivos comprimidos, HTML y PDFs protegidos con contraseña.
   - Rate-limit por `route_id` / tenant (ej. máximo `60` correos/hora): superado el tope, responde `429` o ignora con evento de alerta en el panel, evitando agotamiento de cuota OCR por spam al alias.

5. **Deduplicación entre canales (`gmail`, `reenvio`, `whatsapp`)**:
   - **Nivel 1 (por mensaje)**: se normaliza el header RFC 5322 `Message-ID` (en minúsculas y sin `< >` inconsistentes) y se reutiliza la restricción única `(tenant_id, message_id)` en `email_ingestion_drafts` y `utility_bills.message_id`. Si un comercio tiene Gmail OAuth (`ADR-0103`) y además reenvío activo, el mismo `Message-ID` produce un solo borrador.
   - **Nivel 2 (por contenido / reenvío manual)**: cuando el Dueño reenvía manualmente un correo, su cliente genera un `Message-ID` nuevo. Antes de crear el borrador, si el adjunto coincide por `sha256` con un borrador pendiente o una factura ya registrada en `utility_bills` del mismo tenant dentro de una ventana de 90 días, se marca como duplicado (`estado_log = "duplicado_sha256"`) y no se crea un segundo borrador.
   - **Nivel 3 (cruce con WhatsApp / carga manual)**: conserva la detección de CS9 por `(tenant_id, account_id, periodo, monto_centavos)` al confirmar el borrador.

6. **Pipeline compartido y modelo de datos**:
   - Una vez validado y deduplicado, el job reutiliza `extraer_comprobante`, `resolver_extraccion` y `procesar_email` (`src/modules/utilities/ingesta_gmail.ts`), guardando `canal = "reenvio"` en `email_ingestion_drafts` y `utility_bills` (ambas columnas son `text` desde las migraciones `0030`/`0031`).
   - `email_ingestion_drafts.connection_id` queda `null` cuando el origen es `reenvio` (la columna ya es nullable en `src/db/schema-google.ts`).
   - Se registra trazabilidad en `email_ingestion_log` con `message_id`, dominio del remitente y decisión, sin asunto, cuerpo ni dirección en claro (CS11.3).
   - Nunca se confirma una factura ni se crea un egreso sin acción explícita del Dueño.

## Por qué

- **Alternativa sin scopes restringidos**: `gmail.readonly` requiere verificación de Google y evaluación CASA anual (riesgo alto en `consumos-servicios.md`). El reenvío permite operar a comercios fuera de la lista de prueba sin esperar CASA ni tocar OAuth.
- **Alias opaco con HMAC en control DB**: evita enumerar comercios (`servicios-panaderia@...`) y permite rotar la dirección sin migraciones ni pérdida de privacidad, siguiendo el mismo patrón que `gmail_watch_routes` (`ADR-0103`).
- **Exigir SPF/DKIM/ARC**: sin OAuth no hay garantía de que el correo salió de la casilla del Dueño; validar autenticación del correo mitiga facturas apócrifas enviadas por terceros que conozcan el alias.
- **Deduplicación en 3 niveles**: cubre tanto el caso en que el correo entra dos veces por webhook o por Gmail + reenvío (`Message-ID`), como el reenvío manual del Dueño (`sha256` del adjunto).
- **Reutilizar el pipeline de `ADR-0103`**: mantiene un único flujo de OCR, confianza por campo, borradores con vencimiento de 7 días y confirmación en `/panel`.

## Qué cambia

- Nuevo endpoint `src/pages/api/email/inbound.ts` (webhook firmado + encolado) y módulo de dominio/adaptador para normalización inbound, validación SPF/DKIM/ARC y dedupe por `sha256`.
- Nueva tabla de control `inbound_email_routes` (o extensión de `gmail_watch_routes` con `canal` + columna `attachment_sha256` en `email_ingestion_drafts` / `utility_bills` si se persiste el hash para Nivel 2) — requiere migración explícita aprobada por Mauri al pasar a implementación.
- UI en la tarjeta de integraciones de `/panel` para mostrar/copiar/rotar la dirección de reenvío y explicar cómo armar el filtro en Gmail sin OAuth.
- Variables de entorno nuevas: `INBOUND_EMAIL_DOMAIN`, `RESEND_INBOUND_WEBHOOK_SECRET`, `EMAIL_INBOUND_PEPPER`.
- No cambia el flujo de Gmail OAuth (`ADR-0102`, `ADR-0103`) ni el pipeline OCR (`ADR-0005`, `ADR-0089`).

## Pendientes

- Confirmar el proveedor inbound y el subdominio MX dedicados (Resend Inbound vs Cloudflare Email Routing Worker).
- Definir el criterio exacto de `ARC = pass` vs `pideRevision` cuando un reenvío manual desde webmail externo rompe alineación SPF/DKIM.
- Decidir si la rotación de alias se limita por rol exclusivamente a Dueño y si se permite más de un alias por comercio en P2.
- Aprobar migración para `inbound_email_routes` y `attachment_sha256` antes de implementar `GGL-S13`.
