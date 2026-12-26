import type { APIRoute } from "astro";
import { resolverRolEfectivo } from "../../../lib/control.js";
import { BaseNoDisponible } from "../../../lib/server-db.js";
import { leerResumenProductos } from "../../../lib/repos/productos-resumen.js";

export const prerender = false;

export const GET: APIRoute = async ({ request }) => {
  const rolEfectivo = resolverRolEfectivo(request);
  const esDueno = rolEfectivo.estado === "sesion" ? rolEfectivo.rol === "dueno" : true;
  try {
    const { resumen, fuente } = await leerResumenProductos();
    return Response.json(
      {
        total_productos: resumen.totalProductos,
        precios_pendientes: esDueno ? resumen.preciosPendientes : 0,
        stock_inicial_pendiente: esDueno ? resumen.stockInicialPendiente : 0,
        alertas_stock_bajo: resumen.alertasStockBajo,
        fuente,
      },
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
