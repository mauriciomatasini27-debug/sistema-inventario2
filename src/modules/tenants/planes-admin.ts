import { cupoEmpleadosEfectivo, normalizarPlanId, type PlanId } from "../planes/catalogo.js";
import { LIMITE_USUARIOS_POR_PLAN } from "./invitaciones.js";

// P10-109 [tenant]: taxonomía unificada a basico/plus/pro; base/demo se normalizan a basico por compatibilidad.
export const PLANES_ADMIN = ["basico", "plus", "pro"] as const;
export type PlanAdmin = (typeof PLANES_ADMIN)[number];

export function esPlanAdmin(valor: string): valor is PlanAdmin {
  return (PLANES_ADMIN as readonly string[]).includes(valor) || valor === "base" || valor === "demo";
}

export function limiteUsuariosDe(plan: string, cupoCustom?: number | null): number {
  const cupo = cupoEmpleadosEfectivo(plan, cupoCustom);
  if (cupo === null) return Number.MAX_SAFE_INTEGER;
  return 1 + cupo;
}

export function limiteEmpleadosDe(plan: string, cupoCustom?: number | null): number | null {
  return cupoEmpleadosEfectivo(plan, cupoCustom);
}

export function catalogoPlanesAdmin(): ReadonlyArray<{ id: PlanAdmin; limite: number }> {
  return PLANES_ADMIN.map((id) => ({ id, limite: LIMITE_USUARIOS_POR_PLAN[id] ?? 1 }));
}

export function planCatalogoDe(plan: string): PlanId {
  return normalizarPlanId(plan);
}
