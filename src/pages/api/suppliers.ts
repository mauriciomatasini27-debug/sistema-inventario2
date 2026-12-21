import type { APIRoute } from "astro";
import { supplierInputSchema } from "../../modules/purchases/proveedores.js";
import { BaseNoDisponible } from "../../lib/server-db.js";
import { altaProveedor, listarProveedores } from "../../lib/repos/proveedores.js";
import { filtrarTexto, listaQuerySchema, paginar } from "../../lib/lista-paginada.js";
import { resolverRolEfectivo, resolverSesion } from "../../lib/control.js";
import { tenantDeRequest } from "../../lib/tenant-context.js";
import { intentarExtenderTrialComercioSeguro } from "../../lib/trial-extension-comercio.js";

export const prerender = false;

// ?limit= (default 20, tope 50) y ?cursor= offset. DB primero; en single sin
// base cae a memoria; en multi sin base el repo propaga BaseNoDisponible -> 503.
export const GET: APIRoute = async ({ url }) => {
  const parsed = listaQuerySchema.safeParse({
    q: url.searchParams.get("q") ?? undefined,
    limit: url.searchParams.get("limit") ?? undefined,
    cursor: url.searchParams.get("cursor") ?? undefined,
  });
  if (!parsed.success) return Response.json({ error: parsed.error.flatten() }, { status: 422 });
  let leidos: Awaited<ReturnType<typeof listarProveedores>>;
  try {
    leidos = await listarProveedores();
  } catch (e) {
    if (e instanceof BaseNoDisponible) return Response.json({ error: "base_no_disponible" }, { status: 503 });
    throw e;
  }
  const filtrados = filtrarTexto(leidos.proveedores, parsed.data.q, (p) => [p.nombre, p.cuit]);
  const { items, next_cursor } = paginar(filtrados, parsed.data);
  return Response.json({ items, next_cursor, fuente: leidos.fuente });
};

// POST /api/suppliers — alta de proveedor (FP). 409 si el CUIT ya existe.
// PERS2-S7: DB-first en el repo de proveedores (pre-check por CUIT +
// onConflictDoNothing con relectura; espejo memoria tras el insert).
export const POST: APIRoute = async ({ request }) => {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "json invalido" }, { status: 422 });
  }
  const parsed = supplierInputSchema.safeParse(body);
  if (!parsed.success) return Response.json({ error: parsed.error.flatten() }, { status: 422 });
  const rolEfectivo = resolverRolEfectivo(request);
  if (rolEfectivo.estado === "sin_permiso") {
    return Response.json({ error: "No tenés permiso en este comercio." }, { status: 403 });
  }
  const b = parsed.data;
  let r: Awaited<ReturnType<typeof altaProveedor>>;
  try {
    r = await altaProveedor({
      cuit: b.cuit,
      nombre: b.nombre,
      ...(b.email !== undefined ? { email: b.email } : {}),
      ...(b.telefono !== undefined ? { telefono: b.telefono } : {}),
      ahoraIso: new Date().toISOString(),
    });
  } catch (e) {
    if (e instanceof BaseNoDisponible) return Response.json({ error: "base_no_disponible" }, { status: 503 });
    throw e;
  }
  if (!r.ok) {
    if (r.codigo === "CUIT_EXISTE") return Response.json({ error: r.error }, { status: 409 });
    return Response.json({ error: r.error }, { status: 422 });
  }
  const ses = resolverSesion(request);
  const tenantRes = tenantDeRequest(request);
  const headerTenant = request.headers.get("X-Tenant-Id")?.trim() || null;
  const tenantId =
    headerTenant && tenantRes.ok
      ? tenantRes.tenantId
      : (ses?.tenantId ?? (tenantRes.ok ? tenantRes.tenantId : null));
  if (tenantId && rolEfectivo.estado === "sesion" && rolEfectivo.rol === "dueno") {
    await intentarExtenderTrialComercioSeguro(tenantId);
  }
  if (r.fuente === "db") return Response.json({ supplier_id: r.supplierId, cuit: r.cuit, fuente: "db" }, { status: 201 });
  return Response.json({ supplier_id: r.supplierId, cuit: r.cuit }, { status: 201 });
};
