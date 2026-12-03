# Inventario de funciones por ruta del panel

- **Ticket:** #570 (parte del mapa #569 — rediseño mobile-first del panel).
- **Base analizada:** `origin/main` (`110c5193`).
- **Alcance:** las **24 rutas** bajo `src/pages/panel.astro` y `src/pages/panel/**` (todas las que usan `PanelShell`), los accesos de `NavTablero` / `BARRA_TABLERO` / `ENTRADAS_MAS` / `MODULOS_INDICE` (`src/lib/panel-modulos.ts`), `/api/panel/indice`, los componentes compartidos de `src/components/panel/*`, y todas las referencias internas y externas que apuntan a `/panel*`. El interior de `/venta` queda fuera de alcance según #569; solo se releva su enlace desde la barra y los componentes del panel que reutiliza.

---

## 1. Mapa general de navegación, roles y plan

- **Barra principal (`BARRA_TABLERO`, `src/lib/panel-modulos.ts:212-218`):** 5 ítems en mobile (bottom bar) y sidebar en desktop (`>=900px`, `src/components/panel/NavTablero.astro:196-215`):
  1. **Inicio** → `/panel`
  2. **Productos** → `/panel/stock`
  3. **Vender** → `/venta` (destacado, fuera del árbol `/panel/*`)
  4. **Fiado** → `/panel/fiado`
  5. **Más** → abre `#nav-mas` en mobile (`NavTablero.astro:75,239-242`); en desktop `#nav-mas` queda siempre visible en la columna izquierda (`NavTablero.astro:212`).
- **Menú "Más" (`ENTRADAS_MAS`, `src/lib/panel-modulos.ts:259-315`):** 21 entradas repartidas en 7 grupos (`vender`, `productos`, `caja`, `compras`, `servicios`, `reportes`, `ajustes`). 20 apuntan a rutas `/panel/*` y 1 abre un diálogo sin ruta (`Problemas y sugerencias` → `#reportes-comercio`, `ReportesComercioDialog.astro`).
- **Ruta huérfana de navegación:** `/panel/pagos` (`src/pages/panel/pagos.astro`) **no** está en `BARRA_TABLERO`, ni en `ENTRADAS_MAS`, ni en `MODULOS_INDICE`; solo se enlaza desde `/panel/proveedores` (`src/pages/panel/proveedores.astro:47`).
- **Buscador rápido (`PanelBuscar.astro`, `src/lib/panel-buscar.ts:27-44`):** `Ctrl+K` / `Cmd+K` y botón en topbar/sidebar; lista `BARRA_TABLERO` + `ENTRADAS_MAS` filtrados por `soloDueno`.
- **Índice por plan (`GET /api/panel/indice`, `src/pages/api/panel/indice.ts:24-59` y `src/lib/panel-modulos.ts:108-178`):**
  - Módulos siempre incluidos (`tipo: "siempre"`): `dashboard`, `ventas`, `devoluciones`, `caja`, `stock`, `precios` (`soloDueno: true`), `proveedores`, `consumos`, `fiado`, `reportes`, `ventas-pendientes` (`soloDueno: true`, `enPills: false`).
  - Módulos condicionados por feature del plan:
    - `bot` → `feature: "bot_consulta"` (`/panel/bot/config`).
    - `alertas` → `alguna: ["alertas_email", "alertas_whatsapp"]` (`/panel/alertas/umbrales`).
    - `asistente` → `feature: "asistente_ia"` (`#asistente`, `enPills: false`).
  - En cliente (`NavTablero.astro:261-268`), `aplicarFiltroIndice` oculta los links de `Más` cuyo `data-modulo-indice` no venga en el índice; si `/api/panel/indice` falla, los links siguen visibles (fail-open).
- **Upsell por pantalla (`UpsellPantalla.astro:6-38` y `/api/panel/upsell`):** envuelve las 5 pantallas de `alertas/*` (`superficie="alertas_whatsapp"`) y `bot/*` (`superficie="bot"`). Si el plan no incluye la superficie, reemplaza el cuerpo o muestra aviso con CTA `Ver planes` (`/panel/plan`) para Dueño o texto `"Pedile al Dueño que lo active"` para Empleado.
- **Middleware (`src/middleware.ts:13-112`):** las páginas HTML `/panel` y `/panel/*` **no** tienen un gate global de sesión/rol en `middleware.ts` (solo las APIs bajo `gateTenantDatos` o `/api/tenants`, `/api/invitations`, etc.). Cada página `.astro` decide si bloquea en SSR (ej. 403 en `precios.astro` y `configuracion.astro`, redirect 302 en `usuarios.astro`) o delega el 403 a sus APIs.

---

## 2. Resumen de las 24 rutas

| # | Ruta | Archivo | Acceso en Nav (`BARRA` / `Más`) | Rol / Permiso | Plan / Índice | Enlaces externos / críticos |
|---|---|---|---|---|---|---|
| 1 | `/panel` | `src/pages/panel.astro` | Barra: **Inicio** | Ambos (`ver_saldos_caja` para saldo; bienvenida solo Dueño) | `dashboard` (siempre) | Login (`destino-login`), OAuth Google callback, `/onboarding`, `/alta/estado`, Bot (`#proveedores`, `#movimientos`), IA (`#kpi-strip`) |
| 2 | `/panel/caja` | `src/pages/panel/caja.astro` | Más → Caja → **Caja** | Ambos (`ver_saldos_caja` oculta card de saldo) | `caja` (siempre) | Onboarding wizard, IA (`caja_dia`), email `{{caja_url}}` / `{{turnos_url}}` |
| 3 | `/panel/stock` | `src/pages/panel/stock.astro` | Barra: **Productos** | Ambos (markups/motivo conteo Dueño; APIs 403 ocultan colas) | `stock` (siempre) | IA (`por_vencer`, `stock_bajo`), Modo, `/panel`, `/panel/stock/importar` |
| 4 | `/panel/stock/importar` | `src/pages/panel/stock/importar.astro` | Más → Productos → **Importar stock** | Ambos en SSR (APIs pueden responder 403) | `indice: "stock"` | Onboarding wizard (`salidaSi`) |
| 5 | `/panel/precios` | `src/pages/panel/precios.astro` | Más → Productos → **Precios** | **Solo Dueño** (`soloDueno` + SSR 403) | `precios` (siempre, `soloDueno`) | IA (`margen_producto`) |
| 6 | `/panel/proveedores` | `src/pages/panel/proveedores.astro` | Más → Compras → **Proveedores** | Ambos en SSR | `proveedores` (siempre) | `armar-pedido.ts` (`VER_BORRADOR`), `/panel/pagos`, email `{{pedidos_url}}` |
| 7 | `/panel/consumos` | `src/pages/panel/consumos.astro` | Más → Servicios → **Consumos** | Ambos en SSR | `consumos` (siempre) | Solo nav |
| 8 | `/panel/devoluciones` | `src/pages/panel/devoluciones.astro` | Más → Vender → **Devolución** | Ambos en SSR | `devoluciones` (siempre) | Solo nav |
| 9 | `/panel/fiado` | `src/pages/panel/fiado.astro` | Barra: **Fiado** | Ambos en SSR | `fiado` (siempre) | IA (`deudores`), Modo, `/panel`, email `{{fiado_url}}` |
| 10 | `/panel/pagos` | `src/pages/panel/pagos.astro` | **Ninguno** (solo link desde `/panel/proveedores`) | Ambos en SSR; confirmar/cancelar **Solo Dueño** en API | Sin índice | `/panel/proveedores`, email `{{pagos_url}}` |
| 11 | `/panel/reportes` | `src/pages/panel/reportes.astro` | Más → Reportes → **Reportes** | Ambos en SSR | `reportes` (siempre) | IA (`top_productos`, `rotacion_lenta`) |
| 12 | `/panel/ventas-pendientes` | `src/pages/panel/ventas-pendientes.astro` | Más → Vender → **Ventas pendientes** | **Solo Dueño** (`soloDueno` + API 403) | `ventas-pendientes` (siempre, `soloDueno`) | Solo nav (conteo en `/api/panel/indice`) |
| 13 | `/panel/alertas/umbrales` | `src/pages/panel/alertas/umbrales.astro` | Más → Productos → **Umbrales** | Ambos en SSR | `alertas` (`alertas_email` \| `alertas_whatsapp`) + `UpsellPantalla` | `/panel/alertas/destinatarios`, `StockCard` (huérfano) |
| 14 | `/panel/alertas/destinatarios` | `src/pages/panel/alertas/destinatarios.astro` | Más → Productos → **Destinatarios** | Ambos (cada persona edita lo propio) | `alertas` + `UpsellPantalla` | `/panel/alertas/umbrales` |
| 15 | `/panel/alertas/historial` | `src/pages/panel/alertas/historial.astro` | Más → Productos → **Historial de alertas** | Ambos en SSR | Sin `indice` en `Más`, pero usa `UpsellPantalla` (`alertas_whatsapp`) | `/panel/alertas/umbrales`, `AlertasCard` (huérfano) |
| 16 | `/panel/bot/config` | `src/pages/panel/bot/config.astro` | Más → Ajustes → **Bot** | Ambos en SSR (módulos del bot solo Dueño edita) | `bot` (`bot_consulta`) + `UpsellPantalla` | `/panel/bot/historial`, `/panel/alertas/destinatarios` |
| 17 | `/panel/bot/historial` | `src/pages/panel/bot/historial.astro` | Más → Ajustes → **Historial del bot** | Ambos (filtro por persona según API) | `bot` (`bot_consulta`) + `UpsellPantalla` | `/panel/bot/config` |
| 18 | `/panel/configuracion` | `src/pages/panel/configuracion.astro` | Más → Ajustes → **Configuración** | **Solo Dueño** (`soloDueno` + SSR 403) | Sin `indice` | `/panel/precios`, `BannerSupresion` (todas las pantallas) |
| 19 | `/panel/fiscal/delegacion` | `src/pages/panel/fiscal/delegacion.astro` | Más → Ajustes → **Facturación ARCA** | Ambos en SSR (API valida acceso) | Sin `indice` | `AjustesCard` (huérfano) |
| 20 | `/panel/integraciones` | `src/pages/panel/integraciones.astro` | Más → Servicios → **Gmail** | **Solo Dueño** en `Más` y acciones; lectura de estado en isla para miembro | Sin `indice` | OAuth callback (`?photos=conectado`), `/api/integrations/start`, `/panel/integraciones-remitentes` |
| 21 | `/panel/integraciones-remitentes` | `src/pages/panel/integraciones-remitentes.astro` | Más → Servicios → **Remitentes** | **Solo Dueño** en `Más` y POST pausar/activar | Sin `indice` | `/panel/integraciones` |
| 22 | `/panel/plan` | `src/pages/panel/plan.astro` | Más → Ajustes → **Plan** | Ambos en `Más`, pero `/api/plan/resumen` es **Solo Dueño** (403) | Sin `indice` | Mercado Pago `backUrl`, Reauth (`?continuar=/panel/plan`), `UpsellCard`, `UpsellPantalla`, `AsistenteDrawer` |
| 23 | `/panel/usuarios` | `src/pages/panel/usuarios.astro` | Más → Ajustes → **Usuarios** | **Solo Dueño** (`soloDueno` + SSR redirect `/panel` + API 403) | Sin `indice` | Reauth (`?continuar=/panel/usuarios`) |
| 24 | `/panel/pronto` | `src/pages/panel/pronto.astro` | Más → Ajustes → **Pronto** | Ambos | Sin `indice` (fallback de `hrefModulo`) | `hrefModulo()` cuando un módulo no está en `CON_PANTALLA` (hoy ninguno) |

