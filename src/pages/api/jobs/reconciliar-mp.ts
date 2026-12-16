import type { APIRoute } from "astro";
import { leerVarEntorno } from "../../../lib/env.js";
import { reconciliarPreapprovalsPendientesYGracia } from "../../../modules/planes/reconciliar-mp.js";

export const prerender = false;

export const POST: APIRoute = async ({ request }) => {
  const secret = leerVarEntorno("JOBS_SECRET");
  if (!secret || request.headers.get("X-Job-Secret") !== secret) {
    return Response.json({ error: "no autorizado" }, { status: 403 });
  }
  const resumen = await reconciliarPreapprovalsPendientesYGracia({ origenUrl: request.url });
  return Response.json(resumen, { status: 200 });
};
