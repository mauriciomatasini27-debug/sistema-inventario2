import type { ControlTenant } from "../../lib/store.js";

export const UMBRAL_INACTIVIDAD_DIAS = 5;
const MS_POR_DIA = 86_400_000;
const UMBRAL_INACTIVIDAD_MS = UMBRAL_INACTIVIDAD_DIAS * MS_POR_DIA;

export interface TelemetriaRetencionTenant {
  readonly tenantId: string;
  readonly ultimaActividadAt: string | null;
  readonly cantidadProductos: number;
  readonly botsActivos: number;
}

export interface EvaluacionRetencion {
  readonly ultima_actividad_at: string | null;
  readonly dias_sin_actividad: number | null;
  readonly en_riesgo_inactividad: boolean;
  readonly cantidad_productos: number;
  readonly bots_activos: number;
}

export interface EvaluarRetencionInput {
  readonly estado: ControlTenant["estado"];
  readonly esDemo: boolean;
  readonly creadoEn?: string | undefined;
  readonly telemetria: TelemetriaRetencionTenant | null | undefined;
  readonly ahora?: Date | undefined;
}

function parseMs(iso: string | null | undefined): number | null {
  if (!iso) return null;
  const ms = Date.parse(iso);
  return Number.isNaN(ms) ? null : ms;
}

export function enteroNoNegativoOpcional(n: unknown): number | undefined {
  if (typeof n !== "number" || !Number.isFinite(n) || n < 0) return undefined;
  return Math.floor(n);
}

function enteroNoNegativo(n: number | undefined): number {
  return enteroNoNegativoOpcional(n) ?? 0;
}

export function evaluarRetencionTenant(input: EvaluarRetencionInput): EvaluacionRetencion {
  const ahoraMs = (input.ahora ?? new Date()).getTime();
  const ultimaActividadAt = input.telemetria?.ultimaActividadAt ?? null;
  const refMs = parseMs(ultimaActividadAt) ?? parseMs(input.creadoEn);
  const diffMs = refMs === null ? null : Math.max(0, ahoraMs - refMs);
  const diasSinActividad = diffMs === null ? null : Math.floor(diffMs / MS_POR_DIA);
  const esComercioRealActivo = input.estado === "activo" && !input.esDemo;
  const enRiesgo = esComercioRealActivo && diffMs !== null && diffMs > UMBRAL_INACTIVIDAD_MS;

  return {
    ultima_actividad_at: ultimaActividadAt,
    dias_sin_actividad: diasSinActividad,
    en_riesgo_inactividad: enRiesgo,
    cantidad_productos: enteroNoNegativo(input.telemetria?.cantidadProductos),
    bots_activos: enteroNoNegativo(input.telemetria?.botsActivos),
  };
}
