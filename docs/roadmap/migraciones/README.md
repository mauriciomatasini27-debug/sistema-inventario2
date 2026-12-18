# Registro de migraciones aplicadas

Un archivo JSON por migración aplicada en la base real. El nombre del archivo es `<tag>.json`, donde `tag` es el nombre del `.sql` sin extensión (por ejemplo `0037_admin_resumen.json`).

`docs/roadmap/migraciones-aplicadas.md` es derivado. Lo regenera `main` con `npm run docs:migraciones`; no se edita a mano ni se commitea en una rama.

## Formato

```json
{
  "tag": "0037_admin_resumen",
  "fecha": "2026-10-22",
  "aprobado_por": "Mauri",
  "evidencia": "Verificada aplicada en la base real: fila de journal id 38 con hash igual al archivo.",
  "backup": "/home/mauri/backups/pre-0037-0038-schema-20261022-0058.sql"
}
```

- `tag` obligatorio y debe coincidir con el nombre del archivo.
- `fecha` opcional, `AAAA-MM-DD`.
- `aprobado_por`, `evidencia` y `backup` opcionales.

## Cómo registrar una migración

`node scripts/cadena/puede-mergear.mjs <PR>` lee `docs/roadmap/migraciones/` de la **rama base (`main`)**: un PR no puede auto-autorizarse su propia migración.

1. Mauri aprueba y aplica la migración en la base real (ver pasos vía MCP de Supabase abajo).
2. En un PR chico hacia `main` (`db(migracion): <tag> aplicada en Supabase`), agregá `docs/roadmap/migraciones/<tag>.json` con la evidencia y mergealo antes del PR que trae el `.sql`.
3. `npm run docs:migraciones` valida el registro. El `.md` lo regenera `main`.
4. Corré `node scripts/cadena/puede-mergear.mjs <PR>` sobre el PR con el `.sql`: con `<tag>.json` ya en `main`, destraba el gate.

## Aplicación vía MCP de Supabase

`apply_migration` registra en `supabase_migrations.schema_migrations`, pero **no** en `drizzle.__drizzle_migrations`. Para evitar drift con `npm run db:migrate`:

1. Aplicá el SQL de `drizzle/<tag>.sql` con `supabase:apply_migration` (`name: "<tag>"`).
2. Calculá el SHA-256 del archivo (`sha256sum drizzle/<tag>.sql`) y tomá `when` de `drizzle/meta/_journal.json`, luego insertá en `drizzle.__drizzle_migrations` con `supabase:execute_sql` (`WHERE NOT EXISTS` sobre `hash`).
3. Verificá tablas/columnas/índices/RLS en `public` y el `version` en `supabase:list_migrations`.
4. Volcá `version`, `id`, `hash`, `created_at` y objetos verificados en `docs/roadmap/migraciones/<tag>.json`.

Cada migración es un archivo propio, así dos PRs con migraciones no chocan.
