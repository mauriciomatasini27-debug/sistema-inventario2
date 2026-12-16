import { esSingle, gateJob, tenantPorDefecto } from "./tenant-context.js";
import { leerVarEntorno } from "./env.js";
import { conTenant } from "./tenant-mode.js";
import { BaseNoDisponible } from "./server-db.js";
import { jsonError } from "./control.js";
import { control } from "./store.js";
import { leerSuscripcionActiva } from "./repos/planes.js";
import { esPruebaVencida } from "../modules/planes/prueba.js";

export async function tenantEnPruebaVencida(tenantId: string): Promise<boolean> {
  const tenant = control.tenants.get(tenantId);
  if (!tenant || !esPruebaVencida({ esDemo: tenant.esDemo, trialHasta: tenant.trialHasta, estadoCobro: null })) {
    return false;
  }
  // PRD-PLAN-01 [tenant]: en shared/multi la suscripción activa se consulta dentro de conTenant.
  const activa = await leerSuscripcionActiva(tenantId);
  return esPruebaVencida({
    esDemo: tenant.esDemo,
    trialHasta: tenant.trialHasta,
    estadoCobro: activa?.estadoCobro ?? null,
    origen: activa?.origen ?? null,
  });
}

// Por qué helper compartido: los seis jobs repetían gate + contexto + 503;
// el fan-out recorre cada comercio en su conTenant y resume por tenant (SEC4-S2).
async function ejecutarSiPruebaHabilitada(
  tenantId: string,
  cuerpo: () => Promise<Response>,
  incluirPruebaVencida = false,
): Promise<Response> {
  try {
    if (!incluirPruebaVencida && (await tenantEnPruebaVencida(tenantId))) {
      return jsonError("No tenés permiso para ver este comercio.", 403);
    }
    return await cuerpo();
  } catch (e) {
    if (e instanceof BaseNoDisponible) return Response.json({ error: "base_no_disponible" }, { status: 503 });
    throw e;
  }
}
// el fan-out recorre cada comercio en su conTenant y resume por tenant (SEC4-S2).
export async function correrJob(
  request: Request,
  cuerpo: (tenantId: string) => Promise<Response>,
  opciones?: { fanOut?: boolean; incluirCerrados?: boolean; incluirPruebaVencida?: boolean },
): Promise<Response> {
  const g = gateJob(request, opciones?.incluirCerrados ?? false);
  if (!g) return Response.json({ error: "no autorizado" }, { status: 403 });
  if (!g.ok) return g.respuesta;
  if ("tenantIds" in g) {
    if (opciones?.fanOut === false) {
      return jsonError("No tenés permiso para ver este comercio.", 403);
    }
    const resultados: Array<{ tenant_id: string; status: number; cuerpo: unknown }> = [];
    for (const id of g.tenantIds) {
      try {
        const resultado = await conTenant(id, async () => {
          if (!opciones?.incluirPruebaVencida && (await tenantEnPruebaVencida(id))) {
            return null;
          }
          const r = await cuerpo(id);
          return { tenant_id: id, status: r.status, cuerpo: (await r.json()) as unknown };
        });
        if (resultado) resultados.push(resultado);
      } catch (e) {
        if (e instanceof BaseNoDisponible) {
          resultados.push({ tenant_id: id, status: 503, cuerpo: { error: "base_no_disponible" } });
        } else {
          resultados.push({ tenant_id: id, status: 500, cuerpo: { error: "error_interno" } });
        }
      }
    }
    return Response.json({
      fan_out: true,
      total: resultados.length,
      fallidos: resultados.filter((r) => r.status >= 500).length,
      resultados,
    });
  }
  try {
    return await conTenant(g.tenantId, () =>
      ejecutarSiPruebaHabilitada(g.tenantId, () => cuerpo(g.tenantId), opciones?.incluirPruebaVencida),
    );
  } catch (e) {
    if (e instanceof BaseNoDisponible) return Response.json({ error: "base_no_disponible" }, { status: 503 });
    throw e;
  }
}

// CAJA-S3 review M1: los jobs de vencimientos corren sin secreto solo en
// single (contexto actual como hoy); en multi exigen secreto válido y el
// fan-out de correrJob. Header wrong (o secreto sin setear con header
// presente) → 401 sin correr nada.
export async function correrJobVencimientos(
  request: Request,
  correr: () => Promise<Response>,
  cuerpo: (tenantId: string) => Promise<Response>,
): Promise<Response> {
  if (request.headers.get("X-Job-Secret") !== null) {
    const esperado = leerVarEntorno("JOBS_SECRET");
    if (!esperado || request.headers.get("X-Job-Secret") !== esperado) {
      return Response.json({ error: "no autorizado" }, { status: 401 });
    }
    return correrJob(request, cuerpo);
  }
  if (esSingle()) {
    return ejecutarSiPruebaHabilitada(tenantPorDefecto(), correr);
  }
  return Response.json({ error: "no autorizado" }, { status: 401 });
}
