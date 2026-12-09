# AGENTS.md

Reglas cortas para agentes en este repo.

## Estado y lectura de docs

- Estándares de revisión (juicios de tests, tipos de dominio y persistencia, leídos por `/code-review`): `CODING_STANDARDS.md`.
- Gotchas de runtime de navegación (qué páginas usan `BaseLayout` vs `PanelShell`, islas `client:visible`, harness `?data=mil`): `docs/guias/gotchas-navegacion.md`.
- Pulido visual (Tema Papel, oleadas `DS-S23` o segunda pasada profunda de diseño): `docs/guias/pulido-visual-skills.md` (y su referencia de baseline/Pasada 2 `docs/guias/pulido-visual-pasada-profunda.md`).
- Estado rápido: `docs/ESTADO.md` (autogenerado con `npm run docs:estado`; no editar a mano). En rama de trabajo, `npm run docs:estado` imprime el estado en stdout y no escribe el archivo.
- Para trabajar un PRD/ADR o un módulo: `npm run docs:context <tema|modulo|id>` y leé solo los docs y rangos de líneas que cita (más `docs/INDEX.md` para ubicar algo). No leas docs completos "por las dudas".
- Nunca leas `docs/archivo/` (histórico deprecado) salvo pedido explícito.
- Al crear o modificar un doc: frontmatter según `docs/README.md` (plantillas `docs/adr/_PLANTILLA-ADR.md`, `docs/diseno/_PLANTILLA-PRD.md`) y después `npm run docs:check`. Los generados (`docs/ESTADO.md`, `docs/INDEX.md`, `docs/graph.json`, `docs/roadmap/migraciones-aplicadas.md`) los regenera `main`, no la rama.

## Roadmap

- Nunca edites `docs/ROADMAP.md` a mano ni commitees los generados (`docs/ESTADO.md`, `docs/ROADMAP.md`, `docs/INDEX.md`, `docs/graph.json`, `docs/roadmap/migraciones-aplicadas.md`) en una rama: los regenera `main` con `npm run docs:estado` / `docs:index` / `roadmap`, que en una rama de trabajo no escriben (usá `--forzar` para previsualizar). Así el PR no queda CONFLICTING por esos archivos cuando otro PR se mergeó antes.
- `npm run verify` corre la guarda `docs:generados` y falla, nombrando el archivo y el comando para quitarlo, si la rama trae un generado.
- Para números nuevos usá `npm run siguiente-numero` (mira `origin/main`); `npm run verify` falla en `numeros` si la rama reusa un número de migración, ADR o avance que main ya reservó.
- Agregá tu avance en `docs/roadmap/avances/<número-ADR>.md` con front-matter `item`, `estado`, `adr`, `prd`, `fecha` (`AAAA-MM-DD`) y una línea de texto. Formato y ejemplo en `docs/roadmap/avances/README.md`.
- Ítems chicos (sin decisión nueva de arquitectura): solo `docs/roadmap/avances/<id>.md` con id `P<n>-<m>` (p.ej. `P1-6`) y una sección `## Decisión` de 5–10 líneas, sin ADR ni PRD; PRD + ADR solo para decisiones reales de arquitectura o producto.
- Antes de abrir el PR: `npm run roadmap -- --validate`.

## Regla de cada PR

