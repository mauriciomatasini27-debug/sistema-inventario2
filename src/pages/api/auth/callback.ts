import type { APIRoute } from "astro";
import {
  intercambiarCodigo,
  leerConfigLogin,
  normalizarEmail,
  verificarIdToken,
} from "../../../modules/auth/oidc.js";
import { crearSesion } from "../../../modules/auth/sesiones.js";
import { esAdminAllowlist, leerAllowlist } from "../../../modules/admin/guard.js";
import { MENSAJE_LOGIN_SUSPENDIDO, MENSAJE_LOGIN_SUSPENDIDO_NEUTRO } from "../../../modules/auth/mensaje-ingreso.js";
import { destinoLogin, esNextPermitido } from "../../../modules/auth/destino-login.js";
import { decidirAceptacion, hashToken, type MotivoRechazoAceptacion } from "../../../modules/tenants/invitaciones.js";
import { aplicarAceptacionInvitacion } from "../../../modules/tenants/aplicar-invitacion.js";
import { esOwnerPendiente } from "../../../modules/tenants/alta-admin.js";
import { control } from "../../../lib/store.js";
import { leerVarEntorno } from "../../../lib/env.js";
import { leerInvitacionPorHash, persistirSesion, persistirUsuario } from "../../../lib/control-db.js";
import { rehidratarMembresias } from "../../../lib/rehidratar-membresia.js";
import { notificarAlertaSeguridad } from "../../../lib/alertas-seguridad.js";
import { leerEnPruebaAdmin } from "../../../lib/admin-db.js";

export const prerender = false;

const COOKIES_OAUTH = [
  "__Host-oauth-state",
  "__Host-oauth-pkce",
  "__Host-oauth-nonce",
  "__Host-oauth-destino",
  "__Host-oauth-invite",
  "__Host-oauth-next",
] as const;

function leerCookie(header: string | null, nombre: string): string | null {
  if (!header) return null;
  for (const parte of header.split(";")) {
    const i = parte.indexOf("=");
    if (i < 0) continue;
    if (parte.slice(0, i).trim() !== nombre) continue;
    const crudo = parte.slice(i + 1).trim();
    if (!crudo) return null;
    try {
      return decodeURIComponent(crudo);
    } catch {
      return crudo;
    }
  }
  return null;
}

function borrarCookiesOauth(headers: Headers): void {
  for (const n of COOKIES_OAUTH) {
    headers.append("Set-Cookie", `${n}=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0`);
  }
}

const RECHAZO_INVITACION_LOGIN: Record<MotivoRechazoAceptacion, { status: number; mensaje: string }> = {
  usada: { status: 410, mensaje: "Este enlace de activación venció o ya fue usado." },
  cancelada: { status: 410, mensaje: "Este enlace de activación venció o ya fue usado." },
  vencida: { status: 410, mensaje: "Este enlace de activación venció o ya fue usado." },
  email_distinto: {
    status: 403,
    mensaje: "Este enlace de activación corresponde a otro email. Iniciá sesión con esa cuenta de Google.",
  },
  no_verificado: {
    status: 403,
    mensaje: "Necesitás un email verificado para usar este enlace de activación.",
  },
  miembro_duplicado: { status: 409, mensaje: "Ya sos miembro de este comercio." },
  cupo_plan: { status: 403, mensaje: "Este comercio llegó al límite de usuarios de su plan." },
};

function jsonOauth(error: string, status: number): Response {
  const r = Response.json({ error }, { status });
  borrarCookiesOauth(r.headers);
  return r;
}

function falloIngreso(
  request: Request,
  redirect: (path: string, status?: 302) => Response,
  error: string,
  status = 403,
): Response {
  // P1-24: el navegador (Accept: text/html) vuelve a la landing en vez de JSON crudo.
  const acepta = request.headers.get("accept") ?? "";
  if (acepta.includes("text/html")) {
    const r = redirect(`/?ingreso=error&mensaje=${encodeURIComponent(error)}`, 302);
    borrarCookiesOauth(r.headers);
    return r;
  }
  return jsonOauth(error, status);
}

