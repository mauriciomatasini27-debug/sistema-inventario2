---
item: DS-S23-F2
estado: hecho
adr: ADR-0002
prd: PRD-DS-04
fecha: 2026-12-08
---
DS-S23-F2: pulido visual Tema Papel de `/onboarding`, `/alta` y `/alta/estado` (`AltaShell.astro`: regla `[hidden] { display: none !important; }`, área táctil `44px` en `.check`, padding/line-height en botones multilínea, hover oscuro diferenciado para `.btn-secundario` y soporte de enlace de salida en barra; `onboarding.astro`: migración completa a `AltaShell` con modo claro/oscuro Tema Papel, `<h1>` + `<h2>`, barra de progreso accesible, `.tnum`, labels asociados, validación inline y remoción del JSON de debug; `alta/estado.astro`: formulario inline `#codigo-form` en lugar de `prompt()` y `aria-live="polite"` en `#wa-estado`), validado con `check:ui`, `check:contrast` y hojas de contacto `2×2` antes/después.
