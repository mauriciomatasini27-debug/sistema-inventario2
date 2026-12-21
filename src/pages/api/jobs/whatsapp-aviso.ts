import type { APIRoute } from "astro";
import { correrJob } from "../../../lib/jobs-tenant.js";
import { leerVarEntorno } from "../../../lib/env.js";
import { esModoAisladoPorTenant } from "../../../lib/tenant-mode.js";
import {
  alertasPreviasDelDia,
  catalogoAvisoVivo,
  listarComerciosBot,
  marcarWaEnviado,
  obtenerComercioBot,
  registrarAlertasStock,
  waEnviadosVivos,
} from "../../../lib/repos/whatsapp.js";
import { desmarcar_corrida_wa, ejecutar_aviso_matutino_wa } from "../../../jobs/whatsapp-aviso-matutino.js";
import { fechaAR } from "../../../lib/fecha-ar.js";
import { comercios_con_bot, cred_wa, enviar_texto_wa, id_plantilla_aprobada } from "../../../jobs/whatsapp-adaptador.js";
import { PLANTILLA_ALERTA_STOCK_BAJO } from "../../../modules/whatsapp/envio.js";

export const prerender = false;

export const POST: APIRoute = async ({ request }) => {
  return correrJob(request, async (tenantId) => {
    const ahoraMs = Date.now();
    const fecha = fechaAR(new Date(ahoraMs));
    const vivos = await catalogoAvisoVivo();
    const todos = leerVarEntorno("CONTROL_DATABASE_URL") ? await comercios_con_bot() : null;
    const comercios = todos
      ? esModoAisladoPorTenant()
        ? todos.filter((c) => c.tenantId === tenantId)
        : todos
      : esModoAisladoPorTenant()
        ? (() => {
            const uno = obtenerComercioBot(tenantId);
            return uno ? [uno] : [];
          })()
        : listarComerciosBot();
    const porTenant = new Map(comercios.map((c) => [c.tenantId, c]));
    const comerciosWa = await Promise.all(
      comercios.map(async (c) => ({
        tenantId: c.tenantId,
        nombreComercio: c.nombreComercio,
        prefs: c.prefs,
        catalogoVivo: vivos,
        enAlertaPrevia: await alertasPreviasDelDia(c.tenantId, fecha),
      })),
    );
    const hayCred = cred_wa() !== null;
    const hayPlantilla = id_plantilla_aprobada(PLANTILLA_ALERTA_STOCK_BAJO) !== null;
    const pendientes = new Map<
      string,
      { numero: string; texto: string; parametros: readonly string[] }
    >();
    const { resultados } = ejecutar_aviso_matutino_wa({
      comercios: comerciosWa,
      fecha,
      ahoraMs,
      yaEnviados: waEnviadosVivos(),
      enviar: (tenantId, payload) => {
        const dest = porTenant.get(tenantId);
        if (!dest || !hayCred) {
          return { ok: false, error: dest ? "sin_credenciales" : "sin_destino" };
        }
        if (!hayPlantilla) {
          return { ok: false, error: "sin_plantilla" };
        }
        pendientes.set(tenantId, {
          numero: dest.numero,
          texto: payload.texto,
          parametros: [
            payload.variables.comercio,
            String(payload.variables.cantidad),
            String(payload.variables.urgentes),
          ],
        });
        return { ok: true };
      },
    });
    const salida: Array<{ tenant_id: string; estado: string }> = [];
    for (const r of resultados) {
      const envioPendiente = r.estado === "enviado" ? pendientes.get(r.tenantId) : undefined;
      if (!envioPendiente) {
        salida.push({ tenant_id: r.tenantId, estado: r.estado });
        continue;
      }
      try {
        const ok = await enviar_texto_wa(envioPendiente.numero, envioPendiente.texto, {
          nombrePlantilla: PLANTILLA_ALERTA_STOCK_BAJO,
          parametrosPlantilla: envioPendiente.parametros,
        });
        if (ok) {
          marcarWaEnviado(r.clave);
          await registrarAlertasStock(r.tenantId, fecha, r.alertas);
          salida.push({ tenant_id: r.tenantId, estado: "enviado" });
        } else {
          desmarcar_corrida_wa(r.clave);
          salida.push({ tenant_id: r.tenantId, estado: "fallo" });
        }
      } catch (e: unknown) {
        console.error("[whatsapp-aviso] fallo envio o registro", e);
        desmarcar_corrida_wa(r.clave);
        salida.push({ tenant_id: r.tenantId, estado: "fallo" });
      }
    }
    return Response.json(
      {
        fecha,
        resultados: salida,
      },
      { status: 200 },
    );
  });
};
