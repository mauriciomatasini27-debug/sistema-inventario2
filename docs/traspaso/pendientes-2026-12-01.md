# Pendientes y estado para próxima sesión (2026-12-01)

Fecha: 1 de diciembre de 2026.
Repo: `mauriciomatasini27-debug/sistema-inventario2` (base `main` en `0576eda`).

## 1. Lo último cerrado / mergeado en `main`

- **PR `#554` (`mauri/precios-t6-visibilidad-rol`)**: **MERGEADO** (`2026-12-01T21:29:23Z`). Cierra `T6 #543` (*Visibilidad por rol y default en importación / plantilla por rubro*) y `T4 #545` (*descuento/alta en `/venta`*).
- Con `#554`, los 6 tickets de `PRD-PRECIOS-01` (`T1 #540`, `T2 #544`, `T3 #542`, `T4 #545`, `T5 #541`, `T6 #543`) y el mapa **`#532`** están **CLOSED**.
- También ya están mergeados en `main`:
  - **PR `#553`**: `P10-17` (`promote` con base viva / 503).
  - **PR `#552`**: `GGL-P0-HUECOS` (cierre de los 5 huecos P0 de ingesta Gmail).
  - *(Nota: `docs/ESTADO.md` y `docs/ROADMAP.md` se regeneran en `main` con `npm run docs:estado` / `npm run roadmap`, por eso pueden mostrar avances previos hasta que corra la regeneración).*

## 2. PRs abiertos en GitHub

- **`#485`**: `chore(deps): bump the npm_and_yarn...` (Dependabot).

## 3. Issues abiertos en GitHub (15 en total)

### Para destrabar por Mauri
- **`#292`** (`ready-for-human`): *cash: auditoría de ubicaciones sin tabla (deuda TB-166)*. Requiere aprobación de Mauri para agregar migración (o reutilizar tabla existente) y persistir `AuditoriaUbicacion` con `tenant_id`.

### Bloqueados o esperando credenciales / decisiones externas
- **`#298`** (`bloqueado`): `jobs: cola de aprovisionamiento...`
- **`#224`** (`enhancement, bloqueado`): `admin(mora): alinear mora...`
- **`#94`** (`bloqueado`): `Mostrar el diálogo de bienvenida...`
- **`#60`–`#67`, `#69`, `#70`, `#90`** (`necesita-mauri` / `bloqueado`): credenciales externas, certificado WSASS/ARCA, contador y abogado, Mercado Pago, corpus OCR, número central WhatsApp, etc.

## 4. Pendientes de desarrollo verificados contra el código

*(Nota de auditoría 2026-12-02: `TB-169` / `PRD-STOCK-04` ya estaba mergeado en PR `#455` (`71a0c4b`) y `P10-93` / `PRD-VP-02` ya estaba mergeado en PRs `#396`, `#408` y `#506`; se actualizaron `docs/roadmap/avances/TB-169.md` y `docs/roadmap/avances/P10-93.md` a `estado: hecho` para alinear `docs/ESTADO.md`.)*

Ítems de código sin bloqueo externo de credenciales para retomar en próximas sesiones:

1. **`STOCK-E5`** *(parcial, `PRD-STOCK-01` / `ADR-0114`)*: falta la UI de edición/baja de códigos en `/panel/stock` y la validación EAN (`PATCH /api/products` ya está implementado).
2. **Pulido y bugs detectados en auditoría de `PRD-STOCK-04` (`/panel/stock`)**:
   - **Bug de `Idempotency-Key` fijo** en `src/pages/panel/stock.astro`: `ingreso-form` (`armarIngreso`) y `conteo-form` (`armarConteo`) no pasan `entropia: crypto.randomUUID()`, enviando siempre `"panel-ingreso:"` y `"panel-conteo:"` (el segundo conteo devuelve `409 duplicado`).
   - **Brechas menores de UI/AC**: `accion.avisoMinimo` se calcula en `derivarProximaAccion` pero no se renderiza en `pintarCola()`; falta el listado compacto no accionable de pasos restantes (`STOCK-S22`); `#cta-agregar-producto` queda visible aunque haya cola (`STOCK-S23`); falta aviso si el costo se deja en 0 (`STOCK-S25`); y en `conteo-form` (`STOCK-S26`) el mensaje dice `"Conteo confirmado"` incluso cuando queda `listo_revisar` y el campo motivo no se oculta para Empleado.
3. **`#292`** *(implementado en rama `mauri/auditoria-ubicaciones`, `6a464f7`, migración `0063_location_audit_log`, pendiente de PR/merge)*: persiste `AuditoriaUbicacion` en `location_audit_log` con `tenant_id`.

## 5. Cómo retomar en la próxima sesión

1. Consultar este archivo (`docs/traspaso/pendientes-2026-12-01.md`) y `docs/ESTADO.md`.
2. Elegir el próximo ítem:
   - Si ya tiene spec/ticket (`STOCK-E5`, pulido `PRD-STOCK-04`, `#292` aprobado): arrancar con **`/implement`** (usando `/tdd` y `/code-review`).
   - Si es una feature nueva o necesita bajar alcance/decisiones: arrancar con **`/grill-with-docs`** → **`/to-spec`** → **`/to-tickets`**.
3. Antes de abrir PR: correr `npm run verify` en verde y seguir las reglas de `AGENTS.md` (rama `mauri/<tema>`, nunca tocar generados ni `main`).
