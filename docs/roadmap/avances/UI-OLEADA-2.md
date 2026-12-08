---
item: UI-OLEADA-2
estado: hecho
adr: ADR-0002
prd: PRD-DS-04
fecha: 2026-12-08
---
UI-OLEADA-2: pulido visual de `/panel` y Tarjetas de acceso para Dueño y Empleado (`PanelShell.astro`: margen izquierdo `240px` en escritorio para evitar superposición del sidebar sobre el contenido, exclusión de `.tarjeta-acceso`, `.nav-comercio` y botones de bienvenida en los selectores globales; `NavTablero.astro`: `flex: 0 0 auto` en `.panel-buscar-inline`; `BienvenidaDialog.astro`: estilos globales para pasos dinámicos y contraste AA en botón primario; `GuiaEmpleado.astro`: `detent="large"` para evitar recorte en `360px`; `panel.astro`: alineación consistente y `.tnum` en `.tarjeta-acceso__pill`), validado con `check:ui`, `check:contrast`, `a11y-panel.spec.ts` (`a11y Inicio`) y hojas de contacto `2×2` antes/después (issue #621).
