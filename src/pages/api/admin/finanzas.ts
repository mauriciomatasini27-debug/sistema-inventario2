import type { APIRoute } from "astro";
import { leerAsientosRecientesAdminBatch, leerSuscripcionesAdminBatch } from "../../../lib/admin-db.js";
import { adminStore, type AdminAsientoMem } from "../../../lib/admin-store.js";
import { leerTelefonosDuenoBatch, listarYSincronizarTenantsControl } from "../../../lib/control-db.js";
import { control } from "../../../lib/store.js";
import { calcularResumenFinanzasAdmin } from "../../../modules/admin/finanzas.js";
import type { PlanId } from "../../../modules/planes/catalogo.js";
import { planCatalogoDe } from "../../../modules/tenants/planes-admin.js";
import { exigirAdminListo } from "./_guard.js";

export const prerender = false;

function combinarAsientos(dbAsientos: ReadonlyArray<AdminAsientoMem>): AdminAsientoMem[] {
  const porKey = new Map<string, AdminAsientoMem>();
  for (const a of dbAsientos) {
    porKey.set(a.idempotencyKey, a);
  }
  for (const a of adminStore.asientos.values()) {
    if (!porKey.has(a.idempotencyKey)) {
      porKey.set(a.idempotencyKey, a);
    }
  }
  return [...porKey.values()];
}

export const GET: APIRoute = async ({ request }) => {
  const admin = await exigirAdminListo(request);
  if (admin instanceof Response) return admin;

  await listarYSincronizarTenantsControl();
  const [suscripciones, dbAsientos, telefonosDueno] = await Promise.all([
    leerSuscripcionesAdminBatch(),
    leerAsientosRecientesAdminBatch(),
    leerTelefonosDuenoBatch(),
  ]);

  const diasABajaPorPlan = new Map<PlanId, number>();
  for (const [plan, pol] of adminStore.policies) {
    diasABajaPorPlan.set(planCatalogoDe(plan), pol.diasABaja);
  }

  const resumen = calcularResumenFinanzasAdmin({
    tenants: [...control.tenants.values()],
    suscripciones,
    asientos: combinarAsientos(dbAsientos),
    telefonosDueno,
    diasABajaPorPlan,
  });

  return Response.json(resumen);
};
