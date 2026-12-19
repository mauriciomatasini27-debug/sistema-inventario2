import { fechaAR } from "../../lib/fecha-ar.js";
import { grupo_contable_de } from "../cash/caja.js";
import {
  sumarNetoEnPeriodo,
  type DevolucionComparativaInput,
  type VentaComparativaInput,
} from "../ia/lecturas.js";
import { CARGA_MAX_BP } from "./precios.js";

export const VENTANA_RECOMENDACION_DIAS = 90;
const MS_DIA = 86_400_000;

export interface MovimientoEgreso90d {
  readonly tipo: string;
  readonly categoriaId: string;
  readonly montoCentavos: bigint;
  readonly ocurridoEn: Date;
}

export interface ResumenVentana90d {
  readonly desde: string;
  readonly hasta: string;
  readonly gastosFijosCentavos: bigint;
  readonly retiroDuenoCentavos: bigint;
  readonly ventasNetasCentavos: bigint;
  readonly tickets: number;
  readonly diasHistoriaLimpia: number;
  readonly incluyePreDespliegue: boolean;
  readonly fechaDespliegueEgresos: string | null;
}

export function rangoVentana90dAR(ahora: Date): {
  desde: string;
  hasta: string;
  instanteDesde: Date;
  instanteHasta: Date;
} {
  const hasta = fechaAR(ahora);
  const desde = fechaAR(new Date(ahora.getTime() - (VENTANA_RECOMENDACION_DIAS - 1) * MS_DIA));
  const instanteDesde = new Date(`${desde}T03:00:00.000Z`);
  const instanteHasta = new Date(new Date(`${hasta}T03:00:00.000Z`).getTime() + MS_DIA);
  return { desde, hasta, instanteDesde, instanteHasta };
}

export function agregarVentana90d(input: {
  readonly ahora: Date;
  readonly ventas: readonly VentaComparativaInput[];
  readonly devoluciones: readonly DevolucionComparativaInput[];
  readonly movimientos: readonly MovimientoEgreso90d[];
  readonly fechaDespliegueEgresos?: Date | null | undefined;
}): ResumenVentana90d {
  const { desde, hasta, instanteDesde, instanteHasta } = rangoVentana90dAR(input.ahora);
  const neto = sumarNetoEnPeriodo(input.ventas, input.devoluciones, {
    desde,
    hasta,
    etiqueta: "Últimos 90 días",
  });

  let gastosFijosCentavos = 0n;
  let retiroDuenoCentavos = 0n;

  for (const m of input.movimientos) {
    if (m.tipo !== "egreso") continue;
    if (m.ocurridoEn < instanteDesde || m.ocurridoEn >= instanteHasta) continue;
    if (m.montoCentavos <= 0n) continue;
    const grupo = grupo_contable_de(m.categoriaId);
    if (grupo === "gasto_fijo") {
      gastosFijosCentavos += m.montoCentavos;
    } else if (grupo === "retiro_dueno") {
      retiroDuenoCentavos += m.montoCentavos;
    }
  }

  let incluyePreDespliegue = false;
  let diasHistoriaLimpia = VENTANA_RECOMENDACION_DIAS;
  let fechaDespliegueIso: string | null = null;

  if (input.fechaDespliegueEgresos && !Number.isNaN(input.fechaDespliegueEgresos.getTime())) {
    fechaDespliegueIso = input.fechaDespliegueEgresos.toISOString();
    if (input.fechaDespliegueEgresos > instanteDesde) {
      incluyePreDespliegue = true;
      const diffMs = input.ahora.getTime() - input.fechaDespliegueEgresos.getTime();
      diasHistoriaLimpia = Math.max(0, Math.min(VENTANA_RECOMENDACION_DIAS, Math.floor(diffMs / MS_DIA)));
    }
  }

  return Object.freeze({
    desde,
    hasta,
    gastosFijosCentavos,
    retiroDuenoCentavos,
    ventasNetasCentavos: neto.total,
    tickets: neto.tickets,
    diasHistoriaLimpia,
    incluyePreDespliegue,
    fechaDespliegueEgresos: fechaDespliegueIso,
  });
}

export function margenObjetivoPorDefectoBp(markupDefectoBp: number): number {
  if (!Number.isFinite(markupDefectoBp) || markupDefectoBp <= 0) return 1_500;
  const equivalente = Math.round((markupDefectoBp * 10_000) / (10_000 + markupDefectoBp));
  return Math.max(100, Math.min(2_500, Math.min(CARGA_MAX_BP - 1, equivalente)));
}
