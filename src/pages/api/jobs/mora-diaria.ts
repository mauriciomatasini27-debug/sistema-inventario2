import type { APIRoute } from "astro";
import { leerVarEntorno } from "../../../lib/env.js";
import { ejecutarMoraDiaria } from "../../../jobs/mora-diaria.js";

export const prerender = false;

export const POST: APIRoute = async ({ request }) => {
  const secret = leerVarEntorno("JOBS_SECRET");
  if (!secret || request.headers.get("X-Job-Secret") !== secret) {
    return Response.json({ error: "no autorizado" }, { status: 403 });
  }
  const r = await ejecutarMoraDiaria(new Date());
  return Response.json(r, { status: 200 });
};
