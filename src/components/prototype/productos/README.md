# Prototipo UI — Pantalla con muchos datos (`/panel/productos`) (#577)

Rama desechable (`prototype/panel-productos-lista`) — fuente primaria para el mapa #569. **No se mergea a `main` ni abre PR.**

## Pregunta que resuelve

¿Cuál es el patrón para pantallas con muchos datos en el nuevo diseño? Probado sobre `/panel/productos` (ex `/panel/stock`, con sus secciones `Catálogo`, `Alertas` y `Precios` [solo Dueño] e `Importar stock` como acción secundaria según #575), usando la barra inferior y el estilo ganados en #576, sin tocar `tokens-papel.css` ni `tema.css`.

## Variantes probadas sobre `/panel/productos?variant=A|B|C`

- **A (`Inset-Grouped + Segmento`)** — **GANADORA**
- **B (`Lista densa + Hoja filtros`)** — descartada
- **C (`Resumen + Maestro-Detalle`)** — descartada

## Veredicto de Mauri (Variante A)

1. **Encabezado y acciones:** título grande colapsable al scrollear (`IntersectionObserver` + barra superior compacta sticky con blur controlado), botón secundario `···` que abre hoja inferior con acciones secundarias (`Agregar producto`, `Escanear código`, `Importar stock`, `Revisar pendientes`) y botón primario compacto `+ Nuevo`.
2. **Navegación entre secciones fusionadas:** **Segmented Control estilo iOS** directamente debajo del título (`Catálogo · Alertas · Precios` para Dueño; `Catálogo · Alertas` para Empleado, con caída limpia a `Catálogo` si un Empleado abre `?seccion=precios`). Sub-vistas (`Umbrales · Destinatarios · Historial` y `Lista y ajustes · Reglas y recálculo`) en tira de pills secundaria.
3. **Búsqueda y filtros:** buscador redondeado estilo iOS con botón de escáner integrado + **una sola tira horizontal de pills con contadores integrados** (`Todos`, `Bajo mínimo`, `Sin stock`, `Pendientes`), evitando tarjetas KPI grandes arriba de la lista.
4. **Lista de datos:** **lista *inset-grouped* agrupada por categoría** (contenedor `--tema-superficie` redondeado `16px` por grupo, divisores finos, filas de 2 líneas: nombre + código/lote FEFO a la izquierda; precio `tabular-nums` + pill de stock + chevron `›` a la derecha).
5. **Detalle y formularios cortos:** **hoja inferior nativa `<dialog>.showModal()`** con detents `medium` / `large` (botón expandir/contraer + cierre explícito 44×44), resumen de 3 métricas, grilla 2×2 de acciones rápidas (`Ingreso`, `Contar stock`, `Editar código`, `Ajustar precio` [solo Dueño] / `Umbral`) con formularios contextuales inline dentro de la misma hoja, más bloque de margen/costo (solo Dueño) y lotes FEFO.
6. **Adaptación desktop:** mismo patrón centrado (`max-width: 780px`) junto al sidebar izquierdo de #576, y hojas `<dialog>` acotadas en ancho (`min(560px, 100%)`), sin inventar un layout desktop distinto.
