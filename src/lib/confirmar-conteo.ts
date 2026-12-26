import { z } from "zod";
import { resolverRolEfectivo } from "./control.js";
import { BaseNoDisponible } from "./server-db.js";
import { confirmarConteo } from "./repos/stock.js";

const jsonNoStore = (data: unknown, status = 200): Response =>
  Response.json(data, { status, headers: { "Cache-Control": "no-store" } });

const confirmarSchema = z.object({
  rol: z.enum(["empleado", "dueno"]),
  confirmado_por: z.string().min(1).max(128),
  motivo: z.string().max(280).optional(),
});

// Via unica CAT-S6 para PATCH /api/counts?id= y POST /api/counts/:id/confirmar.
// Empleado => listo_revisar (sin mover stock); dueño => confirmado + AJUSTE_CONTEO
// con motivo obligatorio. Mapea a 200 / 404 / 422 / 503.
export async function manejarConfirmarConteo(request: Request, id: string): Promise<Response> {
  const rolEfectivo = resolverRolEfectivo(request);
  if (rolEfectivo.estado === "sin_permiso") return jsonNoStore({ error: "sin_permiso" }, 403);
  if (!id) return jsonNoStore({ error: "falta id" }, 422);
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonNoStore({ error: "json invalido" }, 422);
  }
  const parsed = confirmarSchema.safeParse(body);
  if (!parsed.success) return jsonNoStore({ error: parsed.error.flatten() }, 422);
  const rolReal = rolEfectivo.estado === "sesion" ? rolEfectivo.rol : parsed.data.rol;
  let r: Awaited<ReturnType<typeof confirmarConteo>>;
  try {
    r = await confirmarConteo({
      id,
      rol: rolReal,
      confirmadoPor: parsed.data.confirmado_por,
      ...(rolReal === "dueno" && parsed.data.motivo !== undefined ? { motivo: parsed.data.motivo } : {}),
    });
  } catch (e) {
    if (e instanceof BaseNoDisponible) return jsonNoStore({ error: "base_no_disponible" }, 503);
    throw e;
  }
  if (!r.ok) {
    if (r.codigo === "DESCONOCIDO") return jsonNoStore({ error: "desconocido" }, 404);
    return jsonNoStore({ error: "confirmar exige motivo" }, 422);
  }
  if (r.estado === "listo_revisar") return jsonNoStore({ id, estado: "listo_revisar" });
  return jsonNoStore({ id, estado: "confirmado", motivo: parsed.data.motivo });
}
