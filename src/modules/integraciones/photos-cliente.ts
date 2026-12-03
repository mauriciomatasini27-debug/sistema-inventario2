const PHOTOS_BASE = "https://photoslibrary.googleapis.com";

const GRPC_DEADLINE_EXCEEDED = 4;
const GRPC_RESOURCE_EXHAUSTED = 8;
const GRPC_UNAVAILABLE = 14;

export class ErrorPhotos extends Error {
  constructor(
    readonly codigo: string,
    mensaje: string,
    readonly status?: number,
  ) {
    super(mensaje);
    this.name = "ErrorPhotos";
  }
}

export class ErrorPhotosTransitorio extends ErrorPhotos {
  constructor(codigo: string, mensaje: string, status?: number) {
    super(codigo, mensaje, status);
    this.name = "ErrorPhotosTransitorio";
  }
}

export interface AlbumPhotos {
  readonly id: string;
  readonly title: string;
}

export interface MediaItemPhotos {
  readonly id: string;
}

export interface MediaItemDetallePhotos {
  readonly id: string;
  readonly baseUrl: string;
  readonly productUrl: string | null;
}

export interface PhotosApi {
  createAlbum(input: { readonly title: string }): Promise<AlbumPhotos>;
  uploadBytes(input: {
    readonly bytes: Uint8Array;
    readonly contentType: string;
  }): Promise<string>;
  createMediaItem(input: {
    readonly albumId: string;
    readonly uploadToken: string;
    readonly fileName: string;
    readonly description: string;
  }): Promise<MediaItemPhotos>;
}

export interface PhotosLecturaApi {
  getMediaItem(input: { readonly mediaItemId: string }): Promise<MediaItemDetallePhotos | null>;
}

export interface PhotosCliente extends PhotosApi, PhotosLecturaApi {}

const ETIQUETA_SERVICIO: Readonly<Record<string, string>> = {
  luz: "Luz",
  gas: "Gas",
  agua: "Agua",
  internet: "Internet",
  telefono: "Teléfono",
  tasas: "Tasas",
  arca: "Servicios fiscales",
  otro: "Otros servicios",
};

export function etiquetaServicioPhotos(servicio: string): string {
  const clave = servicio.trim().toLowerCase();
  return ETIQUETA_SERVICIO[clave] ?? "Otros servicios";
}

// ADR-0104 [tenant]: el nombre del álbum identifica solo el tipo de servicio, sin datos fiscales ni identificadores del comercio.
export function nombreAlbumServicio(servicio: string): string {
  return `Facturas - ${etiquetaServicioPhotos(servicio)}`;
}

export function formatearMontoCentavosArs(centavos: bigint): string {
  const negativo = centavos < 0n;
  const abs = negativo ? -centavos : centavos;
  const enteros = (abs / 100n).toString();
  const decimales = (abs % 100n).toString().padStart(2, "0");
  const conMiles = enteros.replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  return `${negativo ? "-" : ""}$${conMiles},${decimales}`;
}

export interface MetadatosDescripcionPhotos {
  readonly servicio: string;
  readonly proveedor: string;
  readonly cuenta: string | null;
  readonly vencimiento: string;
  readonly montoCentavos: bigint;
}

const MAX_DESCRIPCION_PHOTOS = 1000;

export function construirDescripcionCopiaPhotos(meta: MetadatosDescripcionPhotos): string {
  const partes = [
    `Servicio: ${etiquetaServicioPhotos(meta.servicio)}`,
    `Proveedor: ${meta.proveedor.trim()}`,
    `Cuenta: ${meta.cuenta?.trim() || "Sin número"}`,
    `Vencimiento: ${meta.vencimiento.trim()}`,
    `Monto: ${formatearMontoCentavosArs(meta.montoCentavos)}`,
  ];
  const texto = partes.join(" | ");
  return texto.length > MAX_DESCRIPCION_PHOTOS
    ? texto.slice(0, MAX_DESCRIPCION_PHOTOS)
    : texto;
}

function esStatusTransitorio(status: number): boolean {
  return status === 408 || status === 429 || status >= 500;
}

async function fetchPhotos(
  fetchFn: typeof fetch,
  url: string,
  init: RequestInit,
  operacion: string,
  opts?: { readonly permitir404?: boolean },
): Promise<Response> {
  let res: Response;
  try {
    res = await fetchFn(url, init);
  } catch (e) {
    throw new ErrorPhotosTransitorio(
      "red",
      `Error de red en Google Photos (${operacion}): ${e instanceof Error ? e.message : "red"}`,
    );
  }
  if (opts?.permitir404 && res.status === 404) {
    return res;
  }
  if (!res.ok) {
    const detalle = await res.text().catch(() => "");
    const codigo = res.status === 429 ? "quota_exceeded" : `http_${res.status}`;
    const mensaje = `Google Photos ${operacion} falló (${res.status})${detalle ? `: ${detalle.slice(0, 160)}` : ""}`;
    if (esStatusTransitorio(res.status)) {
      throw new ErrorPhotosTransitorio(codigo, mensaje, res.status);
    }
    throw new ErrorPhotos(codigo, mensaje, res.status);
  }
  return res;
}

