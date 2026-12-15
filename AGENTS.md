# AGENTS.md

Invariantes críticas y punteros de contexto para agentes en este repo.

## Invariantes críticas

- **Rama de trabajo:** una rama `mauri/<tema>` por ítem; nunca commit ni push a `main` (el merge lo hace Mauri). Activá `.githooks/pre-commit` con `git config core.hooksPath .githooks`.
- **Gate integral:** antes de abrir PR, corré `npm run verify` en verde (no `npm test` suelto).
- **Migraciones:** sin `drizzle/*.sql` nuevos ni ediciones a `.sql` aplicados salvo aprobación explícita de Mauri.
- **Lectura de docs:** para trabajar un PRD/ADR o módulo, corré `npm run docs:context <tema|modulo|id>` y leé solo los rangos citados (`docs/INDEX.md` para ubicar). Nunca leas `docs/archivo/` salvo pedido explícito.
<!-- comentarios-politica:inicio -->
- En comentarios nuevos de `src/`, escribí el porqué que el código no puede decir en una línea `// <id> [clase]: …` (ADR-0064), con id registrado (con guion) en `docs/roadmap/avances/`, `docs/graph.json` o `docs/ROADMAP.md` y una clase — plataforma/navegador (`[plataforma]`), fiscal (`[fiscal]`), tenant (`[tenant]`), rol (`[rol]`). Ejemplo: `// P10-24 [rol]: el Empleado no ve precios de costo`. Si el comentario no aporta porqué, borralo antes de commitear. Para clasificar un alcance (tautología, excusa, decisión) usá el skill `/delete-comment` (`.agents/skills/delete-comment/SKILL.md`); las decisiones van a un ADR o `decisions.tsv`, los gotchas a `docs/guias/gotchas-<área>.md`. Un parche temporal va a un issue, no a un comentario (PRD-COM-01). Marcadores `TODO, FIXME, HACK, XXX, parche temporal, por ahora` en línea nueva: agregá `#<issue>` en la misma línea (COM-S7). `scripts/check-comment-ids.mjs` en `verify` aplica las reglas mecánicas (id, clase, // en vez de JSDoc, marcadores); criterio de poda queda en el skill. PLAN-COM-01-E en `docs/diseno/PLAN-COM-01/e-ejecucion.md`.
<!-- comentarios-politica:fin -->

## Punteros de contexto (por rama)

- **Revisión y estándares:** `CODING_STANDARDS.md` (juicios de tests, dominio y persistencia leídos por `/code-review`).
- **PRs, worktrees, `.scratch/` y depuración de `verify` / `skills-manifest.json`:** `docs/agents/pr-y-verify.md`.
- **Roadmap, `siguiente-numero`, docs generados y `docs/roadmap/avances/`:** `docs/agents/roadmap-y-avances.md`.
- **Cadena del box (`.cadena.lock`) y desarrollo local WSL2:** `docs/agents/cadena.md`.
- **Verificación formal (`/control-app`, `/verify-venta-sync`, TLA+):** `docs/agents/verificacion-formal.md`.
- **Gotchas de navegación y pulido visual (Tema Papel):** `docs/guias/gotchas-navegacion.md`, `docs/guias/pulido-visual-skills.md`.
- **Issue tracker, triage y domain docs:** `docs/agents/issue-tracker.md`, `docs/agents/triage-labels.md`, `docs/agents/domain.md`.
