import type { APIRoute } from "astro";
import { z } from "zod";
import { guardarProductMarkup, leerProductMarkup } from "../../../lib/repos/precios.js";
import { BaseNoDisponible } from "../../../lib/server-db.js";
import { MARKUP_MAX_BP, MARKUP_MIN_BP } from "../../../modules/pricing/precios.js";
import { exigirDueno } from "./_auth.js";

export const prerender = false;

const MENSAJE_SOLO_DUENO = "solo el dueño puede ver o configurar markup por producto";

const putMarkupSchema = z.object({
  sku: z.string().min(1).max(64),
  modo: z.enum(["markup_fijo", "manual"]),
  markup_bp: z.number().int().min(MARKUP_MIN_BP).max(MARKUP_MAX_BP).nullable().optional(),
  precio_manual_centavos: z.number().int().min(0).nullable().optional(),
});

export const GET: APIRoute = async ({ request, url }) => {
  const auth = exigirDueno(request, MENSAJE_SOLO_DUENO);
  if (!auth.ok) return auth.res;
  const sku = (url.searchParams.get("sku") ?? "").trim().toUpperCase();
  if (!sku) return Response.json({ error: "falta sku" }, { status: 422 });
  try {
    const m = await leerProductMarkup(sku);
    return Response.json({
      sku: m.sku,
      modo: m.modo,
      markup_bp: m.markupBp,
      precio_manual_centavos: m.precioManualCentavos !== null ? Number(m.precioManualCentavos) : null,
    });
  } catch (e) {
    if (e instanceof BaseNoDisponible) return Response.json({ error: "base_no_disponible" }, { status: 503 });
    throw e;
  }
};

export const PUT: APIRoute = async ({ request }) => {
  const auth = exigirDueno(request, MENSAJE_SOLO_DUENO);
  if (!auth.ok) return auth.res;
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "json invalido" }, { status: 422 });
  }
  const parsed = putMarkupSchema.safeParse(body);
  if (!parsed.success) return Response.json({ error: parsed.error.flatten() }, { status: 422 });
  const b = parsed.data;
  if (b.modo === "markup_fijo" && (b.markup_bp === undefined || b.markup_bp === null)) {
    return Response.json({ error: "markup_fijo requiere markup_bp" }, { status: 422 });
  }
  try {
    const r = await guardarProductMarkup({
      sku: b.sku,
      modo: b.modo,
      markupBp: b.modo === "markup_fijo" ? (b.markup_bp ?? null) : null,
      precioManualCentavos:
        b.modo === "manual" && b.precio_manual_centavos !== undefined && b.precio_manual_centavos !== null
          ? BigInt(b.precio_manual_centavos)
          : null,
    });
    return Response.json({
      sku: r.ficha.sku,
      modo: r.ficha.modo,
      markup_bp: r.ficha.markupBp,
      precio_manual_centavos: r.ficha.precioManualCentavos !== null ? Number(r.ficha.precioManualCentavos) : null,
      fuente: r.fuente,
    });
  } catch (e) {
    if (e instanceof BaseNoDisponible) return Response.json({ error: "base_no_disponible" }, { status: 503 });
    throw e;
  }
};
