import type { APIRoute } from "astro";
import { leerProspectosAdminBatch, leerSuscripcionesAdminBatch } from "../../../lib/admin-db.js";
import { listarYSincronizarTenantsControl } from "../../../lib/control-db.js";
import { jsonError } from "../../../lib/control.js";
import { control } from "../../../lib/store.js";
import {
  calcularResumenEmbudoAdmin,
  esEstadoProspecto,
} from "../../../modules/admin/embudo.js";
import type { EstadoProspecto } from "../../../modules/ventas/prospecto.js";
import { exigirAdminListo } from "./_guard.js";

export const prerender = false;

export const GET: APIRoute = async ({ request }) => {
  const admin = await exigirAdminListo(request);
  if (admin instanceof Response) return admin;

  const url = new URL(request.url);
  const origenRaw = url.searchParams.get("origen")?.trim() || null;
  const estadoRaw = url.searchParams.get("estado")?.trim() || null;
  let filtroEstado: EstadoProspecto | null = null;
  if (estadoRaw) {
    if (!esEstadoProspecto(estadoRaw)) {
      return jsonError("Estado de prospecto inválido.", 422);
    }
    filtroEstado = estadoRaw;
  }

  await listarYSincronizarTenantsControl();
  const [prospectos, suscripciones] = await Promise.all([
    leerProspectosAdminBatch(),
    leerSuscripcionesAdminBatch(),
  ]);

  const tenantsSuscriptos = new Set<string>();
  for (const [tenantId, sub] of suscripciones) {
    if (sub.estado === "activa") {
      tenantsSuscriptos.add(tenantId);
    }
  }

  const resumen = calcularResumenEmbudoAdmin({
    prospectos,
    tenants: [...control.tenants.values()],
    tenantsSuscriptos,
    filtroOrigen: origenRaw,
    filtroEstado,
  });

  return Response.json(resumen);
};
