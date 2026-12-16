import { createHash } from "node:crypto";
import type { PlanId } from "../planes/catalogo.js";

export const DESTINOS_CONVERSION = ["meta_capi", "google_data_manager"] as const;
export type DestinoConversion = (typeof DESTINOS_CONVERSION)[number];

export const TIPOS_EVENTO_CONVERSION = ["StartTrial", "Subscribe_Purchase"] as const;
export type TipoEventoConversion = (typeof TIPOS_EVENTO_CONVERSION)[number];

export const ESTADOS_OUTBOX_CONVERSION = ["pendiente", "enviado", "error"] as const;
export type EstadoOutboxConversion = (typeof ESTADOS_OUTBOX_CONVERSION)[number];

export interface PayloadConversion {
  readonly eventId: string;
  readonly eventTimeIso: string;
  readonly preapprovalId: string;
  readonly tenantId: string | null;
  readonly prospectoId: string | null;
  readonly planId: PlanId | null;
  readonly montoArs: number | null;
  readonly moneda: "ARS";
  readonly ctwaClid: string | null;
  readonly gclid: string | null;
  readonly fbclid: string | null;
  readonly emailSha256: string | null;
  readonly telefonoSha256: string | null;
}

export interface EventoOutboxConversion {
  readonly id: string;
  readonly destino: DestinoConversion;
  readonly tipoEvento: TipoEventoConversion;
  readonly claveIdempotencia: string;
  readonly payload: PayloadConversion;
  readonly estado: EstadoOutboxConversion;
  readonly intentos: number;
  readonly proximoReintentoEn: string | null;
  readonly ultimoError: string | null;
  readonly creadoEn: string;
  readonly actualizadoEn: string;
}

export function claveIdempotenciaConversion(
  tipoEvento: TipoEventoConversion,
  preapprovalId: string,
  destino: DestinoConversion,
): string {
  return `${tipoEvento}:${preapprovalId.trim()}:${destino}`;
}

export function hashearEmailSha256(email: string | null | undefined): string | null {
  if (typeof email !== "string") return null;
  const normalizado = email.trim().toLowerCase();
  if (!normalizado) return null;
  return createHash("sha256").update(normalizado, "utf8").digest("hex");
}

export function hashearTelefonoSha256(telefonoE164: string | null | undefined): string | null {
  if (typeof telefonoE164 !== "string") return null;
  const digitos = telefonoE164.replace(/\D/g, "");
  if (!digitos) return null;
  return createHash("sha256").update(digitos, "utf8").digest("hex");
}
