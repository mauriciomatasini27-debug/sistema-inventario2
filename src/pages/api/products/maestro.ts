import type { APIRoute } from "astro";
import { resolverRolEfectivo } from "../../../lib/control.js";
import {
  buscarEnCatalogoMaestroPorCodigo,
  buscarEnCatalogoMaestroPorTexto,
  normalizarGtin14,
} from "../../../lib/repos/catalogo-maestro.js";

export const prerender = false;

export const GET: APIRoute = async ({ request, url }) => {
  const rolEfectivo = resolverRolEfectivo(request);
  if (rolEfectivo.estado === "sin_permiso") {
    return Response.json({ error: "No tenés permiso en este comercio." }, { status: 403 });
  }
  const q = (url.searchParams.get("q") ?? "").trim();
  const limiteRaw = Number(url.searchParams.get("limit") ?? "12");
  const limite = Number.isInteger(limiteRaw) && limiteRaw >= 1 && limiteRaw <= 25 ? limiteRaw : 12;

  if (q.length < 2) {
    return Response.json({ items: [] });
  }

  const porCodigo = normalizarGtin14(q) ? await buscarEnCatalogoMaestroPorCodigo(q) : null;
  const lista = porCodigo ? [porCodigo] : await buscarEnCatalogoMaestroPorTexto(q, limite);

  return Response.json({
    items: lista.map((sug) => ({
      ean: sug.ean,
      nombre: sug.nombre,
      marca: sug.marca,
      descripcion_completa: sug.descripcionCompleta,
      sector: sug.sector,
      contenido_neto: sug.contenidoNeto,
      controla_vencimiento: sug.controlaVencimiento,
      por_peso: sug.porPeso,
      fuente: sug.fuente,
    })),
    atribucion: {
      sepa: "Precios Claros - Base SEPA (CC BY 4.0)",
      off: "Open Food Facts (ODbL 1.0)",
    },
  });
};
