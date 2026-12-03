import {
  ErrorRenderPdf,
  renderizarPrimeraPaginaPdfAJpeg,
  type RenderPdfPagina1AJpeg,
} from "../lib/media/pdf-render.js";
import { obtenerObjectStorage, type ObjectStorage } from "../lib/media/storage.js";
import type { MediaOriginalRegistro } from "../lib/media/types.js";
import {
  descifrarRefreshTokenPhotos,
  guardarAlbumPhotos,
  leerConexionPhotos,
  marcarConexionPhotos,
} from "../lib/repos/google-conexiones.js";
import {
  listarOriginalesPendientesPhotos,
  marcarOriginalPhotosPendiente,
  registrarExitoCopiaPhotos,
  registrarFalloCopiaPhotos,
} from "../lib/repos/media-originales.js";
import { obtenerMetadatosFacturaServicio } from "../lib/repos/servicios.js";
import {
  ErrorOAuthGoogle,
  leerConfigIntegracionGmail,
  refrescarAccessTokenGmail,
} from "../modules/integraciones/google-oauth.js";
import {
  construirDescripcionCopiaPhotos,
  crearClientePhotos,
  ErrorPhotos,
  ErrorPhotosTransitorio,
  nombreAlbumServicio,
  type PhotosApi,
} from "../modules/integraciones/photos-cliente.js";

export const MAX_INTENTOS_COPIA_PHOTOS = 3;

export function backoffCopiaPhotosMs(intentos: number): number {
  if (intentos <= 0) return 0;
  return 2 ** intentos * 60_000;
}

export function esImagenCopiablePhotos(contentType: string): boolean {
  const mime = contentType.trim().toLowerCase();
  return mime === "image/jpeg" || mime === "image/webp";
}

export function esPdfContentType(contentType: string): boolean {
  return contentType.trim().toLowerCase() === "application/pdf";
}

export function esFormatoCopiablePhotos(contentType: string): boolean {
  return esImagenCopiablePhotos(contentType) || esPdfContentType(contentType);
}

export type MotivoEncoladoPhotos =
  | "encolado"
  | "modulo_no_alcanzado"
  | "formato_no_soportado"
  | "photos_inactivo"
  | "ya_encolado_o_copiado";

export interface ResultadoEncoladoPhotos {
  readonly encolado: boolean;
  readonly motivo: MotivoEncoladoPhotos;
}

export async function encolarCopiaPhotosSiCorresponde(input: {
  readonly tenantId: string;
  readonly original: MediaOriginalRegistro;
  readonly ahora?: Date;
}): Promise<ResultadoEncoladoPhotos> {
  const { original } = input;
  if (original.moduloOrigen !== "utilities" || !original.utilityBillId) {
    return { encolado: false, motivo: "modulo_no_alcanzado" };
  }
  if (!esFormatoCopiablePhotos(original.contentType)) {
    return { encolado: false, motivo: "formato_no_soportado" };
  }
  if (original.photosEstado === "pendiente" || original.photosEstado === "copiado") {
    return { encolado: false, motivo: "ya_encolado_o_copiado" };
  }
  const conexion = await leerConexionPhotos(input.tenantId);
  if (!conexion || conexion.estado !== "activa") {
    return { encolado: false, motivo: "photos_inactivo" };
  }
  await marcarOriginalPhotosPendiente(original.id, input.ahora ?? new Date());
  return { encolado: true, motivo: "encolado" };
}

export interface DepsJobPhotos {
  readonly env?: NodeJS.ProcessEnv;
  readonly fetchImpl?: typeof fetch;
  readonly crearClientePhotos?: (accessToken: string) => PhotosApi;
  readonly storage?: ObjectStorage;
  readonly renderPdfPagina1?: RenderPdfPagina1AJpeg;
  readonly ahoraMs?: number;
  readonly limite?: number;
}

export interface ResumenJobPhotos {
  readonly procesados: number;
  readonly copiados: number;
  readonly reintentar: number;
  readonly pendientes: number;
  readonly omitidos: number;
  readonly conexionActiva: boolean;
  readonly errorConexion?: string;
}

