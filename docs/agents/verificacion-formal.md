# Verificación formal y UI

- UI con `/control-app`: `node scripts/control-app/control-app.mjs` levanta el entorno local, siembra el tenant, entra como Dueño o empleado, navega y deja PNG + JSON en `.agents/skills/control-app/artifacts/` (ADR-0111).
- `/create-formal-verification-skill`: para una promesa nueva donde un bug cuesta plata o datos y los tests no alcanzan (concurrencia, reintentos, máquinas de estado).
- `/maintain-formal-verification-skill`: después de merges o refactors que tocaron código verificado sin re-chequear.
- `/verify-venta-sync`: obligatorio antes de cerrar cualquier cambio en la cola offline de `/venta`, `cola-venta.ts`, `empujarOperacion` o `outbox`.
- Chequeo formal (Java 17+, fuera de `verify`): `npm run verificar:formal` (ver `verificacion/tla/README.md`).
