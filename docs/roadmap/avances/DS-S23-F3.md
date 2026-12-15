---
item: DS-S23-F3
estado: hecho
adr: ADR-0002
prd: PRD-DS-04
fecha: 2026-12-15
---
DS-S23-F3: pulido visual Tema Papel (Pasada 1 y Pasada 2) de `/panel/productos` y `/panel/stock` (`PanelShell.astro`: `--tema-enfasis: var(--color-ember-ambar)` en modo oscuro para contraste AA 7.89:1 en tabla, feedback táctil `scale(0.96)` bajo `prefers-reduced-motion: no-preference`, exclusiones en oscuro y botones secundarios; `productos.astro`: `titulo="Productos"` y `aria-label="Más acciones"` + `.btn-secundario` en `#productos-abrir-acciones`; `TablaCatalogo.tsx`: cue de scroll horizontal, `:hover` acotado a `@media (hover: hover)`, `:focus-visible` y `:active` en `.codigo-inline-btn`, placeholder de ejemplo; `ProductosCatalogo.astro`: jerarquía de acciones con `.btn-secundario`, ritmo espacial de `1rem` bajo tabs y entre cards, `.tnum` en KPIs y chips de recargo/ganancia, checkboxes inline `.check-campo` de `20×20px` dentro de área táctil `44px`, y placeholder sin truncado en `360px`), validado con `check:ui`, `check:contrast`, `verify` y hojas `2×2` antes/después.
