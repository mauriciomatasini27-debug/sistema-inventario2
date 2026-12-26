---
id: ADR-0154
tipo: adr
estado: aceptado
modulos: [inventario, panel, ui]
depende_de: [ADR-0008, ADR-0064, ADR-0106, ADR-0107, ADR-0131]
reemplaza: []
reemplazado_por: ""
modifica: []
modificado_por: []
resumen: |
  Patrón híbrido de grilla KPI de nivel 2 (GrillaFunciones + TarjetaKpi) para descomprimir rutas pesadas del
  panel sin ocultar la vista principal detrás de un clic extra ni duplicar los accesos de Inicio.
---
# ADR-0154 - Grilla KPI de funciones en rutas pesadas del panel

Estado: aceptado. Fecha: 2026-12-26. Fuentes: `src/pages/panel.astro`, `src/pages/panel/productos.astro`, `src/pages/panel/_secciones/ProductosCatalogo.astro`, `src/pages/panel/caja.astro`, `src/styles/tema.css`, `src/components/ui/HojaModal.astro`, ADR-0008, ADR-0107, ADR-0131.

## Decisión

Las rutas del panel con alta densidad operativa (`>= 4` bloques funcionales heterogéneos o monolito `>= 40 KB` sin tabs, o tab `>= 50 KB` con `>= 3` submódulos) descomprimen sus colas accionables y métricas en una grilla compacta de nivel 2 (`GrillaFunciones.astro` + `TarjetaKpi.astro`), manteniendo intactos los `SegmentedControl` existentes y dejando visible la lista o tabla principal sin un clic de peaje.

Reglas del patrón:
1. **Diferenciación L1 vs L2:** no se clona `.tarjeta-acceso` de `/panel`. `TarjetaKpi` invierte la jerarquía visual: cifra `.tnum` arriba, etiqueta corta abajo (`<= 22` caracteres), ícono opcional `<= 16 px` y estado `data-activo`. Un valor `<= 0` o no finito nunca usa tono `peligro` ni `aviso`; degrada a `neutro`.
2. **Tope de densidad y ergonomía 360 px:** grilla `repeat(2, minmax(0, 1fr))` en mobile (auto-fit sin columnas vacías en `>= 900 px`), objetivo de **2 a 4 cards** (techo absoluto 6). Las cards de onboarding/pendientes se muestran solo con contador `> 0` y se retiran al llegar a `0` con confirmación no bloqueante.
3. **Contenedor según complejidad:** formularios cortos y steppers en ráfaga (auto-avance continuo) abren en `HojaModal` con `detent="large"` (`92dvh`, nunca `medium` si hay `>= 2` inputs). Tablas largas o virtualizadas (`TableVirtuoso` con `useWindowScroll`) viven en la página o en sub-ruta `?seccion=...&vista=...`, nunca dentro de `<dialog>`.
4. **Carga en un viaje liviano:** cada ruta con grilla KPI hidrata sus contadores mediante un único endpoint de resumen agregado en O(1) (`GET /api/products/resumen`, `< 1 KB`) + `hidratarPillsKpi()` (`src/lib/panel/grilla-funciones.ts`) usando atributos `data-kpi-pill`, `data-kpi-valor` y `data-kpi-tono`, con `AbortController`, ciclo de reintento (`cargando`/`error`) y lazy-load de los modales al tocar.
5. **Seguridad SSR fail-closed (`Rol > Plan`):** `GrillaFunciones.astro` exige `esDueno: boolean` y filtra internamente en el servidor antes de emitir HTML; el endpoint de resumen devuelve DTO acotado al rol efectivo. El estado `--dashed` de upsell solo se muestra a `dueno`. Si quedan cards visibles en cantidad impar en mobile, la última visible ocupa `grid-column: 1 / -1` por CSS (`:nth-last-child(1 of :not([hidden])):nth-child(odd of :not([hidden]))`).
6. **Alcance selectivo:** se aplica en `/panel/productos` (tab `Catálogo`) y `/panel/caja`; opcionalmente en `Resumen` de `/panel/reportes` y estado de `/panel/ajustes`. No se aplica en rutas livianas `< 25 KB` con `<= 2` acciones (`/panel/servicios`, `/panel/devoluciones`, `/panel/fiado`).

## Por qué

En `/panel/productos`, el bloque de onboarding y la lista de precios pendientes ocupan ~1.100 px antes del catálogo y disparan múltiples `fetch` en el arranque (incluyendo `403` innecesarios para `empleado`). Meter todas las funciones detrás de cards estilo Inicio crearía un doble hub que empeora las tareas de mostrador (buscar, escanear, cargar ingreso en ráfaga). El patrón híbrido elimina el scroll inicial, recorta el TTI y establece un contrato único reutilizable en `/panel/caja` sin duplicar CSS ni lógica de hidratación.

## Qué cambia

- Nuevos: `src/lib/panel/grilla-funciones.ts`, `src/lib/panel/productos-grilla.ts`, `src/lib/panel/caja-grilla.ts`, `src/components/ui/GrillaFunciones.astro`, `src/components/ui/TarjetaKpi.astro`, `src/pages/api/products/resumen.ts`, `src/lib/repos/productos-resumen.ts`.
- Modificados en fases incrementales: `src/pages/panel/_secciones/ProductosCatalogo.astro` (PR 1–2) y `src/pages/panel/caja.astro` (PR 3).
- Complementa ADR-0131 sumando endpoints de resumen agregados `< 1 KB` para hidratar grillas KPI sin esperar listas completas.

## Alternativa descartada

Reemplazar toda la vista `/panel/productos` por una grilla plana de 8–10 tarjetas estilo `/panel` Inicio (ocultando `TablaCatalogo` detrás de una tarjeta): añade +1 a +4 toques a las operaciones más frecuentes, fuerza scroll en 360 px sobre el menú y rompe `TableVirtuoso` si se intenta montar el catálogo dentro de `HojaModal`.

## Implementación

- PR 0 (`PANEL-KPI-00`): contrato `grilla-funciones.ts`, componentes UI (`GrillaFunciones.astro`, `TarjetaKpi.astro`) y tests unitarios puros.
- PR 1 (`PANEL-KPI-01`, #751): `GET /api/products/resumen`, `productos-grilla.ts`, migración de `/panel/productos` a `GrillaFunciones` + `HojaModal` stepper y actualización de `tests/stock-panel-ui.test.ts`.
- PR 2 (`PANEL-KPI-02`, #752): hardening RBAC `esDueno` en SSR/UI y backend de `/panel/productos`.
- PR 3 (`PANEL-KPI-03`): helper `caja-grilla.ts`, integración de `GrillaFunciones` en `/panel/caja` y cobertura unitaria en `tests/caja-grilla.test.ts`.
- Opcional futuro: extensión a `/panel/reportes` (`Resumen`) o `/panel/ajustes`, y endpoint agregado `GET /api/cash/resumen`.
