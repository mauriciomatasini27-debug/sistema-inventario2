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

export interface DepsDisconnect {
  readonly exigirDueno: typeof exigirDuenoDeRequest;
  readonly leerConexion: typeof leerConexionGmail;
  readonly detenerWatch: typeof detenerWatchGmail;
  readonly descartarJobs: typeof descartarJobsIngestaGmail;
  readonly marcarConexion: typeof marcarConexionGmail;
}

const depsReales: DepsDisconnect = {
  exigirDueno: exigirDuenoDeRequest,
  leerConexion: leerConexionGmail,
  detenerWatch: detenerWatchGmail,
  descartarJobs: descartarJobsIngestaGmail,
  marcarConexion: marcarConexionGmail,
};

// ADR-0104 [plataforma]: nunca llama a Google revoke para no invalidar otras integraciones ni otros comercios del mismo Dueño.
export function crearPostDisconnect(deps: DepsDisconnect = depsReales): APIRoute {
  return async ({ request }) => {
    const dueno = deps.exigirDueno(request);
    if (!dueno.ok) return dueno.respuesta;

    const conexion = await deps.leerConexion(dueno.tenantId);

    try {
      await deps.detenerWatch({ tenantId: dueno.tenantId });
    } catch (e) {
      console.warn(
        "[integraciones] no se pudo detener el watch de Gmail:",
        e instanceof Error ? e.message : "error",
      );
    }

    if (conexion) {
      await deps.descartarJobs({
        tenantId: dueno.tenantId,
        connectionId: conexion.id,
      });
    }

    // ADR-0104 [plataforma]: guarda estado='revocada' (CHECK de 0030) con motivo='usuario' y evento='desconectada'.
    await deps.marcarConexion({
      tenantId: dueno.tenantId,
      estado: "revocada",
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
}

export const POST: APIRoute = crearPostDisconnect();