---

## 3. Inventario detallado por ruta

### 3.1 `/panel` — Inicio
- **Archivo:** `src/pages/panel.astro` (221 líneas).
- **Propósito:** Pantalla de inicio del comercio con saludo, KPIs del día, avisos de stock bajo, atajos rápidos, orientación por rol, oferta de upsell y acceso al Asistente IA (`panel.astro:46-70`).
- **Datos que muestra:**
  - Saludo `"Hola · <nombreComercio>"` (`panel.astro:47`).
  - `KpiStrip`: barra segmentada de ventas del mes por medio (`#segbar`), Tickets hoy (`#n-tickets`), Stock bajo (`#n-stock`), Caja total en vivo (`#n-caja`, solo si `verSaldo`) vía `GET /api/sales/resumen` (`panel.astro:207-212`) y `GET /api/cash/balance` (`KpiStrip.astro:57-67`).
  - `GuiaEmpleado`: pasos de primeros pasos (`orientacionParaPanel`) solo para Empleado (`panel.astro:24-30,52`).
  - Card **Avisos**: conteo de productos con stock bajo y link `"Ver productos"` a `/panel/stock` (`panel.astro:54-58,124-146`).
  - `UpsellCard`: muestra 1 oferta elegida de `/api/panel/indice` (`panel.astro:69,148-176`).
- **Acciones / botones:**
  - Atajos: `Vender` (`/venta`), `Productos` (`/panel/stock`), `Fiado` (`/panel/fiado`), y para Dueño `Configurar comercio` (`/onboarding?tenant_id=...`, `panel.astro:60-67`).
  - Botón `Ahora no` para descartar upsell por 30 días en `localStorage` (`panel.astro:178-196`, `UpsellCard.astro:11`).
  - Link `Ver planes` (`/panel/plan`, solo Dueño) en `UpsellCard` (`UpsellCard.astro:9`).
  - Botón `Preguntale al negocio` que abre `AsistenteDrawer` (`AsistenteDrawer.astro:2-4`).
- **Formularios y diálogos:**
  - `BienvenidaDialog` (`<dialog id="bienvenida-panel-dialogo">`, solo Dueño): checklist de configuración con botones `No tengo empleados` y `Entendido` (`panel.astro:218-220`, `BienvenidaDialog.astro:9-32`).
  - `AsistenteDrawer` (`<dialog id="asistente-drawer">`): chat de preguntas al negocio (`#asistente-form`), chips sugeridos, medidor de cupo, cifras, link `Ver reporte` y vista upsell si no incluye `asistente_ia` (`AsistenteDrawer.astro:8-66`).
- **Restricciones por rol y permisos:**
  - Saldo de caja en `KpiStrip` condicionado a `puedeVerSaldoCaja(rol, permisos)` (`rol === "dueno" || permisos.includes("ver_saldos_caja")`, `panel.astro:43`, `panel-modulos.ts:338-340`).
  - `BienvenidaDialog` y link `Configurar comercio` solo Dueño (`panel.astro:18-37`).
  - `GuiaEmpleado` solo Empleado (`orientacion-panel.ts:6-12`).
  - En `UpsellCard`, Dueño ve link `Ver planes`; Empleado ve texto `"Pedile al Dueño que lo active"` (`panel.astro:171-173`).
- **Módulo del plan / índice:** `id: "dashboard"`, `requisito: { tipo: "siempre" }` (`panel-modulos.ts:109`).
- **Quién la enlaza:**
  - `BARRA_TABLERO` ("Inicio", `panel-modulos.ts:213`) y `PanelTopbar` (logo/marca, `PanelTopbar.astro:26`).
  - Auth post-login: `destinoLogin()` (`src/modules/auth/destino-login.ts:16,22,35`), `src/pages/api/auth/login.ts:61`, `src/pages/api/auth/callback.ts:91,278-279`.
  - OAuth Google integraciones: redirige a `/panel?google=conectado` y `/panel?google=error&motivo=...` (`src/pages/api/integrations/callback.ts:38,124`).
  - Alta y onboarding: `src/pages/alta/estado.astro:28,78`, `src/pages/onboarding.astro:9,17,54,140`.
  - Otras páginas del panel: `src/pages/panel/pronto.astro:16`, `src/pages/panel/usuarios.astro:7,109` (redirect cuando no es Dueño).
  - Asistente IA: `ventas_periodo` → `/panel#kpi-strip` (`src/modules/ia/reportes.ts:11`).
  - Bot WhatsApp (constantes con hash): `PEDIDOS_WEB_URL = "/panel#proveedores"`, `MOVIMIENTOS_WEB_URL = "/panel#movimientos"` (`src/modules/whatsapp/dia-a-dia.ts:37-38`), `FICHA_PROVEEDORES_URL = "/panel#proveedores"` (`src/modules/whatsapp/envio-proveedor.ts:64`).
  - Tests e2e: `dash-s7-drawer`, `dash-s9-estados`, `dash-s12-indice`, `kpi-skeleton`, `landing`, `marca2`, `navegacion-vt`, `plan-s8-upsell`, `plan-s9-upsell`, `tb-tema-claro`, `tema`.

---

### 3.2 `/panel/caja` — Caja
- **Archivo:** `src/pages/panel/caja.astro` (1051 líneas).
- **Propósito:** Gestión completa de caja: saldos por medio, movimientos y exportación CSV, vencimientos de caja, comprobantes QR, retiros a caja fuerte, reversas, cierre de jornada y flujo de turnos (abrir, conciliar a ciegas, resolver disputa).
- **Datos que muestra:**
  - Card **Saldo de caja** (`#saldo-caja`): total y desglose por medio (`GET /api/cash/balance`, `caja.astro:11-18,269-285`).
  - Card **Últimos movimientos** (`#card-movimientos`): tabla de últimos 10 movimientos con Id, Tipo, Medio, Importe, Origen, Nota (`GET /api/cash/history?limit=10`, `caja.astro:20-33,294-311`).
  - Card **Vencimientos de caja** (`#card-venc`): lista de vencimientos con concepto, monto, estado y flag `avisa` (`GET /api/cash/due-items`, `caja.astro:37-44,326-353`).
  - Card **Comprobantes QR** (`#card-qr`): tabla con Operación, Importe, Estado, Origen (`GET /api/cash/qr`, `caja.astro:95-105,925-951`).
  - Card **Cerrar jornada** (`#card-cierre`): estado abierta/cerrada del día civil AR (`GET /api/cash/close?fecha=...`, `caja.astro:166-170,526-542`).
- **Acciones / botones:**
  - `Exportar CSV` (`GET /api/cash/export`, descarga `caja-historial.csv`, `caja.astro:31,598-629`).
  - `Pagar` por cada vencimiento no pagado (`PATCH /api/cash/due-items?id=...`, con confirmación, `caja.astro:339-345,361-396`).
  - `Deshacer` por cada comprobante QR (`DELETE /api/cash/qr?numero_operacion=...`, con confirmación, `caja.astro:938-944,959-984`).
  - `Cerrar jornada` (`POST /api/cash/close`, visible si abierta, con confirmación, `caja.astro:168,544-580`).
- **Formularios y diálogos:**
  - 8 formularios en la página:
    1. `#venc-form`: Agregar vencimiento (`concepto`, `vence_el`, `monto_centavos` → `POST /api/cash/due-items`, `caja.astro:45-59,398-447`).
    2. `#mov-form`: Registrar movimiento manual (`tipo`, `metodo`, `origen`, `monto_centavos`, `nota` → `POST /api/cash/movements`, `caja.astro:62-92,449-505`; pide `confirmar()` si es egreso).
    3. `#qr-form`: Cargar comprobante QR (`numero_operacion`, `monto_centavos` → `POST /api/cash/qr`, `caja.astro:106-117,986-1042`; pide `confirmar()`).
    4. `#drop-form`: Retiro a caja fuerte (`fecha_jornada`, `monto_centavos`, `motivo`, `creado_por`, checkbox `sorpresa` → `POST /api/cash/drops`, `caja.astro:120-145,631-688`; pide `confirmar()`).
    5. `#rev-form`: Revertir movimiento (`revierte_a`, `motivo`, `actor` → `POST /api/cash/reversals`, `caja.astro:147-164,870-922`; pide `confirmar()`).
    6. `#turno-form`: Abrir turno (`turno`, `entregado_por`, `esperado_centavos` → `POST /api/cash/shifts`, `caja.astro:173-190,691-744`).
    7. `#conciliar-form`: Conciliar turno a ciegas (`turno_id`, `contado_centavos`, desglose por los 5 medios → `POST /api/cash/shifts/conciliate`, `caja.astro:192-211,746-813`; pide `confirmar()`).
    8. `#resolver-form`: Resolver disputa de turno (`turno_id`, `resuelto_por`, `nota` → `POST /api/cash/shifts/resolve`, `caja.astro:214-231,816-867`; pide `confirmar()`).
  - Usa `ConfirmDialog` (vía `confirmar()`) en 7 acciones destructivas/financieras.
- **Restricciones por rol y permisos:**
  - Card `#saldo-caja` oculta si `!puedeVerSaldoCaja(rol, permisos)` (`caja.astro:6-7,11,265`).
  - Resto de la página visible para Dueño y Empleado; los permisos de acciones como `resolve` se validan del lado servidor por sesión (`caja.astro:815`).
- **Módulo del plan / índice:** `id: "caja"`, `requisito: { tipo: "siempre" }` (`panel-modulos.ts:112`).
- **Quién la enlaza:**
  - `ENTRADAS_MAS` (grupo `caja`, `panel-modulos.ts:287`).
  - Onboarding wizard (`src/modules/onboarding/wizard.ts:38`).
  - Asistente IA (`caja_dia` → `/panel/caja`, `src/modules/ia/reportes.ts:16`).
  - Emails: placeholders `{{caja_url}}` (`eventos-operacion.ts:62`) y `{{turnos_url}}` (`eventos-v1.ts:51,67`).
  - Tests e2e: `dash-s7-drawer`, `dash-s9-estados`, `dash-s12-indice`, `nav-s3-skeleton`, `nav-s5-pintado`, `plan-s8-upsell`, `tb-tema-claro`.

---

