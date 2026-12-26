import type { APIRoute } from "astro";
import { z } from "zod";
import { guardarWizardEstado, leerWizard } from "../../../lib/repos/fiscal.js";
import { esModoAisladoPorTenant, tenantActual } from "../../../lib/tenant-mode.js";
import { confirmar_delegacion, enriquecer_vista_wizard, wizard_inicial } from "../../../modules/fiscal/wizard.js";
import { exigirFacturacionArca } from "../../../lib/fiscal-gate.js";

export const prerender = false;

const E5 = "No tenés permiso para ver este comercio.";

const schema = z.object({ tenant_id: z.string().min(1).max(128), cuit: z.string().min(11).max(14) });

const flexible = z.object({ tenant_id: z.string().min(1).max(128).optional(), cuit: z.string().min(11).max(14) });

// aprovisionamiento (control.jobs es solo provision). Clave estable ante
// reintento; sin DB resuelve igual con la clave derivada.
export const POST: APIRoute = async ({ request }) => {
  const sinPlan = await exigirFacturacionArca();
  if (sinPlan) return sinPlan;
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "json invalido" }, { status: 422 });
  }
  const parsed = (esModoAisladoPorTenant() ? flexible.safeParse(body) : schema.safeParse(body));
  if (!parsed.success) return Response.json({ error: parsed.error.flatten() }, { status: 422 });
  let tenantId: string;
  if (esModoAisladoPorTenant()) {
    const pedido = (parsed.data as { tenant_id?: string }).tenant_id;
    const ctx = tenantActual();
    if (!ctx || (pedido !== undefined && pedido !== ctx)) {
      return Response.json({ error: E5 }, { status: 403 });
    }
    tenantId = ctx;
  } else {
    tenantId = (parsed.data as { tenant_id: string }).tenant_id;
  }
  const b = parsed.data;
  const cur = await leerWizard(tenantId);
  const next = { ...confirmar_delegacion({ ...wizard_inicial(), ...cur }) };
  await guardarWizardEstado(tenantId, next);
  const clave = `delegacion:${tenantId}:${b.cuit}`;
  // ADR-0125: la tabla fiscal_jobs real no tiene `clave` (id + fiscal_document_id),
  // así que la tarea se identifica por la clave derivada que devuelve esta respuesta.
  const vista = enriquecer_vista_wizard(tenantId, next);
  return Response.json(
    {
      delegacion: "pendiente_proveedor",
      tarea: clave,
      mensaje_dueno: vista.mensaje_dueno,
      esperando_proveedor: true,
    },
    { status: 201 },
  );
};
