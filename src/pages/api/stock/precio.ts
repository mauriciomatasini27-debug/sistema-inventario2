import type { APIRoute } from "astro";
import { z } from "zod";
import { control } from "../../../lib/store.js";
import { jsonError, membershipActiva, resolverSesion, type ContextoAuth } from "../../../lib/control.js";
import { BaseNoDisponible } from "../../../lib/server-db.js";
import { guardarPrecioPendiente, listarPendientesPrecio } from "../../../lib/repos/precio-pendiente.js";
import { MARKUP_MAX_BP, MARKUP_MIN_BP } from "../../../modules/pricing/precios.js";

export const prerender = false;

function tenantDeSesion(ctx: ContextoAuth): string | null {
  if (ctx.tenantId && control.tenants.has(ctx.tenantId)) return ctx.tenantId;
  const activas = [...control.memberships.values()].filter(
    (m) => m.googleSub === ctx.googleSub && m.estado === "activo" && control.tenants.has(m.tenantId),
  );
  return activas.length === 1 ? activas[0]!.tenantId : null;
}

type DuenoResuelto =
  | { ok: true; tenantId: string; actor: string }
  | { ok: false; respuesta: Response };

function exigirDueno(request: Request): DuenoResuelto {
  const ctx = resolverSesion(request);
  if (!ctx) return { ok: false, respuesta: jsonError("Iniciá sesión con Google para continuar.", 403) };
  const tenantId = tenantDeSesion(ctx);
  if (!tenantId) return { ok: false, respuesta: jsonError("No tenés permiso en este comercio.", 403) };
  const m = membershipActiva(tenantId, ctx.googleSub);
  if (!m || m.rol !== "dueno") {
    return { ok: false, respuesta: jsonError("Solo el Dueño puede completar precios.", 403) };
  }
  return { ok: true, tenantId, actor: ctx.googleSub };
}

const precioSchema = z.object({
  sku: z.string().trim().min(1).max(120),
  precio_centavos: z.number().int().min(1).max(999_999_999),
  costo_centavos: z.number().int().min(0).nullable().optional(),
  modo_precio: z.enum(["markup_fijo", "manual"]).optional(),
  markup_bp: z.number().int().min(MARKUP_MIN_BP).max(MARKUP_MAX_BP).optional(),
});

export const GET: APIRoute = async ({ request }) => {
  const auth = exigirDueno(request);
  if (!auth.ok) return auth.respuesta;
  try {
    return Response.json(await listarPendientesPrecio({ ahora: new Date() }));
  } catch (e) {
    if (e instanceof BaseNoDisponible) return Response.json({ error: "base_no_disponible" }, { status: 503 });
    throw e;
  }
};

export const POST: APIRoute = async ({ request }) => {
  const auth = exigirDueno(request);
  if (!auth.ok) return auth.respuesta;
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "json invalido" }, { status: 422 });
  }
  const parsed = precioSchema.safeParse(body);
  if (!parsed.success) return Response.json({ error: parsed.error.flatten() }, { status: 422 });
  try {
    const r = await guardarPrecioPendiente(parsed.data.sku, parsed.data.precio_centavos, auth.actor, {
      ...(parsed.data.costo_centavos !== undefined ? { costoCentavos: parsed.data.costo_centavos } : {}),
      ...(parsed.data.modo_precio !== undefined ? { modoPrecio: parsed.data.modo_precio } : {}),
      ...(parsed.data.markup_bp !== undefined ? { markupBp: parsed.data.markup_bp } : {}),
    });
    if (!r.ok) {
      const status = r.codigo === "NO_PENDIENTE" ? 409 : 422;
      return Response.json({ error: r.codigo }, { status });
    }
    return Response.json({ ok: true });
  } catch (e) {
    if (e instanceof BaseNoDisponible) return Response.json({ error: "base_no_disponible" }, { status: 503 });
    throw e;
  }
};
