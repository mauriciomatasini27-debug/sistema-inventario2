import type { APIRoute } from "astro";
import { resolverSesion } from "../../../lib/control.js";
import { estaActivoBetaIaPreciosAsync, FLAG_BETA_IA_PRECIOS } from "../../../lib/flags-tenant.js";
import { recomendarPreciosCatalogo } from "../../../lib/repos/precios-recomendacion.js";
import { BaseNoDisponible } from "../../../lib/server-db.js";
import { tenantDeRequest } from "../../../lib/tenant-context.js";
import { conTenant } from "../../../lib/tenant-mode.js";
import { TASA_BP_MAX } from "../../../modules/pricing/precios.js";
import type { Recomendacion } from "../../../modules/pricing/recomendacion.js";
import { exigirDueno } from "./_auth.js";

export const prerender = false;

const MENSAJE_SOLO_DUENO = "solo el dueño puede ver precios recomendados";

function serializarRecomendacion(r: Recomendacion) {
  return {
    estado: r.estado,
    precio_bruto_centavos: r.precioBrutoCentavos === null ? null : Number(r.precioBrutoCentavos),
    precio_sugerido_centavos: r.precioSugeridoCentavos === null ? null : Number(r.precioSugeridoCentavos),
    carga_fija_bp: r.cargaFijaBp,
    carga_total_bp: r.cargaTotalBp,
    denominador_bp: r.denominadorBp,
    con_retiro: r.conRetiro,
    confianza: r.confianza,
    advertencias: [...r.advertencias],
  };
}

export const GET: APIRoute = async ({ request, url }) => {
  const auth = exigirDueno(request, MENSAJE_SOLO_DUENO);
  if (!auth.ok) return auth.res;

  const sesion = resolverSesion(request);
  const tenant = tenantDeRequest(request);
  const tenantId = sesion?.tenantId ?? (tenant.ok ? tenant.tenantId : null);
  if (!(await estaActivoBetaIaPreciosAsync(tenantId))) {
    return Response.json(
      {
        error: `La función ${FLAG_BETA_IA_PRECIOS} no está habilitada para este comercio.`,
        codigo: "flag_inactivo",
      },
      { status: 403 },
    );
  }

  const sku = url.searchParams.get("sku")?.trim() || undefined;
  const margenRaw = url.searchParams.get("margen_neto_objetivo_bp");
  let margenNetoObjetivoBp: number | undefined;
  if (margenRaw !== null && margenRaw.trim() !== "") {
    const n = Number(margenRaw);
    if (!Number.isInteger(n) || n < 0 || n > TASA_BP_MAX) {
      return Response.json(
        { error: `margen_neto_objetivo_bp inválido (0–${TASA_BP_MAX})` },
        { status: 422 },
      );
    }
    margenNetoObjetivoBp = n;
  }

  try {
    const ejecutar = () =>
      recomendarPreciosCatalogo({
        ...(sku !== undefined ? { sku } : {}),
        ...(margenNetoObjetivoBp !== undefined ? { margenNetoObjetivoBp } : {}),
      });
    const r = tenantId ? await conTenant(tenantId, ejecutar) : await ejecutar();
    return Response.json({
      ventana: {
        desde: r.ventana.desde,
        hasta: r.ventana.hasta,
        gastos_fijos_centavos: Number(r.ventana.gastosFijosCentavos),
        retiro_dueno_centavos: Number(r.ventana.retiroDuenoCentavos),
        ventas_netas_centavos: Number(r.ventana.ventasNetasCentavos),
        tickets: r.ventana.tickets,
        dias_historia_limpia: r.ventana.diasHistoriaLimpia,
        incluye_pre_despliegue: r.ventana.incluyePreDespliegue,
        fecha_despliegue_egresos: r.ventana.fechaDespliegueEgresos,
      },
      tasas: {
        impuestos_bp: r.tasas.impuestosBp,
        comisiones_bp: r.tasas.comisionesBp,
        paso_centavos: Number(r.tasas.pasoCentavos),
        margen_neto_objetivo_bp: r.tasas.margenNetoObjetivoBp,
      },
      productos: r.productos.map((p) => ({
        sku: p.sku,
        nombre: p.nombre,
        precio_vigente_centavos: Number(p.precioVigenteCentavos),
        costo_centavos: Number(p.costoCentavos),
        margen_neto_objetivo_bp: p.margenNetoObjetivoBp,
        sin_retiro: serializarRecomendacion(p.sinRetiro),
        con_retiro: serializarRecomendacion(p.conRetiro),
      })),
      fuente: r.fuente,
    });
  } catch (e) {
    if (e instanceof BaseNoDisponible) return Response.json({ error: "base_no_disponible" }, { status: 503 });
    throw e;
  }
};
