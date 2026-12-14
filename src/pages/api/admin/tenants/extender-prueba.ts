import type { APIRoute } from "astro";
import { z } from "zod";
import { listarYSincronizarTenantsControl, persistirTrialHastaTenant } from "../../../../lib/control-db.js";
import { leerVarEntorno } from "../../../../lib/env.js";
import { fechaAR, sumarDiasAR } from "../../../../lib/fecha-ar.js";
import { control } from "../../../../lib/store.js";
import { aFechaArOpcional } from "../../../../modules/planes/prueba.js";
import { auditar, exigirAdminMutante, leerJson } from "../_guard.js";

export const prerender = false;

const MAX_DIAS_EXTENSION = 90;

// PRD-PLAN-01 [tenant]: extiende trialHasta desde hoy (si venció) o desde la fecha vigente, con auditoría.
export const POST: APIRoute = async ({ request }) => {
  const admin = await exigirAdminMutante(request);
  if (admin instanceof Response) return admin;
  const body = await leerJson(request);
  if (body instanceof Response) return body;

  const parsed = z
    .object({
      tenant_id: z.string().min(1),
      dias: z.number().int().min(1).max(MAX_DIAS_EXTENSION),
      motivo: z.string().trim().min(1).max(280),
    })
    .safeParse(body);
  if (!parsed.success) return Response.json({ error: "Datos inválidos." }, { status: 422 });

  let t = control.tenants.get(parsed.data.tenant_id);
  if (!t) {
    await listarYSincronizarTenantsControl();
    t = control.tenants.get(parsed.data.tenant_id);
  }
  if (!t) return Response.json({ error: "Tenant desconocido." }, { status: 404 });
  if (t.estado === "baja") {
    return Response.json({ error: "No se puede extender la prueba de un comercio cerrado." }, { status: 409 });
  }

  const hoy = fechaAR();
  const actualAR = aFechaArOpcional(t.trialHasta);
  const baseAR = actualAR && actualAR > hoy ? actualAR : hoy;
  const nuevaFechaAR = sumarDiasAR(baseAR, parsed.data.dias);
  const nuevaFechaIso = `${nuevaFechaAR}T15:00:00.000Z`;
  const fechaAnterior = t.trialHasta ?? null;

  t.trialHasta = nuevaFechaIso;
  const persistio = await persistirTrialHastaTenant(t.id, new Date(nuevaFechaIso));
  if (!persistio && leerVarEntorno("CONTROL_DATABASE_URL")) {
    if (fechaAnterior === null) delete t.trialHasta;
    else t.trialHasta = fechaAnterior;
    return Response.json({ error: "No se pudo guardar la extensión de prueba. Probá de nuevo." }, { status: 503 });
  }

  auditar(
    {
      kind: "prueba_extendida",
      tenantId: t.id,
      fechaAnterior,
      nuevaFecha: nuevaFechaIso,
      dias: parsed.data.dias,
      motivo: parsed.data.motivo,
    },
    admin.googleSub,
    "panel",
  );

  return Response.json({
    tenant_id: t.id,
    trial_hasta: nuevaFechaIso,
    fecha_anterior: fechaAnterior,
    nueva_fecha: nuevaFechaAR,
    dias: parsed.data.dias,
    prueba_vencida: false,
  });
};