// GET /api/auth/callback — valida el código, upsertea el usuario, resuelve
// invitación pendiente o deja la sesión lista para el alta, y setea la cookie.
export const GET: APIRoute = async ({ request, cookies, redirect }) => {
  const url = new URL(request.url);
  if (url.searchParams.get("error") === "access_denied") {
    return redirect("/?ingreso=cancelado&mensaje=Cancelaste%20el%20ingreso%20con%20Google", 302);
  }
  const code = url.searchParams.get("code") ?? "";
  const state = url.searchParams.get("state") ?? "";
  const header = request.headers.get("cookie");
  const stateCookie = leerCookie(header, "__Host-oauth-state");
  const verifier = leerCookie(header, "__Host-oauth-pkce");
  const nonceCookie = leerCookie(header, "__Host-oauth-nonce");
  const inviteCookie = leerCookie(header, "__Host-oauth-invite") ?? undefined;
  const nextCookie = esNextPermitido(leerCookie(header, "__Host-oauth-next")) ?? undefined;
  const enMapa = state ? control.pendingAuth.get(state) : undefined;
  // P1-23: cookies son la fuente durable (Vercel multi-instancia). El Map
  // sigue como caché monoproceso; si no está, armamos el pendiente desde cookies.
  const pendiente = enMapa
    ? enMapa
    : nonceCookie && verifier
      ? {
          nonce: nonceCookie,
          verifier,
          expiraEnMs: Date.now() + 10 * 60_000,
          ...(inviteCookie ? { invitationToken: inviteCookie } : {}),
          ...(nextCookie ? { next: nextCookie } : {}),
        }
      : undefined;
  if (!code || !state || !pendiente || stateCookie !== state || !verifier || !pendiente.nonce) {
    if (state) control.pendingAuth.delete(state);
    return falloIngreso(request, redirect, "Sesión de ingreso inválida o vencida. Volvé a intentarlo.");
  }
  if (enMapa && pendiente.expiraEnMs < Date.now()) {
    control.pendingAuth.delete(state);
    return falloIngreso(request, redirect, "Sesión de ingreso vencida. Volvé a intentarlo.");
  }
  control.pendingAuth.delete(state);

  let config;
  try {
    config = leerConfigLogin();
  } catch {
    return falloIngreso(request, redirect, "Falta configurar GOOGLE_LOGIN_CLIENT_ID/SECRET/REDIRECT", 500);
  }

  let identidad;
  try {
    const { idToken } = await intercambiarCodigo({ code, codeVerifier: verifier, config });
    identidad = await verificarIdToken({
      idToken,
      expectedAud: config.clientId,
      nonceEsperado: pendiente.nonce,
    });
  } catch (error) {
    console.error("[DEBUG-login] error real en /api/auth/callback (canje/verify):", error);
    return falloIngreso(request, redirect, "No se pudo validar tu cuenta de Google. Volvé a intentarlo.");
  }

  const email = normalizarEmail(identidad.email);
  const ahora = new Date();
  const previo = control.users.get(identidad.sub);
  const usuario = {
    googleSub: identidad.sub,
    email,
    emailVerificado: true,
    nombre: identidad.nombre ?? previo?.nombre,
    fotoUrl: identidad.fotoUrl ?? previo?.fotoUrl,
    ultimoLoginAt: ahora.toISOString(),
  };
  control.users.set(identidad.sub, usuario);
  // Copia durable antes de seguir: tenants.owner_google_sub referencia
  // users(google_sub), así que sin esta fila el alta de comercio falla la FK
  // y queda solo en memoria. Se espera para que el alta no corra en carrera.
  await persistirUsuario(usuario);
  if (previo && previo.email !== email) {
    control.events.push({
      tenantId: null,
      tipo: "email_cambiado",
      actor: identidad.sub,
      detalle: { anterior: previo.email },
    });
  }

  // El reinicio vacía la memoria. Sin esta carga la sesión nace sin comercio
  // y el panel responde 403 aunque la membership siga en la base.
  await rehidratarMembresias(identidad.sub);

  // Resolución: invitación por token del login, o pendiente para este email, o
  // membership existente; si no hay nada, sesión sin tenant para el alta.
  let tenantId: string | null = null;
  const tokenInvitacion = pendiente.invitationToken;
  // El token viaja plano en el link; se hashea para comparar (AU6.2).
  const hashBuscado = tokenInvitacion ? hashToken(tokenInvitacion) : null;
  // P1-88: tras reinicio el mapa está vacío; el link de login relee la fila de control.
  if (hashBuscado) await leerInvitacionPorHash(hashBuscado);
  const candidatas = [...control.invitations.values()].filter((c) => {
    if (hashBuscado) return c.tokenHash === hashBuscado;
    return c.estado === "pendiente" && c.email != null && normalizarEmail(c.email) === email;
  });
  let rechazoToken: { mensaje: string; status: number } | null = null;
  for (const inv of candidatas) {
    const tenant = control.tenants.get(inv.tenantId);
    if (!tenant) {
      rechazoToken = { mensaje: "Este enlace de activación no es válido.", status: 403 };
      continue;
    }
    const miembros = [...control.memberships.values()].filter(
      (m) => m.tenantId === inv.tenantId && m.estado === "activo",
    ).length;
    const yaEs = [...control.memberships.values()].some(
      (m) => m.tenantId === inv.tenantId && m.googleSub === identidad.sub && m.estado === "activo",
    );
    let enPrueba = false;
    try {
      enPrueba = await leerEnPruebaAdmin(inv.tenantId);
    } catch {
      enPrueba = false;
    }
    const d = decidirAceptacion({
      invitacion: {
        tokenHash: inv.tokenHash,
        tenantId: inv.tenantId,
        email: inv.email,
        rol: inv.rol,
        permisos: inv.permisos,
        estado: inv.estado,
        expiraAt: inv.expiraAt,
      },
      emailSesion: email,
      emailVerificado: true,
      ahora,
      miembrosActivos: miembros,
      plan: tenant.plan,
      enPrueba,
      yaEsMiembro: yaEs,
    });
    if (!d.acepta) {
      rechazoToken = RECHAZO_INVITACION_LOGIN[d.motivo ?? "usada"];
      continue;
    }
    if (inv.rol === "dueno" && !esOwnerPendiente(tenant.ownerGoogleSub)) {
      rechazoToken = { mensaje: "Este comercio ya fue reclamado.", status: 409 };
      continue;
    }
    const aceptada = await aplicarAceptacionInvitacion(inv, identidad.sub);
    if (!aceptada.ok) {
      rechazoToken = RECHAZO_INVITACION_LOGIN[aceptada.motivo];
      continue;
    }
    tenantId = aceptada.tenantId;
    break;
  }
  if (hashBuscado && !tenantId) {
    const rechazo = rechazoToken ?? { mensaje: "Este enlace de activación no es válido.", status: 403 };
    return falloIngreso(request, redirect, rechazo.mensaje, rechazo.status);
  }
  if (!tenantId) {
    for (const m of control.memberships.values()) {
      if (m.googleSub !== identidad.sub || m.estado !== "activo") continue;
      const t = control.tenants.get(m.tenantId);
      if (t && t.estado !== "baja") {
        tenantId = m.tenantId;
        break;
      }
    }
  }

  // CP-S5: el login de un comercio suspendido se corta con un mensaje claro.
  const tenantLogin = tenantId ? control.tenants.get(tenantId) : undefined;
  if (tenantLogin?.estado === "suspendido" && !esAdminAllowlist(identidad.sub, leerAllowlist())) {
    const msg = tenantLogin.suspensionTipo === "mora" ? MENSAJE_LOGIN_SUSPENDIDO : MENSAJE_LOGIN_SUSPENDIDO_NEUTRO;
    return falloIngreso(request, redirect, msg, 403);
  }
  const creada = crearSesion({ googleSub: identidad.sub, tenantId, ahora });
  const agente = request.headers.get("user-agent")?.slice(0, 80) ?? undefined;
  const agentesPrevios = new Set(
    [...control.sessions.values()].filter((s) => s.googleSub === identidad.sub && s.agente).map((s) => s.agente as string),
  );
  control.sessions.set(creada.registro.idHash, {
    idHash: creada.registro.idHash,
    googleSub: identidad.sub,
    tenantId,
    expiraAt: creada.registro.expiraAt,
    expiraAbsoluta: creada.registro.expiraAbsoluta,
    lastSeenAt: ahora.toISOString(),
    agente,
    // AU9.1: dispositivo visible en "Mis sesiones". AU10.2: el login con
    // Google cuenta como reauth fresca.
    reauthAt: ahora.toISOString(),
  });
  // P1-25: await — si redirigimos antes de que la fila exista, la otra
  // instancia de Vercel no rehidrata y el 1er login parece fallar (landing).
  // P1-55: con CONTROL_DATABASE_URL, false no es best-effort silencioso:
  // sin fila durable el hop a otra instancia deja al usuario "deslogueado".
  const sesionPersistida = await persistirSesion({
    idHash: creada.registro.idHash,
    googleSub: identidad.sub,
    tenantId,
    expiraAt: creada.registro.expiraAt,
    expiraAbsoluta: creada.registro.expiraAbsoluta,
    lastSeenAt: ahora.toISOString(),
    reauthAt: ahora.toISOString(),
  });
  if (!sesionPersistida && leerVarEntorno("CONTROL_DATABASE_URL")) {
    control.sessions.delete(creada.registro.idHash);
    return falloIngreso(
      request,
      redirect,
      "No pudimos guardar tu sesión. Volvé a intentarlo.",
      503,
    );
  }
  control.events.push({ tenantId, tipo: "login", actor: identidad.sub });
  if (agente && agentesPrevios.size > 0 && !agentesPrevios.has(agente)) {
    void notificarAlertaSeguridad({ evento: "login_nuevo", tenantId, googleSubDestino: identidad.sub, detalle: agente });
  }
  const maxAgeSesion = 30 * 24 * 3600;
  cookies.set("__Host-sesion", creada.idPlano, {
    httpOnly: true,
    secure: true,
    sameSite: "lax",
    path: "/",
    maxAge: maxAgeSesion,
  });
  const next = pendiente.next;
  // AU2-S3: next validado gana; sin next, la allowlist admin termina en
  // /admin; el defecto para el resto queda intacto. El corte de permisos lo
  // hace exigirAdmin en cada API, no este redirect.
  // P1-70: next=/panel sin comercio manda al alta (si no, panel vacío).
  // ADR-0115 [tenant]: el cuestionario no es puerta de entrada; con comercio se entra a /panel.
  const esAdmin = esAdminAllowlist(identidad.sub, leerAllowlist());
  // TB-165 [rol]: el rol sale de la membership activa, nunca del body.
  const rol = tenantId
    ? ([...control.memberships.values()].find(
        (m) => m.tenantId === tenantId && m.googleSub === identidad.sub && m.estado === "activo",
      )?.rol ?? null)
    : null;
  const { url: destino } = destinoLogin({
    next: next ?? null,
    esAdmin,
    tenantId,
    rol,
  });
  const r = redirect(destino, 302);
  borrarCookiesOauth(r.headers);
  // P1-25: Set-Cookie en el Response del redirect (no solo cookies.set):
  // en Vercel el jar de Astro a veces no viaja con el 302 mutado a mano.
  r.headers.append(
    "Set-Cookie",
    `__Host-sesion=${encodeURIComponent(creada.idPlano)}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=${maxAgeSesion}`,
  );
  return r;
}
