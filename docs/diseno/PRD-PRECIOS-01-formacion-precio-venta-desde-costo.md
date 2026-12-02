---
id: PRD-PRECIOS-01
tipo: prd
estado: hecho
modulos: [precios, inventario, ventas, panel]
depende_de: [ADR-0004, PRD-STOCK-04, ADR-0107, ADR-0108]
reemplaza: []
reemplazado_por: ""
modifica: []
modificado_por: []
resumen: |
  Cómo se forma, configura y modifica el Precio de venta desde el Costo y el Porcentaje de recargo
  en configuración, /panel/precios, /panel/stock y /venta. La ficha se expone por rol y el default
  aplica hacia adelante: ni la importación ni la plantilla por rubro lo aplican en silencio.
---
# PRD-PRECIOS-01 - Formación, configuración y edición del Precio de venta desde Costo y Porcentaje de recargo

> Estado al 2026-12-01: hecho. T1 (#540), T2 (#544), T3 (#542), T4 (#545), T5 (#541) y T6 (#543) implementados y mergeados en `main` (mapa #532 cerrado). Decisiones cerradas en el mapa #532 (#533, #534, #535 y la enmienda de #535), prototipo #536 validado y cierre en #538. La entrega de spec original no incluyó código de producción ni `drizzle/*.sql`.

Fuente: [Mapa: formación, configuración y edición del Precio de venta desde Costo y Porcentaje de recargo](https://github.com/mauriciomatasini27-debug/sistema-inventario2/issues/532), [config del default (#533)](https://github.com/mauriciomatasini27-debug/sistema-inventario2/issues/533), [cálculo en /panel/stock (#534)](https://github.com/mauriciomatasini27-debug/sistema-inventario2/issues/534), [ticket y Alta al vuelo (#535)](https://github.com/mauriciomatasini27-debug/sistema-inventario2/issues/535), [prototipo validado (#536)](https://github.com/mauriciomatasini27-debug/sistema-inventario2/issues/536) y [PRD/ADR y partición (#538)](https://github.com/mauriciomatasini27-debug/sistema-inventario2/issues/538). Restringido por [ADR-0004](../adr/0004-caja-ventas.md); coordinado con [PRD-STOCK-04](PRD-STOCK-04.md); se apoya en [ADR-0107](../adr/0107-plantilla-catalogo-por-rubro.md) y [ADR-0108](../adr/0108-importacion-stock-csv-excel.md). Vocabulario canónico en `GLOSSARY.md`: **Costo**, **Precio de venta**, **Porcentaje de recargo**, **Dueño**, **Empleado**.

## Problema

Hoy el comercio no puede formar el **Precio de venta** desde el **Costo** y el **Porcentaje de recargo** de punta a punta. `price_settings` (`src/db/schema-precios.ts`) guarda paso, dirección y topes, pero no tiene columna para el porcentaje por defecto ni pantalla o endpoint conectado; `cost_history` y `product_markups` están definidos pero sin repos ni HTTP. En `/panel/stock` el costo del formulario se descarta cuando la cantidad es `0`, aunque [PRD-STOCK-04](PRD-STOCK-04.md) ya unificó el formulario. En `/venta` el precio es editable pero el motor de descuentos no está conectado y la Alta al vuelo solo pide nombre y precio. Las tablas del catálogo no muestran Costo, Recargo ni Ganancia y no hay regla de visibilidad por rol. La importación masiva y la plantilla por rubro no definen qué hace el porcentaje por defecto. Este PRD cierra esas decisiones y deja el camino despejado para partir la implementación en tickets.

## Épica PRECIOS-E1. Configuración global del Porcentaje de recargo y del redondeo

Requisito PRECIOS-R1. Un solo bloque de configuración, solo Dueño, con valores de fábrica hasta el primer guardado y un default aplicable solo hacia adelante.

- Historia PRECIOS-S1. Valores de fábrica y persistencia perezosa. AC: Given un comercio sin fila en `price_settings` When entra a `/panel/configuracion` Then ve **30%** (`3000` bp, rango 0,01%–1000%) y paso **$10** (`$1/$10/$50/$100`, dirección arriba) sin escribir nada, y el primer guardado crea una fila única por comercio. ADR: 0134. Talla M. Depende de: nada.
- Historia PRECIOS-S2. Permiso y offline. AC: Given un Empleado o un guardado sin conexión When intenta cambiar la configuración Then recibe 403 y ve el aviso «Necesitás conexión para cambiar la configuración» en modo solo lectura; el Dueño online guarda y deja fila en `pricing_audit_log` con actor, antes/después y motivo. ADR: 0134. Talla S. Depende de: PRECIOS-S1.
- Historia PRECIOS-S3. Recálculo explícito. AC: Given cambió el default When toca «Recalcular precios con porcentaje fijo» Then previsualiza, pide confirmación reforzada e `Idempotency-Key`, alcanza solo productos con `product_markups.modo = 'markup_fijo'`, actualiza `products.precio_centavos` en la misma transacción que `price_adjustments`, y lista los `manual` como omitidos con su motivo; **nunca** mueve precios fijados a mano ni aplica el cambio en silencio. ADR: 0134. Talla L. Depende de: PRECIOS-S1.
- Historia PRECIOS-S4. Navegación. AC: Given el Dueño en `/panel/precios` When mira la pantalla Then ve el atajo «Configurar porcentaje y redondeo» a `/panel/configuracion` sin que el formulario se duplique; Given un Empleado When entra por URL Then recibe 403 y no ve la entrada ni el atajo. ADR: 0134. Talla S. Depende de: PRECIOS-S1.

## Épica PRECIOS-E2. Cálculo Costo / Porcentaje / Precio en /panel/stock

Requisito PRECIOS-R2. Una calculadora bidireccional con un modo persistido por producto, integrada en «Agregar producto», «Registrar ingreso» y «Completá el precio» de [PRD-STOCK-04](PRD-STOCK-04.md).

- Historia PRECIOS-S5. Regla bidireccional y modo. AC: Given Costo y Porcentaje pre-cargados con el default del comercio When edita Costo o Porcentaje Then recalcula el Precio con `Costo × (1 + %)` y redondeo arriba y queda en modo `markup_fijo` (`markupBp` = % usado, `precioManualCentavos = null`); When pisa el Precio a mano Then queda en modo `manual` (`precioManualCentavos` = precio, `markupBp = null`) y no se recalcula solo. Talla M. Depende de: PRECIOS-S1.
- Historia PRECIOS-S6. Costo persistido aunque el stock inicial sea cero. AC: Given un alta con Costo vacío When confirma Then no escribe `cost_history` y el producto queda `manual`; Given Costo `$0` explícito o `cantidad = 0` When confirma Then escribe `cost_history` (con `0` si corresponde) y `product_markups` **en la misma transacción** en `POST /api/products`, sin columna nueva en `products`. ADR: 0004. Talla M. Depende de: PRECIOS-S5.
- Historia PRECIOS-S7. Sugerencia al «Registrar ingreso». AC: Given un lote que entra con costo distinto When abre el formulario Then ve «Precio de venta sugerido: $X» calculado con el **costo del lote que entra** × (1 + markup) y redondeo, donde markup es `product_markups.markupBp` o el default; el check de actualización arranca tildado solo si el producto es `markup_fijo`. Al confirmar, crea el lote, escribe `cost_history` y, si el check quedó tildado, actualiza `products.precio_centavos` y `pricing_audit_log` en la misma transacción. Talla L. Depende de: PRECIOS-S5.
- Historia PRECIOS-S8. «Completá el precio». AC: Given un producto con precio `0` y el Dueño When completa el precio Then puede hacerlo directo o con Costo + Porcentaje opcional pre-cargado con el default; si da Costo escribe `cost_history` y el guardado siempre deja `pricing_audit_log`. Sigue siendo solo Dueño. Talla S. Depende de: PRECIOS-S5.
- Historia PRECIOS-S9. Costo de referencia sin columna nueva. AC: Given varios lotes FEFO When se muestra la ficha Then el costo de referencia es la **última fila** de `cost_history` (sin fila, costo desconocido `$0`) y las ventas siguen congelando el costo del promedio ponderado de `stock_lots` como hoy. Talla S. Depende de: PRECIOS-S6.

## Épica PRECIOS-E3. Ticket de /venta y Alta al vuelo

Requisito PRECIOS-R3. Descuento **solo por ticket** (enmienda de la validación del prototipo); el recargo se resuelve editando el precio y la Alta al vuelo lleva Costo + Porcentaje al flujo de agregar.

- Historia PRECIOS-S10. Descuento por ticket conectado. AC: Given el total del carrito When aplica un `%` (0,01%–100%) o un monto Then se conecta `aplicar_descuentos`, corre **solo baja** y queda congelado en `desc_ticket` de la línea del ticket; **no** hay descuento por línea. El precio editado a mano y el descuento cubren el recargo sin ensanchar el motor. Talla L. Depende de: nada.
- Historia PRECIOS-S11. Alta al vuelo con Costo + Porcentaje. AC: Given un código desconocido en el mostrador When el vendedor calcula el precio desde Costo + % Then el alta escribe en la misma transacción `product_markups` (`markup_fijo` + `markupBp` si salió de la calculadora, o `manual` + `precioManualCentavos` si lo tipió) y `cost_history` si dio Costo, con `creadoPor` = el vendedor que cobra (Dueño o Empleado); sin Costo solo escribe `products.precio_centavos`. Talla L. Depende de: PRECIOS-S5, PRECIOS-S12.
- Historia PRECIOS-S12. Configuración en el snapshot offline. AC: Given `/venta` sin conexión When descarga el catálogo Then `SnapshotCatalogoLocal` trae `config: { markup_defecto_bp, paso_centavos, direccion }` con bump de `VERSION_CATALOGO`; si el snapshot es viejo o falta `config`, la calculadora cae a los valores de fábrica (30% y $10). Talla M. Depende de: PRECIOS-S1.
- Historia PRECIOS-S13. Aviso de línea bajo costo y auditoría. AC: Given el precio final de una línea queda por debajo del costo de referencia When cobra Then muestra un aviso suave que no bloquea y la modificación queda congelada en la línea del ticket; `pricing_audit_log` se reserva para cambios de precio de catálogo, no para el ticket. Talla S. Depende de: PRECIOS-S9.

## Épica PRECIOS-E4. Visibilidad por rol y alcance del default

Requisito PRECIOS-R4. La ficha se expone según el rol y el porcentaje por defecto nunca se aplica en silencio a catálogo ya cargado.

- Historia PRECIOS-S14. Columnas de la ficha por rol. AC: Given el Dueño en `/panel/precios` o `/panel/stock` When se renderiza la tabla Then ve **Código de producto, Nombre, Costo, Recargo (%), Precio de venta y Ganancia ($)** (en `/panel/stock`, además, Stock disponible y Mínimo); Given un Empleado When abre cualquiera de las dos Then ve solo **Código de producto, Nombre y Precio de venta**, sin Costo, Recargo ni Ganancia. El Recargo muestra el markup efectivo (`ganancia / costo`) y «—» cuando el costo es `0`; la Ganancia es en pesos. Ocultar Recargo y Ganancia al Empleado evita que reconstruya el Costo por aritmética. ADR: 0134. Talla M. Depende de: PRECIOS-S9.
- Historia PRECIOS-S15. `/panel/precios` solo Dueño. AC: Given un Empleado When entra por URL a `/panel/precios` Then recibe 403 y la entrada no aparece en su navegación; el ajuste masivo ya exige `esDueno` en `POST /api/prices/adjustments`. Talla S. Depende de: PRECIOS-S14.
- Historia PRECIOS-S16. Importación masiva. AC: Given un archivo CSV/XLSX con la columna `precio` When se confirma Then el producto nace en modo `manual` con ese precio, **sin costo importado y sin aplicar el porcentaje por defecto**; no se agrega columna de costo a la plantilla de importación en esta tanda. ADR: 0108. Talla S. Depende de: nada.
- Historia PRECIOS-S17. Plantilla de catálogo por rubro. AC: Given el Dueño confirma la plantilla When se siembran los productos Then nacen con `precio_centavos = 0` y sin costo, **sin aplicar el porcentaje por defecto**; el default recién se pre-carga cuando se completa el precio desde PRECIOS-S8. ADR: 0107. Talla S. Depende de: PRECIOS-S8.

## Prototipo validado (variantes ganadoras, #536)

| Punto de contacto | Variante ganadora | Se refleja en |
| --- | --- | --- |
| `/panel/configuracion` | **B** — Lista + «probalo en vivo» | PRECIOS-S1 a S4 |
| `/panel/prototipo-precios-stock` | **B** — Chips de recargo + ganancia | PRECIOS-S5 a S8, S14 |
| `/prototipo-precios-venta` | **A** — Barra de total + descuento en hoja inferior | PRECIOS-S10 a S13 |

El prototipo es desechable (rama `prototype/precios-costo-recargo`, sin PR); el único módulo recuperable es `calculo-precios.js`, espejo en números de `precios.ts` / `redondeo.ts`.

## Dependencias externas

- Tablas ya presentes: `cost_history`, `product_markups`, `price_settings`, `price_adjustments`, `pricing_audit_log` (`src/db/schema-precios.ts`). Única migración: `0062` (`price_settings.markup_defecto_bp`), documentada en [ADR-0134](../adr/0134-markup-defecto-bp-en-price-settings.md); aprobada por Mauri, con SQL y registro ya preparados, pendiente de aplicar en la base real (ver ADR).
- Núcleo puro ya presente: `precioDesdeMarkup`, `fichaProducto`, `previsualizarAjuste`, `actualizarSettings`, `elegirPrecioEnTicket`, `congelarLinea` (`src/modules/pricing/precios.ts`) y `redondearArriba` (`src/modules/pricing/redondeo.ts`).
- `POST /api/prices/adjustments` hoy registra auditoría pero no mueve `products.precio_centavos`: PRECIOS-S3 fija la corrección.
- `/panel/stock` usa la cola única de [PRD-STOCK-04](PRD-STOCK-04.md) (el campo de código único y el formulario unificado ya están decididos ahí); PRECIOS-S7 y S8 se insertan en esa cola sin romper su precedencia.
- Importación y plantilla: `src/modules/inventario/importacion.ts` y `src/modules/onboarding/plantillas-productos-rubro.ts` (ADR-0108 / ADR-0107).
- Perfiles y roles: `resolverRolEfectivo`, `esDueno`, `puedeVerSaldoCaja` y `rolParaNav` (`src/lib/control.ts`, `src/lib/panel-modulos.ts`).

## Estrategia prueba

| Tipo | Caso | Entrada | Resultado esperado |
| --- | --- | --- | --- |
| Feliz | Default de fábrica | Comercio sin fila en `price_settings` | 30% y $10 en pantalla; nada escrito hasta el primer guardado |
| Permisos | Config por Empleado / offline | Empleado online o Dueño sin conexión | 403 y aviso; solo lectura online del valor vigente |
| Feliz | Recálculo | Default cambiado, productos `markup_fijo` y `manual` | solo los `markup_fijo` se recalculan y mueven `precio_centavos`; los `manual` se listan como omitidos |
| Fallo | Recálculo sin confirmar | Falta confirmación reforzada o `Idempotency-Key` | no se aplica nada |
| Feliz | Calculadora bidireccional | Editar Costo/%, luego pisar Precio | primera vez `markup_fijo`; segunda `manual` sin recálculo |
| Borde | Costo cero | Costo `$0` explícito con `cantidad = 0` | `cost_history` con `0` y `product_markups` escritos en la misma tx |
| Borde | Costo vacío | Alta sin Costo | sin fila en `cost_history`, producto `manual` |
| Feliz | Sugerencia de lote | Lote con costo distinto, producto `markup_fijo` | precio sugerido con costo del lote y check tildado; tx escribe lote + costo + precio |
| Permisos | Ficha por rol | Dueño vs Empleado en `/panel/precios` y `/panel/stock` | Dueño ve Costo/Recargo/Precio/Ganancia; Empleado solo Precio; Empleado recibe 403 en `/panel/precios` |
| Borde | Recargo sin costo | Producto con `costo = 0` en la tabla del Dueño | Recargo «—» y Ganancia = Precio |
| Feliz | Descuento | `%` sobre el total del ticket | `aplicar_descuentos` solo baja, congelado en `desc_ticket`; sin descuento por línea |
| Offline | Config del catálogo | Snapshot sin `config` o viejo | calculadora cae a 30% y $10 |
| Borde | Importación | CSV con `precio` y sin `costo` | precio manual, sin markup aplicado |
| Borde | Plantilla por rubro | Productos sembrados | precio `0`, sin markup aplicado hasta completar |

## Partición en tickets de implementación

| Ticket | Alcance | Historias | Bloqueado por |
| --- | --- | --- | --- |
| T1 [#540](https://github.com/mauriciomatasini27-debug/sistema-inventario2/issues/540) · Persistencia y endpoints de precios | repos/endpoints de `price_settings`, `cost_history` y `product_markups`; corrección de `POST /api/prices/adjustments` para mover `products.precio_centavos`; migración `0062` **solo tras aprobación explícita** | base de S1–S3, S6, S9 | nada |
| T2 [#544](https://github.com/mauriciomatasini27-debug/sistema-inventario2/issues/544) · Configuración y recálculo | `/panel/configuracion` solo Dueño, atajo desde `/panel/precios`, recálculo explícito de `markup_fijo` | S1–S4 | T1 |
| T3 [#542](https://github.com/mauriciomatasini27-debug/sistema-inventario2/issues/542) · Calculadora en `/panel/stock` | regla bidireccional, alta con `cantidad = 0`, sugerencia en «Registrar ingreso», «Completá el precio» | S5–S8 | T1, PRD-STOCK-04 |
| T4 [#545](https://github.com/mauriciomatasini27-debug/sistema-inventario2/issues/545) · Ticket y Alta al vuelo en `/venta` | descuento solo por ticket, alta con Costo + %, aviso bajo costo | S10, S11, S13 | T1 |
| T5 [#541](https://github.com/mauriciomatasini27-debug/sistema-inventario2/issues/541) · Offline | `config` en `SnapshotCatalogoLocal`, bump de `VERSION_CATALOGO`, replicación en la cola | S12 | T1 |
| T6 [#543](https://github.com/mauriciomatasini27-debug/sistema-inventario2/issues/543) · Visibilidad por rol y default | columnas por rol en las tablas, `/panel/precios` solo Dueño, sin default en importación ni plantilla | S14–S17 | T1, T3 |

Las historias son la fuente de los criterios de aceptación de cada ticket; los tickets están abiertos en el tracker con `Parte de #538` y el bloqueo explicado en el cuerpo.

## Fuera de alcance

- Código de producción, endpoints o `drizzle/*.sql` en este mapa (esta entrega es solo spec).
- Ajustes masivos por proveedor o asesor de proveedor (GP2 / GP11) y recomendación mensual ampliada (GP6).
- Descuento por línea: quedó descartado por la enmienda de #535 validada en el prototipo #536.
- Importar costos o fechas de vencimiento en la plantilla de importación (ADR-0108) y asignar precios desde la plantilla por rubro (ADR-0107).
- Tocar la piel del tablero B ni las otras pantallas de #163: `/panel/stock` ya está cubierto por [PRD-STOCK-04](PRD-STOCK-04.md).
