import { leerOverrideAdmin } from "./admin-db.js";
import { adminStore } from "./admin-store.js";
import { resolver_flag } from "../modules/admin/flags.js";

export const FLAG_BETA_IA_PRECIOS = "beta_ia_precios" as const;

export function flagActivoParaTenant(
  tenantId: string | null | undefined,
  flag: string,
  ahora: Date = new Date(),
): boolean {
  if (!tenantId) return false;
  const override = adminStore.overrides.get(`${tenantId}:${flag}`) ?? null;
  return resolver_flag({ defaultPlan: false, override, ahora }).valor;
}

export function estaActivoBetaIaPrecios(
  tenantId: string | null | undefined,
  ahora: Date = new Date(),
): boolean {
  return flagActivoParaTenant(tenantId, FLAG_BETA_IA_PRECIOS, ahora);
}

export async function flagActivoParaTenantAsync(
  tenantId: string | null | undefined,
  flag: string,
  ahora: Date = new Date(),
): Promise<boolean> {
  if (!tenantId) return false;
  const desdeDb = await leerOverrideAdmin(tenantId, flag);
  const override =
    desdeDb.ok && desdeDb.override !== null
      ? desdeDb.override
      : (adminStore.overrides.get(`${tenantId}:${flag}`) ?? null);
  return resolver_flag({ defaultPlan: false, override, ahora }).valor;
}

export function estaActivoBetaIaPreciosAsync(
  tenantId: string | null | undefined,
  ahora: Date = new Date(),
): Promise<boolean> {
  return flagActivoParaTenantAsync(tenantId, FLAG_BETA_IA_PRECIOS, ahora);
}
