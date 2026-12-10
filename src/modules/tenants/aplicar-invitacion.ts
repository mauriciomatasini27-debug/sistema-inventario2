import { control } from "../../lib/store.js";
import { aceptarInvitacionAtomicaDb } from "../../lib/control-db.js";
import { PERMISOS_EMPLEADO_DEFAULT } from "../auth/modelo.js";
import { esOwnerPendiente } from "./alta-admin.js";
import type { ControlInvitation } from "../../lib/store.js";

export type ResultadoAplicarAceptacion =
  | { ok: true; membershipId: string; tenantId: string; rol: "dueno" | "empleado" }
  | { ok: false; motivo: "usada" | "cupo_plan" };

export async function aplicarAceptacionInvitacion(
  inv: ControlInvitation,
  googleSub: string,
): Promise<ResultadoAplicarAceptacion> {
  const actual = control.invitations.get(inv.tokenHash) ?? inv;
  if (!control.invitations.has(actual.tokenHash)) {
    control.invitations.set(actual.tokenHash, actual);
  }
  // P10-109 [tenants]: verificar y reservar estado antes de cualquier await para
  // evitar doble aceptación en llamadas concurrentes dentro del mismo proceso.
  if (actual.estado !== "pendiente") {
    return { ok: false, motivo: "usada" };
  }
  actual.estado = "aceptada";
  actual.aceptadaPor = googleSub;
  if (inv !== actual) {
    inv.estado = "aceptada";
    inv.aceptadaPor = googleSub;
  }

  const id = crypto.randomUUID();
  const rol = actual.rol;
  const permisos =
    actual.permisos.length > 0
      ? [...actual.permisos]
      : rol === "empleado"
        ? [...PERMISOS_EMPLEADO_DEFAULT]
        : [];
  const tenant = control.tenants.get(actual.tenantId);
  const actualizarOwner = Boolean(tenant && rol === "dueno" && esOwnerPendiente(tenant.ownerGoogleSub));

  const dbRes = await aceptarInvitacionAtomicaDb({
    tokenHash: actual.tokenHash,
    tenantId: actual.tenantId,
    googleSub,
    membershipId: id,
    rol,
    permisos,
    planFallback: tenant?.plan,
    actualizarOwner,
  });
  if (!dbRes.ok) {
    if (dbRes.motivo === "cupo_plan") {
      actual.estado = "pendiente";
      delete actual.aceptadaPor;
      if (inv !== actual) {
        inv.estado = "pendiente";
        delete inv.aceptadaPor;
      }
    }
    return { ok: false, motivo: dbRes.motivo };
  }

  control.memberships.set(id, {
    id,
    tenantId: actual.tenantId,
    googleSub,
    rol,
    permisos,
    estado: "activo",
  });
  if (tenant && actualizarOwner) {
    tenant.ownerGoogleSub = googleSub;
  }
  control.events.push({ tenantId: actual.tenantId, tipo: "invitacion_aceptada", actor: googleSub });
  return { ok: true, membershipId: id, tenantId: actual.tenantId, rol };
}