### 3.3 `/panel/stock` — Stock / Productos
- **Archivo:** `src/pages/panel/stock.astro` (1668 líneas).
- **Propósito:** Gestión integral del catálogo de productos, consulta de lotes FEFO, alta de producto, ingreso de mercadería, conteo físico, gestión de ubicaciones, y cola guiada de puesta al día (catálogo sugerido, stock inicial pendiente, precios pendientes).
- **Datos que muestra:**
  - KPIs de catálogo: cantidad de `Productos` (`#stock-productos`), `Bajo mínimo` (`#stock-umbral`), resumen con mínimo y sin verificar (`#stock-resumen`, `stock.astro:22-25,116,436-448`).
  - `TablaCatalogo` virtualizada (`columnas="stock"`, `GET /api/products?panel=1`, `stock.astro:26,464-477`) con edición inline del código de producto (`PATCH /api/products?sku=...`, `stock.astro:1409`).
  - Lista de **Lotes FEFO** (`#lote-lista`, `GET /api/lots?sku=...`, `stock.astro:34-40,885`).
  - Cola progresiva (`#cola-cabecera`): muestra el paso prioritario entre **Completá el precio** (`GET /api/stock/precio`), **Cargá el stock inicial** (`GET /api/stock/inicial`) y **Catálogo sugerido para tu rubro** (`GET /api/stock/plantilla`) (`stock.astro:117-148,409-430`).
  - Panel plegable **Ubicaciones** (`#ubicaciones`, `GET /api/locations`, `stock.astro:150-170,1059`).
- **Acciones / botones:**
  - Selector de acción `#accion-codigo` (`agregar`, `ingreso`, `conteo`, `lotes`) + input `#codigo-producto` + botón `Escanear` con cámara (`#leer-camara`, `stock.astro:44-62`).
  - Botón `Agregar producto` (`#cta-agregar-producto`, visible cuando la cola está al día, `stock.astro:63,428-429`).
  - En alta duplicado: `Abrir ese producto en el catálogo`, `Reintentar solo el ingreso` (`stock.astro:110-113`).
  - En catálogo sugerido: `Crear seleccionados`, `Omitir sugerencias` (`POST /api/stock/plantilla`, `stock.astro:128-131,823,866`).
  - En stock inicial / precio pendiente: botón `Guardar` por fila (`POST /api/stock/inicial`, `POST /api/stock/precio`, `stock.astro:499,646`).
  - En ubicaciones: botón `Ubicaciones` (toggle), `Cerrar`, `Entendido` (aviso inicial), editar/renombrar ubicación (`PATCH /api/locations`, `stock.astro:150-158,979`).
  - En lotes: botón `Buscar lotes` (`#lote-buscar`, `stock.astro:37`).
- **Formularios y diálogos:**
  - 5 formularios:
    1. `#alta-producto-form`: nombre, precio venta, cantidad inicial, costo, recargo %, ubicación, checkbox `Se vende por peso` (`POST /api/products` + `POST /api/stock/ingreso`, `stock.astro:67-114,1288,1349`).
    2. `#ubicacion-form`: nueva ubicación (`POST /api/locations`, `stock.astro:160-168,1093`).
    3. `#ingreso-form`: cantidad, costo, vence el, checkbox `Actualizar precio de venta al sugerido` (`POST /api/stock/ingreso`, `stock.astro:173-200,1561`).
    4. `#conteo-form`: cantidad física, contado por, motivo (Dueño) (`POST /api/counts` + confirmar `PATCH /api/counts?id=...`, `stock.astro:202-218,1618,1636`).
    5. Edición inline de código en `TablaCatalogo.tsx:101-106`.
- **Restricciones por rol y permisos:**
  - Pasa `rol` y `permisos` a `#stock-contexto` y `TablaCatalogo` (`stock.astro:11-16,26`).
  - Solo Dueño carga `/api/prices/markups` (`stock.astro:594-596`) y envía `motivo` en conteo (`stock.astro:1606`).
  - Si `/api/stock/inicial`, `/api/stock/precio` o `/api/stock/plantilla` devuelven `403`, las tarjetas de cola se ocultan silenciosamente (`stock.astro:554,755,803`).
- **Módulo del plan / índice:** `id: "stock"`, `requisito: { tipo: "siempre" }` (`panel-modulos.ts:113`).
- **Quién la enlaza:**
  - `BARRA_TABLERO` ("Productos", `panel-modulos.ts:214`).
  - `/panel` (atajo `Productos` y link del aviso de stock bajo, `panel.astro:62,141`).
  - `/panel/stock/importar` (`Volver al stock`, `importar.astro:40`).
  - Asistente IA (`por_vencer`, `stock_bajo` → `/panel/stock`, `src/modules/ia/reportes.ts:12,14`).
  - Modo (`src/lib/modo.ts:224`).
  - Tests e2e: `catalogo-mil`, `dash-s12-indice`, `ds-s15-listas`, `nav-s3-skeleton`, `nav-s4-cancelacion`, `navegacion-vt`, `plan-s8-upsell`, `stock-alta-producto-nuevo`, `stock-s19-formulario`, `tb-tema-claro`, `tema`.

---

### 3.4 `/panel/stock/importar` — Importar stock
- **Archivo:** `src/pages/panel/stock/importar.astro` (290 líneas).
- **Propósito:** Importación masiva de catálogo y stock desde CSV o Excel (.xlsx) con vista previa y confirmación idempotente (`importar.astro:4-14`).
- **Datos que muestra:**
  - Contadores de vista previa: filas leídas, válidas, nuevas, existentes, con error (`importar.astro:120-135`).
  - Advertencia de codificación Windows-1252 si aplica (`importar.astro:201-205`).
  - Tabla de hasta 30 filas (Fila, Estado, SKU, Nombre, Precio, Cantidad, Stock actual, Stock resultante, Errores) (`importar.astro:137-195`).
  - Resultado final de importación con cantidades aplicadas (`importar.astro:275-277`).
- **Acciones / botones:**
  - Link `Descargar plantilla CSV` (`/api/stock/importar/plantilla.csv`, `importar.astro:15`).
  - Botón `Vista previa` (`POST /api/stock/importar/preview`, `importar.astro:22,237`).
  - Botón `Confirmar y aplicar` (`POST /api/stock/importar/confirmar` con `Idempotency-Key` y `archivo_sha256`, `importar.astro:37,263-267`).
  - Link `Volver al stock` (`/panel/stock`, visible tras confirmar, `importar.astro:40,283`).
- **Formularios y diálogos:** 1 formulario (`#form-importar`, input `file` `.csv,.xlsx`, `importar.astro:17-26`). Sin diálogos propios.
- **Restricciones por rol y permisos:** Sin guard SSR en la página; el cliente muestra `"No tenés permiso."` si el endpoint responde `403` (`importar.astro:96`). En `ENTRADAS_MAS` no lleva `soloDueno` (`panel-modulos.ts:275`).
- **Módulo del plan / índice:** `indice: "stock"` en `ENTRADAS_MAS` (`panel-modulos.ts:275`), siempre incluido.
- **Quién la enlaza:**
  - `ENTRADAS_MAS` (grupo `productos`, `panel-modulos.ts:275`).
  - Onboarding wizard (`salidaSi: "/panel/stock/importar"`, `src/modules/onboarding/wizard.ts:31`).

---

### 3.5 `/panel/precios` — Precios
- **Archivo:** `src/pages/panel/precios.astro` (255 líneas).
- **Propósito:** Ver lista de precios vigentes del catálogo y previsualizar/aplicar ajustes porcentuales individuales por producto (`precios.astro:22`).
- **Datos que muestra:**
  - `TablaCatalogo` virtualizada (`columnas="precios"`, `GET /api/products?panel=1`, `precios.astro:28-31,106`).
  - Resultado de previsualización (`SKU: $vigente → $nuevo`, `precios.astro:179-185`).
- **Acciones / botones:**
  - Atajo `Configurar porcentaje y redondeo` → `/panel/configuracion` (`precios.astro:24-26`).
  - `Previsualizar` (`POST /api/prices/preview`, `precios.astro:48,143`).
  - `Confirmar ajuste` (`POST /api/prices/adjustments` con `confirmar()`, visible tras previsualizar, `precios.astro:49,193-252`).
- **Formularios y diálogos:** 1 formulario (`#preview-form`: producto, dirección suba/baja, porcentaje, `precios.astro:36-51`) + `ConfirmDialog` al aplicar (`precios.astro:203-218`).
- **Restricciones por rol y permisos:** **Solo Dueño** — `soloDueno: true` en `MODULOS_INDICE` (`panel-modulos.ts:115`) y `ENTRADAS_MAS` (`panel-modulos.ts:277`), más bloqueo SSR `403` si `nav.rol !== "dueno"` (`precios.astro:11-16`).
- **Módulo del plan / índice:** `id: "precios"`, `requisito: { tipo: "siempre" }`, `soloDueno: true` (`panel-modulos.ts:115`).
- **Quién la enlaza:**
  - `ENTRADAS_MAS` (grupo `productos`, `panel-modulos.ts:277`).
  - Asistente IA (`margen_producto` → `/panel/precios`, `src/modules/ia/reportes.ts:15`).
  - Tests e2e: `catalogo-mil`, `dash-s12-indice`, `ds-s15-listas`, `nav-s4-cancelacion`, `nav-s6-reduced-motion`, `plan-s8-upsell`.

---

### 3.6 `/panel/proveedores` — Proveedores
- **Archivo:** `src/pages/panel/proveedores.astro` (567 líneas).
- **Propósito:** Alta de proveedores, consulta y pago de cuenta corriente, creación y cierre de órdenes de compra, e invitación/gestión de contactos de proveedores por WhatsApp (`proveedores.astro:5`).
- **Datos que muestra:**
  - Buscador predictivo de proveedores (`GET /api/suppliers?q=...&limit=8`, `proveedores.astro:33-37,212`).
  - Saldo de cuenta corriente: Facturado, Pagado, Saldo (`GET /api/supplier-invoices/account?cuit=...`, `proveedores.astro:44-45,156-177`).
  - Lista de contactos WhatsApp de proveedores con estado (`verificado`, `revocado`, `pendiente`) (`GET /api/suppliers/contactos`, `proveedores.astro:130-132,320-350`).
  - Código de invitación generado (`PROV <código>`, validez 30 min, `proveedores.astro:129,379-382`).
- **Acciones / botones:**
  - `Consultar` cuenta corriente (`proveedores.astro:42`).
  - Link `Pagos` → `/panel/pagos` para pagos sueltos a beneficiarios (`proveedores.astro:47`).
  - `Generar código de invitación` (`POST /api/suppliers/invitar`, `proveedores.astro:127,366`).
  - `Aprobar` / `Revocar` por cada contacto WhatsApp (`POST /api/suppliers/contactos/decidir`, `proveedores.astro:301,334-347`).
- **Formularios y diálogos:**
  - 4 formularios:
    1. `#prov-form`: Alta de proveedor (`cuit`, `nombre`, `email`, `telefono` → `POST /api/suppliers`, `proveedores.astro:9-28,270`).
    2. `#pago-form`: Pagar al proveedor (`supplier_cuit`, `monto_centavos`, `metodo`, `fecha_iso`, `creado_por`, `factura_id` → `POST /api/supplier-invoices/payments`, con `confirmar()`, `proveedores.astro:48-75,522-531`).
    3. `#oc-form`: Nueva orden de compra (`supplier_cuit`, `creado_por`, `sku`, `qty`, `costo_centavos` → `POST /api/purchase-orders`, `proveedores.astro:82-104,414`).
    4. `#oc-cerrar-form`: Cerrar orden (`order_id`, `quien` → `POST /api/purchase-orders/close`, con `confirmar()`, `proveedores.astro:109-120,464-476`).
