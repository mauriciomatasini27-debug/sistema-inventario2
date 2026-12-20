import type { APIRoute } from "astro";
import { syncPullQuerySchema } from "../../../lib/validation.js";
import { resolverRolEfectivo } from "../../../lib/control.js";
import { BaseNoDisponible } from "../../../lib/server-db.js";
import { leerLote } from "../../../lib/repos/sync.js";

export const prerender = false;

// viva el catálogo (stock, prices y codes) sale de products y product_codes (ADR-0081, P1-58).
// Sin DB o ante error, la vía memoria histórica resuelve igual que antes.
// propaga BaseNoDisponible y responde 503.

export const GET: APIRoute = async ({ request }) => {
  const url = new URL(request.url);
  const parsed = syncPullQuerySchema.safeParse({
    cursor: url.searchParams.get("cursor") ?? "0",
    limite: url.searchParams.get("limite") ?? "50",
  });
  if (!parsed.success) return Response.json({ error: parsed.error.flatten() }, { status: 422 });

  const limite = Math.min(parsed.data.limite, 50);
  const start = Number(parsed.data.cursor);
  if (!Number.isSafeInteger(start) || start < 0) {
    return Response.json({ error: "cursor inválido" }, { status: 422 });
  }

  try {
    const rolEf = resolverRolEfectivo(request);
    const esDueno = rolEf.estado === "legado" || (rolEf.estado === "sesion" && rolEf.rol === "dueno");
    const lote = await leerLote(start, limite, { incluirRecomendacion: esDueno });
    return Response.json(
      {
        movimientos: lote.movimientos,
        cursor_nuevo: lote.cursorNuevo,
        mappings: lote.mappings,
        catalogo: lote.catalogo,
        total: lote.total,
        ...(lote.fuente === "db" ? { fuente: "db" } : {}),
      },
      { status: 200 },
    );
  } catch (e) {
    if (e instanceof BaseNoDisponible) return Response.json({ error: "base_no_disponible" }, { status: 503 });
    throw e;
  }
};
