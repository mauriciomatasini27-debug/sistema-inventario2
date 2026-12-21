// P10-91: cancela una preaprobación (suscripción) de Mercado Pago al cerrar la
// cuenta, sin devolución: solo corta los cobros futuros. Archivo propio para no
// pisar el trabajo de cobro de MP (P1-91) en planes.ts/proveedor.ts.
// API: PUT /preapproval/{id} con status "cancelled".

import { leerVarEntorno } from "../../lib/env.js";

const MP_PREAPPROVAL_URL = "https://api.mercadopago.com/preapproval";

export type ResultadoCancelacionMp =
  | { readonly ok: true; readonly modo: "simulado" | "mercadopago"; readonly preapprovalId: string }
  | { readonly ok: false; readonly motivo: "sin_credenciales" | "red" | "http"; readonly preapprovalId: string };

export async function cancelarPreaprobacionMercadoPago(args: {
  readonly preapprovalId: string;
  readonly accessToken?: string | undefined;
  readonly fetchImpl?: typeof fetch | undefined;
}): Promise<ResultadoCancelacionMp> {
  const id = args.preapprovalId;
  // P10-91: las preaprobaciones de ejemplo (COBRO-EJEMPLO) son simuladas, MP no las conoce.
  if (id.startsWith("sim-")) return { ok: true, modo: "simulado", preapprovalId: id };
  const token = (args.accessToken ?? leerVarEntorno("MP_ACCESS_TOKEN")).trim();
  if (!token) return { ok: false, motivo: "sin_credenciales", preapprovalId: id };
  const fetchFn = args.fetchImpl ?? fetch;
  const signal =
    !args.fetchImpl && typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function"
      ? AbortSignal.timeout(15_000)
      : undefined;
  try {
    const res = await fetchFn(`${MP_PREAPPROVAL_URL}/${encodeURIComponent(id)}`, {
      method: "PUT",
      headers: { Authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({ status: "cancelled" }),
      ...(signal ? { signal } : {}),
    });
    if (!res.ok) {
      let body = "";
      try {
        if (typeof res.text === "function") body = (await res.text()).slice(0, 500);
      } catch {
        body = "";
      }
      console.error("[mp] cancelar_preapproval http", { status: res.status, preapprovalId: id, body });
      return { ok: false, motivo: "http", preapprovalId: id };
    }
    return { ok: true, modo: "mercadopago", preapprovalId: id };
  } catch (error) {
    const detalle = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
    console.error("[mp] cancelar_preapproval red", { preapprovalId: id, error: detalle });
    return { ok: false, motivo: "red", preapprovalId: id };
  }
}