- **Restricciones por rol y permisos:** Sin `soloDueno` en `ENTRADAS_MAS` ni guard SSR en la página.
- **Módulo del plan / índice:** `id: "proveedores"`, `requisito: { tipo: "siempre" }` (`panel-modulos.ts:116`).
- **Quién la enlaza:**
  - `ENTRADAS_MAS` (grupo `compras`, `panel-modulos.ts:288`).
  - `/panel/pagos` (`pagos.astro:10`).
  - `/panel/alertas/historial` vía respuesta `ver_en` de `/api/alertas/armar-pedido` (`VER_BORRADOR = "/panel/proveedores"`, `src/lib/repos/armar-pedido.ts:26`, `historial.astro:85-89`).
  - Emails: placeholder `{{pedidos_url}}` (`resumen-semanal.ts:113`, `stock-matutino.ts:109`).
  - Tests e2e: `dash-s12-indice`, `plan-s8-upsell`.

---

### 3.7 `/panel/consumos` — Consumos (servicios)
- **Archivo:** `src/pages/panel/consumos.astro` (825 líneas).
- **Propósito:** Gestión de cuentas de servicios (luz, gas, agua, internet, teléfono, tasas, ARCA, otro), facturas próximas/vencidas con visor de comprobante original y copia en Google Photos, revisión de borradores detectados en Gmail, y pago de facturas con egreso en caja (`consumos.astro:5`).
- **Datos que muestra:**
  - Lista de cuentas de servicio (`GET /api/service-accounts`, `consumos.astro:45-46,161`).
  - Listas **Próximas a vencer** (7 días) y **Vencidas** (`GET /api/utility-bills/due?dentro_dias=7`, `consumos.astro:49-55,337`).
  - **Ficha de la factura** (`#ficha-factura`): resumen, enlace/imagen/iframe PDF del Original propio (`GET /api/utility-bills/:id/original`), badge de estado en Google Photos y acceso secundario temporal (`GET /api/utility-bills/:id/photos-copia`) (`consumos.astro:58-78,230-334`).
  - Lista de **Borradores de email** detectados en Gmail con alertas de vencido / confianza baja / pide revisión y vista previa de imagen PNG del cuerpo del mail (`GET /api/email-drafts`, `consumos.astro:80-102,383-476`).
- **Acciones / botones:**
  - `Ver ficha` en cada factura próxima/vencida (`consumos.astro:219-224`).
  - `Cerrar` ficha, `Abrir Original`, `Ver copia en Photos` (`consumos.astro:64,69,74`).
  - `Revisar` por cada borrador (`consumos.astro:412-417`).
  - `Confirmar factura` (`POST /api/email-drafts/confirm`, con `confirmar()`) y `Descartar` (`POST /api/email-drafts/discard`, con `confirmar()`) (`consumos.astro:97-98,510-604`).
- **Formularios y diálogos:**
  - 3 formularios:
    1. `#cuenta-form`: Crear cuenta de servicio (`servicio`, `proveedor`, `titular`, `alias`, `email_origen`, `vencimiento_tipico_dia` → `POST /api/service-accounts`, `consumos.astro:9-44,628`).
    2. `#borrador-form`: Revisar/confirmar borrador (`account_id`, `monto`, `vencimiento`, `periodo`, `consumos.astro:85-101`).
    3. `#pago-form`: Pagar factura (`bill_id`, `medio` → `POST /api/utility-bills/pay`, con `confirmar()`, `consumos.astro:107-118,676-700`).
- **Restricciones por rol y permisos:** Sin `soloDueno` en nav ni guard SSR.
- **Módulo del plan / índice:** `id: "consumos"`, `requisito: { tipo: "siempre" }` (`panel-modulos.ts:117`).
- **Quién la enlaza:**
  - `ENTRADAS_MAS` (grupo `servicios`, `panel-modulos.ts:289`).
  - Tests e2e: `dash-s12-indice`, `plan-s8-upsell`.

---

### 3.8 `/panel/devoluciones` — Devolución
- **Archivo:** `src/pages/panel/devoluciones.astro` (284 líneas).
- **Propósito:** Buscar un ticket de venta, seleccionar ítems/cantidades a devolver (total o parcial), indicar motivo y medio de reintegro, y registrar la devolución (`devoluciones.astro:7`).
- **Datos que muestra:**
  - Líneas del ticket con cantidades vendidas/devolvibles y peso si es por peso (`GET /api/tickets?incluir_devoluciones=1&numero=...`, `devoluciones.astro:17,190`).
  - Total a reintegrar y aviso si el ticket fue fiado (`devoluciones.astro:18-19`).
- **Acciones / botones:**
  - `Buscar` ticket (`devoluciones.astro:14`).
  - Botones de motivos rápidos (`MOTIVOS_RAPIDOS`, `devoluciones.astro:33,234-243`).
  - `Devolver todo`, `Cambiar selección`, `Otra devolución`, `Registrar devolución` (`POST /api/returns`, con `confirmar()`, `devoluciones.astro:35-38,203-231`).
- **Formularios y diálogos:** Campos controlados por máquina de estados (`devolucion-borrador.ts`): número de ticket, cantidades por línea, motivo, actor, medio de reintegro + `ConfirmDialog`.
- **Restricciones por rol y permisos:** Sin `soloDueno` en nav ni guard SSR.
- **Módulo del plan / índice:** `id: "devoluciones"`, `requisito: { tipo: "siempre" }` (`panel-modulos.ts:111`).
- **Quién la enlaza:**
  - `ENTRADAS_MAS` (grupo `vender`, `panel-modulos.ts:269-274`).
  - Tests e2e: `dash-s12-indice`.

---

### 3.9 `/panel/fiado` — Fiado
- **Archivo:** `src/pages/panel/fiado.astro` (375 líneas).
- **Propósito:** Ver cartera de clientes con saldo deudor, buscar cliente por nombre o ID, consultar su estado de mora y registrar cobros (`fiado.astro:5`).
- **Datos que muestra:**
  - Cartera inicial de clientes con saldo > 0 ordenados de mayor a menor deuda (`GET /api/credit/customers?limit=30` + `GET /api/credit/balance` por cliente, `fiado.astro:13,225-270`).
  - Resultados de búsqueda predictiva (`GET /api/credit/customers?q=...&limit=8`, `fiado.astro:8-12,282`).
  - Detalle del cliente elegido: Saldo, Estado (`en mora` / `al día`), Días de atraso y umbral (`fiado.astro:24,147-158`).
  - Resumen contextual sobre el formulario de cobro (`#fiado-contexto-cobro`, `fiado.astro:30,117-137`).
- **Acciones / botones:**
  - Botones por fila de cartera o búsqueda que autocompletan cliente y monto sugerido y scrollean al cobro (`fiado.astro:186-198,200-223`).
  - Desplegable `Consultar por ID` con botón `Consultar` (`fiado.astro:15-23`).
- **Formularios y diálogos:** 1 formulario (`#pago-form`: cliente, medio, monto en centavos → `POST /api/credit/payments`, con `confirmar()`, `fiado.astro:31-45,333-349`).
- **Restricciones por rol y permisos:** Sin `soloDueno` en nav ni guard SSR.
- **Módulo del plan / índice:** `id: "fiado"`, `requisito: { tipo: "siempre" }` (`panel-modulos.ts:118`).
- **Quién la enlaza:**
  - `BARRA_TABLERO` ("Fiado", `panel-modulos.ts:216`).
  - `/panel` (atajo `Fiado`, `panel.astro:63`).
  - Asistente IA (`deudores` → `/panel/fiado`, `src/modules/ia/reportes.ts:13`).
  - Modo (`src/lib/modo.ts:232`).
  - Emails: placeholder `{{fiado_url}}` (`eventos-v1.ts:106`).
  - Tests e2e: `dash-s12-indice`, `plan-s8-upsell`, `tb-tema-claro`.

---

### 3.10 `/panel/pagos` — Pagos (órdenes de pago a beneficiarios)
- **Archivo:** `src/pages/panel/pagos.astro` (278 líneas).
- **Propósito:** Preparar, confirmar y cancelar órdenes de pago a beneficiarios (pagos sueltos y servicios) que generan egreso en caja (`pagos.astro:5-12`).
- **Datos que muestra:**
  - Tabla de órdenes de pago: Número, Beneficiario, Concepto, Importe, Vence, Estado (`GET /api/payees` + `GET /api/payment-orders`, `pagos.astro:13-27,118-169`).
- **Acciones / botones:**
  - Link `Proveedores` → `/panel/proveedores` (`pagos.astro:10`).
  - Por cada orden en estado `preparada` o `vencida`: botón `Ya pagué` (`POST /api/payment-orders/confirm-paid`, usa `window.confirm()`) y botón `Cancelar` (`POST /api/payment-orders/cancel`, usa `window.prompt()` para motivo) (`pagos.astro:138-148,171-219`).
- **Formularios y diálogos:** 1 formulario (`#pago-form`: `payee_id`, `concepto`, `monto_centavos`, `vence_el_ms`, `medio_sugerido`, `instruccion`, `link_url`, `referencia`, `nota` → `POST /api/payment-orders/prepare`, `pagos.astro:32-73,243`). Usa `window.confirm` y `window.prompt` nativos (no `ConfirmDialog`).
- **Restricciones por rol y permisos:**
  - Sin guard SSR en la página.
  - En backend, `POST /api/payment-orders/confirm-paid` y `POST /api/payment-orders/cancel` llaman a `exigirDuenoDeRequest` (**Solo Dueño**, `src/pages/api/payment-orders/confirm-paid.ts:10`, `cancel.ts:10`).
- **Módulo del plan / índice:** **No figura** en `MODULOS_INDICE`, `BARRA_TABLERO` ni `ENTRADAS_MAS`.
- **Quién la enlaza:**
  - Únicamente `/panel/proveedores` (`proveedores.astro:47`).
  - Emails: placeholder `{{pagos_url}}` (`vencimientos.ts:72`, `eventos-seguridad.ts:78,115`).
  - Tests e2e: ninguno la referencia hoy.

---

### 3.11 `/panel/reportes` — Reportes
- **Archivo:** `src/pages/panel/reportes.astro` (166 líneas).
- **Propósito:** Ver rotación de productos en los últimos 28 días, consultar/generar snapshots manuales de rotación y ver los últimos 10 movimientos de caja (`reportes.astro:4,51-54`).
- **Datos que muestra:**
  - Tabla **Rotación de productos** (SKU, Nombre, Neto, Rotación; `GET /api/analytics/tablero?desde=...&hasta=...`, `reportes.astro:6-13,56-79`).
  - Lista **Snapshot de rotación** (Snapshot ID, Creado, Filas; `GET /api/analytics/snapshots?desde=...&hasta=...&origen=manual`, `reportes.astro:15-20,81-106`).
  - Tabla **Historial de caja** (Tipo, Medio, Importe, Origen; `GET /api/cash/history?limit=10`, `reportes.astro:23-30,140-160`).
