---
id: ADR-0134
tipo: adr
estado: aceptado
modulos: [precios, persistencia, panel]
depende_de: [ADR-0004]
reemplaza: []
reemplazado_por: ""
modifica: []
modificado_por: []
resumen: |
  `price_settings` gana `markup_defecto_bp` (30% de fábrica) con fila perezosa por comercio y default
  que solo aplica hacia adelante. El recálculo es explícito, auditado y alcanza solo `markup_fijo`.
---
# ADR-0134 - Porcentaje de recargo por defecto en `price_settings` y recálculo hacia adelante

Estado: aceptado (2026-11-25). Fecha: 2026-11-25. Fuentes: [PRD-PRECIOS-01](../diseno/PRD-PRECIOS-01-formacion-precio-venta-desde-costo.md), [config del default (#533)](https://github.com/mauriciomatasini27-debug/sistema-inventario2/issues/533), [ADR-0004](0004-caja-ventas.md), `src/db/schema-precios.ts`, `src/modules/pricing/precios.ts`, `src/modules/pricing/redondeo.ts`.

## Decisión

`price_settings` incorpora la columna **`markup_defecto_bp`** (`integer not null default 3000`): **30%** de fábrica, rango **0,01%–1000%** (`1`–`100000` bp), entero en puntos base al persistir. La migración es **`0062`** y la fila es **pereza**: un comercio sin fila usa las constantes de dominio (`SETTINGS_DEFECTO` + `MARKUP_DEFECTO_BP`) y no escribe nada hasta el primer guardado; la fila es única por comercio y guarda `actualizado_por` y `updated_at`.

El default **aplica solo hacia adelante**: pre-carga altas, ingresos y la calculadora del ticket, pero **no modifica** `products.precio_centavos` existentes. El recálculo es una acción explícita del Dueño («Recalcular precios con porcentaje fijo») que:

1. alcanza **solo** productos con `product_markups.modo = 'markup_fijo'` (los `manual` se listan como omitidos, con su motivo);
2. **previsualiza** con `previsualizarAjuste` y pide confirmación reforzada e `Idempotency-Key`;
3. persiste vía `price_adjustments` y, **en la misma transacción, actualiza `products.precio_centavos`** (corrección de un contrato que hoy registra auditoría sin mover el precio);
4. deja rastro en `pricing_audit_log` por cada guardado de configuración y por el recálculo.

La configuración es **solo Dueño** y sensible: leer offline funciona en modo solo lectura con el aviso «Necesitás conexión para cambiar la configuración»; guardar offline y cualquier acceso del Empleado devuelven **403**, con `resolverRolEfectivo` como fuente del rol. `/panel/configuracion` entra en Ajustes con `soloDueno: true` y sin `indice`, con un atajo desde `/panel/precios` que no duplica el formulario.

`product_markups` conserva su forma (`modo`, `markupBp`, `precioManualCentavos`) como override por producto; el default **no** es una fila especial de esa tabla. Ni la importación masiva ni la plantilla de catálogo por rubro aplican el default: la primera trae precio manual y sin costo ([ADR-0108](0108-importacion-stock-csv-excel.md)), la segunda siembra productos con precio `0` ([ADR-0107](0107-plantilla-catalogo-por-rubro.md)).

## Por qué

Un régimen de precios necesita un punto de partida para el cálculo Costo + Porcentaje sin exigir que el Dueño configure antes de vender: 30% y $10 son valores de fábrica que cualquiera puede cambiar después. La fila perezosa evita escribir configuración en comercios que nunca la tocan y mantiene `price_settings` con una fila por tenant.

Aplicar un cambio de default en silencio sobre precios vigentes sería peligroso: el Dueño podría verse con el catálogo entero movido sin confirmación. El default queda como pre-cargado hacia adelante y el recálculo se explicita, se previsualiza y se restringe a los productos cuyo precio depende del porcentaje (`markup_fijo`); los precios fijados a mano son intocables por diseño. Escribir `product_markups` con el default sería peor: mezclaría configuración global con override por producto y haría imposible distinguir «precio calculado» de «precio manual».

## Qué cambia

- Columna nueva `price_settings.markup_defecto_bp`, migración `0062` (ver Pendientes).
- Constantes de dominio para los valores de fábrica y un repositorio de `price_settings` con lectura que tolera la fila ausente.
- `POST /api/prices/adjustments` pasa a actualizar `products.precio_centavos` en la misma transacción que registra el ajuste y la auditoría.
- Pantalla nueva `/panel/configuracion` (solo Dueño) y atajo desde `/panel/precios`.
- Sin cambios en `cost_history` ni en la forma de `product_markups`.

## Alternativa descartada

Guardar el porcentaje por defecto como una fila de `product_markups`: mezclaría el default global con el override por producto y obligaría a distinguir casos especiales en cada lectura. Recalcular todo el catálogo al guardar el default: movería precios manuales sin consentimiento y rompería la promesa de que el cambio aplica hacia adelante. Reutilizar `tope_suba_bp` u otra columna existente: son topes del ajuste masivo, no un porcentaje de recargo, y cambiar su significado rompería GP1/GP7.

## Pendientes

Mauri aprobó explícitamente la migración `0062` el 2026-11-25 en #538. El SQL (`drizzle/0062_markup_defecto_bp.sql`) y su registro (`docs/roadmap/migraciones/0062_markup_defecto_bp.json`) ya están; la columna se aplicó a las bases locales A/B y `npm run verify` pasó (19 pasos). **Falta aplicarla en la base real**: esta sesión no expone herramientas MCP de Supabase (`opencode.json` declara el servidor, pero no hay `execute_sql`/`apply_migration` y `opencode mcp list` reporta sin servidores), así que queda para una sesión con MCP o con `TENANT_DATABASE_URL`. El registro debe estar en `main` antes del merge del PR que traiga el SQL (`puede-mergear.mjs`). La implementación se parte en T1 [#540](https://github.com/mauriciomatasini27-debug/sistema-inventario2/issues/540) y T2 [#544](https://github.com/mauriciomatasini27-debug/sistema-inventario2/issues/544) de [PRD-PRECIOS-01](../diseno/PRD-PRECIOS-01-formacion-precio-venta-desde-costo.md).

## Evidencia de verificación

Verificado contra el código el 2026-11-25.

| Afirmación | Evidencia |
| --- | --- |
| `price_settings` hoy no tiene columna de porcentaje por defecto | `src/db/schema-precios.ts:49-58` |
| El núcleo ya calcula con porcentaje y redondea arriba | `src/modules/pricing/precios.ts:515-530`, `src/modules/pricing/redondeo.ts:21-27` |
| `actualizarSettings` ya exige Dueño y online | `src/modules/pricing/precios.ts:541-582` |
| `POST /api/prices/adjustments` exige Dueño pero hoy no mueve `precio_centavos` | `src/pages/api/prices/adjustments.ts:24-30` |
| `product_markups` ya tiene `modo`, `markupBp` y `precioManualCentavos` | `src/db/schema-precios.ts:34-46` |
| `/panel/precios` hoy muestra tabla y ajuste, sin configuración | `src/pages/panel/precios.astro:11-38` |
| La entrada «Precios» del nav no es `soloDueno` hoy | `src/lib/panel-modulos.ts:275` |
