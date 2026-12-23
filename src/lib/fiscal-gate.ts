import { planIncluye } from "./repos/planes.js";
import { BaseNoDisponible } from "./server-db.js";
import { esModoAisladoPorTenant, tenantActual } from "./tenant-mode.js";

// P10-110 [fiscal]: decide si el comercio actual puede facturar con ARCA; single siempre sí.
export async function facturacionArcaHabilitada(): Promise<boolean | "sin_comercio"> {
  if (!esModoAisladoPorTenant()) return true;
  const tenantId = tenantActual();
  if (!tenantId) return "sin_comercio";
  return (await planIncluye(tenantId, "facturacion_arca")).incluida;
}

// P10-110 [fiscal]: Facturación ARCA exclusiva de Plan Pro; solo aplica en multi/shared y sin comercio resuelto falla cerrado.
export async function exigirFacturacionArca(): Promise<Response | null> {
  let habilitada;
  try {
    habilitada = await facturacionArcaHabilitada();
  } catch (e) {
    if (e instanceof BaseNoDisponible) return Response.json({ error: "base_no_disponible" }, { status: 503 });
    throw e;
  }
  if (habilitada === "sin_comercio") {
    return Response.json({ error: "No tenés permiso para ver este comercio." }, { status: 403 });
  }
  if (habilitada) return null;
  return Response.json(
    {
      error: "La Facturación ARCA requiere Plan Plus o Pro activo.",
      codigo: "plan_requerido",
      plan_requerido: "plus",
    },
    { status: 403 },
  );
}