- **Acciones / botones:** 1 botón: `Generar snapshot` (`POST /api/analytics/snapshots`, `reportes.astro:17,113-138`).
- **Formularios y diálogos:** Ninguno.
- **Restricciones por rol y permisos:** Sin `soloDueno` ni guard SSR.
- **Módulo del plan / índice:** `id: "reportes"`, `requisito: { tipo: "siempre" }` (`panel-modulos.ts:119`).
- **Quién la enlaza:**
  - `ENTRADAS_MAS` (grupo `reportes`, `panel-modulos.ts:298`).
  - Asistente IA (`top_productos`, `rotacion_lenta` → `/panel/reportes`, `src/modules/ia/reportes.ts:9,17`).
  - Tests e2e: `dash-s12-indice`, `plan-s8-upsell`.

---

### 3.12 `/panel/ventas-pendientes` — Ventas pendientes
- **Archivo:** `src/pages/panel/ventas-pendientes.astro` (605 líneas).
- **Propósito:** Revisar, editar (líneas, pagos o JSON avanzado), reintentar o descartar ventas offline marcadas como `no_aplicable` (`ventas-pendientes.astro:5-6`).
- **Datos que muestra:**
  - Lista de ventas no aplicables (`GET /api/sync/no-aplicables`, `ventas-pendientes.astro:594-597`): fecha de creación, caja (`device_code-device_seq`), fecha ocurrida, total, motivo legible (`SIN_STOCK`, `PAGOS_NO_SUMAN`, `FISCAL_RECHAZO`, etc., `ventas-pendientes.astro:89-96,275-292`).
- **Acciones / botones:**
  - Por cada venta: `Agregar línea`, `Quitar línea`, `Agregar pago`, `Quitar pago`, `Reintentar`, `Descartar` (con `confirmar()`), desplegable `JSON avanzado` con `Reintentar con JSON` (`POST /api/sync/no-aplicables`, `ventas-pendientes.astro:195-248,299-362`).
- **Formularios y diálogos:** Editor dinámico de líneas (SKU, nombre, cantidad, precio unitario) y pagos (medio, monto) + textarea de JSON avanzado + `ConfirmDialog` para descartar.
- **Restricciones por rol y permisos:** **Solo Dueño** — `soloDueno: true` en `MODULOS_INDICE` (`panel-modulos.ts:127`) y `ENTRADAS_MAS` (`panel-modulos.ts:266`); sin guard SSR en la página, pero `GET`/`POST /api/sync/no-aplicables` exigen Dueño (`403`, `src/pages/api/sync/no-aplicables.ts:24-31,43,54`).
- **Módulo del plan / índice:** `id: "ventas-pendientes"`, `requisito: { tipo: "siempre" }`, `enPills: false`, `soloDueno: true` (`panel-modulos.ts:120-128`). Además `/api/panel/indice` devuelve el contador `ventas_pendientes` para el Dueño (`indice.ts:47-53`).
- **Quién la enlaza:**
  - `ENTRADAS_MAS` (grupo `vender`, `panel-modulos.ts:260-267`).
  - Emails: conceptualmente vinculada a `{{sync_url}}` (`eventos-operacion.ts:47,93`).

---

### 3.13 `/panel/alertas/umbrales` — Umbrales de alerta
- **Archivo:** `src/pages/panel/alertas/umbrales.astro` (392 líneas).
- **Propósito:** Definir stock mínimo y cantidad a reponer por producto o masivamente por categoría, con sugerencia basada en ventas de 7 días (`umbrales.astro:6`).
- **Datos que muestra:**
  - Tabla de productos (`GET /api/products`) con SKU, nombre, categoría, `min_stock`, `reorder_qty` y sugerencia de mínimo basada en `GET /api/analytics/tablero` de 7 días (`umbrales.astro:26-38,323-387`).
- **Acciones / botones:**
  - Links en cabecera a `Destinatarios de alertas` (`/panel/alertas/destinatarios`) y `Historial` (`/panel/alertas/historial`) (`umbrales.astro:8`).
  - `Aplicar al sector` (edición masiva con `confirmar()` que pide escribir el nombre del sector, `umbrales.astro:21,294-321`).
  - `Guardar cambios` (`PATCH /api/products?sku=...` por cada producto cambiado, con toast que ofrece `Deshacer`, `umbrales.astro:35,235-292`).
- **Formularios y diálogos:** Controles de edición masiva (categoría, mínimo, a reponer) + inputs en tabla + `ConfirmDialog` con `nombreRequerido`.
- **Restricciones por rol y permisos:** Sin `soloDueno` en nav ni guard SSR.
- **Módulo del plan / índice:** `id: "alertas"` (`alguna: ["alertas_email", "alertas_whatsapp"]`, `panel-modulos.ts:138-144`) + `<UpsellPantalla superficie="alertas_whatsapp">` (`umbrales.astro:7`).
- **Quién la enlaza:**
  - `ENTRADAS_MAS` (grupo `productos`, `panel-modulos.ts:278`) y `MODULOS_INDICE` (`panel-modulos.ts:140`).
  - `/panel/alertas/destinatarios` (`Volver a umbrales`, `destinatarios.astro:10`).
  - `StockCard.astro:6` (componente huérfano).
  - Tests e2e: `dash-s12-indice`, `plan-s8-upsell`, `plan-s9-upsell`.

---

### 3.14 `/panel/alertas/destinatarios` — Destinatarios de alertas
- **Archivo:** `src/pages/panel/alertas/destinatarios.astro` (169 líneas).
- **Propósito:** Configurar quién recibe alertas de stock bajo, por qué canal (WhatsApp / Email / Ambos), a qué hora matutina y pausas temporales (`destinatarios.astro:5`).
- **Datos que muestra:**
  - Lista de destinatarios (Dueño y Encargados) con sus canales activos, hora matutina y pausa (`GET /api/alertas/destinatarios`, `destinatarios.astro:68-166`).
- **Acciones / botones:**
  - `Guardar` preferencias editables (`PUT /api/alertas/destinatarios`, `destinatarios.astro:52-66,122-128`).
  - `Generar código de vinculación` → navega a `/panel/bot/config` si `ofrecerCodigo` está activo (`destinatarios.astro:131-143`).
  - Link `Volver a umbrales` → `/panel/alertas/umbrales` (`destinatarios.astro:10`).
- **Formularios y diálogos:** Controles inline por fila editable (`canal`, `aviso_hora`, `pausado_hasta`). Sin diálogos.
- **Restricciones por rol y permisos:** Sin `soloDueno`; el backend marca `fijo` / `editable` por fila según la persona autenticada (`destinatarios.astro:83-149`). Si el plan no incluye `alertas_whatsapp`, el selector restringe el canal a solo `email` (`destinatarios.astro:94-96,156-157`).
- **Módulo del plan / índice:** `indice: "alertas"` en `ENTRADAS_MAS` (`panel-modulos.ts:279-285`) + `<UpsellPantalla superficie="alertas_whatsapp">` (`destinatarios.astro:6`).
- **Quién la enlaza:**
  - `ENTRADAS_MAS` (grupo `productos`, `panel-modulos.ts:279-285`).
  - `/panel/alertas/umbrales` (`umbrales.astro:8`).

---

### 3.15 `/panel/alertas/historial` — Historial de alertas
- **Archivo:** `src/pages/panel/alertas/historial.astro` (107 líneas).
- **Propósito:** Ver el registro diario de alertas de stock bajo enviadas y disparar un borrador de pedido al proveedor (`historial.astro:5`).
- **Datos que muestra:**
  - Tabla de alertas enviadas: Fecha, Producto (nombre y SKU), Stock, Mínimo, Urgente, Canal, Estado (`GET /api/alertas/historial`, `historial.astro:9-13,43-61`).
- **Acciones / botones:**
  - `Armar pedido` por cada fila (`POST /api/alertas/armar-pedido`, usa `confirm()` nativo; al responder muestra link `Ver en Proveedores` hacia `/panel/proveedores`, `historial.astro:63-97`).
- **Formularios y diálogos:** Ningún formulario; usa `window.confirm()` nativo.
- **Restricciones por rol y permisos:** Sin `soloDueno` ni guard SSR.
- **Módulo del plan / índice:** En `ENTRADAS_MAS` **no** tiene `indice` (`panel-modulos.ts:286`), pero en la página sí envuelve todo con `<UpsellPantalla superficie="alertas_whatsapp">` (`historial.astro:6`).
- **Quién la enlaza:**
  - `ENTRADAS_MAS` (grupo `productos`, `panel-modulos.ts:286`).
  - `/panel/alertas/umbrales` (`umbrales.astro:8`).
  - `AlertasCard.astro:12` (componente huérfano).
  - Emails: placeholder `{{alertas_url}}` (`stock-matutino.ts:138`).

---

### 3.16 `/panel/bot/config` — Bot de WhatsApp
- **Archivo:** `src/pages/panel/bot/config.astro` (264 líneas).
- **Propósito:** Vincular teléfonos al bot de WhatsApp mediante código temporal con cuenta regresiva y activar/desactivar los módulos que el bot puede responder (`config.astro:6`).
- **Datos que muestra:**
  - Lista de personas del comercio con rol, estado de opt-in y teléfonos enmascarados/estados (`GET /api/whatsapp/vinculos`, `config.astro:8-11,96-124,239`).
  - Código temporal `VINCULAR <código>` con cuenta regresiva de 10 minutos y sondeo cada 5 s (`config.astro:26-29,143-160`).
  - `BotModulosCard`: lista de 6 módulos (`rotacion`, `vencimientos`, `flujo_caja`, `cobranza`, `ordenes_produccion`, `entregas`) con switches (`GET /api/bot-modulos`, `BotModulosCard.astro:16-31`).
- **Acciones / botones:**
  - `Vincular WhatsApp` (abre el formulario si no hay vinculados), `Generar código` / `Generar código nuevo` (`POST /api/whatsapp/vincular-code`, `config.astro:15,22,169`).
  - Link `Ver historial de consultas` → `/panel/bot/historial` (`config.astro:33`).
  - Checkboxes de módulos del bot (`PATCH /api/bot-modulos`, con `confirmar()` que pide escribir el nombre del módulo al desactivar, `BotModulosCard.astro:32-63`).
- **Formularios y diálogos:** 1 formulario (`#vinc-form`: celular, `config.astro:18-24`) + `ConfirmDialog` en `BotModulosCard`.
- **Restricciones por rol y permisos:** Sin `soloDueno` en nav ni guard SSR; en `BotModulosCard`, solo el Dueño puede editar los checkboxes (`j.puede_editar`, `BotModulosCard.astro:8,29,68`).
- **Módulo del plan / índice:** `id: "bot"`, `requisito: { tipo: "feature", feature: "bot_consulta" }` (`panel-modulos.ts:129-136`) + `<UpsellPantalla superficie="bot">` (`config.astro:7`).
- **Quién la enlaza:**
  - `ENTRADAS_MAS` (grupo `ajustes`, `panel-modulos.ts:299`) y `MODULOS_INDICE` (`panel-modulos.ts:132`).
  - `/panel/bot/historial` (`Volver a configuración del bot`, `historial.astro:21`).
  - `/panel/alertas/destinatarios` (`Generar código de vinculación`, `destinatarios.astro:140`).
  - `BotModulosCard.astro:7` (link a sí misma).
  - Tests e2e: `dash-s12-indice`, `plan-s8-upsell`, `plan-s9-upsell`.

