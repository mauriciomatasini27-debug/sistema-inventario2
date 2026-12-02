# Estado del proyecto

Generado por `npm run docs:estado`. No editar a mano.

## Hecho reciente (últimos 15 avances)

- 2026-12-02 · [TB-166-UBI](roadmap/avances/TB-166-ubicaciones.md) · TB-166-UBI: persistir auditoría de ubicaciones en `location_audit_log` (migración `0063_location_audit_log`, actor opcional desde…
- 2026-12-01 · [GGL-P0-HUECOS](roadmap/avances/GGL-P0-HUECOS.md) · GGL-P0-HUECOS hecho: cerrados los cinco huecos P0 de la ingesta Gmail entre ADR-0103 y el código: dedupe por `messageId` en…
- 2026-12-01 · [P10-17](roadmap/avances/P10-17.md) · P10-17 hecho (2026-12-01): con base viva, un fallo de la transacción de `promote` responde 503 y nunca numera `T-*` desde memoria.
- 2026-12-01 · [PRECIOS-01-T3](roadmap/avances/PRECIOS-01-T3.md) · PRECIOS-01-T3: calculadora bidireccional Costo / Porcentaje / Precio en «Agregar producto», sugerencia con check condicional en…
- 2026-12-01 · [PRECIOS-01-T4](roadmap/avances/PRECIOS-01-T4.md) · PRECIOS-01-T4: descuento solo por ticket conectado en `/venta` y `POST /api/sales` (`aplicar_descuentos`,…
- 2026-12-01 · [PRECIOS-01-T6](roadmap/avances/PRECIOS-01-T6.md) · PRECIOS-01-T6: columnas por rol en `/panel/precios` y `/panel/stock` (Costo, Recargo y Ganancia solo Dueño), `/panel/precios`…
- 2026-12-01 · [PRECIOS-S12](roadmap/avances/PRECIOS-S12.md) · PRECIOS-S12: `config` en `SnapshotCatalogoLocal`, bump de `VERSION_CATALOGO` a 3 y replicación en el pull del catálogo.
- 2026-11-30 · [PRECIOS-01-T2](roadmap/avances/PRECIOS-01-T2.md) · PRECIOS-01-T2: `/panel/configuracion` solo Dueño, atajo desde `/panel/precios` y recálculo explícito de productos en…
- 2026-11-28 · [ADR-0133](roadmap/avances/ADR-0133.md) · ADR-0133: formalizar plano de control Auth/Onboarding — memoria como fuente de verdad con espejo durable write-through…
- 2026-11-25 · [PRECIOS-01](roadmap/avances/0134.md) · PRECIOS-01: PRD + ADR de la formación del Precio de venta desde Costo y Porcentaje de recargo; ficha por rol, default de 30%…
- 2026-11-25 · [TB-170](roadmap/avances/TB-170.md) · TB-170: escaneo con confirmación de cantidad y alta de producto en `/venta` implementado en PR #539 (`4e268cd`, PRD-VP-03).
- 2026-11-24 · [P1-99](roadmap/avances/P1-99.md) · P1-99: excluir login del prefetch, compilar scripts con import como módulos y acotar el SW a estáticos reales.
- 2026-11-23 · [AUD-FIX-FISCAL-3](roadmap/avances/AUD-FIX-FISCAL-3.md) · AUD-FIX-FISCAL-3: en modo single el wizard fiscal cae a `tenantActual()` o al tenant por defecto cuando el pedido no trae…
- 2026-11-23 · [AUD-FIX-S1](roadmap/avances/AUD-FIX-S1.md) · AUD-FIX-S1: las 14 divergencias `corregir-schema` del triage quedan alineadas en `src/db/schema*.ts` (timestamptz, `fiscal_jobs`…
- 2026-11-23 · [AUD-FIX-S1-490](roadmap/avances/AUD-FIX-S1-490.md) · AUD-FIX-S1-490: los tests de AUD-S1 y AUD-S4 tipan sus datos sin `as never` (baseline en 1) y el resumen de verify pasa a 19…

## En curso

- 2026-11-22 · [WA-ESTADOS-WEBHOOK](roadmap/avances/WA-ESTADOS-WEBHOOK.md) · WA-ESTADOS-WEBHOOK: la ruta del webhook guarda los estados de Meta (sent, delivered, read, failed) en whatsapp_usage con…

## Pendientes y bloqueados

- 2026-11-18 · [STOCK-E5](roadmap/avances/STOCK-E5.md) · STOCK-E5 parcial: alta de códigos en `/panel/stock` (STOCK-S19) más edición/baja vía `PATCH /api/products` con `codigo` (dedupe…
- 2026-11-15 · [GGL-E1, GGL-E2, GGL-E3 y GGL-E4](roadmap/avances/0102.md) · GGL-E1–E3 implementados en repo (OAuth PKCE, token cifrado, watch/history, Pub/Sub OIDC, cola, panel, remitentes, S10b, S12), con…
- 2026-10-20 · [P10-8](roadmap/avances/P10-8.md) · P10-8 queda bloqueado: las ventas offline aplicadas desde la outbox (P10-6) no crean el doc fiscal pendiente que arma `POST…
- 2026-10-19 · [FE-S26](roadmap/avances/FE-S26.md) · FE-S26 parcial: `fiscal_computers` y `arca_tokens` dejan de ser tablas sin uso. `src/lib/repos/fiscal-control.ts` guarda el…
- 2026-10-18 · [OCR1-S3](roadmap/avances/OCR1-S3.md) · OCR1-S3 parcial: benchmark del extractor OCR sobre un corpus etiquetado (tests/ocr-benchmark.test.ts, exactitud global 0.9667);…
- 2026-10-18 · [P9-2](roadmap/avances/P9-2.md) · P9-2 sigue bloqueado: Mauri difirió la decisión el 2026-10-18; ADR-0090 queda propuesto hasta que designe contador y abogado.

## Migraciones aplicadas

Última aplicada: `0061_campos_huerfanos`.
Total: 62.

## Bloqueado y de quién depende

Credenciales externas:

- Google OAuth real · depende de Mauri (credenciales del proyecto y consentimiento)
- Meta WhatsApp Cloud API · depende de Mauri (alta del número central, verificación del negocio y plantillas)
- Resend (email) · depende de Mauri (cuenta y dominio verificado)
- Sentry · depende de Mauri (proyecto y DSN)
- Mercado Pago · depende de Mauri (credenciales y cuenta)
- Corpus del piloto OCR (imágenes y endpoint Paddle) · depende de Mauri (set etiquetado del piloto y host CX22/CX33 para medir exactitud y latencia; OCR1-S3)
- Google OAuth (Gmail/Photos) · depende de Mauri (GOOGLE_INTEGRATIONS_CLIENT_ID/SECRET/REDIRECT; consents versionados por conexión)
- Google Pub/Sub y KMS · depende de Mauri (topic para users.watch y clave de cifrado de refresh tokens; ADR-0102)
- Google Photos (espejo opcional) · depende de Mauri (segunda ola tras Gmail; ADR-0104 propuesto)

Decisiones de Mauri:

- Fiscal ARCA · depende de Mauri (certificado y homologación; ADR-0090 diferido, P9-2)
- Proveedor LLM real y costos · depende de Mauri (Anthropic/OpenAI y tarifas; mientras tanto un proveedor free)
- Pricing y planes publicados (PLAN-02) · depende de Mauri (montos finales por plan)
- Gmail UI, consentimiento y remitentes · depende de Mauri (UI de conexión/desconexión, invalid_grant, administración de remitentes y modo prueba; PRD-GMAIL-01)

## Gate de merge

- `npm run verify` (Node 22, Postgres A/B) debe pasar, y `node scripts/cadena/puede-mergear.mjs <PR>` debe salir 0.
- Squash-merge y borrar la rama.
- Las migraciones solo se aplican con aprobación de Mauri y se registran en `docs/roadmap/migraciones/<tag>.json` antes del merge del PR que las trae.
