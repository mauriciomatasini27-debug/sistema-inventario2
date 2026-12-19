---
id: ADR-0153
tipo: adr
estado: aceptado
modulos: [caja, compras, servicios, pagos, precios, ia, panel, admin]
depende_de: [ADR-0004, ADR-0056, ADR-0057, ADR-0116, ADR-0134, ADR-0141]
reemplaza: []
reemplazado_por: ""
modifica: [ADR-0004]
modificado_por: []
resumen: |
  Garantiza atomicidad, idempotencia con prefijo de dominio y vía única de egreso en órdenes
  vinculadas hacia cash_movements; cierra el catálogo de categorías en cuatro Grupos contables; y
  redefine Carga sobre precio, Margen neto y recomendarPrecio() sobre ventana móvil de 90 días.
---
# ADR-0153 - Integridad transaccional de egresos en caja, taxonomía contable y cálculo de márgenes y precios

Estado: aceptado. Fecha: 2026-12-18. Fuentes: `GLOSSARY.md`, `ADR-0004`, `ADR-0056`, `ADR-0057`, `ADR-0116`, `ADR-0134`, `ADR-0141`, `src/lib/repos/caja.ts`, `src/lib/repos/movimientos-caja.ts`, `src/lib/repos/servicios.ts`, `src/lib/repos/facturas-proveedor.ts`, `src/lib/repos/ordenes-pago.ts`, `src/modules/cash/caja.ts`, `src/modules/pricing/precios.ts`, `src/modules/pricing/recomendacion.ts`.

## Contexto auditado sobre `HEAD` (`31c29309`)

1. **Egresos fuera de transacción, errores tragados y claves sin aislamiento por dominio:**
   - `registrarEgresoRetiro` (`src/lib/repos/caja.ts`) no recibe una transacción activa, aplica el fallback `categoriaId ?? "pago_proveedor"` y **traga errores de base de datos** (`catch -> anteFalloPersistencia` con escritura en memoria), mientras `insertarMovimientosCaja` (`src/lib/repos/movimientos-caja.ts`) no usa `onConflictDoNothing`.
   - `src/lib/repos/servicios.ts` sí envía categoría explícita (`categoria_para(...)`), pero actualiza `utility_bills` fuera de transacción con `key: randomUUID()` y en su bloque `catch` vuelve a invocar `registrarEgresoRetiro` con un nuevo UUID, pudiendo duplicar el **Movimiento de caja**.
   - `src/lib/repos/facturas-proveedor.ts` (`espejoPago`) inserta en `supplier_payments` y registra el egreso fuera de una transacción única, omitiendo `categoriaId` y reutilizando la clave cruda sin prefijo de dominio.
   - `src/lib/repos/ordenes-pago.ts` (`confirmarPagoOrdenRepo`) inserta el egreso *antes* de `UPDATE payment_orders` + `INSERT payment_order_events` fuera de transacción, descarta `orden.categoria` (grabando siempre `"pago_proveedor"` incluso en alquiler o servicios), deja `payment_orders.cash_movement_id` en `null` y, cuando la orden tiene vínculo (`servicio_id` o `supplier_invoice_id`), no impacta el documento vinculado ni impide un segundo egreso directo posterior.
2. **Catálogo de categorías abierto y contaminación contable en `cash_movements`:**
   - `/api/cash/movements` acepta texto libre en `categoria_id` (`/panel/caja` envía `"manual"`), las órdenes usan `impuestos` mezclando obligaciones fijas (Monotributo/ARCA) con variables sobre venta (IIBB), y las órdenes históricas quedaron grabadas como `pago_proveedor`. Sin frontera estricta por **Grupo contable**, sumar egresos duplica el **Costo** de mercadería o tasas variables.
3. **Tasas inexistentes por comercio y doble conteo en `fichaProducto()` (`src/modules/pricing/precios.ts`):**
   - No existen tasas de impuestos ni comisiones en `price_settings` / `Settings` (todos los callers omiten `impuestosPct`/`comisionesPct`, quedando en `0`). Además, `fichaProducto` suma `cargaBp = impuestos + comisiones + margenBp` (contando dos veces impuestos y comisiones, ya contenidos en el **Margen bruto**) y no expone **Margen neto**.
