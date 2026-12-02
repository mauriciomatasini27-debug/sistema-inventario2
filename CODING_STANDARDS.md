# Coding Standards

Estándares de juicio para `/code-review`. Las reglas mecánicas viven en `npm run verify`, `check:arch`, `check-comment-ids` y `check-avance-pr`; no se repiten acá.

## Tests
- **Comportamiento en bordes públicos:** todo endpoint `.ts` y lógica de dominio se prueba ejecutando su comportamiento real (inyectando adaptadores en el borde cuando la DB o red no están), no con `readFileSync` sobre el código fuente.
- **Islas `.astro`:** `readFileSync` es aceptable para verificar cableado o copy de una isla `.astro` cuando no hay renderizador de componentes en Vitest.
- **Bordes obligatorios:** cada cambio cubre aislamiento de Tenant, permisos por rol (Dueño vs Empleado), estado vacío y fallo del proveedor externo o base.
- **Sin `as never` en tests nuevos:** usar los helpers de contexto (`tests/helpers/ctx.ts`) y tipos reales.

## Tipos y dominio
- **Vocabulario de `GLOSSARY.md`:** nombres de tipos, funciones, textos de UI y tests usan los términos canónicos del glosario.
- **Sin `string` crudo para estados cerrados:** si una columna tiene `CHECK (... IN (...))` en `drizzle/*.sql`, exportar sus valores en `src/db/schema*.ts` y tipar el dominio con esa unión cerrada en vez de `string`.
- **Un mapa en vez de cascadas:** reemplazar ternarios anidados o `if`/`switch` repetidos sobre un mismo estado por una tabla `Record<Estado, ...>` o un único helper de clasificación.

## Persistencia y seguridad
- **Puertos de almacén:** los repositorios bajo `src/lib/repos/` acceden al respaldo en memoria a través de `src/lib/repos/_almacen.ts`, nunca importando `store` directo.
- **Sin secretos en logs ni respuestas:** tokens, claves KMS y encabezados `Authorization` nunca se registran ni se devuelven al navegador.
