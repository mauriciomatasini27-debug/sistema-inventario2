---
id: ADR-0049
tipo: adr
estado: aceptado
modulos: [persistencia]
depende_de: [PRD-SUP-01]
reemplaza: []
reemplazado_por: ""
resumen: |
  clientFor en src/lib/db.ts deriva todo desde la URL. isTxPooler es URL con :6543. isLocal es URL con localhost
  o 127.0.0.1.
---
# ADR-0049 - Driver postgres-js con TLS y flags derivados de la URL

Estado: aceptado (2026-12-07, evidencia: `src/lib/db.ts` `opcionesClientePostgres` deriva `isTxPooler` (`:6543`) e `isLocal`, `max 1`/`5` en nube, `prepare false` y `max_pipeline 1` solo en 6543, `ssl require` salvo local; test `tests/db-pooler-6543.test.ts` y smoke `npm run smoke:pooler-6543`). Fecha: 2026-10-13. Fuentes: `src/lib/db.ts`, `docs/migracion-supabase.md`, PRD `diseno/PRD-SUP-01-conexion-supabase.md`.

## Decisión

`opcionesClientePostgres` / `clientFor` en `src/lib/db.ts` deriva todo desde la URL. `isTxPooler` es URL con `:6543`. `isLocal` es URL con `localhost` o `127.0.0.1`. Opciones: `max 1`, `prepare false` y `max_pipeline 1` en `:6543` (Vercel serverless); `max 5` y `prepare true` en `:5432` nube (desarrollo local y migraciones); `ssl require` salvo local (`max 10`). Validación de config en el borde al leer env, nunca dentro de la lógica de negocio.

## Por qué

Hoy Vercel serverless corre en `:6543` (Transaction Pooler) para compartir conexiones de Supabase entre múltiples instancias, mientras local y `db:migrate` corren en `:5432` (Session Pooler). En `:6543` sin `prepare false` falla con `prepared statement does not exist`, y sin `max_pipeline 1` `postgres.js` pipelínea queries concurrentes (`Promise.all`) sobre el mismo socket y Supavisor se cuelga (P10-103). Centralizar la decisión en `opcionesClientePostgres` evita repetir la elección en cada módulo.

## Qué cambia

Solo `src/lib/db.ts` más scripts `db:migrate` y `db:studio` en `package.json`. Ningún cambio de schema. Ninguna tabla nueva. Migraciones siempre por directa o Session pooler 5432, nunca por 6543.

## Alternativa descartada

Pasar banderas `ssl`, `max` y `prepare` por variables propias en cada llamada. Se descarta porque duplica la elección y deja estados inválidos posibles como 6543 con `prepare true`. La URL ya trae puerto y host, así que derivar es la vía directa.

## Pendientes

Verificar `npm run smoke:pooler-6543` tras cada actualización de `postgres` o `drizzle-orm`. Revisar `max` si el pooler reporta tope de clientes.