4. **Prorrateo plano por unidad y recargo sobre costo en `recomendarPrecio()` (`src/modules/pricing/recomendacion.ts`):**
   - La función actual (sin callers en producción) prorratea gastos en monto fijo idéntico por unidad y aplica recargo sobre costo, distorsionando comercios de surtido mixto (productos económicos de alta rotación vs. productos de mayor valor).

## Decisión

Todas las reglas monetarias operan exclusivamente en aritmética entera (`bigint` centavos y puntos base `bp`, donde `100 bp = 1%`, cero `float` para dinero):

### 1. Atomicidad, idempotencia por dominio y vía única en órdenes vinculadas (sin feature flag)
- Exponer `registrarEgresoEnTx(tx, ...)` exigiendo la transacción Drizzle activa cuando hay DB viva. Con DB viva **propaga todos los errores** (revirtiendo la transacción completa) y jamás espeja en memoria; el almacenamiento en memoria queda restringido al modo sin DB (desarrollo/tests).
- `insertarMovimientosCaja` utiliza `onConflictDoNothing({ target: [tenantId, idempotencyKey] }).returning(...)` sobre `cash_movements_tenant_idempotency_uq (tenant_id, idempotency_key)` para resolver reintentos devolviendo estado `"ya_aplicado"` (y el movimiento existente) sin abortar la transacción Postgres con `23505`.
- Se elimina `randomUUID()` en escrituras de egresos y se imponen prefijos deterministas por dominio:
  - **Facturas de servicios (`src/lib/repos/servicios.ts`)**: pago siempre total en una única `tx` (`UPDATE utility_bills` + `INSERT cash_movements` con `idempotency_key = "servicio-pago:<bill_id>"` y `categoria_id = categoria_para(servicio)`). Rechaza con `409` si la factura ya está pagada.
  - **Facturas de proveedor (`src/lib/repos/facturas-proveedor.ts`)**: en una única `tx`, bloquea la fila de `supplier_invoices` con `SELECT ... FOR UPDATE`, calcula el saldo pendiente descontando pagos previos y notas de crédito/compensatorias (`compensatoria_de`), rechaza con `409` si ya está saldada o si el monto supera el saldo pendiente, e inserta `supplier_payments` + `cash_movements` con `idempotency_key = "prov-pago:<payment_idempotency_key>"` y `categoria_id = "pago_proveedor"`.
  - **Órdenes de pago (`src/lib/repos/ordenes-pago.ts`)**: cuando una orden está vinculada a `servicio_id` o `supplier_invoice_id`, **la orden confirmada es la única vía de egreso** (un único `cash_movements` con `idempotency_key = "op-pago:<order_id>"` y la `categoria_id` real mapeada de la orden). En la misma `tx`:
    - Si vincula `servicio_id`: exige pago total, marca `utility_bills` como pagada y rechaza con `409` cualquier intento si ya estaba pagada (o un pago directo posterior sobre esa factura).
    - Si vincula `supplier_invoice_id`: valida el formato `text -> uuid`, bloquea `supplier_invoices` con `SELECT ... FOR UPDATE`, verifica el saldo pendiente descontando pagos previos y notas de crédito/compensatorias (`compensatoria_de`), rechaza con `409` si la factura ya quedó saldada o si el monto de la orden supera el saldo pendiente, y registra el `supplier_payment` por ese monto (parcial o total) **sin** emitir un segundo `cash_movements`. El saldo restante de la factura sigue habilitado para cobros posteriores; solo se bloquea con `409` pagar una factura saldada o confirmar dos veces la misma orden.
    - Inserta el `cash_movements`, actualiza `payment_orders` poblando `payment_orders.cash_movement_id` con el `id` del movimiento creado e inserta `payment_order_events` dentro de la misma `tx`.
- Este fix de integridad en caja se despliega directo sin feature flag.