function esErrorOAuthDefinitivo(codigo: string): boolean {
  return (
    codigo === "invalid_grant" ||
    codigo === "invalid_client" ||
    codigo === "unauthorized_client"
  );
}

async function tokenDeAccesoPhotos(
  tenantId: string,
  deps: DepsJobPhotos | undefined,
): Promise<
  | { readonly ok: true; readonly token: string }
  | { readonly ok: false; readonly codigo: string; readonly definitivo: boolean }
> {
  const env = deps?.env ?? process.env;
  let refreshToken: string | null;
  try {
    refreshToken = await descifrarRefreshTokenPhotos(tenantId, undefined, env);
  } catch (e) {
    return {
      ok: false,
      codigo: e instanceof Error ? e.message : "kms_error",
      definitivo: false,
    };
  }
  if (!refreshToken) {
    return { ok: false, codigo: "sin_refresh_token", definitivo: true };
  }
  try {
    const r = await refrescarAccessTokenGmail({
      refreshToken,
      config: leerConfigIntegracionGmail(env),
      ...(deps?.fetchImpl ? { fetchImpl: deps.fetchImpl } : {}),
    });
    return { ok: true, token: r.accessToken };
  } catch (e) {
    if (e instanceof ErrorOAuthGoogle) {
      return {
        ok: false,
        codigo: e.codigo,
        definitivo: esErrorOAuthDefinitivo(e.codigo),
      };
    }
    return {
      ok: false,
      codigo: e instanceof Error ? e.message : "oauth_error",
      definitivo: false,
    };
  }
}

function estaListoParaReintento(original: MediaOriginalRegistro, ahoraMs: number): boolean {
  if (original.photosIntentos <= 0) return true;
  const ultimoMs = Date.parse(original.updatedAt);
  if (!Number.isFinite(ultimoMs)) return true;
  return ahoraMs >= ultimoMs + backoffCopiaPhotosMs(original.photosIntentos);
}

function extensionParaMime(mime: string): string {
  return mime === "image/webp" ? "webp" : "jpg";
}

async function registrarFalloYClasificar(input: {
  readonly orig: MediaOriginalRegistro;
  readonly error: string;
  readonly transitorio: boolean;
  readonly ahora: Date;
}): Promise<"reintentar" | "pendiente"> {
  const actualizado = await registrarFalloCopiaPhotos({
    id: input.orig.id,
    error: input.error,
    incrementarIntentos: input.transitorio,
    ...(input.transitorio ? {} : { intentosForzados: MAX_INTENTOS_COPIA_PHOTOS }),
    ahora: input.ahora,
  });
  const intentos = actualizado?.photosIntentos ?? input.orig.photosIntentos + 1;
  return intentos >= MAX_INTENTOS_COPIA_PHOTOS ? "pendiente" : "reintentar";
}

