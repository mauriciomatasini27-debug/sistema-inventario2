---
id: GUIA-UI-02
tipo: spec
estado: aceptado
modulos: [design-system, panel]
depende_de: [PRD-DS-04, SPEC-UI-00, GUIA-UI-01]
reemplaza: []
reemplazado_por: ""
modifica: []
modificado_por: []
resumen: Baseline cerrado de Pasada 1 (DS-S23-F1..F13), gotchas de CSS/tooling y protocolo de Pasada 2 para pulido visual profundo con un LLM más potente.
---

# Pulido visual — Baseline Pasada 1 y protocolo de Pasada 2

Referencia complementaria de `docs/guias/pulido-visual-skills.md` (`GUIA-UI-01`). Leé este documento al retomar pantallas pendientes de Pasada 1 o al ejecutar una **Pasada 2 (craft profundo)** con un modelo más capaz.

## Decisiones cerradas (invariantes)

Fuente única de verdad: `PRD-DS-04` y `SPEC-UI-00`. Cualquier cambio sobre estas restricciones exige un ADR aprobado por Mauri:

- **Sistema visual:** Tema Papel con tokens `--tema-*` y `--estado-*` (`tokens-papel.css` / `tema.css`), fuentes del sistema y soporte claro/oscuro AA.
- **Stack UI:** Astro + React + CSS/Tailwind del repo; mantener la base actual sin librerías UI externas (`shadcn`, `Base UI`) ni `framer-motion`.
- **Estética y motion:** superficies planas/papel (sin neon ni glass global); motion únicamente en `transform`/`opacity`, `< 300ms`, respetando `prefers-reduced-motion` (ADR-0037).

## Baseline cerrado — Pasada 1 (`DS-S23-F1..F13`)

Pasada 1 resolvió la higiene base en todas las sub-pantallas activas de panel, POS y alta: contraste AA en claro/oscuro, cero overflow horizontal en `360px`, áreas táctiles `>= 44×44px`, `.tnum` en datos numéricos, tokens semánticos y copy en voseo rioplatense.

| Avance | Superficie | Archivos principales tocados |
|---|---|---|
| `DS-S23-F1` | `/venta`, `/t/[token]` | `src/pages/venta.astro`, `src/pages/t/[token].astro` |
| `DS-S23-F2` | `/onboarding`, `/alta`, `/alta/estado` | `AltaShell.astro`, `onboarding.astro`, `alta/estado.astro` |
| `DS-S23-F3` | `/panel/productos` (catálogo) | `PanelShell.astro`, `TablaCatalogo.tsx`, `ProductosCatalogo.astro` |
| `DS-S23-F4` | `/panel/caja` | `PanelShell.astro` (`.btn-secundario`), `caja.astro` |
| `DS-S23-F5` | `/panel/fiado` | `fiado.astro` |
| `DS-S23-F6` | `/panel/devoluciones` | `devoluciones.astro` |
| `DS-S23-F7` | `/panel/reportes` | `reportes.astro`, `ReportesResumen.astro`, `ReportesPendientes.astro` |
| `DS-S23-F8` | `/panel/ajustes` | `ajustes.astro`, `AjustesPlan.astro`, `AjustesUsuarios.astro`, `AjustesArca.astro` |
| `DS-S23-F9` | `/panel/proveedores` | `proveedores.astro`, `ProveedoresListado.astro`, `ProveedoresPagos.astro` |
| `DS-S23-F10` | `/panel/productos?seccion=alertas` | `AlertasUmbrales.astro`, `AlertasDestinatarios.astro`, `AlertasHistorial.astro` |
| `DS-S23-F11` | `/panel/productos?seccion=precios` y `?accion=importar` | `ProductosPrecios.astro`, `ProductosPreciosReglas.astro`, `ProductosImportar.astro` |
| `DS-S23-F12` | `/panel/servicios` y `?seccion=conexiones` | `ServiciosFacturas.astro`, `IntegracionGmail.astro`, `RemitentesGmail.astro` |
| `DS-S23-F13` | `/panel/bot` | `PanelShell.astro`, `BotModulosCard.astro`, `BotConfig.astro`, `BotHistorial.astro` |

Para ver el detalle exacto de lo resuelto en una pantalla, leé solo su archivo `docs/roadmap/avances/DS-S23-F<n>.md`.