### 2. Catálogo cerrado de categorías y taxonomía de Grupo contable
- Se elimina el default `"pago_proveedor"` en `registrarEgresoRetiro` / `registrarEgresoEnTx`: todo caller envía `categoriaId` explícita.
- En órdenes de pago se reemplaza `impuestos` por `arca` (gasto fijo) e `iibb` (variable de venta); las órdenes históricas con `impuestos` se interpretan como `arca`. `pago_proveedores` mapea a `pago_proveedor`, y `sin_factura` **conserva `categoria_id = "sin_factura"`** en `cash_movements` para preservar trazabilidad de compras sin comprobante.
- `/api/cash/movements` valida `categoria_id` en `cashMovementSchema` contra un catálogo cerrado y responde **`422`** ante cualquier valor fuera del catálogo (actualizando `/panel/caja` para seleccionar una categoría válida del catálogo en lugar de `"manual"`).
- **Catálogo cerrado de `categoria_id` en caja:**
  - *Operación / ingresos / movimientos internos (no egresos de gasto/costo):* `venta`, `venta_mostrador`, `cobro_fiado`, `devolucion_venta`, `reversion`, `vencimiento`, `retiro_caja`.
  - *Egresos clasificados por **Grupo contable*** (mapa único en `src/modules/cash/caja.ts` compartido por caja, reportes, precios e IA):

| Grupo contable | Categorías (`categoria_id`) | ¿Entra en gastos fijos para recomendar precios? |
| :--- | :--- | :--- |
| `mercaderia` | `pago_proveedor`, `sin_factura` | **No** (ya forma parte del **Costo** de reposición del producto) |
| `gasto_fijo` | `luz`, `gas`, `agua`, `internet`, `telefono`, `alquiler`, `tasas_municipales`, `arca`, `servicios`, `sueldos`, `gasto_operativo` | **Sí** (sumado en la ventana de 90 días) |
| `variable_venta` | `iibb` | **No, siempre excluido de gastos fijos** (se modela como tasa `impuestosBp` en `Settings` para evitar doble conteo) |
| `retiro_dueno` | `retiro_dueno` | **Opcional** (`incluirRetiro: boolean`, `false` por defecto) |

- No se ejecuta migración ni heurística sobre filas históricas de `cash_movements`: cualquier fila histórica con categoría fuera del mapa queda como `"sin_grupo"` (excluida de gastos fijos).

### 3. Tasas por comercio en `Settings`, Carga sobre precio unificada y Margen neto en `fichaProducto()`
- `price_settings` / `Settings` incorpora `impuestosBp: number` y `comisionesBp: number` configurables por el **Dueño** por **Tenant (Comercio)** (`default 0`, enteros en puntos base).
- Se unifica el concepto de **Carga sobre precio** (parte del **Precio de venta** que no es **Costo**, con tope `CARGA_MAX_PCT = 60%` / `6_000 bp`).
- `fichaProducto()` (`src/modules/pricing/precios.ts`) pasa a recibir `impuestosBp?: number` y `comisionesBp?: number` (enteros `bp`, default `0`) y devuelve:
  - `gananciaCentavos: bigint` (bruta: `precioCentavos - costoCentavos`) y `markupBp: number | null` (**Porcentaje de recargo** sobre costo).
  - `margenBp: number | null` y `cargaBp: number | null` alineados como `margenBrutoBp` (**Margen bruto** sobre **Precio de venta**, eliminando la doble suma de impuestos y comisiones).
  - `impuestosBp: number`, `comisionesBp: number`.
  - `margenNetoBp: number | null` (`margenBp === null ? null : margenBp - impuestosBp - comisionesBp`, puede ser `<= 0`).
  - `gananciaNetaCentavos: bigint` (`gananciaCentavos - ((precioCentavos * BigInt(impuestosBp + comisionesBp) + 5_000n) / 10_000n)`).
  - `cargaOk: boolean` (`margenBp === null ? true : margenBp < CARGA_MAX_PCT * 100`) y alerta explícita `alertaMargenNeto: boolean` cuando `margenNetoBp !== null && margenNetoBp <= 0`.

