import type { MediaContentType } from "./storage.js";

export type ModuloOrigenMedia = "inventory" | "purchases" | "tickets" | "utilities";
export type PhotosEstadoCopia = "pendiente" | "copiado" | "fallido" | "omitido";

export interface MediaOriginalRegistro {
  readonly id: string;
  readonly tenantId: string;
  readonly sha256: string;
  readonly contentType: MediaContentType;
  readonly bytes: number;
  readonly objectKey: string;
  readonly moduloOrigen: ModuloOrigenMedia;
  readonly utilityBillId: string | null;
  readonly photosMediaItemId: string | null;
  readonly photosAlbumId: string | null;
  readonly photosEstado: PhotosEstadoCopia | null;
  readonly photosIntentos: number;
  readonly photosUltimoError: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}
