---
item: TRIAL-10D-P1
estado: hecho
fecha: 2026-12-21
---
TRIAL-10D-P1: prueba gratuita de 10 días con perfil Plus acotado (Bot WhatsApp, Asistente IA, OCR acotado y hasta 2 empleados) y guardrails de costo técnico por trial.

## Decisión
- Se baja `DIAS_PRUEBA_GRATIS` (`src/modules/tenants/aprovisionar.ts`) y `DIAS_PRUEBA_GRATIS_MP` (`src/modules/ventas/bot-ventas.ts`) de 14 a 10 días (la extensión condicional de +4 días se implementa en PR 2).
- `planIncluye` (`src/lib/repos/planes.ts`) usa allowlist explícita (`FEATURES_INCLUIDAS_EN_TRIAL`) durante `estadoCobro === "prueba"` (respetando mora/vencimiento): `bot_consulta` (`20`), `asistente_ia` (`15`), `alertas_whatsapp`, `bot_rubro` y `cupoEmpleadosEfectivo(..., { enPrueba: true }) = 2` cableado en invitaciones, aceptación, control-db, onboarding y panel, manteniendo `facturacion_arca` bloqueada.
- `evaluarCupoConsultaBot` y `/api/asistente` cuentan uso acumulado de todo el trial sin reinicio el día 1 del mes (`contarConsultasBotTotales` y `RegistroUsoIA.usoTotal`) y cortan si el costo técnico acumulado alcanza `TECHO_COSTO_TRIAL_USD_CENTAVOS` (`65n`, USD 0,65).
- El gate de OCR en trial (`evaluarCupoOcrTrial` / `registrarUsoOcrTrial`, tope `5`, costo `5n`) vive dentro de `ofrecerBorradorOcr` (cubre Dueño, Empleado y Proveedor verificado), falla cerrado ante `BaseNoDisponible` y solo imputa uso cuando se crea un borrador real (`status === 201`) con `await`.
- Se corrige la escala de `COSTO_PLANTILLA_CENTAVOS` (`2600n` -> `3n` centavos USD) en `src/modules/whatsapp/envio.ts` y `src/modules/sales/ticket_share.ts`, y se acotan tokens en trial (`MAX_TOKENS_WHATSAPP = 200`, `MAX_TOKENS_TRIAL_PANEL = 400`).
- `POST /api/onboarding/alta` persiste `opt_in` inicial mediante `guardarOptIn` cuando el dueño tilda el checkbox en el alta web, y `vistaPlan` (`src/lib/plan-panel.ts`) refleja el perfil Plus acotado en `/panel/plan`.
