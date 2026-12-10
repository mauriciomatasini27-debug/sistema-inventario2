import { control, type ControlSession } from "./store.js";
import { tenantActual } from "./tenant-mode.js";
import {
  validarSesion,
  extraerSesionDeCookie,
  sha256Hex,
} from "../modules/auth/sesiones.js";
import { necesitaReauth } from "../modules/auth/reautenticacion.js";
import { leerAllowlist } from "../modules/admin/guard.js";

// Adaptador control en memoria (ver store.ts): resuelve sesión + membership por
// request. En producción lee Drizzle; la forma de la decisión es la misma.
export interface ContextoAuth {
  sesion: ControlSession;
  googleSub: string;
  tenantId: string | null;
}

export function resolverSesionPorPlano(idPlano: string, ahora = new Date()): ContextoAuth | null {
  const s = control.sessions.get(sha256Hex(idPlano));
  if (!s) return null;
  const v = validarSesion({
    idPlano,
    ahora,
    registro: {
      idHash: s.idHash,
      googleSub: s.googleSub,
      tenantId: s.tenantId,
      expiraAt: s.expiraAt,
      expiraAbsoluta: s.expiraAbsoluta,
      creadoAt: s.lastSeenAt ?? s.expiraAt,
      lastSeenAt: s.lastSeenAt,
      revocadaAt: s.revocadaAt,
    },
  });
  // Sesión con hash alterado, revocada o vencida rechaza el siguiente request.
  if (!v.valida) return null;
  if (v.necesitaReescritura && v.expiraAtNueva) {
    s.expiraAt = v.expiraAtNueva;
    s.lastSeenAt = ahora.toISOString();
  }
  return { sesion: s, googleSub: s.googleSub, tenantId: s.tenantId };
}

export function resolverSesion(request: Request, ahora = new Date()): ContextoAuth | null {
  const idPlano = extraerSesionDeCookie(request.headers.get("cookie"));
  if (!idPlano) return null;
  return resolverSesionPorPlano(idPlano, ahora);
}

/** Alias deprecado: la lista única vive en leerAllowlist (P9-12). */
export function esSuperadmin(googleSub: string, env: NodeJS.ProcessEnv = process.env): boolean {
  return leerAllowlist(env).includes(googleSub);
}

export function membershipActiva(tenantId: string, googleSub: string) {
  for (const m of control.memberships.values()) {
    if (m.tenantId === tenantId && m.googleSub === googleSub && m.estado === "activo") return m;
  }
  return null;
}

export function esDueno(tenantId: string, googleSub: string): boolean {
  const m = membershipActiva(tenantId, googleSub);
  return m?.rol === "dueno";
}

// P9-13: rol efectivo para autorizar desde sesión + membership activa, nunca
// del body (el body `rol` se ignora). Sin sesión o sin tenant determinable
// vale el default legado slice-0 (dueño); con sesión y tenant pero sin
// membership activa se niega (fail-closed, como el resto de rutas).
export type RolEfectivo =
  | { estado: "sesion"; rol: "dueno" | "empleado"; permisos: string[] }
  | { estado: "legado" }
  | { estado: "sin_permiso" };

export function rolParaFiado(
  efectivo: RolEfectivo,
): { ok: true; rol: "dueno" | "empleado" } | { ok: false; error: string } {
  if (efectivo.estado === "sin_permiso") return { ok: false, error: "No tenés permiso en este comercio." };
  if (efectivo.estado === "legado") return { ok: true, rol: "dueno" };
  return { ok: true, rol: efectivo.rol };
}

export function resolverRolEfectivo(request: Request): RolEfectivo {
  const ses = resolverSesion(request);
  if (!ses) return { estado: "legado" };
  const tenantId = tenantActual() ?? ses.tenantId;
  if (!tenantId) return { estado: "legado" };
  const m = membershipActiva(tenantId, ses.googleSub);
  if (!m) return { estado: "sin_permiso" };
  return { estado: "sesion", rol: m.rol, permisos: [...m.permisos] };
}

export function contarMiembrosActivos(tenantId: string): number {
  let n = 0;
  for (const m of control.memberships.values()) {
    if (m.tenantId === tenantId && m.estado === "activo") n += 1;
  }
  return n;
}

export function contarEmpleadosActivos(tenantId: string): number {
  let n = 0;
  for (const m of control.memberships.values()) {
    if (m.tenantId === tenantId && m.estado === "activo" && m.rol === "empleado") n += 1;
  }
  return n;
}

// TB-165 [tenant]: el WhatsApp registrado para VINCULAR es del comercio y del
// usuario; las rutas no necesitan conocer la colección del store.
export function numeroWhatsappVinculado(tenantId: string, googleSub: string): string | null {
  for (const c of control.vincularCodes.values()) {
    if (c.tenantId === tenantId && c.googleSub === googleSub) return c.numeroRegistrado;
  }
  return null;
}

export function jsonError(mensaje: string, status: number): Response {
  return Response.json({ error: mensaje }, { status });
}

// AU10: exige reauth reciente para acciones sensibles del Dueño. Si falta,
// responde 401 con la URL de inicio para que la web retome la acción.
// El login deja reauthAt fresco, así el flujo normal no la pide de más.
export function exigirReauthReciente(ctx: ContextoAuth, ahora = new Date()): Response | null {
  if (necesitaReauth({ reauthAt: ctx.sesion.reauthAt, ahora })) {
    return Response.json(
      {
        error: "Por seguridad, confirmá que sos vos.",
        codigo: "reauth_requerida",
        reauth_url: "/api/auth/reauth",
      },
      { status: 401 },
    );
  }
  return null;
}
