import type { APIRoute } from "astro";
import {
  leerErroresWebhookMpAdmin,
  leerOutboxConversionesAdmin,
  leerUsoMensualWhatsappAdmin,
} from "../../../lib/admin-db.js";
import { listarYSincronizarTenantsControl } from "../../../lib/control-db.js";
import { jsonError } from "../../../lib/control.js";
import { mesAR } from "../../../lib/fecha-ar.js";
import { BaseNoDisponible } from "../../../lib/server-db.js";
import { control } from "../../../lib/store.js";
import {
  calcularSaludTecnicaAdmin,
  ORDENES_CONSUMO_WA,
  type OrdenConsumoWa,
} from "../../../modules/admin/salud-tecnica.js";
import { exigirAdminListo } from "./_guard.js";

export const prerender = false;

function parsearOrden(raw: string | null): OrdenConsumoWa | null {
  if (!raw) return "desc";
  return (ORDENES_CONSUMO_WA as readonly string[]).includes(raw) ? (raw as OrdenConsumoWa) : null;
}

export const GET: APIRoute = async ({ request }) => {
  const admin = await exigirAdminListo(request);
  if (admin instanceof Response) return admin;

  const url = new URL(request.url);
  const orden = parsearOrden(url.searchParams.get("orden")?.trim() ?? null);
  if (!orden) {
    return jsonError("Orden de consumo inválido.", 422);
  }

  await listarYSincronizarTenantsControl();
  const tenants = [...control.tenants.values()];
  const mes = mesAR();

  let usoMensualWa: Map<string, number>;
  let erroresMp: Awaited<ReturnType<typeof leerErroresWebhookMpAdmin>>;
  let erroresOutbox: Awaited<ReturnType<typeof leerOutboxConversionesAdmin>>;
  try {
    [usoMensualWa, erroresMp, erroresOutbox] = await Promise.all([
      leerUsoMensualWhatsappAdmin({
        tenantIds: tenants.map((t) => t.id),
        mes,
      }),
      leerErroresWebhookMpAdmin(),
      leerOutboxConversionesAdmin(),
    ]);
  } catch (e) {
    if (e instanceof BaseNoDisponible) {
      return jsonError("Base no disponible.", 503);
    }
    throw e;
  }
  const resumen = calcularSaludTecnicaAdmin({
    mes,
    tenants: tenants.map((t) => ({
      id: t.id,
      nombre: t.nombreComercio,
      slug: t.slug,
      plan: t.plan,
      estado: t.estado,
    })),
    usoMensualWa,
    erroresOutbox,
    erroresMp,
    ordenConsumo: orden,
  });

  return Response.json(resumen);
};
