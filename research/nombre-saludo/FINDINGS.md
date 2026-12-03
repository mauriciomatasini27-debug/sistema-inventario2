# Investigación #573: De dónde sale el nombre de pila para el saludo en `/panel`

Parte de [#569](https://github.com/mauriciomatasini27-debug/sistema-inventario2/issues/569).  
Ticket: [#573 — De dónde sale el nombre de pila para el saludo](https://github.com/mauriciomatasini27-debug/sistema-inventario2/issues/573).

## Resumen ejecutivo

1. **Sí se pide `profile` y sí se guarda el nombre completo de Google (`payload.name`), pero no `given_name`.** En el login OIDC se solicita `openid email profile` (`src/modules/auth/oidc.ts:13`), `verificarIdToken` extrae `payload.name` → `IdentidadGoogle.nombre` (`src/modules/auth/oidc.ts:114`) y el callback lo guarda en `control.users` y en Postgres (`users.nombre`, `src/pages/api/auth/callback.ts:143-151`).
2. **Ni la sesión, ni la membership, ni las invitaciones guardan el nombre.** El único lugar donde vive es `users` (en memoria `control.users` y en DB `users.nombre`).
3. **Hueco crítico en producción (cold start / Vercel):** `src/middleware.ts:36-47` rehidrata `control.sessions`, `control.tenants` y `control.memberships` desde Postgres, pero **no rehidrata `control.users`** (de hecho `src/lib/control-db.ts` no tiene ninguna función para leer `users`). Tras un reinicio o salto de instancia serverless, `control.users.get(sesion.googleSub)` devuelve `undefined` aunque el dato esté en Postgres.
4. **Dueño y Empleado siguen exactamente el mismo camino (Google OIDC) y no existe login por PIN ni por dispositivo.** El PIN es solo un bloqueo local sobre una sesión Google ya activa (`src/modules/auth/pin.ts:2-4`).

---

## 1. Qué entrega Google OIDC hoy

- **Scopes pedidos:** `LOGIN_SCOPES = "openid email profile"` (`src/modules/auth/oidc.ts:13`), enviado en `buildAuthorizationUrl` (`src/modules/auth/oidc.ts:59`).
- **Claims leídos del ID token:** `verificarIdToken` (`src/modules/auth/oidc.ts:91-118`) lee únicamente `sub`, `email`, `email_verified`, `name` (→ `IdentidadGoogle.nombre`, línea 114), `picture` (→ `fotoUrl`, línea 115), `iat` y `nonce`. **No lee `payload.given_name`** ni `payload.family_name`. El ID token se valida y se descarta (`src/modules/auth/oidc.ts:6,143`).
- **Qué garantiza Google (fuente primaria):** Según la documentación oficial de Google OpenID Connect ([An ID token's payload](https://developers.google.com/identity/openid-connect/openid-connect#an-id-tokens-payload)):
  - Con el scope `profile`, el payload del ID token puede incluir `name` (nombre completo para mostrar) y `given_name` (*"The user's given name(s) or first name(s). Might be provided when a `name` claim is present."*).
  - Ninguno de los dos claims es obligatorio: si la cuenta de Google no tiene nombre cargado o lo omite, Google no los incluye en el ID token. Por eso siempre hace falta un respaldo.

---

## 2. Dónde se persiste (y dónde no) `IdentidadGoogle.nombre`

| Estructura / tabla | ¿Guarda `nombre`? | Evidencia |
|---|---|---|
| `control.users` (memoria) | **Sí** (`nombre?: string`) | `src/lib/store.ts:465-472`, escrito en `src/pages/api/auth/callback.ts:138-147` (`identidad.nombre ?? previo?.nombre`) |
| Tabla Postgres `users` (Drizzle) | **Sí** (`nombre text`, nullable) | `src/db/schema.ts:192-201`, `drizzle/0000_sweet_krista_starr.sql:797-806`, upsert vía `persistirUsuario` en `src/lib/control-db.ts:43-73` |
| `control.sessions` / tabla `sessions` | **No** | `src/modules/auth/sesiones.ts:13-22`, `src/lib/store.ts:518-530`, `src/db/schema.ts:259-271` |
| `control.memberships` / tabla `memberships` | **No** | `src/lib/store.ts:493-504`, `src/db/schema.ts:233-243` |
| `control.invitations` / tabla `invitations` | **No** (solo `email`) | `src/modules/tenants/invitaciones.ts:18-28`, `src/lib/store.ts:506-516`, `src/db/schema.ts:245-257`, `src/pages/api/invitations/index.ts:153-166`, `src/pages/panel/usuarios.astro:18-23` |

**Nota adicional sobre reauth:** `/api/auth/reauth/callback` (`src/pages/api/auth/reauth/callback.ts:68-129`) vuelve a verificar un ID token de Google, pero no actualiza `control.users` ni llama a `persistirUsuario`.

---

## 3. Disponibilidad en el render server-side de `src/pages/panel.astro`

### Qué tiene hoy `panel.astro`
En `src/pages/panel.astro:16-47`, el render server-side llama a:
- `tenantDeRequest(Astro.request)` (`src/lib/tenant-context.ts:168-180`) → `{ ok: true, tenantId }` o error 403.
- `resolverSesion(Astro.request)` (`src/lib/control.ts:45-49`) → `ContextoAuth = { sesion, googleSub, tenantId } | null`. **No incluye `nombre`.**
- `resolverRolEfectivo(Astro.request)` (`src/lib/control.ts:85-93`) → `{ estado: "sesion", rol, permisos } | { estado: "legado" } | { estado: "sin_permiso" }`. **No incluye `nombre`.**
- Con eso hoy solo busca `nombreComercio` en `control.tenants.get(tenantRes.tenantId)?.nombreComercio` (`src/pages/panel.astro:38-40`) y renderiza `<h1 class="hello">Hola{nombreComercio ? ` · ${nombreComercio}` : ""}</h1>` (`src/pages/panel.astro:47`).

### Qué ya hace `PanelShell.astro` y `/api/auth/sesion-actual`
- `src/components/panel/PanelShell.astro:32-38` ya lee `control.users.get(sesionCtx.googleSub)` en SSR para armar `PanelTopbar` (usando `u?.nombre?.trim()`, con fallback a `enmascararEmail(u.email)` y luego `"Miembro"` en `src/lib/panel-topbar.ts:40`).
- `src/pages/api/auth/sesion-actual.ts:13-29` hace exactamente lo mismo (`control.users.get(ctx.googleSub)`).

### El hueco real en producción: `control.users` no se rehidrata
- En cada request, `src/middleware.ts:36-47` llama a:
  1. `rehidratarSesion(request)` (`src/lib/rehidratar-sesion.ts:7-25`) → solo carga `control.sessions` desde `leerSesionDb`.
  2. `rehidratarMembresias(sesion.googleSub)` (`src/lib/rehidratar-membresia.ts:98-170`) → hace `SELECT` sobre `memberships INNER JOIN tenants` y repuebla `control.tenants` y `control.memberships`. **No toca `users`.**
- En todo `src/`, `src/lib/control-db.ts` no tiene ninguna lectura sobre la tabla `users` (la única consulta SQL a `users` en el repo está en `src/jobs/retencion-clientes.ts:477` y solo pide `email`).
- **Impacto:** si la instancia serverless de Vercel se reinicia o atiende una instancia distinta de la que procesó `/api/auth/callback`, `control.users.get(sesion.googleSub)` devuelve `undefined` aunque la sesión sea válida y `users.nombre` exista en Postgres. Hoy eso ya hace que `PanelShell.astro` caiga a `"Miembro"` tras un cold start.
- **Modo single / legado sin sesión:** cuando `resolverSesion` devuelve `null` (ej. modo single sin cookie), no hay `googleSub` ni fila en `control.users`.

---

## 4. Empleado y accesos por PIN / dispositivo

- **Empleado:** entra con su propia cuenta de Google por el mismo `/api/auth/callback` (`src/pages/api/auth/callback.ts:138-151,168-207`) o aceptando una invitación ya logueado con Google (`src/pages/api/invitations/accept.ts:15-19`). Por lo tanto, su nombre viene de la **misma tabla `users`** (`users.nombre` / futuro `given_name`) que el del Dueño. Las invitaciones no capturan nombre (`src/pages/api/invitations/index.ts:153-166`).
- **PIN de mostrador (`src/modules/auth/pin.ts`):** **no existe login por PIN.** El archivo declara explícitamente: *"Bloqueo local por dispositivo nombrado (AU9.3): no crea sesión, no sustituye OIDC ni reauth para acciones sensibles (AU10.1)"* (`src/modules/auth/pin.ts:2-4`). Tanto definir el PIN (`src/pages/api/devices/pin.ts:17-18`), como bloquear (`src/pages/api/devices/bloquear.ts:15-16`) y desbloquear (`src/pages/api/devices/desbloquear.ts:17-18`) exigen una sesión Google vigente (`resolverSesion`).
- **Dispositivos (`src/modules/auth/dispositivos.ts`):** tampoco autentican usuarios; solo etiquetan dispositivos del local ("PC del mostrador") y permiten cierre remoto de sesiones.
- **Cambio de usuario en mostrador compartido:** `POST /api/auth/cambiar-usuario` (`src/pages/api/auth/cambiar-usuario.ts:11-33`) revoca la sesión actual y redirige a `/api/auth/login?prompt=select_account` para que la otra persona ingrese con su propia cuenta de Google (`TEXTO_AYUDA_CUENTAS`, `src/modules/auth/auditoria.ts:81-82`).

---

## 5. Aislamiento multi-tenant (sin cruzar datos entre comercios)

- `users` es una tabla global del plano de control indexada por `google_sub` (`src/db/schema.ts:192-193`), vinculada a la identidad personal y no a un comercio.
- Para el saludo en `/panel`, el nombre de pila debe resolverse **exclusivamente** por `sesion.googleSub` (la persona dueña de la cookie `__Host-sesion`).
  - Nunca leer `tenant.ownerGoogleSub` (a un Empleado le mostraría el nombre del Dueño).
  - Si una misma persona pertenece a dos comercios, su nombre personal es el mismo en ambos y no revela nada de otro tenant.
- El respaldo (`nombreComercio`) debe leerse **únicamente** del `tenantId` validado por `tenantDeRequest(Astro.request)` (`src/lib/tenant-context.ts:168-180`), que ya exige `membershipActiva(pedido, ctx.googleSub)` antes de devolver el `tenantId`.

---

## 6. Opciones para obtener el nombre de pila y su costo

> **Prerrequisito común a las opciones A y B:** agregar rehidratación de `control.users` desde Postgres (por ej. `leerUsuarioDb(googleSub)` en `src/lib/control-db.ts` invocada desde `src/middleware.ts` cuando `sesion && !control.users.has(sesion.googleSub)`, o un `LEFT JOIN users` en `rehidratarMembresias`). Sin esto, el nombre desaparece tras un cold start en Vercel.

| Opción | Qué implica | Costo | Pros / Contras |
|---|---|---|---|
| **A. Primer token de `users.nombre` + rehidratación de `users`** | Rehidratar `users` desde DB y derivar el nombre de pila en un helper puro (`nombre.trim().split(/\s+/)[0]`). | **Bajo** (sin migración SQL, sin tocar OIDC). | **Pro:** funciona ya mismo para todos los usuarios existentes sin pedir re-login; arregla de paso el cold start de `PanelShell` y `sesion-actual`. **Contra:** trunca nombres compuestos ("María José" → "María") y si una cuenta Google usa el nombre del local ("Kiosco Don Pepe"), saluda con "Kiosco". |
| **B. Persistir `payload.given_name` en `users.given_name` + fallback a Opción A + rehidratación** | Leer `payload.given_name` en `src/modules/auth/oidc.ts:114`, agregar columna nullable `given_name text` a `users` (migración Drizzle), persistir en `callback.ts` / `control-db.ts` y rehidratar `users`. Para sesiones ya existentes sin `given_name`, caer al primer token de `users.nombre`. | **Bajo-medio** (1 migración aditiva nullable + ~5 archivos chicos). | **Pro:** respeta nombres compuestos tal como la persona los cargó en Google ("María José"); mantiene compatibilidad total con usuarios previos vía fallback a `users.nombre`. **Contra:** los usuarios ya logueados no pueblan `given_name` hasta su próximo login (sesiones duran hasta 30 días de inactividad / 90 absolutos, `src/modules/auth/sesiones.ts:6-7`). |
| **C. Copiar `nombre` en `sessions` o en cookie** | Agregar columna `nombre` a `sessions` o meterlo en cookie firmada. | **Medio (desaconsejado)**. | **Contra:** duplica PII en `sessions` (hoy libre de PII), queda desactualizado si cambia el nombre en Google, y deja sin resolver el hueco real de `control.users` en cold start que ya afecta a `PanelShell.astro` y `sesion-actual.ts`. |

### Respaldo cuando falta el nombre (alineado con #569)

Siguiendo la restricción fija del mapa #569 (*"nombre de pila de Google; respaldo: nombre del comercio"*), la cadena de resolución para `/panel` queda:

1. **Nombre de pila del usuario autenticado** (`sesion.googleSub` en `control.users` rehidratado): `given_name` (si se elige Opción B) o primer token de `users.nombre` (Opción A). **No** usar email ni email enmascarado en el saludo principal (a diferencia de `PanelTopbar`).
2. **Respaldo 1 — Nombre del comercio:** `control.tenants.get(tenantRes.tenantId)?.nombreComercio?.trim()` (solo si `tenantRes.ok`), cubriendo cuentas Google sin `name`/`given_name`, modo single/legado sin sesión o fallo transitorio de lectura a control DB.
3. **Respaldo 2 — Saludo neutro:** `"Hola"` si tampoco hay `nombreComercio`.
