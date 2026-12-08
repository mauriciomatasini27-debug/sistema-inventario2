---
item: DS-S23-F3
estado: hecho
adr: ADR-0002
prd: PRD-DS-04
fecha: 2026-12-08
---
DS-S23-F3: pulido visual Tema Papel de `/panel/productos` y `/panel/stock` (`PanelShell.astro`: exclusión de `.segmented-item`, `.pill-filtro` y `.fila-inset` en la regla oscura de `a` para preservar contraste AA en tabs/pills, y exclusión de `.codigo-inline-btn` de botones primarios globales; `TablaCatalogo.tsx`: `table-layout: auto` con `min-width: 48rem` dentro de `.tabla-catalogo-scroll`, encabezados y montos `.tnum` sin corte de palabra, `td.nombre` con `overflow-wrap: break-word` y botón secundario `.codigo-inline-btn` con área táctil `44px` en puntero grueso; `ProductosCatalogo.astro`: orden legible en `#registro-codigo`, etiqueta `Recargo (%)` alineada con `Costo` y ocultamiento de `#cta-agregar-producto` cuando `#alta-producto-card` ya está visible), validado con `check:ui`, `check:contrast` y hojas de contacto `2×2` antes/después.
