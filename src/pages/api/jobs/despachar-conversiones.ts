import type { APIRoute } from "astro";
import { leerVarEntorno } from "../../../lib/env.js";
import { despacharConversionesMetaCapi } from "../../../modules/ventas/despachar-meta-capi.js";

export const prerender = false;

export const POST: APIRoute = async ({ request }) => {
  const secret = leerVarEntorno("JOBS_SECRET");
  if (!secret || request.headers.get("X-Job-Secret") !== secret) {
    return Response.json({ error: "no autorizado" }, { status: 403 });
  }
  const resumen = await despacharConversionesMetaCapi();
  if (resumen.error === "sin_credenciales") {
    return Response.json(resumen, { status: 503 });
  }
  return Response.json(resumen, { status: 200 });
};
