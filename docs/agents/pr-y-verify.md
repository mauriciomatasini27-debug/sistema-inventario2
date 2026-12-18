# PRs, worktrees, `verify` y gate de merge

## PRs y worktrees

- Worktrees: seguí `docs/guias/desarrollo-windows-opencode.md`.
- Hooks locales: activá el guardrail pre-commit con `git config core.hooksPath .githooks` (bloquea commits directos a `main` y corre `check-comment-ids` + `check:arch`).
- Si el ítem está en `.scratch/`: reclamalo antes de abrir el worktree (`node scripts/claim-ticket.mjs claim <issue.md> <id-de-sesión>`) y cerralo en el issue y en `docs/roadmap/avances/` (detalles en `.scratch/*/issues/README.md`).
- Si `git status --short` muestra cambios ajenos al ítem, re-leé cada archivo justo antes de editarlo y contrastalo con `git diff HEAD`.
- Tests de bordes sacados de los AC del PRD/ADR (cambio de día, otro tenant, fallo de base, permisos por rol, estado vacío); comprobá que cada uno falla si rompés el comportamiento.
- Antes de commitear cada ticket, releé sus acceptance criteria y declará cuál pasa y cuál se desvía y por qué (enmendá desviaciones en el issue, no en silencio).
- La descripción del PR explica comportamiento, diseño, tests y comandos concretos para verificarlo.

## Depuración de `verify` y skills

- `npm run verify` corre `typecheck`, `check:arch`, suite completa, gate de skips, `astro build` y gates de docs (no hay ESLint/Biome/Prettier).
- Si falla por falta de `PG_TEST_URL_A/B`: corré `bash scripts/pg-local.sh start` y reportá su salida.
- Preflight de DBs: `verify` corre `node scripts/verify-preflight.mjs --sin-arch`. Si falla en `arch`, corré `node scripts/verify-preflight.mjs` (sin flag) para atribuir archivos contra `<base>...HEAD` y ver cómo realinear A/B.
- `skills-manifest.json` + `tests/skills-completas.test.ts` (en `verify`): si re-pinneás o instalás una skill (`skills-lock.json`), actualizá el manifiesto y verificá enlaces relativos.

## Gate de merge y migraciones

- Gate real: `npm run verify` (Node 22, Postgres A/B) verde + `node scripts/cadena/puede-mergear.mjs <PR>` exit 0 (GitHub Actions es manual-only, ADR-0086); después squash-merge y borrar rama.
- Nunca edites un `drizzle/*.sql` ya aplicado: el cambio va en un tag nuevo. `npm run db:migrate` usa el wrapper P1-69 (`--check` / `db:migrate:check` para listar pendientes); `db:migrate:kit` queda el drizzle-kit crudo.
- `puede-mergear.mjs` bloquea si:
  - el PR dice "No mergear" / "DO NOT MERGE",
  - agrega `drizzle/*.sql` sin `docs/roadmap/migraciones/<tag>.json` en `main` (`docs/roadmap/migraciones-aplicadas.md` se deriva con `npm run docs:migraciones`; flujo completo y pasos MCP de Supabase en `docs/roadmap/migraciones/README.md`), o
  - toca archivos visuales (`src/**/*.{astro,css,tsx,jsx}`) sin sección `## interface-review` con `Verdict: Approve` y sin hallazgos `HIGH` abiertos (ver `.agents/skills/interface-review/SKILL.md`).