### 4. Nueva firma determinista de `recomendarPrecio()` sobre ventana móvil de 90 días
- Dado que `recomendarPrecio()` no tiene callers en producción, se elimina `unitario_plano` / `markupObjetivoPct` y se reemplaza directamente su firma para operar por incidencia proporcional sobre **Ventas netas** y `margenNetoObjetivoBp` sobre el **Precio de venta**:
  - **Ventana móvil única de 90 días corridos hasta hoy:** tanto `gastosFijosCentavos` (egresos del grupo `gasto_fijo`), `retiroDuenoCentavos` (egresos reales con `categoria_id = "retiro_dueno"`) como `ventasNetasCentavos` (reutilizando `sumarNetoEnPeriodo`: total de ventas con descuentos aplicados menos devoluciones) se calculan sobre los mismos últimos 90 días corridos.
  - `incluirRetiro` es `false` por defecto; en `/panel/precios` se calculan y exhiben ambos precios sugeridos (sin retiro y con retiro).
  - **Fórmula entera (`bigint` mitad-arriba):**
    1. `retiroAplicable = incluirRetiro ? retiroDuenoCentavos : 0n`
    2. `cargaFijaBp = Number(((gastosFijosCentavos + retiroAplicable) * 10_000n + ventasNetasCentavos / 2n) / ventasNetasCentavos)`
    3. `cargaTotalBp = cargaFijaBp + impuestosBp + comisionesBp + margenNetoObjetivoBp` (**Carga sobre precio**)
    4. **Guardrail duro:** si `ventasNetasCentavos <= 0n`, devuelve `estado: "datos_insuficientes"`; si `cargaTotalBp >= 6_000` (`CARGA_MAX_PCT = 60%`), devuelve `estado: "carga_excedida"` sin calcular precio explosivo.
    5. `denominador = 10_000n - BigInt(cargaTotalBp)`
    6. `precioBrutoCentavos = (costoCentavos * 10_000n + denominador / 2n) / denominador`
    7. `precioSugeridoCentavos = redondearArriba(precioBrutoCentavos, pasoCentavos)`
- **Metadatos de `confianza` y `advertencias: string[]`:**
  - `"alta"`: `>= 90` días de historia limpia **post-despliegue** y con `gastosFijosCentavos > 0n`.
  - `"media"`: entre `30` y `89` días de historia limpia post-despliegue y con `gastosFijosCentavos > 0n`.
  - `"baja"`: `< 30` días de historia, ventana de 90 días que aún incluye movimientos anteriores a la fecha de despliegue del fix (por posible subregistro de órdenes históricas grabadas como `pago_proveedor`), o `gastosFijosCentavos === 0n` (advirtiendo que el precio sugerido no contempla gastos fijos no registrados).

### 5. Frontera con el Asistente IA (`ADR-0141`) y feature flag `beta_ia_precios`
- El LLM **nunca ejecuta aritmética de precios**: la herramienta de solo lectura `recomendar_precio_producto` (`soloDueno: true`) en `src/modules/ia/` consulta Postgres filtrando por `tenant_id`, invoca `recomendarPrecio()` para ambas variantes (sin retiro y con retiro) y devuelve cifras verificadas, desglose de **Carga sobre precio**, `confianza`, `advertencias` y deep-link a `/panel/precios`.
- El cambio de **Precio de venta** sigue siendo **100% manual y confirmado por el Dueño** en `/panel/precios`.
- Un único feature flag `beta_ia_precios` (evaluado vía `resolver_flag` en `src/modules/admin/flags.ts` sobre `tenant_feature_overrides`) controla tanto la disponibilidad de `recomendar_precio_producto` en el **Asistente IA** como la visualización de precios recomendados en `/panel/precios`.

## Por qué

