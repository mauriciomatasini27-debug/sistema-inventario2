import type { APIRoute } from "astro";
import { z } from "zod";
import { guardarWizardEstado, leerWizard } from "../../../../lib/repos/fiscal.js";
import { leerCadenaFiscal } from "../../../../modules/fiscal/version-settings.js";
import { crear_arca_provider, crear_arca_provider_desde_env } from "../../../../modules/fiscal/arca-provider.js";
import { crear_homo_fake } from "../../../../modules/fiscal/homo-fake.js";
import { taDurablePara } from "../../../../lib/repos/fiscal-control.js";
import { validar_cuit } from "../../../../modules/fiscal/fiscal.js";
import {
  completar_tarea_proveedor_y_probar,
  enriquecer_vista_wizard,
  reanudar_cola_fiscal,
  wizard_inicial,
} from "../../../../modules/fiscal/wizard.js";
import { probar_delegacion } from "../../../../modules/fiscal/wsfe.js";
import { esModoAisladoPorTenant } from "../../../../lib/tenant-mode.js";
import { exigirDuenoDeRequest } from "../../../../lib/tenant-context.js";
import { exigirFacturacionArca } from "../../../../lib/fiscal-gate.js";

export const prerender = false;

const E5 = "No tenés permiso para ver este comercio.";

const schema = z.object({
  tenant_id: z.string().min(1).max(128).optional(),
  cuit: z.string().min(11).max(14),
  pto_vta: z.number().int().min(1).max(99999).optional(),
  cbte_tipo: z.number().int().min(1).max(99).optional(),
});

// POST /api/fiscal/delegacion/proveedor-completo — Control Plane marca la tarea y corre la prueba técnica (FE-S5).
export const POST: APIRoute = async ({ request }) => {
  const sinPlan = await exigirFacturacionArca();
  if (sinPlan) return sinPlan;
  let duenoTenantId: string | undefined;
  if (esModoAisladoPorTenant()) {
    const dueno = exigirDuenoDeRequest(request);
    if (!dueno.ok) return dueno.respuesta;
    duenoTenantId = dueno.tenantId;
  }
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "json invalido" }, { status: 422 });
  }
  const parsed = schema.safeParse(body);
  if (!parsed.success) return Response.json({ error: parsed.error.flatten() }, { status: 422 });
  let tenantId: string;
  if (duenoTenantId !== undefined) {
    const pedido = parsed.data.tenant_id;
    if (pedido !== undefined && pedido !== duenoTenantId) {
      return Response.json({ error: E5 }, { status: 403 });
    }
    tenantId = duenoTenantId;
  } else {
    if (!parsed.data.tenant_id) return Response.json({ error: "falta tenant_id" }, { status: 422 });
    tenantId = parsed.data.tenant_id;
  }
  const cuit = parsed.data.cuit.replace(/\D/g, "");
  if (!validar_cuit(cuit)) return Response.json({ error: "CUIT inválido" }, { status: 422 });
  const cadena = leerCadenaFiscal(tenantId);
  const vigente = cadena.versiones[cadena.versiones.length - 1]?.ficha;
  const ptoVta = parsed.data.pto_vta ?? Number(vigente?.pto_vta ?? "3");
  if (!Number.isInteger(ptoVta) || ptoVta < 1 || ptoVta > 99999) {
    return Response.json({ error: "Punto de Venta inválido" }, { status: 422 });
  }
  const cbteTipo = parsed.data.cbte_tipo ?? 11;
  const cur = await leerWizard(tenantId);
  const base = { ...wizard_inicial(), ...cur };
  const cfg = crear_arca_provider_desde_env(process.env);
  const provider = cfg ? crear_arca_provider(cfg, { ta: taDurablePara(cfg) }) : crear_homo_fake();
  let ta: { token: string; sign: string };
  try {
    ta = await provider.get_ta();
  } catch (e) {
    const m = e instanceof Error ? e.message : String(e);
    const esSesion =
      m.includes("alreadyAuthenticated") || m.includes("ya posee un TA") || m.includes("wsaa_backoff_60s");
    if (!esSesion) console.warn("fiscal: error al obtener TA en proveedor-completo", m);
    const motivo = esSesion
      ? "ARCA está actualizando la sesión, esperá un minuto y volvé a probar."
      : "No pudimos autenticar con ARCA en este momento. Probá de nuevo en unos minutos.";
    const vista = enriquecer_vista_wizard(tenantId, base, motivo);
    return Response.json({ prueba: { ok: false, motivo }, vista }, { status: 422 });
  }
  const { wizard, prueba } = await completar_tarea_proveedor_y_probar(base, probar_delegacion, {
    ambiente: cfg?.ambiente ?? "homo",
    auth: { ...ta, cuit },
    ptoVta,
    cbteTipo,
  });
  if (prueba.ok) reanudar_cola_fiscal(tenantId);
  await guardarWizardEstado(tenantId, wizard);
  const vista = enriquecer_vista_wizard(tenantId, wizard, prueba.motivo);
  return Response.json({ prueba, vista }, { status: prueba.ok ? 200 : 422 });
};
