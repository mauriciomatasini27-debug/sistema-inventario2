import type { APIRoute } from "astro";
import { z } from "zod";
import {
  leerCostoReferencia,
  listarHistorialCostos,
  registrarCostoProducto,
} from "../../../lib/repos/precios.js";
import { BaseNoDisponible } from "../../../lib/server-db.js";
import { exigirDueno } from "./_auth.js";

export const prerender = false;

const MENSAJE_SOLO_DUENO = "solo el dueño puede ver o registrar costos";

const postCostSchema = z.object({
  sku: z.string().min(1).max(64),
  costo_centavos: z.number().int().min(0),
  precio_vigente_centavos: z.number().int().min(0),
  motivo: z.string().min(1).max(160),
});

export const GET: APIRoute = async ({ request, url }) => {
  const auth = exigirDueno(request, MENSAJE_SOLO_DUENO);
  if (!auth.ok) return auth.res;
  const sku = (url.searchParams.get("sku") ?? "").trim().toUpperCase();
  if (!sku) return Response.json({ error: "falta sku" }, { status: 422 });
  try {
    const [costoRef, historial] = await Promise.all([
      leerCostoReferencia(sku),
      listarHistorialCostos(sku),
    ]);
    return Response.json({
      sku,
      costo_referencia_centavos: Number(costoRef),
      historial: historial.map((h) => ({
        id: h.id,
        sku: h.sku,
        costo_centavos: Number(h.costoCentavos),
        precio_vigente_centavos: Number(h.precioVigenteCentavos),
        motivo: h.motivo,
        creado_por: h.creadoPor,
        created_at: h.createdAt,
      })),
    });
  } catch (e) {
    if (e instanceof BaseNoDisponible) return Response.json({ error: "base_no_disponible" }, { status: 503 });
    throw e;
  }
};

export const POST: APIRoute = async ({ request }) => {
  const auth = exigirDueno(request, MENSAJE_SOLO_DUENO);
  if (!auth.ok) return auth.res;
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "json invalido" }, { status: 422 });
  }
  const parsed = postCostSchema.safeParse(body);
  if (!parsed.success) return Response.json({ error: parsed.error.flatten() }, { status: 422 });
  const b = parsed.data;
  try {
    const r = await registrarCostoProducto({
      sku: b.sku,
      costoCentavos: BigInt(b.costo_centavos),
      precioVigenteCentavos: BigInt(b.precio_vigente_centavos),
      motivo: b.motivo,
      creadoPor: auth.quien,
    });
    return Response.json({ id: r.id, fuente: r.fuente }, { status: 201 });
  } catch (e) {
    if (e instanceof BaseNoDisponible) return Response.json({ error: "base_no_disponible" }, { status: 503 });
    throw e;
  }
};
