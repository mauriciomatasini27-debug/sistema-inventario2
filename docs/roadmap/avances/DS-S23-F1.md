---
item: DS-S23-F1
estado: hecho
adr: ADR-0002
prd: PRD-DS-04
fecha: 2026-12-08
---
DS-S23-F1: pulido visual de `/venta` (`src/pages/venta.astro`: tokens Tema Papel en oscuro sin `#3a3a3a`, jerarquía de botones con grilla 2×2 para acciones secundarias, `#cobrar.cobrar-apagado` delimitado, layout 2 columnas en `>= 900px`, diálogo `#hoja-descuento` y labels respetando `[hidden]`) y `/t/[token]` (`src/pages/t/[token].astro`: `tema.css` + `TemaInicial`, `.tnum`, borde en `.card` y copy en voseo con próximos pasos), validado con `check:ui`, `check:contrast`, `venta-worst.spec.ts` y hojas de contacto antes/después (issue #620).
