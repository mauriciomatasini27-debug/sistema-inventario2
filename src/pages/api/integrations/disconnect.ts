import type { APIRoute } from "astro";
import { exigirDuenoDeRequest } from "../../../lib/tenant-context.js";
import {
  descartarJobsIngestaGmail,
  leerConexionGmail,
  marcarConexionGmail,
} from "../../../lib/repos/google-conexiones.js";
import { GOOGLE_PERMISOS_CUENTA_URL } from "../../../modules/integraciones/google-oauth.js";
import { detenerWatchGmail } from "../../../jobs/gmail.js";

export const prerender = false;

// ADR-0104 [plataforma]: nunca llama a Google revoke para no invalidar otras integraciones ni otros comercios del mismo Dueño.
export const POST: APIRoute = async ({ request }) => {
  const dueno = exigirDuenoDeRequest(request);
  if (!dueno.ok) return dueno.respuesta;

  const conexion = await leerConexionGmail(dueno.tenantId);

  try {
    await detenerWatchGmail({ tenantId: dueno.tenantId });
  } catch (e) {
    console.warn(
      "[integraciones] no se pudo detener el watch de Gmail:",
      e instanceof Error ? e.message : "error",
    );
  }

  if (conexion) {
    await descartarJobsIngestaGmail({
      tenantId: dueno.tenantId,
      connectionId: conexion.id,
    });
  }

  await marcarConexionGmail({
    tenantId: dueno.tenantId,
    estado: "desconectada",
    evento: "desconectada",
    motivo: "usuario",
    actor: dueno.ctx.googleSub,
  });

  return Response.json(
    {
      ok: true,
      revocado_en_google: false,
      permisos_google_url: GOOGLE_PERMISOS_CUENTA_URL,
      jobs_descartados: Boolean(conexion),
    },
    { status: 200, headers: { "Cache-Control": "no-store" } },
  );
};