### Superficies aún sin Pasada 1

- **`/panel`** (`src/pages/panel.astro`): portada del dashboard.
- **`/admin`** (`src/pages/admin.astro`): panel multi-kiosco de administración.
- **Páginas legales públicas:** `/privacidad`, `/terminos`, `/eliminar-datos`.
- **Fuera de `PRD-DS-04`:** `/` (`src/pages/index.astro`, landing regida por `PRD-LP-01` y `ADR-0010`).
- **Rutas legacy (redirects, no auditar):** cualquier archivo en `src/pages/panel/` que delega en `redireccionLegacy` (`src/lib/panel-rutas.ts`), como `consumos`, `fiscal/delegacion`, `integraciones`, `plan`, `precios`, `pagos`, `usuarios`, `ventas-pendientes`, `configuracion`, `pronto`.

## Gotchas de CSS y tooling (lecciones de Pasada 1)

Convenciones y trampas que el código o la configuración no anuncian:

- **Checkboxes dentro de `PanelShell`:** `.panel-shell label > input` aplica `width: 100%; min-height: 44px;`. Para checkboxes dentro de `<label>`, usá una clase específica con `width: 20px; min-height: 20px; accent-color: var(--tema-acento);` y mantené `min-height: 44px` en el `<label>`.
- **Filas con `<label>` en `360px`:** `.panel-shell .fila > label` requiere `flex: 1 1 180px` (o `200px`–`220px` en inputs de archivo/selects largos) para apilarse sin truncar controles.
- **Enlaces y botones globales en `PanelShell`:** las acciones secundarias usan `.btn-secundario` para reservar el acento primario a la acción principal; en modo oscuro, los enlaces globales usan `var(--tema-acento)` excluyendo `.segmented-item`, `.pill-filtro` y `.fila-inset`.
- **Token de borde:** el token vigente es `var(--tema-linea)` (existe en `tokens-papel.css`; evitar tokens inventados como `--tema-borde`).
- **`control-app captura --dir`:** pasá siempre una **ruta absoluta** (p. ej. `/home/mauri2791/sistema-inventario2/.agents/skills/control-app/artifacts/<AAAA-MM-DD>`). Una ruta relativa se resuelve bajo `.pstack-tmp/control-app/`.
- **`CONTROL_APP_SIN_BASE=1`:** los endpoints respaldados por Postgres (como `/api/whatsapp/historial`) responden `503`; ocultá contenedores de tabla/lista vacíos en ese estado para no renderizar marcos vacíos.
- **Caché CSS de Vite en re-capturas:** tras editar bloques `<style>` de archivos `.astro`, reiniciá el Astro dev de `control-app` antes de re-capturar `después` para evitar PNGs con estilos cacheados.
- **Contratos de test antes de `verify`:** antes de correr `npm run verify`, ejecutá los specs de la pantalla (`npx vitest run tests/panel-tokens.test.ts tests/ds-s15-listas.test.ts tests/navegacion-nav-s3.test.ts` + el spec de la ruta). `TablaCatalogo.tsx` mantiene cero `transition:` en su `<style>` por rendimiento en listas de 1.000+ filas (`DS-S15`).

## Protocolo de Pasada 2 (craft profundo con modelo más potente)

Pasada 1 dejó la higiene resuelta. Pasada 2 apunta a **calidad de diseño y cohesión transversal**: jerarquía visual, ritmo espacial, consistencia entre pantallas, micro-interacciones sobrias y extracción de patrones reutilizables.

### Paso 1 — Alcance y decisiones antes de editar

1. Elegí **un único corte**: una superficie completa (p. ej. `/venta` o `/panel`) o una familia transversal (encabezados de sección, tablas responsivas, estados vacíos, hojas/modales).
2. Si el corte propone cambios estructurales de layout, interacción o patrones compartidos, corré `/grill-with-docs` con Mauri y bajalo con `/to-spec` antes de tocar código.

**Criterio de cierre:** alcance, pantallas/componentes afectados y criterios de aceptación explícitos antes de abrir el primer archivo de `src/`.

### Paso 2 — Auditoría de craft (5 ejes)

Corré los checks base (`npm run check:ui`, `npm run check:contrast`), capturá `2×2` (`360px` y `1280px`, claro y oscuro, `--solo-viewport` + `node scripts/ui-contacto.mjs`) y auditá los 5 ejes siguientes:

1. **Jerarquía y densidad:** punto focal único por vista, relación título/dato/acción secundaria, escaneabilidad en mostrador (`360px`) y escritorio (`1280px`).
2. **Cohesión entre pantallas:** mismos radios, espaciados (`gap`, `padding`), encabezados de tarjeta, estados vacíos, avisos y patrones de formulario en todo el panel.
3. **Estados límite (stress):** textos largos sin espacios, 0 ítems, montos extremos, errores `503`/red y listas largas (`?data=mil` o `venta-worst`).
4. **Micro-interacciones y motion:** transiciones de estado, toasts, drawers y feedback táctil dentro del presupuesto de ADR-0037 (`transform`/`opacity`, `< 300ms`, `prefers-reduced-motion`).
5. **Catálogo de componentes (`PRD-DS-04`):** si un patrón repetido se consolida en 3+ pantallas, documentalo como entrada `COMP-<NN>` en `docs/diseno/componentes/`.

**Criterio de cierre:** tabla de hallazgos `P0–P3` donde cada fila tiene `file:line` confirmado leyendo el archivo actual y un fix concreto verificable.

### Receta operativa para modelos económicos (referencia: `/panel/productos`)

Al iniciar una nueva ruta en sesión fresca (`/clear`):

1. Corré primero los guardrails deterministas (`npm run check:ui`, `npm run check:contrast`, `npx vitest run tests/panel-tokens.test.ts`) y corregí cualquier fallo mecánico que reporten.
2. Revisá los 5 ejes de craft contra `CODING_STANDARDS.md` (`## UI y Panel (Tema Papel)`):
   - **Jerarquía:** aplicá `.btn-secundario` a botones secundarios y overflows (`···`, `Cerrar`, `Omitir`, `Escanear`), reservando el naranja para el submit principal.
   - **Ritmo espacial:** agregá `1rem` bajo `SegmentedControl`, `1rem` entre cards hermanas (`gap: 1rem` + `:has(> button[hidden]) { display: none; }` en `<p>` auxiliares) y `12px` bajo KPIs o textos guía.
   - **Checkboxes:** envolvé checkboxes en `<label class="check-campo">` (`20×20px` inline, `min-height: 44px` en el `<label>`).
   - **Tablas y datos:** `.tnum` en KPIs y chips numéricos; cue de scroll horizontal en contenedores `overflow-x: auto`; `:hover` dentro de `@media (hover: hover) and (pointer: fine)`; placeholders cortos de ejemplo.
   - **Accesibilidad:** `titulo="..."` en `<PanelShell>`, `aria-label` en botones de solo símbolo y `:focus-visible` en controles inline.
3. Re-capturá `2×2` (`360px` y `1280px`, claro/oscuro) reiniciando Astro si tocaste `<style>`, validá el spec de la pantalla y cerrá con una única corrida de `npm run verify`.

### Paso 3 — Pulido en lote y cierre

1. Aplicá todos los `P0` y `P1` del corte juntos en una rama `mauri/<tema>`.
2. Re-capturá `2×2` antes/después en `.agents/skills/control-app/artifacts/<AAAA-MM-DD>/`.
3. Ejecutá `npm run check:ui`, `npm run check:contrast`, `npm run review:gate` y una única corrida final de `npm run verify`.

**Criterio de cierre:** `0 P0`, `0 P1`, `review:gate` en `Approve`, `npm run verify` verde, avance registrado en `docs/roadmap/avances/` y confirmación visual de Mauri sobre la comparativa `2×2`.

## Skills bajo demanda para Pasada 2

Cargá una skill solo cuando el corte entra en su rama:

| Rama / necesidad | Skill |
|---|---|
| Definir dirección o cambios estructurales con Mauri | `/grill-with-docs` → `/to-spec` |
| Revisión integral de craft, superficies y motion sobrio | `emil-design-eng` |
| Revisión de diff y veredicto de gate (`Verdict: Approve`) | `interface-review` + `better-interface` |
| Voz argentina (voseo), formato `es-AR` y UX móvil `360px` / formularios / `<dialog>` | `voz-ar-ux-movil` |
| Stress con datos extremos, vacíos, desbordes y textos largos | `break-ui` |
| Capturas reproducibles con sesión sembrada Dueño/Empleado | `control-app` |
