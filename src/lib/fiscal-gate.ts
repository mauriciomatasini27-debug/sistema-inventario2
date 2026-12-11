import { planIncluye } from "./repos/planes.js";
import { BaseNoDisponible } from "./server-db.js";
import { esModoAisladoPorTenant, tenantActual } from "./tenant-mode.js";

// P10-110 [fiscal]: Facturación ARCA exclusiva de Plan Pro; solo aplica en multi/shared y sin comercio resuelto falla cerrado.
export async function exigirFacturacionArca(): Promise<Response | null> {
  if (!esModoAisladoPorTenant()) return null;
  const tenantId = tenantActual();
  if (!tenantId) {
    return Response.json({ error: "No tenés permiso para ver este comercio." }, { status: 403 });
  }
  let inclusion;
  try {
    inclusion = await planIncluye(tenantId, "facturacion_arca");
  } catch (e) {
    if (e instanceof BaseNoDisponible) return Response.json({ error: "base_no_disponible" }, { status: 503 });
    throw e;
  }
  if (inclusion.incluida) return null;
  return Response.json(
    {
      error: "La Facturación ARCA es exclusiva del Plan Pro.",
      codigo: "plan_requerido",
      plan_requerido: "pro",
    },
    { status: 403 },
  );
}
