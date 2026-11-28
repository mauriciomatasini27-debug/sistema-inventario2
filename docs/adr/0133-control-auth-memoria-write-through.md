---
id: ADR-0133
tipo: adr
estado: aceptado
modulos: [auth, control]
depende_de: [ADR-0011, ADR-0116]
reemplaza: []
reemplazado_por: ""
modifica: []
modificado_por: []
resumen: >
  El plano de control de Auth/Onboarding mantiene el Map en memoria como fuente
  de verdad en monoproceso. La DB de control es espejo durable write-through
  best-effort. La rehidratación de sesión en el middleware cubre el salto de
  instancia sin volver resolverSesion asíncrono.
---
# ADR-0133 - Plano de control Auth/Onboarding: memoria como fuente de verdad con espejo durable

Estado: aceptado. Fecha: 2026-11-28. Fuentes: issue #355, `src/lib/control-db.ts`, `src/lib/rehidratar-sesion.ts`, ADR-0011, ADR-0116.

## Decisión

El `Map` en memoria (`control.sessions`, `control.users`, `control.memberships`, etc. en `src/lib/store.ts`) es la fuente de verdad del plano de control en monoproceso. La base de control (`CONTROL_DATABASE_URL`) actúa como espejo durable write-through best-effort: cada login, sesión, membresía e invitación se escribe a la DB si está disponible, pero el fallo de escritura nunca interrumpe el flujo del caller (`intentarControl` en `control-db.ts` resuelve `false` y sigue).

La rehidratación de sesión (`src/lib/rehidratar-sesion.ts`, P1-23) se ejecuta en el middleware antes de `resolverSesion`. Si el Map no tiene la sesión (p. ej. tras un reinicio del proceso o un salto de instancia), la trae de la DB y la carga en el Map. `resolverSesion` permanece síncrono.

No se hace cutover DB-first fail-closed para el plano de control (a diferencia del dominio tenant, ADR-0116).

## Por qué

- **`resolverSesion` es síncrono** y es llamado en cada request de middleware. Volverlo `async` cascadearía por toda la capa de autenticación sin beneficio proporcional en un despliegue monoproceso.
- **El riesgo de pérdida ya está mitigado**: la rehidratación carga la sesión desde la DB antes del check síncrono; el write-through escribe inmediatamente tras cada login/alta. La ventana de inconsistencia (proceso cae entre la mutación en memoria y el write-through) es idéntica a cualquier sistema con caché en frente de DB.
- **ADR-0116 (tenant DB-first)** aplica al dominio de negocio (ventas, stock, caja) donde la consistencia cruzada entre instancias es un requisito funcional. Auth/Control es infraestructura del proceso, no una entidad de negocio con invariantes compartidas entre réplicas.
- **Onboarding** ya tiene seam de persistencia abstraído (TB-165): el adapter `control` escribe al store en memoria para producción; el adapter de test usa memoria local sin DB ni `process.env`. Cambiar la fuente de verdad no simplificaría los tests existentes.

## Qué cambia

Nada en el código. Este ADR formaliza el diseño ya implementado y cierra la deuda COM-01 registrada en el issue #355. El comentario eliminado durante la poda de PLAN-COM-01-E (`src/lib/store.ts:349`) queda documentado aquí en lugar de en el código.

## Pendientes

Ninguno. Si en el futuro el sistema escala a múltiples instancias concurrentes del servidor Astro (hoy no ocurre), este ADR deberá revisarse para evaluar si la rehidratación es suficiente o si se requiere un store distribuido (Redis, sticky sessions, etc.).
