# Pendientes y estado para próxima sesión (2026-12-01)

Fecha: 1 de diciembre de 2026.
Repo: `mauriciomatasini27-debug/sistema-inventario2` (base `main` en `0576eda`).

## 1. Lo último cerrado / mergeado en `main`

- **PR `#554` (`mauri/precios-t6-visibilidad-rol`)**: **MERGEADO** (`2026-12-01T21:29:23Z`). Cierra `T6 #543` (*Visibilidad por rol y default en importación / plantilla por rubro*) y `T4 #545` (*descuento/alta en `/venta`*).
- Con `#554`, los 6 tickets de `PRD-PRECIOS-01` (`T1 #540`, `T2 #544`, `T3 #542`, `T4 #545`, `T5 #541`, `T6 #543`) están **CLOSED**.
- También ya están mergeados en `main`:
  - **PR `#553`**: `P10-17` (`promote` con base viva / 503).
  - **PR `#552`**: `GGL-P0-HUECOS` (cierre de los 5 huecos P0 de ingesta Gmail).
  - *(Nota: `docs/ESTADO.md` y `docs/ROADMAP.md` se regeneran en `main` con `npm run docs:estado` / `npm run roadmap`, por eso pueden mostrar avances previos hasta que corra la regeneración).*

## 2. PRs abiertos en GitHub

- **`#485`**: `chore(deps): bump the npm_and_yarn...` (Dependabot).

## 3. Issues abiertos en GitHub (16 en total)

### Para revisar / cerrar o destrabar por Mauri
- **`#532`** (`wayfinder:map`): *Mapa: formación, configuración y edición del Precio de venta desde Costo y Porcentaje de recargo*. Todos sus tickets (`T1`–`T6`) ya están cerrados y mergeados; listo para cerrar el mapa.
- **`#292`** (`ready-for-human`): *cash: auditoría de ubicaciones sin tabla (deuda TB-166)*. Requiere aprobación de Mauri para agregar migración (o reutilizar tabla existente) y persistir `AuditoriaUbicacion` con `tenant_id`.

### Bloqueados o esperando credenciales / decisiones externas
- **`#298`** (`bloqueado`): `jobs: cola de aprovisionamiento...`
- **`#224`** (`enhancement, bloqueado`): `admin(mora): alinear mora...`
- **`#94`** (`bloqueado`): `Mostrar el diálogo de bienvenida...`
- **`#60`–`#67`, `#69`, `#70`, `#90`** (`necesita-mauri` / `bloqueado`): credenciales externas, certificado WSASS/ARCA, contador y abogado, Mercado Pago, corpus OCR, número central WhatsApp, etc.

## 4. Pendientes de desarrollo según `docs/ESTADO.md` / `docs/ROADMAP.md`

Ítems de código sin bloqueo externo de credenciales para retomar en próximas sesiones:

1. **`TB-169`** *(spec aceptada, `PRD-STOCK-04`)*: simplificar `/panel/stock` con una próxima acción por estado del negocio.
2. **`STOCK-E5`** *(parcial, `PRD-STOCK-01` / `ADR-0114`)*: falta la UI de edición/baja de códigos en `/panel/stock` y la validación EAN.
3. **`P10-93`** *(propuesto, `PRD-VP-02` / `ADR-0121`)*: venta por peso con gramos enteros, precio por kilogramo y ticket en kilogramos.
4. **`#292`** *(si Mauri aprueba la migración)*: persistir `AuditoriaUbicacion` en base de datos y limpiar la lista en memoria en `src/modules/cash/reversion.ts`.

## 5. Cómo retomar en la próxima sesión

1. Consultar este archivo (`docs/traspaso/pendientes-2026-12-01.md`) y `docs/ESTADO.md`.
2. Elegir el próximo ítem:
   - Si ya tiene spec/ticket (`TB-169`, `STOCK-E5`, `#292` aprobado): arrancar con **`/implement`** (usando `/tdd` y `/code-review`).
   - Si es una feature nueva o necesita bajar alcance/decisiones: arrancar con **`/grill-with-docs`** → **`/to-spec`** → **`/to-tickets`**.
3. Antes de abrir PR: correr `npm run verify` en verde y seguir las reglas de `AGENTS.md` (rama `mauri/<tema>`, nunca tocar generados ni `main`).
