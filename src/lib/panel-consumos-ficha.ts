export type VisorOriginalFicha = "pdf" | "imagen" | "descarga";

export type EstadoOriginalFicha =
  | {
      readonly estado: "listo";
      readonly fuente: "original";
      readonly visor: VisorOriginalFicha;
      readonly readUrl: string;
      readonly expiraEn: string;
      readonly contentType: string;
      readonly bytes: number;
    }
  | { readonly estado: "sin_original" }
  | { readonly estado: "error" };

export function tipoVisorOriginal(contentType: string): VisorOriginalFicha {
  if (contentType === "application/pdf") return "pdf";
  if (contentType === "image/jpeg" || contentType === "image/webp") return "imagen";
  return "descarga";
}

function esUrlSeguraOriginal(url: string): boolean {
  return url.startsWith("https://") || url.startsWith("http://") || url.startsWith("/");
}

export function resolverOriginalFicha(status: number, body: unknown): EstadoOriginalFicha {
  if (status === 404) return { estado: "sin_original" };
  if (status < 200 || status >= 300 || typeof body !== "object" || body === null) {
    return { estado: "error" };
  }
  const original = (body as { original?: unknown }).original;
  if (typeof original !== "object" || original === null) {
    return { estado: "error" };
  }
  const registro = original as Record<string, unknown>;
  const readUrl = typeof registro.read_url === "string" ? registro.read_url : "";
  const expiraEn = typeof registro.expira_en === "string" ? registro.expira_en : "";
  const contentType = typeof registro.content_type === "string" ? registro.content_type : "";
  const bytes = typeof registro.bytes === "number" ? registro.bytes : 0;
  if (!readUrl || !esUrlSeguraOriginal(readUrl)) {
    return { estado: "error" };
  }
  return {
    estado: "listo",
    fuente: "original",
    visor: tipoVisorOriginal(contentType),
    readUrl,
    expiraEn,
    contentType,
    bytes,
  };
}

export type EstadoCopiaPhotosFicha =
  | {
      readonly estado: "copiado";
      readonly etiqueta: "Copiado en Photos";
      readonly tieneCopiaConsultable: boolean;
    }
  | {
      readonly estado: "pendiente";
      readonly etiqueta: "Copia pendiente";
      readonly tieneCopiaConsultable: false;
    };

export function resolverCopiaPhotosFicha(body: unknown): EstadoCopiaPhotosFicha | null {
  if (typeof body !== "object" || body === null) return null;
  const photos = (body as { photos?: unknown }).photos;
  if (typeof photos !== "object" || photos === null) return null;
  const registro = photos as Record<string, unknown>;
  const estado = registro.estado;
  if (estado === "copiado") {
    const mediaItemId = typeof registro.media_item_id === "string" ? registro.media_item_id.trim() : "";
    return {
      estado: "copiado",
      etiqueta: "Copiado en Photos",
      tieneCopiaConsultable: mediaItemId.length > 0,
    };
  }
  if (estado === "pendiente") {
    return {
      estado: "pendiente",
      etiqueta: "Copia pendiente",
      tieneCopiaConsultable: false,
    };
  }
  return null;
}

export type RespuestaCopiaPhotosFicha =
  | {
      readonly estado: "disponible";
      readonly url: string;
    }
  | {
      readonly estado: "borrada_en_google";
      readonly mensaje: string;
    }
  | {
      readonly estado: "no_disponible";
      readonly mensaje: string;
    };

export function resolverRespuestaCopiaPhotos(
  status: number,
  body: unknown,
): RespuestaCopiaPhotosFicha {
  if (status === 404 && typeof body === "object" && body !== null) {
    const error = (body as { error?: unknown }).error;
    if (error === "copia_borrada_en_google") {
      return {
        estado: "borrada_en_google",
        mensaje: "La copia ya no está en Google Photos. Tu factura y su Original siguen completos acá.",
      };
    }
  }
  if (status >= 200 && status < 300 && typeof body === "object" && body !== null) {
    const copia = (body as { copia?: unknown }).copia;
    if (typeof copia === "object" && copia !== null) {
      const reg = copia as Record<string, unknown>;
      const baseUrl = typeof reg.base_url === "string" ? reg.base_url : "";
      if (baseUrl && esUrlSeguraOriginal(baseUrl)) {
        return {
          estado: "disponible",
          url: baseUrl,
        };
      }
    }
  }
  return {
    estado: "no_disponible",
    mensaje: "No se pudo abrir la copia en Google Photos. El Original sigue disponible.",
  };
}
