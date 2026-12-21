import type { APIRoute } from "astro";
import { leerVarEntorno } from "../../../lib/env.js";
import { contarMiembrosActivos, exigirReauthReciente, jsonError } from "../../../lib/control.js";
import { aplicarEfectoInvitacion, controlDb } from "../../../lib/control-db.js";
import { control } from "../../../lib/store.js";
import { exigirDuenoDeRequest } from "../../../lib/tenant-context.js";
import { conTenant } from "../../../lib/tenant-mode.js";
import { normalizarEmail } from "../../../modules/auth/oidc.js";
import { leerSuscripcionActiva } from "../../../lib/repos/planes.js";
import { listarTurnosPendientes } from "../../../lib/repos/caja.js";
import { invitations } from "../../../db/schema.js";
import { and, eq } from "drizzle-orm";
import {
  invitarEmpleado,
  parseEmailInvitacion,
  proyectarUsuarios,
  type FotoInvitar,
  type IntencionInvitar,
  type MiembroFoto,
  type PedidoInvitar,
  type ResultadoInvitar,
} from "../../../modules/tenants/invitar-empleado.js";
import type { RegistroInvitacion } from "../../../modules/tenants/invitaciones.js";

export const prerender = false;

async function leerDatosSubInvitacion(tenantId: string): Promise<{ cupoCustom: number | null; enPrueba: boolean }> {
  try {
    const sub = await leerSuscripcionActiva(tenantId);
    return {
      cupoCustom: sub?.cupoEmpleadosCustom ?? null,
      enPrueba: sub?.estadoCobro === "prueba",
    };
  } catch {
    return { cupoCustom: null, enPrueba: false };
  }
}

async function leerFoto(tenantId: string): Promise<FotoInvitar> {
  const tenant = control.tenants.get(tenantId);
  const { cupoCustom: cupoEmpleadosCustom, enPrueba } = await leerDatosSubInvitacion(tenantId);
  const miembros: MiembroFoto[] = [];
  for (const m of control.memberships.values()) {
    if (m.tenantId !== tenantId || m.estado !== "activo") continue;
    const u = control.users.get(m.googleSub);
    const email = u?.email;
    if (!email) continue;
    miembros.push({
      googleSub: m.googleSub,
      email: normalizarEmail(email),
      nombre: u?.nombre ?? null,
      rol: m.rol,
    });
  }
  const pendientes: RegistroInvitacion[] = [];
  for (const inv of control.invitations.values()) {
    if (inv.tenantId !== tenantId) continue;
    pendientes.push({
      tokenHash: inv.tokenHash,
      tenantId: inv.tenantId,
      email: inv.email ?? null,
      rol: inv.rol,
      permisos: [...inv.permisos],
      estado: inv.estado,
      expiraAt: inv.expiraAt,
      ...(inv.creadaPor !== undefined ? { creadaPor: inv.creadaPor } : {}),
      ...(inv.aceptadaPor !== undefined ? { aceptadaPor: inv.aceptadaPor } : {}),
    });
  }
  return {
    plan: tenant?.plan || "basico",
    cupoEmpleadosCustom,
    enPrueba,
    miembrosActivos: contarMiembrosActivos(tenantId),
    miembros,
    pendientes,
  };
}

function responder(resultado: Exclude<ResultadoInvitar, { tipo: "lista" }>): Response {
  switch (resultado.tipo) {
    case "ya_pendiente":
      return Response.json({ resultado: "ya_pendiente", expira_at: resultado.expiraAt }, { status: 200 });
    case "ya_miembro":
      return Response.json({ resultado: "ya_miembro" }, { status: 409 });
    case "cupo_lleno":
      return Response.json(
        { resultado: "cupo_lleno", limite: resultado.limite, ocupados: resultado.ocupados },
        { status: 409 },
      );
    case "nada_que_reenviar":
      return Response.json({ resultado: "nada_que_reenviar" }, { status: 409 });
  }
}

async function avisarLink(para: string | null, link: string): Promise<"enviado" | "omitido"> {
  if (!para) return "omitido";
  const key = leerVarEntorno("RESEND_API_KEY");
  if (!key) return "omitido";
  const from = leerVarEntorno("EMAIL_FROM") || "Inventario <seguridad@local>";
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 5000);
  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        from,
        to: [para],
        subject: "Te invitaron a un comercio",
        text: `Entrá con este enlace para sumarte:\n${link}\n`,
      }),
      signal: ctrl.signal,
    });
    return res.ok ? "enviado" : "omitido";
  } catch (error) {
    console.error("P1-88 aviso de invitación omitido", error instanceof Error ? error.message : "error");
    return "omitido";
  } finally {
    clearTimeout(timer);
  }
}

async function responderGuardado(resultado: Extract<ResultadoInvitar, { tipo: "lista" }>): Promise<Response> {
  const aviso = await avisarLink(resultado.efecto.insertar.email, resultado.efecto.link);
  const nombre = resultado.efecto.entrega === "reenvio" ? "reenviada" : "creada";
  return Response.json(
    {
      resultado: nombre,
      link: resultado.efecto.link,
      expira_at: resultado.expiraAt,
      aviso,
    },
    { status: nombre === "creada" ? 201 : 200 },
  );
}

