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
