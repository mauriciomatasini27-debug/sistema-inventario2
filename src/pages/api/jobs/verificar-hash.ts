import type { APIRoute } from "astro";
import { leerVarEntorno } from "../../../lib/env.js";
import { ejecutarVerificacionHash } from "../../../jobs/verificar-hash.js";

export const prerender = false;

export const POST: APIRoute = async ({ request }) => {
  const secret = leerVarEntorno("JOBS_SECRET");
  if (!secret || request.headers.get("X-Job-Secret") !== secret) {
    return Response.json({ error: "no autorizado" }, { status: 403 });
  }
  const r = ejecutarVerificacionHash(new Date());
  return Response.json(r, { status: 200 });
};
