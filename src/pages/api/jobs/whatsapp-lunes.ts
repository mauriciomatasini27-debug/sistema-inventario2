import type { APIRoute } from "astro";
import { leerVarEntorno } from "../../../lib/env.js";
import { control } from "../../../lib/store.js";
import { ejecutar_job_lunes, type Enviador } from "../../../jobs/whatsapp-resumen.js";
import { fechaAR } from "../../../lib/fecha-ar.js";
import { comercios_con_bot, enviar_texto_wa } from "../../../jobs/whatsapp-adaptador.js";
import { PLANTILLA_RESUMEN_SEMANAL, type SnapshotLunes, type TiendaLunes } from "../../../modules/whatsapp/resumen-semanal.js";
import { tenantEnPruebaVencida } from "../../../lib/jobs-tenant.js";
import { conTenant } from "../../../lib/tenant-mode.js";
import { BaseNoDisponible } from "../../../lib/server-db.js";

export const prerender = false;

// Pedidos programados para el lunes (B9.4): los deja el flujo "Programar p/
// lunes" vía programar_lunes; el job solo los recuerda. En proceso (prod:
// tabla de programados en la base del comercio).
export const tiendaLunes: TiendaLunes = new Map<string, SnapshotLunes>();
const recordados = new Map<string, string>();

export const POST: APIRoute = async ({ request }) => {
  const secret = leerVarEntorno("JOBS_SECRET");
  if (!secret || request.headers.get("X-Job-Secret") !== secret) {
    return Response.json({ error: "no autorizado" }, { status: 403 });
  }
  const ahoraMs = Date.now();
  const hoy = fechaAR(new Date(ahoraMs));
  const sender: Enviador = async ({ destino, texto }) =>
    enviar_texto_wa(destino, texto, { nombrePlantilla: PLANTILLA_RESUMEN_SEMANAL });
  const porTenant = new Map((await comercios_con_bot()).map((c) => [c.tenantId, c]));
  const resultados = [];
  for (const snapshot of tiendaLunes.values()) {
    if (snapshot.lunesFecha !== hoy) continue;
    const c = porTenant.get(snapshot.tenantId);
    if (!c) continue;
    try {
      if (await conTenant(c.tenantId, () => tenantEnPruebaVencida(c.tenantId))) continue;
    } catch (e) {
      if (e instanceof BaseNoDisponible) continue;
      throw e;
    }
    const r = await ejecutar_job_lunes(recordados, sender, {
      comercio: {
        tenantId: c.tenantId,
        nombreComercio: c.nombreComercio,
        zona: "America/Argentina/Buenos_Aires",
        prefsWa: c.prefs,
        prefsEmail: { resumenCierre: true, pausadoHastaMs: null },
        destinoWa: c.numero,
        destinoEmail: control.users.get(c.googleSub)?.email ?? "",
      },
      snapshot,
      lunesFecha: hoy,
      ahoraMs,
    });
    resultados.push({ tenant_id: c.tenantId, canal: r.canal, estado: r.estado });
  }
  return Response.json({ fecha: hoy, resultados }, { status: 200 });
};
