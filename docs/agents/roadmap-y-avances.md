# Roadmap, docs generados y avances

- Nunca edites `docs/ROADMAP.md` a mano ni commitees los generados (`docs/ESTADO.md`, `docs/ROADMAP.md`, `docs/INDEX.md`, `docs/graph.json`, `docs/roadmap/migraciones-aplicadas.md`) en una rama: los regenera `main` (`npm run docs:estado`, `docs:index`, `roadmap`; en rama usan `--forzar` para previsualizar).
- `npm run verify` corre la guarda `docs:generados` y falla si la rama trae un generado.
- Para números nuevos usá `npm run siguiente-numero` (consulta `origin/main`); `verify` falla en `numeros` si la rama reusa un número ya reservado.
- Al crear o modificar un doc: seguí el frontmatter de `docs/README.md` (plantillas `docs/adr/_PLANTILLA-ADR.md`, `docs/diseno/_PLANTILLA-PRD.md`) y corré `npm run docs:check`.
- Agregá tu avance en `docs/roadmap/avances/<número-ADR>.md` con frontmatter `item`, `estado`, `adr`, `prd`, `fecha` (`AAAA-MM-DD`) y una línea de texto (formato en `docs/roadmap/avances/README.md`).
- Ítems chicos (sin decisión nueva de arquitectura): solo `docs/roadmap/avances/<id>.md` con id `P<n>-<m>` (p.ej. `P1-6`) y una sección `## Decisión` de 5–10 líneas, sin ADR ni PRD.
- Antes de abrir el PR: `npm run roadmap -- --validate`.
