import type { APIRoute } from "astro";
import { eq } from "drizzle-orm";
import { fiscalSettings } from "../../../db/schema-fiscal.js";
import {
  construirResumenComprobante,
  renderComprobanteHtmlA4,
  type DatosEmisorComprobante,
} from "../../../lib/fiscal-comprobante.js";
import { generarComprobantePdfA4, generarQrDataUrl } from "../../../lib/fiscal-pdf.js";
import { buscarFiscalDocPorId } from "../../../lib/repos/fiscal.js";
import { BaseNoDisponible, intentarLeer } from "../../../lib/server-db.js";
import { tenantDeRequest } from "../../../lib/tenant-context.js";
import { leerCadenaFiscal } from "../../../modules/fiscal/version-settings.js";

export const prerender = false;

function textoNoVacio(v: string | null | undefined): string | undefined {
  const limpio = v?.trim();
  return limpio ? limpio : undefined;
}

async function resolverDatosEmisor(tenantId: string, ptoVtaFallback: string): Promise<DatosEmisorComprobante> {
  const cadena = leerCadenaFiscal(tenantId);
  const vigente = cadena.versiones.at(-1)?.ficha ?? null;
  const fila = await intentarLeer(async (db) => {
    const filas = await db.select().from(fiscalSettings).where(eq(fiscalSettings.tenantId, tenantId)).limit(1);
    return filas[0] ?? null;
  }, tenantId);
  return {
    cuit: fila?.cuit ?? vigente?.cuit ?? "00000000000",
    razon_social: textoNoVacio(fila?.razonSocial) ?? textoNoVacio(vigente?.razon_social) ?? "Comercio",
    domicilio: textoNoVacio(fila?.domicilioComercial) ?? textoNoVacio(vigente?.domicilio) ?? "Domicilio comercial no informado",
    condicion_iva: fila?.condicionIva ?? vigente?.condicion_iva ?? "monotributo",
    inicio_actividades: textoNoVacio(fila?.inicioActividades) ?? textoNoVacio(vigente?.inicio_actividades) ?? "",
    pto_vta: fila?.puntoVenta ?? vigente?.pto_vta ?? ptoVtaFallback,
    iibb: fila ? (textoNoVacio(fila.ingresosBrutos) ?? null) : (textoNoVacio(vigente?.iibb) ?? null),
  };
}

export const GET: APIRoute = async ({ request, url }) => {
  const t = tenantDeRequest(request);
  if (!t.ok) return t.respuesta;

  const id = (url.searchParams.get("id") ?? "").trim();
  if (!id || id.length > 128) return Response.json({ error: "id de comprobante inválido" }, { status: 422 });

  const formato = (url.searchParams.get("formato") ?? "html").trim().toLowerCase();
  if (formato !== "html" && formato !== "pdf") {
    return Response.json({ error: "formato no soportado" }, { status: 422 });
  }

  const doc = await buscarFiscalDocPorId(id, t.tenantId);
  if (!doc) return Response.json({ error: "comprobante no encontrado" }, { status: 404 });

  let emisor: DatosEmisorComprobante;
  try {
    emisor = await resolverDatosEmisor(t.tenantId, doc.pto_vta);
  } catch (err) {
    if (err instanceof BaseNoDisponible) {
      return Response.json({ error: "base_no_disponible" }, { status: 503 });
    }
    throw err;
  }
  const resumen = construirResumenComprobante(doc, emisor);

  if (formato === "pdf") {
    const pdf = await generarComprobantePdfA4(resumen, emisor);
    const descargar = url.searchParams.get("descargar") === "1";
    const codigoLimpio = resumen.codigoTipo.replace(/[^0-9A-Za-z-]/g, "");
    const numeroLimpio = resumen.numeroCompleto.replace(/[^0-9A-Za-z-]/g, "");
    const nombre = `comprobante-${codigoLimpio}-${numeroLimpio}.pdf`;
    return new Response(new Uint8Array(pdf), {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `${descargar ? "attachment" : "inline"}; filename="${nombre}"`,
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
        "Referrer-Policy": "no-referrer",
      },
    });
  }

  const qrDataUrl = resumen.qrUrl ? await generarQrDataUrl(resumen.qrUrl) : null;
  const html = renderComprobanteHtmlA4(resumen, emisor, qrDataUrl);
  return new Response(html, {
    status: 200,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
      "Content-Security-Policy":
        "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
    },
  });
};