export async function ejecutarJobCopiaPhotos(
  input: { readonly tenantId: string },
  deps?: DepsJobPhotos,
): Promise<ResumenJobPhotos> {
  const ahoraMs = deps?.ahoraMs ?? Date.now();
  const ahora = new Date(ahoraMs);

  const conexion = await leerConexionPhotos(input.tenantId);
  if (!conexion || conexion.estado !== "activa") {
    return {
      procesados: 0,
      copiados: 0,
      reintentar: 0,
      pendientes: 0,
      omitidos: 0,
      conexionActiva: false,
    };
  }

  const candidatos = await listarOriginalesPendientesPhotos({
    limite: deps?.limite ?? 20,
    maxIntentos: MAX_INTENTOS_COPIA_PHOTOS,
  });
  const listos = candidatos.filter((orig) => estaListoParaReintento(orig, ahoraMs));
  if (listos.length === 0) {
    return {
      procesados: 0,
      copiados: 0,
      reintentar: 0,
      pendientes: 0,
      omitidos: 0,
      conexionActiva: true,
    };
  }

  const access = await tokenDeAccesoPhotos(input.tenantId, deps);
  if (!access.ok) {
    if (access.definitivo) {
      await marcarConexionPhotos({
        tenantId: input.tenantId,
        estado: "revocada",
        evento: "desconectada",
        motivo: `oauth:${access.codigo}`,
      });
      for (const orig of listos) {
        await registrarFalloCopiaPhotos({
          id: orig.id,
          error: `oauth:${access.codigo}`,
          incrementarIntentos: false,
          ahora,
        });
      }
      return {
        procesados: listos.length,
        copiados: 0,
        reintentar: 0,
        pendientes: listos.length,
        omitidos: 0,
        conexionActiva: false,
        errorConexion: access.codigo,
      };
    }

    let reintentar = 0;
    let pendientes = 0;
    for (const orig of listos) {
      const resultado = await registrarFalloYClasificar({
        orig,
        error: access.codigo,
        transitorio: true,
        ahora,
      });
      if (resultado === "pendiente") pendientes++;
      else reintentar++;
    }
    return {
      procesados: listos.length,
      copiados: 0,
      reintentar,
      pendientes,
      omitidos: 0,
      conexionActiva: true,
      errorConexion: access.codigo,
    };
  }

  const photos = deps?.crearClientePhotos
    ? deps.crearClientePhotos(access.token)
    : crearClientePhotos({
        accessToken: access.token,
        ...(deps?.fetchImpl ? { fetchImpl: deps.fetchImpl } : {}),
      });
  const storage = deps?.storage ?? obtenerObjectStorage();
  const renderPdfPagina1 = deps?.renderPdfPagina1 ?? renderizarPrimeraPaginaPdfAJpeg;
  const albumesCache: Record<string, string> = { ...conexion.photosAlbumes };

  let copiados = 0;
  let reintentar = 0;
  let pendientes = 0;
  let omitidos = 0;

  for (const orig of listos) {
    if (!orig.utilityBillId || !esFormatoCopiablePhotos(orig.contentType)) {
      omitidos++;
      continue;
    }
    try {
      const objeto = await storage.getObject({ objectKey: orig.objectKey });
      if (!objeto) {
        throw new ErrorPhotosTransitorio(
          "original_no_encontrado",
          "Original aún no disponible en R2",
        );
      }

      const esPdf = esPdfContentType(orig.contentType);
      const bytesParaSubir = esPdf ? await renderPdfPagina1(objeto.body) : objeto.body;
      const contentTypeParaSubir = esPdf ? "image/jpeg" : orig.contentType;

      const meta = await obtenerMetadatosFacturaServicio(orig.utilityBillId);
      const servicio = meta?.servicio ?? "otro";

      let albumId = albumesCache[servicio];
      if (!albumId) {
        const album = await photos.createAlbum({ title: nombreAlbumServicio(servicio) });
        albumId = album.id;
        albumesCache[servicio] = albumId;
        await guardarAlbumPhotos(input.tenantId, servicio, albumId);
      }

      const description = meta
        ? construirDescripcionCopiaPhotos(meta)
        : `Servicio: ${nombreAlbumServicio(servicio)}`;
      const fileName = `factura-${servicio}-${orig.sha256.slice(0, 12)}.${extensionParaMime(contentTypeParaSubir)}`;

      const uploadToken = await photos.uploadBytes({
        bytes: bytesParaSubir,
        contentType: contentTypeParaSubir,
      });
      const item = await photos.createMediaItem({
        albumId,
        uploadToken,
        fileName,
        description,
      });

      await registrarExitoCopiaPhotos({
        id: orig.id,
        mediaItemId: item.id,
        albumId,
        ahora,
      });
      copiados++;
    } catch (e) {
      const esTransitorio = e instanceof ErrorPhotosTransitorio || !(e instanceof ErrorPhotos);
      const codigo =
        e instanceof ErrorPhotos || e instanceof ErrorRenderPdf
          ? e.codigo
          : e instanceof Error
            ? e.message
            : "photos_error";
      const resultado = await registrarFalloYClasificar({
        orig,
        error: codigo,
        transitorio: esTransitorio,
        ahora,
      });
      if (resultado === "pendiente") pendientes++;
      else reintentar++;
    }
  }

  return {
    procesados: listos.length,
    copiados,
    reintentar,
    pendientes,
    omitidos,
    conexionActiva: true,
  };
}
