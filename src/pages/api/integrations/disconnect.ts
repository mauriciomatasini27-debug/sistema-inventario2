import type { APIRoute } from "astro";
import { exigirDuenoDeRequest } from "../../../lib/tenant-context.js";
import {
  descartarJobsIngestaGmail,
  leerConexionGmail,
  marcarConexionGmail,
  marcarConexionPhotos,
  type TipoConexionGoogle,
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
  readonly marcarConexionPhotos?: typeof marcarConexionPhotos;
}

const depsReales: DepsDisconnect = {
  exigirDueno: exigirDuenoDeRequest,
  leerConexion: leerConexionGmail,
  detenerWatch: detenerWatchGmail,
  descartarJobs: descartarJobsIngestaGmail,
  marcarConexion: marcarConexionGmail,
  marcarConexionPhotos,
};

async function leerTipoDesconexion(
  request: Request,
): Promise<{ readonly ok: true; readonly tipo: TipoConexionGoogle } | { readonly ok: false }> {
  const contentType = request.headers.get("content-type") ?? "";
  let tipoCrudo: unknown;
  if (
    contentType.includes("application/x-www-form-urlencoded") ||
    contentType.includes("multipart/form-data")
  ) {
    const form = await request.formData();
    tipoCrudo = form.get("tipo");
  } else {
    const texto = (await request.text()).trim();
    if (!texto) return { ok: true, tipo: "gmail" };
    try {
      const parsed = JSON.parse(texto) as unknown;
      if (parsed && typeof parsed === "object" && "tipo" in parsed) {
        tipoCrudo = (parsed as { tipo?: unknown }).tipo;
      }
    } catch {
      return { ok: false };
    }
  }
  if (tipoCrudo === undefined || tipoCrudo === null || tipoCrudo === "") {
    return { ok: true, tipo: "gmail" };
  }
  if (tipoCrudo === "gmail" || tipoCrudo === "photos") {
    return { ok: true, tipo: tipoCrudo };
  }
  return { ok: false };
}

// ADR-0104 [plataforma]: nunca llama a Google revoke para no invalidar otras integraciones ni otros comercios del mismo Dueño.
export function crearPostDisconnect(deps: DepsDisconnect = depsReales): APIRoute {
  return async ({ request }) => {
    const dueno = deps.exigirDueno(request);
    if (!dueno.ok) return dueno.respuesta;

    const lecturaTipo = await leerTipoDesconexion(request);
    if (!lecturaTipo.ok) {
      return Response.json({ error: "tipo_invalido" }, { status: 422 });
    }

    if (lecturaTipo.tipo === "photos") {
      // ADR-0104 [plataforma]: desconectar Photos solo limpia la fila tipo='photos' sin tocar Gmail ni llamar a revoke.
      await (deps.marcarConexionPhotos ?? marcarConexionPhotos)({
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
          jobs_descartados: false,
        },
        { status: 200, headers: { "Cache-Control": "no-store" } },
      );
    }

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