export function crearClientePhotos(input: {
  readonly accessToken: string;
  readonly fetchImpl?: typeof fetch;
}): PhotosCliente {
  const fetchFn = input.fetchImpl ?? fetch;
  const authHeader = `Bearer ${input.accessToken}`;

  return {
    async createAlbum({ title }): Promise<AlbumPhotos> {
      const res = await fetchPhotos(
        fetchFn,
        `${PHOTOS_BASE}/v1/albums`,
        {
          method: "POST",
          headers: {
            Authorization: authHeader,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ album: { title } }),
        },
        "createAlbum",
      );
      const data = (await res.json()) as { id?: unknown; title?: unknown };
      if (typeof data.id !== "string" || !data.id) {
        throw new ErrorPhotos("respuesta_invalida", "Google Photos no devolvió id de álbum");
      }
      return { id: data.id, title: typeof data.title === "string" ? data.title : title };
    },

    async uploadBytes({ bytes, contentType }): Promise<string> {
      const res = await fetchPhotos(
        fetchFn,
        `${PHOTOS_BASE}/v1/uploads`,
        {
          method: "POST",
          headers: {
            Authorization: authHeader,
            "Content-Type": "application/octet-stream",
            "X-Goog-Upload-Content-Type": contentType,
            "X-Goog-Upload-Protocol": "raw",
          },
          body: Buffer.from(bytes),
        },
        "uploadBytes",
      );
      const token = (await res.text()).trim();
      if (!token) {
        throw new ErrorPhotos("respuesta_invalida", "Google Photos no devolvió uploadToken");
      }
      return token;
    },

    async createMediaItem({ albumId, uploadToken, fileName, description }): Promise<MediaItemPhotos> {
      const res = await fetchPhotos(
        fetchFn,
        `${PHOTOS_BASE}/v1/mediaItems:batchCreate`,
        {
          method: "POST",
          headers: {
            Authorization: authHeader,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            albumId,
            newMediaItems: [
              {
                description,
                simpleMediaItem: {
                  fileName,
                  uploadToken,
                },
              },
            ],
          }),
        },
        "batchCreate",
      );
      const data = (await res.json()) as {
        newMediaItemResults?: Array<{
          status?: { code?: number; message?: string };
          mediaItem?: { id?: unknown };
        }>;
      };
      const primero = data.newMediaItemResults?.[0];
      const code = primero?.status?.code ?? 0;
      if (code !== 0) {
        const msg = primero?.status?.message ?? `status_${code}`;
        if (
          code === GRPC_RESOURCE_EXHAUSTED ||
          code === GRPC_UNAVAILABLE ||
          code === GRPC_DEADLINE_EXCEEDED
        ) {
          throw new ErrorPhotosTransitorio(
            code === GRPC_RESOURCE_EXHAUSTED ? "quota_exceeded" : `grpc_${code}`,
            msg,
          );
        }
        throw new ErrorPhotos(`grpc_${code}`, msg);
      }
      const id = primero?.mediaItem?.id;
      if (typeof id !== "string" || !id) {
        throw new ErrorPhotos("respuesta_invalida", "Google Photos no devolvió mediaItem.id");
      }
      return { id };
    },

    async getMediaItem({ mediaItemId }): Promise<MediaItemDetallePhotos | null> {
      const res = await fetchPhotos(
        fetchFn,
        `${PHOTOS_BASE}/v1/mediaItems/${encodeURIComponent(mediaItemId)}`,
        {
          method: "GET",
          headers: { Authorization: authHeader },
        },
        "getMediaItem",
        { permitir404: true },
      );
      if (res.status === 404) {
        return null;
      }
      const data = (await res.json()) as {
        id?: unknown;
        baseUrl?: unknown;
        productUrl?: unknown;
      };
      if (typeof data.id !== "string" || !data.id || typeof data.baseUrl !== "string" || !data.baseUrl) {
        throw new ErrorPhotos("respuesta_invalida", "Google Photos no devolvió baseUrl para el mediaItem");
      }
      return {
        id: data.id,
        baseUrl: data.baseUrl,
        productUrl: typeof data.productUrl === "string" && data.productUrl ? data.productUrl : null,
      };
    },
  };
}
