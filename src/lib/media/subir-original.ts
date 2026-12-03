import { createHash } from "node:crypto";
import { encolarCopiaPhotosSiCorresponde } from "../../jobs/photos.js";
import {
  construirClaveOriginal,
  obtenerObjectStorage,
} from "./storage.js";
import type { MediaOriginalRegistro, ModuloOrigenMedia } from "./types.js";
import { registrarOriginal } from "../repos/media-originales.js";
import { tenantActual, tenantPorDefecto, UUID_TENANT } from "../tenant.js";

export const MAX_BYTES_PDF_ORIGINAL = 10 * 1024 * 1024;

export type CodigoErrorOriginal =
  | "archivo_vacio"
  | "archivo_demasiado_grande"
  | "formato_no_permitido"
  | "utility_bill_invalida";

export class ErrorOriginalInvalido extends Error {
  readonly codigo: CodigoErrorOriginal;

  constructor(codigo: CodigoErrorOriginal, mensaje: string) {
    super(mensaje);
    this.name = "ErrorOriginalInvalido";
    this.codigo = codigo;
  }
}

function esPdfValido(body: Uint8Array): boolean {
  return (
    body.byteLength >= 5 &&
    body[0] === 0x25 &&
    body[1] === 0x50 &&
    body[2] === 0x44 &&
    body[3] === 0x46 &&
    body[4] === 0x2d
  );
}

export interface SubirOriginalServidorInput {
  readonly body: Uint8Array;
  readonly contentType: string;
  readonly utilityBillId: string;
  readonly moduloOrigen?: ModuloOrigenMedia | undefined;
}

export async function subirOriginalServidor(
  input: SubirOriginalServidorInput,
): Promise<MediaOriginalRegistro> {
  const mime = input.contentType.trim().toLowerCase();
  if (mime !== "application/pdf") {
    throw new ErrorOriginalInvalido(
      "formato_no_permitido",
      `Formato no permitido para subida server-side de Original: ${mime || "vacío"}`,
    );
  }

  if (input.body.byteLength === 0) {
    throw new ErrorOriginalInvalido("archivo_vacio", "El archivo del Original está vacío");
  }

  if (input.body.byteLength > MAX_BYTES_PDF_ORIGINAL) {
    throw new ErrorOriginalInvalido(
      "archivo_demasiado_grande",
      `El PDF supera el límite permitido de ${MAX_BYTES_PDF_ORIGINAL} bytes`,
    );
  }

  if (!esPdfValido(input.body)) {
    throw new ErrorOriginalInvalido(
      "formato_no_permitido",
      "El contenido binario no corresponde a application/pdf",
    );
  }

  if (!UUID_TENANT.test(input.utilityBillId)) {
    throw new ErrorOriginalInvalido("utility_bill_invalida", "utilityBillId inválido");
  }

  const tenantId = tenantActual() ?? tenantPorDefecto();
  const sha256 = createHash("sha256").update(input.body).digest("hex");
  const objectKey = construirClaveOriginal({
    tenantId,
    sha256,
    contentType: "application/pdf",
  });

  const storage = obtenerObjectStorage();
  await storage.putObject({
    objectKey,
    contentType: "application/pdf",
    body: input.body,
  });

  const moduloOrigen = input.moduloOrigen ?? "utilities";
  const original = await registrarOriginal({
    sha256,
    contentType: "application/pdf",
    bytes: input.body.byteLength,
    objectKey,
    moduloOrigen,
    utilityBillId: input.utilityBillId,
  });

  // ADR-0104 [plataforma]: Copia en Photos es best-effort; jamás bloquea la subida del Original ni el OCR.
  try {
    await encolarCopiaPhotosSiCorresponde({ tenantId, original });
  } catch {
    return original;
  }

  return original;
}
