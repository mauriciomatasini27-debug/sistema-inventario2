import type { APIRoute } from "astro";
import { z } from "zod";
import { listarYSincronizarTenantsControl } from "../../../../lib/control-db.js";
import { control } from "../../../../lib/store.js";
import { sincronizarPreapprovalTenant } from "../../../../modules/planes/reconciliar-mp.js";
import { auditar, exigirAdminMutante, leerJson } from "../_guard.js";

export const prerender = false;

export const POST: APIRoute = async ({ request }) => {
  const admin = await exigirAdminMutante(request);
  if (admin instanceof Response) return admin;
  const body = await leerJson(request);
  if (body instanceof Response) return body;

  const parsed = z.object({ tenant_id: z.string().min(1) }).safeParse(body);
  if (!parsed.success) return Response.json({ error: "Datos inválidos." }, { status: 422 });

  let tenant = control.tenants.get(parsed.data.tenant_id);
  if (!tenant) {
    await listarYSincronizarTenantsControl();
    tenant = control.tenants.get(parsed.data.tenant_id);
  }
  if (!tenant) return Response.json({ error: "Tenant desconocido." }, { status: 404 });

  const res = await sincronizarPreapprovalTenant({
    tenantId: tenant.id,
    origenUrl: request.url,
  });
  if (!res.ok) {
    if (res.motivo === "sin_preapproval") {
      return Response.json(
        { error: "El comercio no tiene una suscripción de Mercado Pago para sincronizar." },
        { status: 409 },
      );
    }
    const status = res.motivo === "sin_credenciales" ? 503 : 502;
    return Response.json(
      { error: "No se pudo consultar Mercado Pago.", motivo: res.motivo },
      { status },
    );
  }

  auditar(
    {
      kind: "mp_sincronizado",
      tenantId: tenant.id,
      preapprovalId: res.preapprovalId,
      estadoMp: res.estado,
    },
    admin.googleSub,
    "panel",
  );

  return Response.json({
    tenant_id: tenant.id,
    preapproval_id: res.preapprovalId,
    estado_mp: res.estado,
    duplicado: res.duplicado,
  });
};
