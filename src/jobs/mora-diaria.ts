import { control } from "../lib/store.js";
import { adminStore } from "../lib/admin-store.js";
import { aplicar_evento_vida } from "../modules/admin/mora.js";
import { fechaAR } from "../lib/fecha-ar.js";
import { evaluarGraciasVencidas } from "../lib/repos/planes.js";
import { suspenderTenantPorMora } from "../modules/planes/estado-mora-tenant.js";

export async function ejecutarMoraDiaria(ahora = new Date()): Promise<{
  ya: boolean;
  fecha: string;
  aplicados: string[];
  moraCobro: string[];
}> {
  const fecha = fechaAR(ahora);
  const clave = `mora:${fecha}`;
  if (adminStore.moraRuns.has(clave)) {
    return { ya: true, fecha, aplicados: [], moraCobro: [] };
  }
  const aplicados: string[] = [];
  for (const e of adminStore.eventosVida) {
    const tenant = control.tenants.get(e.tenantId);
    if (!tenant) continue;
    if (tenant.estado === e.aEstado) continue;
    tenant.estado = aplicar_evento_vida(tenant.estado, e.aEstado);
    aplicados.push(e.tenantId);
  }

  const vencidosCobro = await evaluarGraciasVencidas(ahora);
  for (const tenantId of vencidosCobro) {
    await suspenderTenantPorMora(tenantId);
  }

  adminStore.moraRuns.set(clave, { fecha, aplicados, corridoEn: ahora.toISOString() });
  return { ya: false, fecha, aplicados, moraCobro: vencidosCobro };
}
