---
item: DS-S23-F8
estado: hecho
adr: ADR-0002
prd: PRD-DS-04
fecha: 2026-12-08
---
DS-S23-F8: pulido visual Tema Papel de `/panel/ajustes` (`ajustes.astro`: `.ajustes-contenido` flex con `gap: 16px` entre el `SegmentedControl` y las tarjetas; `AjustesPlan.astro`: jerarquía de botones con `.btn-secundario` en `Qué incluye tu plan` y `.btn-secundario.cierre-boton` con `--estado-peligro` en `Cerrar comercio`/`Cerrar la cuenta`, `.plan-acciones-rapidas` con `gap: 8px`, `.medidor-explicacion` en `--tema-texto-suave` con `.es-error` para fallos, `.tnum` en fechas y `:disabled` claro; `AjustesUsuarios.astro`: `.btn-secundario` en `Reenviar` y `Copiar enlace`, `.tnum` en cupo/vencimientos, layout flex/wrap en pendientes y formularios del modal con `overflow-wrap: anywhere`; `AjustesArca.astro`: `--estado-aviso` en `.aviso`, `.btn-secundario` + estado `[aria-pressed="true"]` con `--estado-pendiente` en modos de primera factura y `.tnum` en `#cuit`), validado con `check:ui`, `check:contrast` y hojas de contacto `2×2` antes/después.