---

### 3.17 `/panel/bot/historial` — Historial del bot
- **Archivo:** `src/pages/panel/bot/historial.astro` (170 líneas).
- **Propósito:** Consultar el historial virtualizado y paginado de preguntas de stock/precio respondidas por WhatsApp (`historial.astro:5`).
- **Datos que muestra:**
  - Lista virtualizada (`ventanaVisible`, scroll infinito por `cursor`) con hora AR, teléfono, fuente (`db` / memoria), pregunta y respuesta (`GET /api/whatsapp/historial`, `historial.astro:17-20,78-158`).
- **Acciones / botones:**
  - Filtros: selector `Persona` (solo si el backend devuelve `personas`), fechas `Desde` y `Hasta`, botón `Actualizar` (`historial.astro:8-15,133-148,160`).
  - Link `Volver a configuración del bot` → `/panel/bot/config` (`historial.astro:21`).
- **Formularios y diálogos:** Barra de filtros sin `<form>` ni diálogos.
- **Restricciones por rol y permisos:** Sin `soloDueno` en nav; el filtro `Persona` solo aparece si la API devuelve la lista (Dueño).
- **Módulo del plan / índice:** `indice: "bot"` en `ENTRADAS_MAS` (`panel-modulos.ts:300`) + `<UpsellPantalla superficie="bot">` (`historial.astro:6`).
- **Quién la enlaza:**
  - `ENTRADAS_MAS` (grupo `ajustes`, `panel-modulos.ts:300`).
  - `/panel/bot/config` (`config.astro:33`).

---

### 3.18 `/panel/configuracion` — Configuración (de precios)
- **Archivo:** `src/pages/panel/configuracion.astro` (520 líneas).
- **Propósito:** Configurar el porcentaje de recargo por defecto, paso de redondeo (`$1`, `$10`, `$50`, `$100`) y topes de suba/baja de precios, simular un precio en vivo y recalcular masivamente productos en modo recargo (`configuracion.astro:40-44`). *Nota:* a pesar del nombre genérico de la ruta (`/panel/configuracion`), hoy contiene **exclusivamente** configuración de precios.
- **Datos que muestra:**
  - Valores actuales de `price_settings` leídos en SSR (`leerPriceSettings()`, `configuracion.astro:22-28`).
  - Simulador en vivo ("Probalo en vivo"): calcula el precio sugerido según costo ingresado, recargo y paso (`configuracion.astro:108-120,286-308`).
  - Tabla de impacto de recálculo masivo (Producto, Actual, Sugerido, Modo `recargo`/`manual` + motivo omitido; `GET /api/prices/recalculate`, `configuracion.astro:131-140,331-398`).
  - Aviso offline si `navigator.onLine === false` (deshabilita edición, `configuracion.astro:45-47,310-323`).
- **Acciones / botones:**
  - `Guardar configuración` (`PUT /api/prices/settings`, `configuracion.astro:101,422`).
  - `Ver impacto` (`GET /api/prices/recalculate`, `configuracion.astro:129,382`).
  - `Aplicar recálculo` (`POST /api/prices/recalculate` con `confirmar()` exigiendo escribir `"RECALCULAR"`, `configuracion.astro:141,472-490`).
- **Formularios y diálogos:** 1 formulario (`#form-config`) + simulador en vivo + `ConfirmDialog` con `nombreRequerido: "RECALCULAR"`.
- **Restricciones por rol y permisos:** **Solo Dueño** — `soloDueno: true` en `ENTRADAS_MAS` (`panel-modulos.ts:303`) + bloqueo SSR `403` si `nav.rol !== "dueno"` (`configuracion.astro:12-18`).
- **Módulo del plan / índice:** Sin `indice` en `ENTRADAS_MAS` (`panel-modulos.ts:303`).
- **Quién la enlaza:**
  - `ENTRADAS_MAS` (grupo `ajustes`, `panel-modulos.ts:303`).
  - `/panel/precios` (`Configurar porcentaje y redondeo`, `precios.astro:25`).
  - `BannerSupresion.astro:27` (en `PanelShell`, visible en todas las páginas del panel si el dueño tiene email suprimido — enlace `Revisar` → `/panel/configuracion`).
  - Emails: placeholder `{{config_url}}` (`eventos-operacion.ts:77`) y `{{preferencias_url}}`.

---

### 3.19 `/panel/fiscal/delegacion` — Facturación ARCA
- **Archivo:** `src/pages/panel/fiscal/delegacion.astro` (105 líneas).
- **Propósito:** Ver el estado de la delegación fiscal con ARCA/proveedor, confirmar que ya se delegó y elegir el modo de la primera factura (`delegacion.astro:4`).
- **Datos que muestra:**
  - Mensaje para el dueño, estado de delegación (`pendiente`, `pendiente_proveedor`, `activa`, etc.), estado de cola pausada, aviso de revocación y modo elegido de primera factura (`GET /api/fiscal/wizard`, `delegacion.astro:6-9,38-68`).
- **Acciones / botones:**
  - `Ya lo hice en ARCA` (visible si `pendiente` o `pendiente_proveedor`; pide CUIT con `window.prompt()` y hace `POST /api/fiscal/delegacion-confirmada`, `delegacion.astro:11-13,70-85`).
  - Cuando está `activa`: `Primera venta con CAE` y `Venta de prueba + nota de crédito` (`POST /api/fiscal/wizard`, `delegacion.astro:15-23,87-102`).
- **Formularios y diálogos:** Sin `<form>`; usa `window.prompt()` nativo para el CUIT.
- **Restricciones por rol y permisos:** Sin `soloDueno` en `ENTRADAS_MAS` (`panel-modulos.ts:306`) ni guard SSR; `/api/fiscal/wizard` valida autorización (`403`, `src/pages/api/fiscal/wizard.ts:28`).
- **Módulo del plan / índice:** Sin `indice` en `ENTRADAS_MAS`.
- **Quién la enlaza:**
  - `ENTRADAS_MAS` (grupo `ajustes`, `panel-modulos.ts:306`).
  - `AjustesCard.astro:4` (componente huérfano).

---

### 3.20 `/panel/integraciones` — Gmail (y Google Photos + Reenvío)
- **Archivo:** `src/pages/panel/integraciones.astro` (35 líneas) + isla diferida `src/components/panel/IntegracionGmail.astro` (487 líneas).
- **Propósito:** Conectar/desconectar Gmail por OAuth para ingesta de facturas de servicios, gestionar una dirección alternativa de reenvío sin OAuth (y confirmar código de Gmail), y activar/desactivar copia de comprobantes en Google Photos (`integraciones.astro:21`, `IntegracionGmail.astro:101-276`).
- **Datos que muestra:**
  - Salud de conexión Gmail: cuenta conectada, estado (`sin_conexion`, `activa`, `error`, `desconectada`, `revocada`), estado de push watch y expiración, última ingesta, trabajos en cola, avisos al dueño, aviso de modo prueba/7 días (`IntegracionGmail.astro:101-137,152-160`).
  - Contador `Copias en Photos pendientes` y estado de conexión de Google Photos (`IntegracionGmail.astro:138-140,225-246`).
  - Estado de **Dirección de reenvío (sin OAuth)**: activa / sin generar, alerta de rate limit (60/hora), código de confirmación de Gmail vigente (`IntegracionGmail.astro:195-223`).
- **Acciones / botones:**
  - `Conectar Gmail` (checkbox de consentimiento + `POST /api/integrations/start` `tipo=gmail`, `IntegracionGmail.astro:181-191`).
  - `Desconectar Gmail` (`POST /api/integrations/disconnect`, `IntegracionGmail.astro:141-145,354-377`).
  - Link `Administrar remitentes` → `/panel/integraciones-remitentes` (`IntegracionGmail.astro:146-148`).
  - Link externo a permisos de la cuenta de Google si está desconectada (`IntegracionGmail.astro:125-132,247-254`).
  - `Generar / Rotar Dirección de reenvío` (`POST /api/email/forwarding`), `Copiar dirección`, `Marcar como usado` código Gmail (`PATCH /api/email/forwarding`) (`IntegracionGmail.astro:209-221,307-352`).
  - Switch `Guardar copia en Google Photos`: al encender despliega consentimiento + `POST /api/integrations/start` `tipo=photos`; al apagar llama `POST /api/integrations/disconnect` `{ tipo: "photos" }` (`IntegracionGmail.astro:233-275,433-486`).
- **Formularios y diálogos:** 3 formularios (`#form-desconectar-gmail`, `#form-gmail`, `#form-photos`). Sin diálogos.
- **Restricciones por rol y permisos:**
  - `soloDueno: true` en `ENTRADAS_MAS` (`panel-modulos.ts:290`).
  - En SSR/isla: cualquier miembro autenticado del tenant puede ver el estado en solo lectura (`puedeVerTenantDeRequest`), pero conectar/desconectar Gmail, dirección de reenvío, link a remitentes y toggle de Photos son **solo Dueño** (`IntegracionGmail.astro:61,141,146,195,239,255-258,402-422`).
- **Módulo del plan / índice:** Sin `indice` en `ENTRADAS_MAS`.
- **Quién la enlaza:**
  - `ENTRADAS_MAS` (grupo `servicios`, `panel-modulos.ts:290`).
  - `/panel/integraciones-remitentes` (`← Volver a Gmail`, `integraciones-remitentes.astro:35`).
  - OAuth Google Photos callback: redirige a `/panel/integraciones?photos=conectado` (`src/pages/api/integrations/callback.ts:107`).
  - Errores/límites de inicio OAuth: HTML con link `Volver` → `/panel/integraciones` (`src/pages/api/integrations/start.ts:47,63`).
  - `AjustesCard.astro:4` (componente huérfano).
  - Tests e2e: `nav-s2-islas`.

---

### 3.21 `/panel/integraciones-remitentes` — Remitentes Gmail
- **Archivo:** `src/pages/panel/integraciones-remitentes.astro` (53 líneas) + `src/components/panel/RemitentesGmail.astro` (85 líneas) + `src/components/panel/RemitentesVacio.astro`.
- **Propósito:** Listar los remitentes de email configurados para ingesta de facturas y permitir al Dueño pausarlos o reactivarlos (`integraciones-remitentes.astro:34`).
- **Datos que muestra:**
  - Lista de remitentes (`listarRemitentesIngesta`) con dirección/dominio, servicio, proveedor y estado (`Activo` / `Pausado`), o estado vacío (`RemitentesGmail.astro:45-73`).
- **Acciones / botones:**
  - Link `← Volver a Gmail` → `/panel/integraciones` (`integraciones-remitentes.astro:35`).
  - Botón `Pausar` / `Activar` por remitente (POST SSR al mismo `/panel/integraciones-remitentes` con redirect PRG, `integraciones-remitentes.astro:17-31`, `RemitentesGmail.astro:61-68`).