function parseIntencion(raw: unknown): IntencionInvitar | null {
  if (raw === undefined || raw === "crear") return "crear";
  if (raw === "reenviar") return "reenviar";
  return null;
}

async function guardar(pedido: PedidoInvitar): Promise<Response> {
  const primero = invitarEmpleado(pedido, await leerFoto(pedido.tenantId));
  if (primero.tipo !== "lista") return responder(primero);
  if ((await aplicarEfectoInvitacion(primero.efecto)) === "ok") return responderGuardado(primero);

  const segundo = invitarEmpleado(pedido, await leerFoto(pedido.tenantId));
  if (segundo.tipo !== "lista") return responder(segundo);
  if ((await aplicarEfectoInvitacion(segundo.efecto)) === "ok") return responderGuardado(segundo);

  // P1-88: un tercer lista no se guardó. No devolver un link cuyo hash no está.
  const tercero = invitarEmpleado(pedido, await leerFoto(pedido.tenantId));
  if (tercero.tipo === "lista") return Response.json({ resultado: "ya_pendiente" }, { status: 200 });
  return responder(tercero);
}

export const GET: APIRoute = async ({ request }) => {
  const dueno = exigirDuenoDeRequest(request);
  if (!dueno.ok) return dueno.respuesta;
  const foto = await leerFoto(dueno.tenantId);
  const vista = proyectarUsuarios(foto, new Date());
  let turnosActivos: Array<{
    turno_id: string;
    turno: string;
    fecha_jornada: string;
    entregado_por: string;
    abierto_por_sub: string | null;
    nombre_empleado: string | null;
    pendiente_cierre_dueno: boolean;
  }> = [];
  try {
    const pendientes = await conTenant(dueno.tenantId, () => listarTurnosPendientes());
    turnosActivos = pendientes.map((t) => {
      const u = t.abiertoPorSub ? control.users.get(t.abiertoPorSub) : undefined;
      return {
        turno_id: t.id,
        turno: t.turno,
        fecha_jornada: t.fechaJornada,
        entregado_por: t.entregadoPor,
        abierto_por_sub: t.abiertoPorSub ?? null,
        nombre_empleado: u?.nombre ?? u?.email ?? t.entregadoPor,
        pendiente_cierre_dueno: t.pendienteCierreDueno === true,
      };
    });
  } catch {
    turnosActivos = [];
  }
  return Response.json({
    ...vista,
    plan: foto.plan,
    turnos_activos: turnosActivos,
  });
};

export const POST: APIRoute = async ({ request }) => {
  const dueno = exigirDuenoDeRequest(request);
  if (!dueno.ok) return dueno.respuesta;
  const reauth = exigirReauthReciente(dueno.ctx);
  if (reauth) return reauth;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonError("El cuerpo no es JSON válido.", 422);
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return jsonError("El cuerpo no es JSON válido.", 422);
  }
  const crudo = body as { email?: unknown; intencion?: unknown };
  const intencion = parseIntencion(crudo.intencion);
  if (!intencion) return jsonError("La intención no es válida.", 422);

  // P10-109 [rol]: email es opcional en crear para links únicos sin email previo.
  let email: ReturnType<typeof parseEmailInvitacion> = null;
  if (typeof crudo.email === "string" && crudo.email.trim() !== "") {
    email = parseEmailInvitacion(crudo.email);
    if (!email) return jsonError("El email no es válido.", 422);
  } else if (intencion === "reenviar") {
    return jsonError("El email no es válido.", 422);
  }

  return guardar({
    tenantId: dueno.tenantId,
    email,
    creadaPor: dueno.ctx.googleSub,
    intencion,
    origen: new URL(request.url).origin,
    ahora: new Date(),
  });
};

export const DELETE: APIRoute = async ({ request }) => {
  const dueno = exigirDuenoDeRequest(request);
  if (!dueno.ok) return dueno.respuesta;
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonError("El cuerpo no es JSON válido.", 422);
  }
  const tokenHash =
    body && typeof body === "object" && typeof (body as { token_hash?: unknown }).token_hash === "string"
      ? (body as { token_hash: string }).token_hash.trim()
      : "";
  if (!tokenHash) return jsonError("Falta la invitación a cancelar.", 422);
  const inv = control.invitations.get(tokenHash);
  if (!inv || inv.tenantId !== dueno.tenantId) {
    return jsonError("Invitación no encontrada.", 404);
  }
  inv.estado = "cancelada";
  const db = controlDb();
  if (db) {
    try {
      await db
        .update(invitations)
        .set({ estado: "cancelada" })
        .where(and(eq(invitations.tokenHash, tokenHash), eq(invitations.tenantId, dueno.tenantId)));
    } catch {
      // Fallback al estado en memoria.
    }
  }
  return Response.json({ ok: true });
};
