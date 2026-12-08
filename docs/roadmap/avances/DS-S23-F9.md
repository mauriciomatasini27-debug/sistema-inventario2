---
item: DS-S23-F9
estado: hecho
adr: ADR-0002
prd: PRD-DS-04
fecha: 2026-12-08
---
DS-S23-F9: pulido visual Tema Papel de `/panel/proveedores` (`proveedores.astro`: `.proveedores-contenido` flex con `gap: 16px` y `margin-top: 16px` entre el `SegmentedControl` y las tarjetas; `ProveedoresListado.astro`: `.fila > label` con `flex: 1 1 200px` para evitar truncamiento en 360px, `.btn-secundario` en `Consultar`/`Generar código de invitación`/`Aprobar` y `.btn-secundario.btn-peligro` en `Cerrar orden`/`Revocar`, reemplazo de estilo inline por `.codigo-inline` con tokens, `.tnum` en importes/CUIT/teléfonos/códigos, `overflow-wrap: anywhere` en listas y `.es-error` + `:disabled` en envíos; `ProveedoresPagos.astro`: espacio explícito antes del enlace `Proveedores`, `.tabla-scroll` para contener la tabla en 360px, `var(--tema-linea)` en lugar del token inexistente `--tema-borde`, `.fila > label` con `flex: 1 1 200px`, `.tnum` en número/importe/vence, `.btn-secundario.btn-peligro` en `Cancelar` y `.es-error` + `:disabled` en el formulario), validado con `check:ui`, `check:contrast` y hojas de contacto `2×2` antes/después.
