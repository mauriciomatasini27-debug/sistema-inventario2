import { persistirEstadoTenant } from "../../lib/control-db.js";
import { leerVarEntorno } from "../../lib/env.js";
import { control } from "../../lib/store.js";

export async function suspenderTenantPorMora(tenantId: string): Promise<void> {
  const tenant = control.tenants.get(tenantId);
  if (tenant && tenant.estado !== "baja" && tenant.estado !== "suspendido") {
    tenant.estado = "suspendido";
    tenant.suspensionTipo = "mora";
    if (leerVarEntorno("CONTROL_DATABASE_URL")) {
      await persistirEstadoTenant(tenantId, "suspendido");
    }
  }
}

export async function reactivarTenantDeMora(
  tenantId: string,
  anteriorEstadoCobro: string | null,
): Promise<void> {
  const tenant = control.tenants.get(tenantId);
  const eraMoraEnMemoria = tenant?.estado === "suspendido" && tenant.suspensionTipo === "mora";
  const eraMoraEnSub = anteriorEstadoCobro === "mora" && (!tenant || tenant.suspensionTipo !== "abuso");
  if (!eraMoraEnMemoria && !eraMoraEnSub) return;

  if (tenant) {
    tenant.estado = "activo";
    tenant.suspensionTipo = undefined;
  }
  if (leerVarEntorno("CONTROL_DATABASE_URL")) {
    await persistirEstadoTenant(tenantId, "activo");
  }
}