- **Formularios y diálogos:** 1 `<form method="post">` por remitente. Sin diálogos.
- **Restricciones por rol y permisos:** `soloDueno: true` en `ENTRADAS_MAS` (`panel-modulos.ts:291-297`). En la isla, el Empleado ve la lista en solo lectura con aviso `"Solo el dueño puede pausar o activar remitentes."` (`RemitentesGmail.astro:39-40,61`); el POST SSR exige `dueno` (`integraciones-remitentes.astro:17`).
- **Módulo del plan / índice:** Sin `indice` en `ENTRADAS_MAS`.
- **Quién la enlaza:**
  - `ENTRADAS_MAS` (grupo `servicios`, `panel-modulos.ts:291-297`).
  - `/panel/integraciones` (`Administrar remitentes`, `IntegracionGmail.astro:147`).
  - Tests e2e: `nav-s2-islas`.

---

### 3.22 `/panel/plan` — Plan
- **Archivo:** `src/pages/panel/plan.astro` (341 líneas).
- **Propósito:** Ver el plan actual, fecha de renovación, cambios programados, medidores de cupo mensual (WhatsApp y Asistente IA), features incluidas, cambiar de plan y cerrar la cuenta del comercio (`plan.astro:4-67`).
- **Datos que muestra:**
  - Nombre del plan, aviso si es catálogo de ejemplo, fecha de renovación, aviso de cambio programado (`GET /api/plan/resumen`, `plan.astro:6-10,311-338`).
  - Medidores (`role="meter"`) de **Cupo de WhatsApp** y **Cupo del asistente IA** (`plan.astro:13-42,115-152`).
  - Lista **Qué incluye tu plan** (Incluido / No incluido, `plan.astro:48-49,154-167`).
- **Acciones / botones:**
  - `Cambiar a <plan>` y `Cancelar cambio a <plan>` (`POST /api/plan/cambiar`, `plan.astro:182-244`).
  - `Cerrar la cuenta` (`POST /api/plan/cerrar-cuenta` con `confirmar()`; si devuelve `401 reauth_requerida`, redirige a `/api/auth/reauth?continuar=/panel/plan`; al cerrar redirige a `/`, `plan.astro:257-303`).
- **Formularios y diálogos:** 1 formulario (`#cierre-form`: exige escribir el nombre del comercio, `plan.astro:61-65`) + `ConfirmDialog`.
- **Restricciones por rol y permisos:** En `ENTRADAS_MAS` **no** tiene `soloDueno` (`panel-modulos.ts:301`) y sin guard SSR, pero `GET /api/plan/resumen` responde `403` `"Solo el Dueño puede ver el plan."` (`src/pages/api/plan/resumen.ts:34`).
- **Módulo del plan / índice:** Sin `indice` en `ENTRADAS_MAS`.
- **Quién la enlaza:**
  - `ENTRADAS_MAS` (grupo `ajustes`, `panel-modulos.ts:301`).
  - `UpsellCard.astro:9` (desde `/panel`), `UpsellPantalla.astro:32` (desde `alertas/*` y `bot/*`), `AsistenteDrawer.astro:62` (desde `/panel`).
  - Mercado Pago: `backUrl = new URL("/panel/plan", request.url)` (`src/pages/api/plan/suscribir.ts:49`).
  - Reauth OAuth: `/api/auth/reauth?continuar=/panel/plan` (`plan.astro:291`).
  - Emails: placeholder `{{plan_url}}` (`eventos-seguridad.ts:94,105`).
  - `AjustesCard.astro:4` (huérfano).
  - Tests e2e: `plan-cambio`, `plan-s7-panel`, `plan-s8-upsell`, `plan-s9-upsell`.

---

### 3.23 `/panel/usuarios` — Usuarios
- **Archivo:** `src/pages/panel/usuarios.astro` (207 líneas).
- **Propósito:** Ver el equipo actual y cupo de usuarios del plan, invitar empleados por email generando enlace copiable, y reenviar invitaciones pendientes (`usuarios.astro:9-38`).
- **Datos que muestra:**
  - Cupo (`X de Y usuarios`) y lista de miembros (email y rol) (`GET /api/invitations`, `usuarios.astro:10-14,77-86,107`).
  - Lista de invitaciones pendientes con fecha de vencimiento (`usuarios.astro:34-38,87-103`).
  - Enlace de invitación generado y aviso de si salió por correo (`usuarios.astro:25-31,119-127`).
- **Acciones / botones:**
  - `Invitar` (`POST /api/invitations` `intencion: "crear"`, `usuarios.astro:22,144-180`).
  - `Copiar enlace` (`navigator.clipboard.writeText`, `usuarios.astro:29,191-204`).
  - `Reenviar` por cada invitación pendiente (`POST /api/invitations` `intencion: "reenviar"`, `usuarios.astro:95-100`).
  - Si el API responde `401 reauth_requerida`, redirige a `/api/auth/reauth?continuar=/panel/usuarios` (`usuarios.astro:162-165`).
- **Formularios y diálogos:** 1 formulario (`#form-invitar`: email, `usuarios.astro:18-23`). Sin diálogos.
- **Restricciones por rol y permisos:** **Solo Dueño** — `soloDueno: true` en `ENTRADAS_MAS` (`panel-modulos.ts:305`) + guard SSR `exigirDuenoDeRequest` que redirige `302` a `/panel` (`usuarios.astro:6-7`) + redirect cliente en `403` (`usuarios.astro:108-111`).
- **Módulo del plan / índice:** Sin `indice` en `ENTRADAS_MAS` (`panel-modulos.ts:305`).
- **Quién la enlaza:**
  - `ENTRADAS_MAS` (grupo `ajustes`, `panel-modulos.ts:305`).
  - Reauth OAuth: `/api/auth/reauth?continuar=/panel/usuarios` (`usuarios.astro:163`).

---

### 3.24 `/panel/pronto` — Pantalla en construcción
- **Archivo:** `src/pages/panel/pronto.astro` (18 líneas).
- **Propósito:** Placeholder genérico para módulos sin pantalla propia (`?m=<modulo>`). Muestra `"Pantalla en construcción. Todavía no está disponible."` y link `Volver al panel` (`/panel`) (`pronto.astro:5-17`).
- **Datos / acciones / formularios:** Solo 1 link (`Volver al panel`).
- **Restricciones por rol y permisos:** Ninguna.
- **Módulo del plan / índice:** Fallback de `hrefModulo(id)` (`panel-modulos.ts:92-94`), pero hoy los 8 valores de `ModuloPanel` están todos en `CON_PANTALLA` (`panel-modulos.ts:64-73`), por lo que `hrefModulo` **nunca** devuelve `/panel/pronto`.
- **Quién la enlaza:**
  - `ENTRADAS_MAS` (grupo `ajustes`, entrada literal `Pronto` → `/panel/pronto`, `panel-modulos.ts:307`).

---

## 4. Componentes compartidos del panel (`src/components/panel/*`)

Total en el directorio: **33 archivos**.

### 4.1 En uso activo (18 componentes)

| Componente | Dónde aparece | Función |
|---|---|---|
| `PanelShell.astro` | **Las 24 rutas** de `/panel` y `/panel/*` | Layout HTML base, tokens/tema, `NavTablero`, `PanelTopbar`, `BannerSupresion`, `Toaster`, `ConfirmDialog`, `ReportesComercioDialog`, `PwaRegistro`. |
| `NavTablero.astro` | `PanelShell` (24 rutas) + `/venta` (`venta.astro:14`) | Bottom bar mobile (5 ítems) / sidebar desktop + menú `Más` + filtro por `/api/panel/indice`. |
| `PanelTopbar.astro` | `PanelShell` (24 rutas) | Barra superior sticky: marca/link a `/panel`, estado de Modo, `PanelBuscar`, botón `Modo`, avatar/cuenta (`PanelCuentaMenu`). |
| `PanelBuscar.astro` | `PanelTopbar` (24 rutas) + `/venta` (`venta.astro:16`) | Diálogo `Ctrl+K` / `Cmd+K` para saltar a destinos de `BARRA_TABLERO` + `ENTRADAS_MAS`. |
| `PanelCuentaMenu.astro` | `PanelTopbar` (24 rutas) | Hoja inferior (mobile) / popover (desktop) con nombre, rol, comercio, switch Tema claro/oscuro, switch Modo discreto y `CerrarSesion`. |
| `Modo.astro` | `PanelTopbar` (24 rutas) + `/venta` (`venta.astro:15`) + `/onboarding` + `AltaShell` + `ChatLanding` | Mascota/asistente interactivo de estado (`Modo atento`, atajos a `/panel/stock` y `/panel/fiado`). |
| `BannerSupresion.astro` | `PanelShell` (24 rutas, `server:defer`, solo Dueño con email suprimido) | Aviso de rebote/supresión de email con link a `/panel/configuracion` y botón `Entendido`. |
| `ReportesComercioDialog.astro` | `PanelShell` (24 rutas) + `/venta` (`venta.astro:17`) | Hoja inferior "Problemas y sugerencias" (tabs Nuevo / Mis envíos, `GET`/`POST /api/reportes`), disparado desde `Más → Ajustes → Problemas y sugerencias`. |
| `UpsellPantalla.astro` | 5 rutas: `alertas/umbrales`, `alertas/destinatarios`, `alertas/historial`, `bot/config`, `bot/historial` | Gate visual de plan por superficie (`alertas_whatsapp`, `bot`) con CTA a `/panel/plan`. |
| `TablaCatalogo.tsx` | 2 rutas: `/panel/stock`, `/panel/precios` | Tabla virtualizada (`react-virtuoso`) con columnas según vista y edición inline de código en `stock`. |
| `KpiStrip.astro` | `/panel` | Barra segmentada de ventas por medio + 3 KPIs (Tickets hoy, Stock bajo, Caja total). |
| `BienvenidaDialog.astro` | `/panel` (solo Dueño) | Diálogo único de bienvenida con checklist del comercio. |
| `GuiaEmpleado.astro` | `/panel` (solo Empleado) | Tarjeta "Tus primeros pasos" según permisos del Empleado. |
| `UpsellCard.astro` | `/panel` | Tarjeta descartable (30 días) de upsell del primer módulo no incluido en el plan. |
| `AsistenteDrawer.astro` | `/panel` | Botón y drawer lateral de chat IA ("Preguntale al negocio") con medidor de cupo y vista upsell. |
| `BotModulosCard.astro` | `/panel/bot/config` | Toggles de los 6 módulos habilitables del bot de WhatsApp. |
| `IntegracionGmail.astro` | `/panel/integraciones` (`server:defer`) | Isla de estado/conexión Gmail, dirección de reenvío sin OAuth y Google Photos. |
| `RemitentesGmail.astro` + `RemitentesVacio.astro` | `/panel/integraciones-remitentes` (`server:defer`) | Isla de listado y pausa/activación de remitentes de ingesta Gmail. |

### 4.2 Sin uso en rutas activas (15 componentes huérfanos / legacy)

