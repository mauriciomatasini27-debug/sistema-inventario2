import type { APIRoute } from "astro";
import {
  descifrarRefreshTokenPhotos,
  leerConexionPhotos,
} from "../../../../lib/repos/google-conexiones.js";
import { obtenerOriginalPorFactura } from "../../../../lib/repos/media-originales.js";
import { BaseNoDisponible } from "../../../../lib/server-db.js";
import { tenantActual, tenantPorDefecto } from "../../../../lib/tenant.js";
import {
  leerConfigIntegracionGmail,
  refrescarAccessTokenGmail,
} from "../../../../modules/integraciones/google-oauth.js";
import {
  crearClientePhotos,
  ErrorPhotos,
  type PhotosLecturaApi,
} from "../../../../modules/integraciones/photos-cliente.js";

export const prerender = false;

const SIN_CACHE = { "Cache-Control": "no-store" };

export type ResultadoTokenPhotos =
  | { readonly ok: true; readonly token: string }
  | { readonly ok: false; readonly motivo: "no_conectado" | "error_oauth" };

export interface DepsGetCopiaPhotos {
  readonly obtenerAccessToken?: (tenantId: string) => Promise<ResultadoTokenPhotos>;
  readonly crearCliente?: (accessToken: string) => PhotosLecturaApi;
  readonly env?: NodeJS.ProcessEnv;
  readonly fetchImpl?: typeof fetch;
}

async function obtenerAccessTokenPhotosPorDefecto(
  tenantId: string,
  env: NodeJS.ProcessEnv,
  fetchImpl?: typeof fetch,
): Promise<ResultadoTokenPhotos> {
  const conexion = await leerConexionPhotos(tenantId);
  if (!conexion || conexion.estado !== "activa") {
    return { ok: false, motivo: "no_conectado" };
  }
  const refreshToken = await descifrarRefreshTokenPhotos(tenantId, undefined, env);
  if (!refreshToken) {
    return { ok: false, motivo: "no_conectado" };
  }
  try {
    const r = await refrescarAccessTokenGmail({
      refreshToken,
      config: leerConfigIntegracionGmail(env),
      ...(fetchImpl ? { fetchImpl } : {}),
    });
    return { ok: true, token: r.accessToken };
  } catch {
    return { ok: false, motivo: "error_oauth" };
  }
}

export function crearGetCopiaPhotos(deps?: DepsGetCopiaPhotos): APIRoute {
  return async ({ params }) => {
    const billId = params.id?.trim();
    if (!billId) {
      return Response.json({ error: "id requerido" }, { status: 400, headers: SIN_CACHE });
    }

    try {
      const original = await obtenerOriginalPorFactura(billId);
      if (!original) {
        return Response.json({ error: "original_no_encontrado" }, { status: 404, headers: SIN_CACHE });
      }
      if (original.photosEstado !== "copiado" || !original.photosMediaItemId) {
        return Response.json(
          { error: "sin_copia_en_photos", original_disponible: true },
          { status: 404, headers: SIN_CACHE },
        );
      }

      const tenantId = tenantActual() ?? tenantPorDefecto();
      const env = deps?.env ?? process.env;
      const tokenRes = deps?.obtenerAccessToken
        ? await deps.obtenerAccessToken(tenantId)
        : await obtenerAccessTokenPhotosPorDefecto(tenantId, env, deps?.fetchImpl);

      if (!tokenRes.ok) {
        const status = tokenRes.motivo === "no_conectado" ? 409 : 502;
        const error = tokenRes.motivo === "no_conectado" ? "photos_no_conectado" : "photos_no_disponible";
        return Response.json({ error, original_disponible: true }, { status, headers: SIN_CACHE });
      }

      const cliente = deps?.crearCliente
        ? deps.crearCliente(tokenRes.token)
        : crearClientePhotos({
            accessToken: tokenRes.token,
            ...(deps?.fetchImpl ? { fetchImpl: deps.fetchImpl } : {}),
          });

      const item = await cliente.getMediaItem({ mediaItemId: original.photosMediaItemId });
      if (!item) {
        // ADR-0104 [plataforma]: borrar la copia en Google nunca elimina ni altera la factura ni el Original propio.
        return Response.json(
          { error: "copia_borrada_en_google", original_disponible: true },
          { status: 404, headers: SIN_CACHE },
        );
      }

      return Response.json(
        {
          bill_id: billId,
          fuente: "photos",
          copia: {
            media_item_id: item.id,
            album_id: original.photosAlbumId,
            base_url: item.baseUrl,
            product_url: item.productUrl,
          },
        },
        { status: 200, headers: SIN_CACHE },
      );
    } catch (e) {
      if (e instanceof BaseNoDisponible) {
        return Response.json({ error: "base_no_disponible" }, { status: 503, headers: SIN_CACHE });
      }
      if (e instanceof ErrorPhotos) {
        return Response.json(
          { error: "photos_no_disponible", original_disponible: true },
          { status: 502, headers: SIN_CACHE },
        );
      }
      throw e;
    }
  };
}

export const GET: APIRoute = crearGetCopiaPhotos();
