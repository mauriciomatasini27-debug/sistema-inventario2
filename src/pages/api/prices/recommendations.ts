import type { APIRoute } from "astro";
import { resolverSesion } from "../../../lib/control.js";
import { estaActivoBetaIaPreciosAsync, FLAG_BETA_IA_PRECIOS } from "../../../lib/flags-tenant.js";
import { obtenerResumenVentana90d, recomendarPreciosCatalogo } from "../../../lib/repos/precios-recomendacion.js";
import { leerPriceSettings } from "../../../lib/repos/precios.js";
import { BaseNoDisponible } from "../../../lib/server-db.js";
import { tenantDeRequest } from "../../../lib/tenant-context.js";
import { conTenant } from "../../../lib/tenant-mode.js";
import { margenObjetivoPorDefectoBp } from "../../../modules/pricing/agregacion-90d.js";
import { TASA_BP_MAX } from "../../../modules/pricing/precios.js";
import { recomendarPrecioConFallback, type Recomendacion } from "../../../modules/pricing/recomendacion.js";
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
  const costoRaw = url.searchParams.get("costo_centavos");
  let costoPreviewCentavos: bigint | undefined;
  if (costoRaw !== null && costoRaw.trim() !== "") {
    const c = Number(costoRaw);
    if (!Number.isInteger(c) || c < 1 || c > 999_999_999) {
      return Response.json({ error: "costo_centavos inválido" }, { status: 422 });
    }
    costoPreviewCentavos = BigInt(c);
  }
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
    if (costoPreviewCentavos !== undefined) {
      const ejecutarPreview = async () => {
        const [ventanaRes, settingsRes] = await Promise.all([obtenerResumenVentana90d(), leerPriceSettings()]);
        const v = ventanaRes.resumen;
        const s = settingsRes.settings;
        const margenBp = margenNetoObjetivoBp ?? margenObjetivoPorDefectoBp(s.markupDefectoBp);
        const base = {
          costoCentavos: costoPreviewCentavos,
          ventasNetasCentavos: v.ventasNetasCentavos,
          gastosFijosCentavos: v.gastosFijosCentavos,
          retiroDuenoCentavos: v.retiroDuenoCentavos,
          impuestosBp: s.impuestosBp,
          comisionesBp: s.comisionesBp,
          margenNetoObjetivoBp: margenBp,
          pasoCentavos: s.pasoCentavos,
          diasHistoriaLimpia: v.diasHistoriaLimpia,
          incluyePreDespliegue: v.incluyePreDespliegue,
          markupDefectoBp: s.markupDefectoBp,
        };
        const sinRetiro = recomendarPrecioConFallback({ ...base, incluirRetiro: false });
        const conRetiro = recomendarPrecioConFallback({ ...base, incluirRetiro: true });
        return {
          ventana: v,
          tasas: {
            impuestosBp: s.impuestosBp,
            comisionesBp: s.comisionesBp,
            pasoCentavos: s.pasoCentavos,
            margenNetoObjetivoBp: margenBp,
          },
          sinRetiro,
          conRetiro,
          fuente: ventanaRes.fuente === "db" && settingsRes.fuente === "db" ? "db" : "memoria",
        };
      };
      const p = tenantId ? await conTenant(tenantId, ejecutarPreview) : await ejecutarPreview();
      return Response.json({
        ventana: {
          desde: p.ventana.desde,
          hasta: p.ventana.hasta,
          gastos_fijos_centavos: Number(p.ventana.gastosFijosCentavos),
          retiro_dueno_centavos: Number(p.ventana.retiroDuenoCentavos),
          ventas_netas_centavos: Number(p.ventana.ventasNetasCentavos),
          tickets: p.ventana.tickets,
          dias_historia_limpia: p.ventana.diasHistoriaLimpia,
          incluye_pre_despliegue: p.ventana.incluyePreDespliegue,
          fecha_despliegue_egresos: p.ventana.fechaDespliegueEgresos,
        },
        tasas: {
          impuestos_bp: p.tasas.impuestosBp,
          comisiones_bp: p.tasas.comisionesBp,
          paso_centavos: Number(p.tasas.pasoCentavos),
          margen_neto_objetivo_bp: p.tasas.margenNetoObjetivoBp,
        },
        preview: {
          costo_centavos: Number(costoPreviewCentavos),
          uso_fallback_markup: p.sinRetiro.usoFallbackMarkup,
          sin_retiro: serializarRecomendacion(p.sinRetiro.recomendacion),
          con_retiro: serializarRecomendacion(p.conRetiro.recomendacion),
        },
        fuente: p.fuente,
      });
    }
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
