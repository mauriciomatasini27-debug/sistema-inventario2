---
id: GUIA-UI-01
tipo: spec
estado: aceptado
modulos: [design-system, panel]
depende_de: [PRD-DS-04, SPEC-UI-00]
reemplaza: []
reemplazado_por: ""
modifica: []
modificado_por: []
resumen: Flujo operativo y checklist compacto (1 página) para iterar pulido visual por pantalla con bajo consumo de tokens.
---
# Guía de pulido visual por oleadas (bajo consumo de tokens)

Marco rector: `PRD-DS-04` (Tema Papel, fuentes del sistema, sin librería UI nueva, sin `framer-motion`, corte `P0`/`P1` = 0 + `review:gate` en `Approve`).

> **Pasada 2 y baseline:** Para ver qué pantallas ya cerró Pasada 1 (`DS-S23-F1..F13`), qué superficies siguen pendientes, los gotchas de `PanelShell`/`control-app` o ejecutar una **Pasada 2 profunda** con un modelo más potente, leé `docs/guias/pulido-visual-pasada-profunda.md` (`GUIA-UI-02`).

## Reglas de eficiencia (evitar quemar tokens)

1. **1 issue = 1 pantalla o flujo = 1 sesión fresca.** No mezclar pantallas en un mismo PR.
2. **Scripts primero (0 tokens LLM):** correr los checks deterministas antes de abrir skills o leer capturas.
3. **Checklist corto por defecto:** usar esta página como base; abrir una de las **8 skills de diseño curadas** (`emil-design-eng`, `interface-review`, `better-interface`, `better-layout`, `better-typography`, `better-colors`, `better-accessibility`, `break-ui`) o la skill local **`voz-ar-ux-movil`** **solo** si hay un hallazgo real de esa dimensión.
4. **Máximo 2 pasadas visuales por issue:**
   - **Pasada 1:** leer JSON de fallos + 1 imagen compuesta `2×2` (viewport, no `fullPage`), listar `P0–P3` con `file:line`, y aplicar **todos** los `P0`/`P1` juntos en lote.
   - **Pasada 2:** re-capturar `2×2` para confirmar o hacer un ajuste fino.
5. **Validación final única:** correr `npm run verify` **una sola vez** al cerrar el issue.

## Catálogo curado de skills de diseño (8 remotas + 1 local)

| Dimensión | Skill | Cuándo abrirla |
|---|---|---|
| Craft integral y motion acotado | `emil-design-eng` | Jerarquía, superficies, restraint y transiciones sobrias (`transform`/`opacity`, `< 300ms`). |
| Revisión de diff y gate de PR | `interface-review` + `better-interface` | Resolver alcance del diff y emitir `## interface-review` (`Verdict: Approve`) al tocar `.astro`/`.css`/`.tsx`. |
| Layout y espaciado | `better-layout` | Alineación, ritmo vertical y adaptación `360px` / `1280px`. |
| Tipografía y números | `better-typography` | Escala, wrapping, puntuación y `.tnum`. |
| Color y contraste | `better-colors` | Tokens semánticos, modo oscuro y contraste AA. |
| Accesibilidad | `better-accessibility` | Foco, teclado, formularios, ARIA, `prefers-reduced-motion` y áreas táctiles `>= 44×44px`. |
| Stress y bordes | `break-ui` | Textos largos, 0 ítems, montos extremos y saturación de listas. |
| Voz argentina y UX móvil | `voz-ar-ux-movil` (local) | Voseo rioplatense sin jerga técnica, formato `es-AR`, landing compacta, `<dialog>` y uso con una mano en `360px`. |

## Pipeline de 4 pasos por issue

1. **Base determinista + captura `2×2`:**
   - Correr `npm run check:ui`, `npm run check:contrast` y `npx playwright test` de la pantalla (si tiene spec).
   - Capturar las 4 vistas de viewport (`360px` claro/oscuro + `1280px` claro/oscuro) con `control-app captura --solo-viewport` y unirlas con `node scripts/ui-contacto.mjs`.
2. **Auditoría acotada (`P0–P3`):**
   - Revisar la imagen compuesta `2×2` contra el checklist de abajo y registrar hallazgos `P0`/`P1` con `file:line`.
3. **Pulido en lote + stress:**
   - Corregir todos los `P0`/`P1` juntos.
   - Probar borde worst-case (`break-ui`: textos largos, 0 ítems, montos extremos, `?data=mil` o `venta-worst`).
   - Motion solo al final si la pantalla tiene transiciones, toasts o drawers (`transform/opacity`, `<300ms`, `prefers-reduced-motion`).
4. **Cierre:**
   - Corte: **0 `P0` y 0 `P1`**, `npm run review:gate` en `Approve`, `npm run verify` verde, y OK visual de Mauri sobre antes/después.

## Checklist de 1 página (Tema Papel)

- **Tokens y color:** cero hex/rgb sueltos nuevos en panel/POS; usar `--tema-*` y `--estado-*` (`tokens-papel.css` / `tema.css`). En oscuro, verificar superficies, bordes y contraste AA.
- **Layout `360px` y `1280px`:** cero scroll horizontal (`scrollWidth <= innerWidth`), áreas táctiles `>= 44×44px`, sin botones pegados ni texto cortado sin `title` o wrap razonable.
- **Tipografía y números:** `.tnum` (`tabular-nums`) en precios, cantidades, totales y fechas; jerarquía clara entre título, dato principal y acción secundaria.
- **Accesibilidad:** foco visible (`:focus-visible`), un solo `h1`, labels asociados en inputs, errores junto al campo con cómo resolverlos, `aria-live` en estado/toasts.
- **Copy (voseo rioplatense):** directo, sin jerga técnica ni rutas `/api/*` expuestas; estados vacíos y errores dicen qué hacer después (ver `voz-ar-ux-movil`).
- **Motion (solo si aplica):** `<300ms`, únicamente `transform`/`opacity`, sin bloquear el mostrador, y respetando `prefers-reduced-motion`.
