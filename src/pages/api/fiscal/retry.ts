import type { APIRoute } from "astro";
import { fiscalRetrySchema } from "../../../lib/validation.js";
import {
  buscarFiscalDocPorId,
  reencolarDoc,
} from "../../../lib/repos/fiscal.js";
import { exigirFacturacionArca } from "../../../lib/fiscal-gate.js";
import { esModoAisladoPorTenant } from "../../../lib/tenant-mode.js";
import { exigirDuenoDeRequest } from "../../../lib/tenant-context.js";
import { CONDICIONES_IVA_RECEPTOR, validar_cuit, validar_dni } from "../../../modules/fiscal/fiscal.js";

export const prerender = false;

function validarDocNroRetry(docNro: string): string | null {
  const limpio = docNro.replace(/\D/g, "");
  if (limpio.length === 11) return validar_cuit(limpio) ? limpio : null;
  if (limpio.length === 7 || limpio.length === 8) return validar_dni(limpio) ? limpio : null;
  return null;
}

function condIvaCompatibleConCbte(condId: number, cbteTipo: string): boolean {
  const fila = CONDICIONES_IVA_RECEPTOR.find((c) => c.id === condId);
  if (!fila) return false;
  if (cbteTipo === "1" || cbteTipo === "2" || cbteTipo === "3") return fila.clases === "A/M/C";
  if (cbteTipo === "6" || cbteTipo === "7" || cbteTipo === "8") return fila.clases === "B/C";
  return true;
}

// espejo memoria; sin base queda en memoria como antes.
export const POST: APIRoute = async ({ request }) => {
  const sinPlan = await exigirFacturacionArca();
  if (sinPlan) return sinPlan;
  let tenantAutorizado: string | undefined;
  if (esModoAisladoPorTenant()) {
    const dueno = exigirDuenoDeRequest(request);
    if (!dueno.ok) return dueno.respuesta;
    tenantAutorizado = dueno.tenantId;
  }
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "json invalido" }, { status: 422 });
  }
  const parsed = fiscalRetrySchema.safeParse(body);
  if (!parsed.success) return Response.json({ error: parsed.error.flatten() }, { status: 422 });
  const b = parsed.data;
  let docNroValidado: string | undefined;
  if (b.correccion_doc_nro !== undefined) {
    const v = validarDocNroRetry(b.correccion_doc_nro);
    if (!v) return Response.json({ error: "DNI o CUIT inválido" }, { status: 422 });
    docNroValidado = v;
  }
  const corr = {
    ...(docNroValidado !== undefined ? { docNro: docNroValidado } : {}),
    ...(b.correccion_cond_iva !== undefined ? { condIva: String(b.correccion_cond_iva) } : {}),
  };

  const doc = await buscarFiscalDocPorId(b.fiscal_document_id, tenantAutorizado);
  if (!doc) return Response.json({ error: "documento inexistente" }, { status: 404 });
  if (doc.no_facturar) return Response.json({ error: "cerrado como no facturar" }, { status: 422 });
  if (doc.estado !== "rechazado" && doc.estado !== "pendiente" && doc.estado !== "en_espera_de_datos") {
    return Response.json({ error: `estado ${doc.estado} no reintentable` }, { status: 422 });
  }
  if (
    doc.estado === "en_espera_de_datos" &&
    (doc.doc_tipo === "99" || !doc.doc_nro || doc.doc_nro === "0") &&
    docNroValidado === undefined
  ) {
    return Response.json({ error: "Indicá un DNI o CUIT válido para emitir este comprobante." }, { status: 422 });
  }
  if (b.correccion_cond_iva !== undefined && !condIvaCompatibleConCbte(b.correccion_cond_iva, doc.cbte_tipo)) {
    return Response.json({ error: "Condición frente al IVA incompatible con la clase del comprobante." }, { status: 422 });
  }

  const r = await reencolarDoc(b.fiscal_document_id, corr, tenantAutorizado);
  if (!r.ok) {
    if (r.codigo === "inexistente") return Response.json({ error: "documento inexistente" }, { status: 404 });
    if (r.codigo === "no-facturar") return Response.json({ error: "cerrado como no facturar" }, { status: 422 });
    return Response.json({ error: `estado ${r.doc?.estado} no reintentable` }, { status: 422 });
  }
  return Response.json({ fiscal_estado: "pendiente", intentos: r.doc.intentos }, { status: 200 });
};
