import type { APIRoute } from "astro";
import { jsonError } from "../../../lib/control.js";
import { actualizarActivoRemitenteIngesta } from "../../../lib/repos/gmail-ingesta.js";
import { BaseNoDisponible } from "../../../lib/server-db.js";
import { exigirDuenoDeRequest } from "../../../lib/tenant-context.js";

export const prerender = false;

interface CuerpoRemitente {
  readonly filtro_id?: unknown;
  readonly activo?: unknown;
}

export const PATCH: APIRoute = async ({ request }) => {
  const acceso = exigirDuenoDeRequest(request);
  if (!acceso.ok) return acceso.respuesta;

  let cuerpo: CuerpoRemitente;
  try {
    cuerpo = (await request.json()) as CuerpoRemitente;
  } catch {
    return jsonError("El cuerpo no es JSON válido.", 422);
  }
  const filtroId = typeof cuerpo.filtro_id === "string" ? cuerpo.filtro_id.trim() : "";
  if (!filtroId || typeof cuerpo.activo !== "boolean") {
    return jsonError("Faltan filtro_id o activo.", 422);
  }

  try {
    const ok = await actualizarActivoRemitenteIngesta({
      tenantId: acceso.tenantId,
      filtroId,
      activo: cuerpo.activo,
      actor: acceso.ctx.googleSub,
    });
    if (!ok) return jsonError("No encontramos ese remitente.", 404);
    return Response.json(
      { ok: true, filtro_id: filtroId, activo: cuerpo.activo },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (e) {
    if (e instanceof BaseNoDisponible) {
      return Response.json(
        { error: "base_no_disponible" },
        { status: 503, headers: { "Cache-Control": "no-store" } },
      );
    }
    throw e;
  }
};