Ninguno de estos 15 archivos es importado por ninguna página de `src/pages/` ni por otro componente activo (verificado con `git grep` sobre `src/pages/` y `src/components/`):
- `AjustesCard.astro`, `AlertasCard.astro`, `BotCard.astro`, `ConsumosCard.astro`, `FiadoCard.astro`, `HeatCard.astro`, `MixDonut.astro`, `MovementsTable.astro`, `PagarServicioCard.astro`, `PreciosCard.astro`, `ProveedoresCard.astro`, `SalesChart.astro`, `ShiftTimeline.astro`, `StockCard.astro`, `TableroAcciones.astro`.
- Varios contienen links legacy (ej. `AjustesCard.astro:4` → `/panel/plan`, `/panel/integraciones`, `/panel/fiscal/delegacion`; `AlertasCard.astro:12` → `/panel/alertas/historial`; `StockCard.astro:6` → `/panel/alertas/umbrales`).

---

## 5. Agrupaciones observadas (hechos)

### 5.1 Rutas que hoy comparten tarea o datos

1. **Productos, importación, precios y alertas de stock (6 rutas):**
   - `/panel/stock`, `/panel/stock/importar`, `/panel/precios`, `/panel/alertas/umbrales`, `/panel/alertas/destinatarios`, `/panel/alertas/historial`.
   - Hechos: `stock` y `precios` consumen exactamente el mismo `GET /api/products?panel=1` y el mismo componente `TablaCatalogo.tsx`. `stock` ya consume `/api/prices/settings`, `/api/prices/markups` y guarda precios pendientes (`POST /api/stock/precio`). `alertas/umbrales` edita `min_stock` y `reorder_qty` sobre `/api/products` (`PATCH /api/products?sku=...`) y tiene `activo="stock"` en `PanelShell` igual que `alertas/destinatarios`, `alertas/historial` y `stock/importar`. Las 3 rutas de `alertas/*` ya se enlazan entre sí como sub-vistas y comparten `<UpsellPantalla superficie="alertas_whatsapp">`.
2. **Precios y Configuración (2 rutas):**
   - `/panel/precios` y `/panel/configuracion`.
   - Hechos: `/panel/configuracion` solo tiene configuración de precios (recargo por defecto, redondeo, topes, simulador y recálculo masivo) y declara `activo="precios"` en `PanelShell` (`configuracion.astro:43`). Ambas son `soloDueno` con SSR 403 y `/panel/precios` tiene un atajo directo a `/panel/configuracion`. (Nota: `BannerSupresion.astro:27` enlaza a `/panel/configuracion` por rebote de email, aunque hoy esa pantalla no tiene controles de email).
3. **Bot de WhatsApp (2 rutas):**
   - `/panel/bot/config` y `/panel/bot/historial`.
   - Hechos: ambas comparten `indice: "bot"`, `<UpsellPantalla superficie="bot">` y enlaces cruzados entre sí (`Ver historial de consultas` ↔ `Volver a configuración del bot`).
4. **Integraciones Gmail y Remitentes (2 rutas):**
   - `/panel/integraciones` y `/panel/integraciones-remitentes`.
   - Hechos: ambas son `soloDueno` en el grupo `servicios`, usan islas `server:defer` sobre la ingesta de Gmail y se enlazan mutuamente (`Administrar remitentes` ↔ `← Volver a Gmail`). Además alimentan los **Borradores de email** que se revisan y confirman en `/panel/consumos` (`consumos.astro:80-102`).
5. **Proveedores, Pagos y Consumos (3 rutas):**
   - `/panel/proveedores`, `/panel/pagos`, `/panel/consumos`.
   - Hechos: las 3 registran egresos/pagos que impactan en caja. `/panel/pagos` aclara explícitamente la frontera con `/panel/proveedores` (`pagos.astro:8-12`) y viceversa (`proveedores.astro:47`), y hoy `/panel/pagos` ni siquiera tiene entrada en `NavTablero`.
6. **Caja y Reportes (2 rutas):**
   - `/panel/caja` y `/panel/reportes`.
   - Hechos: ambas consumen `GET /api/cash/history?limit=10` (`caja.astro:295`, `reportes.astro:141`). `reportes` muestra esa misma tabla de historial de caja junto a la rotación de 28 días y el snapshot manual.
7. **Ventas, Devoluciones y Ventas pendientes (2 rutas del panel + `/venta`):**
   - `/panel/devoluciones` y `/panel/ventas-pendientes` viven juntas en `Más → Vender` (`panel-modulos.ts:260-274`). Ambas operan sobre ventas ya emitidas (o fallidas al sincronizar desde `/venta`).
8. **Ajustes / Cuenta del comercio (3 rutas):**
   - `/panel/plan`, `/panel/usuarios`, `/panel/fiscal/delegacion` (más `/panel/configuracion` y `/panel/bot/*` en el mismo grupo `ajustes` de `Más`).

### 5.2 Rutas placeholder, casi vacías o huérfanas de navegación

- **`/panel/pronto`** (`src/pages/panel/pronto.astro`, 18 líneas): placeholder puro `"Pantalla en construcción"`. Ningún módulo de `ModuloPanel` cae ya en `/panel/pronto` porque los 8 están en `CON_PANTALLA` (`panel-modulos.ts:64-73`), pero sigue expuesta en `Más → Ajustes → Pronto` (`panel-modulos.ts:307`).
- **`/panel/integraciones-remitentes`** (`src/pages/panel/integraciones-remitentes.astro`, 53 líneas): una única acción (toggle `Pausar`/`Activar` por remitente) dependiente de `/panel/integraciones`.
- **`/panel/fiscal/delegacion`** (`src/pages/panel/fiscal/delegacion.astro`, 105 líneas): una sola tarjeta con 1 botón en estado pendiente (`Ya lo hice en ARCA`) o 2 botones en estado activo (`Primera venta con CAE` / `Venta de prueba + nota de crédito`).
- **`/panel/alertas/historial`** (`src/pages/panel/alertas/historial.astro`, 107 líneas): una sola tabla read-only con botón `Armar pedido` por fila.
- **`/panel/pagos`** (`src/pages/panel/pagos.astro`, 278 líneas): funcional, pero **huérfana en navegación** (no está en `BARRA_TABLERO`, `ENTRADAS_MAS` ni `PanelBuscar`).

---

## 6. Riesgos para fusionar (URLs con enlaces externos o acoplados)

Si una fusión cambia o elimina alguna de estas URLs, **hay que mantener redirección HTTP (`301`/`302`)** o actualizar los contratos externos/internos que dependen de ellas:

1. **Alto — Flujos OAuth, pagos externos y autenticación (rompen integraciones reales si se pierden):**
   - **`/panel`**: destino fijo de `destinoLogin()` (`src/modules/auth/destino-login.ts:16,35`), allowlist de `next` en `/api/auth/login` (`login.ts:61`) y `/api/auth/callback` (`callback.ts:91`), y redirect de OAuth Gmail (`/panel?google=conectado` y `/panel?google=error&motivo=...`, `src/pages/api/integrations/callback.ts:38,124`). También es el destino de salida de `/onboarding` y `/alta/estado`.
   - **`/panel/plan`**: enviado como `backUrl` a **Mercado Pago** en `POST /api/plan/suscribir` (`src/pages/api/plan/suscribir.ts:49`) y como `?continuar=/panel/plan` en reauth con Google (`plan.astro:291`).
   - **`/panel/usuarios`**: usado como `?continuar=/panel/usuarios` en reauth con Google (`usuarios.astro:163`).
   - **`/panel/integraciones`**: destino del callback OAuth de **Google Photos** (`/panel/integraciones?photos=conectado`, `src/pages/api/integrations/callback.ts:107`) y de las respuestas HTML de `/api/integrations/start` (`start.ts:47,63`).
2. **Medio — Plantillas de email y Bot de WhatsApp (enlaces ya enviados o hardcodeados en texto):**
   - **Bot de WhatsApp:** `src/modules/whatsapp/dia-a-dia.ts:37-38` y `src/modules/whatsapp/envio-proveedor.ts:64` exportan `"/panel#proveedores"` y `"/panel#movimientos"` (hashes del diseño viejo que hoy ya no tienen anclas en `/panel`). Conviene revisar si el bot los manda en mensajes y resolver el destino definitivo.
   - **Emails (`src/modules/email/*`):** las plantillas usan placeholders `{{caja_url}}`, `{{pagos_url}}`, `{{plan_url}}`, `{{fiado_url}}`, `{{alertas_url}}`, `{{pedidos_url}}`, `{{config_url}}`, `{{sync_url}}`, `{{turnos_url}}`, `{{conteo_url}}`, `{{preferencias_url}}` y el allowlist `link_app()` en `src/modules/email/plantillas.ts:5` hoy valida rutas sin `/panel` (`/caja`, `/pedidos`, `/alertas`, `/pagos`, `/turnos`, `/conteo`, `/fiado`, `/resumen`). Cualquier email ya enviado que apunte a una ruta vieja de `/panel/*` requiere redirect.
3. **Medio — Enlaces programáticos internos fuera de `NavTablero`:**
   - **Asistente IA (`src/modules/ia/reportes.ts:9-17`):** enlaza directo a `/panel/reportes`, `/panel#kpi-strip`, `/panel/stock`, `/panel/fiado`, `/panel/precios`, `/panel/caja`.
   - **Modo (`src/lib/modo.ts:224,232`):** enlaza a `/panel/stock` y `/panel/fiado`.
   - **Onboarding wizard (`src/modules/onboarding/wizard.ts:31,38`):** enlaza a `/panel/stock/importar` y `/panel/caja`.
   - **Banner de supresión (`src/components/panel/BannerSupresion.astro:27`):** enlaza a `/panel/configuracion`.
   - **Armar pedido (`src/lib/repos/armar-pedido.ts:26`):** devuelve `VER_BORRADOR = "/panel/proveedores"`.
   - **Contexto de reportes de comercio (`src/modules/reportes-comercio/contexto.ts:7-13`):** mapea `/panel`, `/panel/stock`, `/panel/fiado`, `/panel/caja`, `/panel/reportes`, `/panel/plan`.
4. **Bajo — PWA y favoritos de usuarios:**
   - `public/manifest.webmanifest:6` usa `"start_url": "/"` y `public/sw.js:8` solo precachea `"/"` y `"/venta"` (las rutas `/panel*` van directo al servidor). No hay rutas `/panel/*` hardcodeadas en el manifest ni en el SW, pero usuarios pueden tener accesos directos o marcadores guardados (por #569, toda ruta fusionada debe redirigir).
5. **Bajo — Cobertura de tests e2e (`tests/e2e/`):**
   - 16 archivos `.spec.ts` navegan directamente a URLs `/panel*`: las más acopladas son `/panel`, `/panel/stock`, `/panel/caja`, `/panel/precios`, `/panel/plan`, `/panel/bot/config`, `/panel/alertas/umbrales`, `/panel/fiado`, `/panel/integraciones`, `/panel/integraciones-remitentes`. Además `dash-s12-indice.spec.ts` y `plan-s8-upsell.spec.ts` asertan los `href` exactos de `MODULOS_INDICE`.
