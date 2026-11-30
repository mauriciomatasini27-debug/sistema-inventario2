import type { APIRoute } from "astro";
import { z } from "zod";
import { exigirOnlineParaSensible } from "../../../lib/offline-gate.js";
import {
  cargarPreviaRecalculoMarkup,
  recalcularPreciosMarkupFijo,
  type LineaRecalculoMarkupConNombre,
} from "../../../lib/repos/precios.js";
import { BaseNoDisponible } from "../../../lib/server-db.js";
import { exigirDueno } from "./_auth.js";

export const prerender = false;

const MENSAJE_SOLO_DUENO = "solo el dueño puede configurar precios";
const MENSAJE_SIN_CONEXION = "Necesitás conexión para cambiar la configuración";

const postSchema = z.object({
  confirmado: z.literal(true),
  motivo: z.string().min(1).max(200).optional(),
});

function lineaHttp(linea: LineaRecalculoMarkupConNombre) {
  return {
    sku: linea.sku,
    nombre: linea.nombre,
    modo: linea.modo,
    incluido: linea.incluido,
    motivo: linea.motivo,
    costo_centavos: Number(linea.costoCentavos),
    precio_actual_centavos: Number(linea.precioActualCentavos),
    nuevo_centavos: linea.nuevoCentavos === null ? null : Number(linea.nuevoCentavos),
  };
}

export const GET: APIRoute = async ({ request }) => {
  const auth = exigirDueno(request, MENSAJE_SOLO_DUENO);
  if (!auth.ok) return auth.res;
  try {
    const previa = await cargarPreviaRecalculoMarkup();
    return Response.json({
      markup_defecto_bp: previa.settings.markupDefectoBp,
      paso_centavos: Number(previa.settings.pasoCentavos),
      incluidos: previa.incluidos,
      omitidos: previa.omitidos,
      lineas: previa.lineas.map(lineaHttp),
      fuente: previa.fuente,
    });
  } catch (e) {
    if (e instanceof BaseNoDisponible) {
      return Response.json({ error: "base_no_disponible" }, { status: 503 });
    }
    throw e;
  }
};

export const POST: APIRoute = async ({ request }) => {
  const auth = exigirDueno(request, MENSAJE_SOLO_DUENO);
  if (!auth.ok) return auth.res;
  const key = request.headers.get("Idempotency-Key") ?? "";
  if (!key) return Response.json({ error: "falta Idempotency-Key" }, { status: 422 });
  const online = exigirOnlineParaSensible(request, "topes") === null;
  if (!online) {
    return Response.json({ error: MENSAJE_SIN_CONEXION }, { status: 403 });
  }
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "json invalido" }, { status: 422 });
  }
  const parsed = postSchema.safeParse(body);
  if (!parsed.success) return Response.json({ error: parsed.error.flatten() }, { status: 422 });
  try {
    const r = await recalcularPreciosMarkupFijo({
      idempotencyKey: key,
      confirmado: parsed.data.confirmado,
      online,
      rol: "dueno",
      creadoPor: auth.quien,
      ahoraIso: new Date().toISOString(),
      ...(parsed.data.motivo !== undefined ? { motivo: parsed.data.motivo } : {}),
    });
    if (!r.ok) {
      if (r.codigo === "CLAVE_REPETIDA") {
        return Response.json({ error: r.error }, { status: 409 });
      }
      return Response.json({ error: r.error }, { status: r.status });
    }
    return Response.json(
      {
        ajuste_id: r.ajusteId,
        recalculados: r.recalculados,
        omitidos: r.omitidos,
        lineas: r.lineas.map(lineaHttp),
        fuente: r.fuente,
      },
      { status: 201 },
    );
  } catch (e) {
    if (e instanceof BaseNoDisponible) {
      return Response.json({ error: "base_no_disponible" }, { status: 503 });
    }
    throw e;
  }
};
