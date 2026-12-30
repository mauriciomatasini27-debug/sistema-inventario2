import type { APIRoute } from "astro";
import { leerVarEntorno } from "../../../lib/env.js";
import { BaseNoDisponible } from "../../../lib/server-db.js";
import { despacharConversionesGoogleDataManager } from "../../../modules/ventas/despachar-google-data-manager.js";
import { despacharConversionesMetaCapi } from "../../../modules/ventas/despachar-meta-capi.js";

export const prerender = false;

export const POST: APIRoute = async ({ request }) => {
  const secret = leerVarEntorno("JOBS_SECRET");
  if (!secret || request.headers.get("X-Job-Secret") !== secret) {
    return Response.json({ error: "no autorizado" }, { status: 403 });
  }
  let resMeta;
  let resGoogle;
  try {
    [resMeta, resGoogle] = await Promise.all([
      despacharConversionesMetaCapi(),
      despacharConversionesGoogleDataManager(),
    ]);
  } catch (e) {
    if (e instanceof BaseNoDisponible) {
      return Response.json({ ok: false, error: "base_no_disponible" }, { status: 503 });
    }
    throw e;
  }
  const activos = [resMeta, resGoogle].filter((r) => r.error !== "sin_credenciales");
  if (activos.length === 0) {
    return Response.json(
      {
        ok: false,
        error: "sin_credenciales",
        procesados: 0,
        enviados: 0,
        reintentos: 0,
        errores: 0,
      },
      { status: 503 },
    );
  }
  return Response.json(
    {
      ok: true,
      procesados: activos.reduce((acc, r) => acc + r.procesados, 0),
      enviados: activos.reduce((acc, r) => acc + r.enviados, 0),
      reintentos: activos.reduce((acc, r) => acc + r.reintentos, 0),
      errores: activos.reduce((acc, r) => acc + r.errores, 0),
    },
    { status: 200 },
  );
};