- Una rama por ítem (`mauri/<tema>`), nunca commit ni push a `main`; el agente no mergea: el merge lo hace Mauri.
- Worktrees: seguí la convención de la guía de desarrollo local (`docs/guias/desarrollo-windows-opencode.md`) sin repetirla acá.
- Si el ítem está en un tracker local (`.scratch/`), reclamá el issue antes de abrir el worktree (`node scripts/claim-ticket.mjs claim <issue.md> <id-de-sesión>`) y cerralo en el issue y en `docs/roadmap/avances/`; `verify` chequea que concuerden. Detalles: `.scratch/*/issues/README.md`.
<!-- comentarios-politica:inicio -->
- En comentarios nuevos de `src/`, escribí el porqué que el código no puede decir en una línea `// <id> [clase]: …` (ADR-0064), con id registrado (con guion) en `docs/roadmap/avances/`, `docs/graph.json` o `docs/ROADMAP.md` y una clase — plataforma/navegador (`[plataforma]`), fiscal (`[fiscal]`), tenant (`[tenant]`), rol (`[rol]`). Ejemplo: `// P10-24 [rol]: el Empleado no ve precios de costo`. Si el comentario no aporta porqué, borralo antes de commitear. Para clasificar un alcance (tautología, excusa, decisión) usá el skill `/delete-comment` (`.agents/skills/delete-comment/SKILL.md`); las decisiones van a un ADR o `decisions.tsv`, los gotchas a `docs/guias/gotchas-<área>.md`. Un parche temporal va a un issue, no a un comentario (PRD-COM-01). Marcadores `TODO, FIXME, HACK, XXX, parche temporal, por ahora` en línea nueva: agregá `#<issue>` en la misma línea (COM-S7). `scripts/check-comment-ids.mjs` en `verify` aplica las reglas mecánicas (id, clase, // en vez de JSDoc, marcadores); criterio de poda queda en el skill. PLAN-COM-01-E en `docs/diseno/PLAN-COM-01/e-ejecucion.md`. Agregá avance de Roadmap y `> Estado al` del PRD del ítem. No toques generados ni `docs/ROADMAP.md`.
<!-- comentarios-politica:fin -->
- La descripción del PR explica comportamiento, diseño, tests y cómo verificarlo (comandos concretos).
- Tests de bordes sacados de los AC del PRD/ADR (cambio de día, otro tenant, fallo de base, permisos por rol, estado vacío), y comprobá que cada uno falla si rompés el comportamiento que cubre.
- Antes del PR: `npm run verify` en verde (ya corre `typecheck`, `check:arch`, la suite completa, el gate de skips y `astro build`, además de los gates de docs): no corras `npm test` por separado. No hay ESLint/Biome/Prettier: `verify` es el lint.
- Si una suite se saltea por falta de `PG_TEST_URL_A/B`, corré `bash scripts/pg-local.sh start` y reportá su salida antes de declarar el entorno sin Postgres. `verify` bootea Postgres local solo.
- Si `git status --short` muestra cambios ajenos al ítem, re-leé cada archivo justo antes de editarlo y contrastalo con `git diff HEAD`: el working tree puede mutar a mitad de sesión y una lectura vieja lleva a decidir sobre código que ya no está.
- Antes de commitear cada ticket, releé sus acceptance criteria del issue y declará cuál pasa y cuál se desvía y por qué; las desviaciones se enmiendan visiblemente en el issue (comment), no en silencio.

## Agent skills

`skills-manifest.json` lista los archivos que debe tener cada skill remota según el pin de `skills-lock.json`, y `tests/skills-completas.test.ts` (corre en `verify`) falla si falta o sobra un archivo, o si un enlace relativo de un `.md` no resuelve. El contenido de una skill adaptada puede diferir del upstream; la lista de archivos no. Si re-pinneás o instalás una skill, actualizá el manifiesto.

### Issue tracker

GitHub. See `docs/agents/issue-tracker.md`.

### Triage labels

Default vocabulary. See `docs/agents/triage-labels.md`.

### Domain docs

single-context. See `docs/agents/domain.md`.
- Sin `drizzle/*.sql` salvo pedido explícito de Mauri (ver migraciones abajo). Nunca edites un `drizzle/*.sql` ya aplicado en alguna base: el cambio va en un tag nuevo. `npm run db:migrate` usa el wrapper P1-69 (pendientes por idx del journal; saltea tablas ausentes); `db:migrate:kit` queda el drizzle-kit crudo.

## Gate de merge

- `verify` corre `node scripts/verify-preflight.mjs --sin-arch` al arrancar y reporta si las bases A/B están alineadas con `drizzle/meta/_journal.json`. Si `verify` falla en `arch`, corré `node scripts/verify-preflight.mjs` (sin flag): atribuye cada archivo comparándolo con tu diff (`<base>...HEAD`) y dice cómo realinear las bases. Es diagnóstico, no cambia el gate.
- `npm run verify` (Node 22, Postgres A/B) verde y `node scripts/cadena/puede-mergear.mjs <PR>` exit 0; después squash-merge y borrar la rama.
- GitHub Actions quedó manual-only (`workflow_dispatch`, ADR-0086): el gate real es `npm run verify`.
- `puede-mergear.mjs` bloquea si el título/cuerpo dice "No mergear"/"DO NOT MERGE", o si el PR agrega `drizzle/*.sql` cuyo tag no tiene `docs/roadmap/migraciones/<tag>.json` en `main`.
- Las migraciones solo se aplican con aprobación de Mauri y se registran en `docs/roadmap/migraciones/<tag>.json` antes del merge del PR que las trae; `docs/roadmap/migraciones-aplicadas.md` es derivado (`npm run docs:migraciones`). Aplicar en una base: `TENANT_DATABASE_URL=… npm run db:migrate` (o `--check` / `db:migrate:check` para listar pendientes sin escribir).

## Referencias operativas

- Cadena del box, lock (`/workspace/.cadena.lock`) y desarrollo local fuera del box (WSL2): `docs/agents/cadena.md`.

## Verificación formal

- Verificación de UI con `/control-app`: `node scripts/control-app/control-app.mjs` levanta el entorno local, siembra el tenant, entra como Dueño o empleado, navega y deja PNG más JSON en `.agents/skills/control-app/artifacts/` (ADR-0111).
- `/create-formal-verification-skill` para una promesa nueva donde un bug cuesta plata o datos y los tests llegan poco (concurrencia, reintentos, máquinas de estado); `/maintain-formal-verification-skill` después de merges o refactors que tocaron código verificado sin re-chequear; `/verify-venta-sync` antes de cerrar cualquier cambio en la cola offline de `/venta`, `cola-venta.ts`, `empujarOperacion` o la tabla `outbox`. El chequeo formal es `npm run verificar:formal` (Java 17+, opcional, fuera de `verify`; ver `verificacion/tla/README.md`).