- **Orden vinculada como vía única + `SELECT ... FOR UPDATE` vs. reconciliación posterior:** impedir en la misma transacción un segundo egreso (soportando pagos parciales en `supplier_invoices` pero bloqueando sobregiros y pagos sobre facturas saldadas) elimina de raíz la duplicación de movimientos sin procesos batch de conciliación.
- **Ventana móvil de 90 días vs. 30 días o mes calendario:** servicios bimestrales (gas/agua) y alquileres mensuales provocan saltos abruptos en una ventana de 30 días según caiga o no la fecha de pago; 90 días corridos estabiliza la razón `gastosFijos / ventasNetas` sin alterar la definición de **Ventas netas**.
- **Incidencia proporcional sobre Ventas netas vs. prorrateo plano por unidad:** en un kiosco o almacén, cargar el mismo monto fijo por unidad encarece fuera de mercado los productos de bajo ticket y subsidia los caros; expresar gastos fijos, tasas y **Margen neto** como **Carga sobre precio** respeta la rotación heterogénea del surtido.
- **Sin migración histórica + degradación automática de confianza:** `payment_orders` no persistía la clave de idempotencia del egreso ni `cash_movement_id`, por lo que reclasificar el pasado exigiría heurísticas frágiles por monto/hora. Poblar `cash_movement_id` hacia adelante y marcar `confianza: "baja"` hasta que la ventana de 90 días deje atrás el despliegue es seguro y auditable.

## Qué cambia

- Definiciones de **Movimiento de caja**, **Grupo contable**, **Margen bruto**, **Margen neto**, **Carga sobre precio** y **Ventas netas** en `GLOSSARY.md`.
- `insertarMovimientosCaja` (`onConflictDoNothing` + retorno de estado) y `registrarEgresoEnTx` en `src/lib/repos/caja.ts` / `movimientos-caja.ts`, adoptados transaccionalmente por `servicios.ts`, `facturas-proveedor.ts` y `ordenes-pago.ts` (poblando `payment_orders.cash_movement_id`).
- Catálogo cerrado de `categoria_id` (`422` en `/api/cash/movements`), selector explícito en `/panel/caja`, split `arca` / `iibb` en órdenes de pago y mapa único de **Grupo contable** en `src/modules/cash/caja.ts`.
- Columnas `impuestos_bp` y `comisiones_bp` en `price_settings`, actualización de `fichaProducto()` y nueva firma de `recomendarPrecio()` sobre 90 días corridos.
- Vista dual (con/sin retiro) en `/panel/precios` y herramienta `recomendar_precio_producto` en `src/modules/ia/`, ambas detrás del flag `beta_ia_precios`.

## Criterios de verificación

1. Fallo simulado en `ordenes-pago.ts` (`409` de versión o saldo superado) y `servicios.ts` (error DB): `0` filas huérfanas en `cash_movements` y `0` mutaciones en memoria con DB viva.
2. Replay idempotente en pagos de servicios (`servicio-pago:<bill_id>`), proveedores (`prov-pago:<key>`) y órdenes (`op-pago:<order_id>`): exactamente `1` fila en `cash_movements`, sin abortar la transacción.
3. Orden vinculada a `supplier_invoice_id`: pago parcial crea `1` `cash_movements`, puebla `payment_orders.cash_movement_id`, permite pagar el saldo restante (descontando notas de crédito `compensatoria_de`) y rechaza con `409` cualquier intento que supere el saldo o repita la orden; orden vinculada a `servicio_id` marca pagada la factura y rechaza con `409` un pago directo posterior.
4. Catálogo y clasificación contable: `/api/cash/movements` rechaza con `422` categorías fuera del catálogo; egresos `pago_proveedor`, `sin_factura` e `iibb` nunca alteran `gastosFijosCentavos`.
5. Cálculo en `precios.ts` y `recomendacion.ts`: valida `margenNetoBp`, `gananciaNetaCentavos` y `alertaMargenNeto` en `fichaProducto()`; compara producto de `$100` vs. `$10.000` en `recomendarPrecio()` sobre 90 días, verifica bloqueo en `cargaTotalBp >= 6000` y niveles de `confianza` (`alta` / `media` / `baja`).
6. `npm run verify` en verde antes del merge.
