import type { APIRoute } from "astro";
import { and, eq } from "drizzle-orm";
import { memberships, sessions } from "../../../db/schema.js";
import { control } from "../../../lib/store.js";
import { controlDb } from "../../../lib/control-db.js";
import { jsonError, membershipActiva } from "../../../lib/control.js";
import { exigirDuenoDeRequest } from "../../../lib/tenant-context.js";
import { conTenant } from "../../../lib/tenant-mode.js";
import { decidirRevocacion } from "../../../modules/tenants/invitaciones.js";
import { marcarTurnosPendientesCierreDueno } from "../../../lib/repos/caja.js";

export const prerender = false;

export const POST: APIRoute = async ({ request }) => {
  const dueno = exigirDuenoDeRequest(request);
  if (!dueno.ok) return dueno.respuesta;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonError("El cuerpo no es JSON válido.", 422);
  }
  const googleSub =
    body && typeof body === "object" && typeof (body as { google_sub?: unknown }).google_sub === "string"
      ? (body as { google_sub: string }).google_sub.trim()
      : "";
  if (!googleSub) return jsonError("Indicá el empleado a quitar.", 422);

  const mem = membershipActiva(dueno.tenantId, googleSub);
  if (!mem) return jsonError("Ese empleado no está activo en el comercio.", 404);

  const ahora = new Date();
  const sesionesActivas = [...control.sessions.values()].filter(
    (s) => s.tenantId === dueno.tenantId && s.googleSub === googleSub && !s.revocadaAt,
  );
  const decision = decidirRevocacion({
    esDueno: mem.rol === "dueno",
    sesionesActivas: sesionesActivas.length,
    botLinksActivos: 0,
    invitacionesPendientes: 0,
    revocadoPor: dueno.ctx.googleSub,
    ahora,
  });
  if ("error" in decision) {
    return jsonError("No podés quitarte a vos mismo como Dueño del comercio.", 409);
  }

  mem.estado = "revocado";
  for (const s of sesionesActivas) {
    s.revocadaAt = decision.revocadoAt;
    s.motivo = "revocado_dueno";
  }

  const db = controlDb();
  if (db) {
    try {
      await db
        .update(memberships)
        .set({ estado: "revocado", revocadoAt: ahora, revocadoPor: dueno.ctx.googleSub })
        .where(and(eq(memberships.id, mem.id), eq(memberships.tenantId, dueno.tenantId)));
      await db
        .update(sessions)
        .set({ revocadaAt: ahora, motivoRevocacion: "revocado_dueno" })
        .where(and(eq(sessions.tenantId, dueno.tenantId), eq(sessions.googleSub, googleSub)));
    } catch {
      void 0;
    }
  }

  let turnosPendientesCierre = 0;
  try {
    turnosPendientesCierre = await conTenant(dueno.tenantId, () =>
      marcarTurnosPendientesCierreDueno(googleSub),
    );
  } catch {
    turnosPendientesCierre = 0;
  }

  control.events.push({
    tenantId: dueno.tenantId,
    tipo: "empleado_revocado",
    actor: dueno.ctx.googleSub,
    detalle: { google_sub: googleSub, turnos_pendientes_cierre: turnosPendientesCierre },
    creadoEn: decision.revocadoAt,
  });

  return Response.json({
    ok: true,
    google_sub: googleSub,
    turnos_pendientes_cierre: turnosPendientesCierre,
  });
};
