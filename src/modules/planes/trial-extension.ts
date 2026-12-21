import type { EstadoCobroSuscripcion, OrigenSuscripcion } from "../../db/schema-planes.js";
import { fechaAR, sumarDiasAR } from "../../lib/fecha-ar.js";
import { aFechaArOpcional } from "./prueba.js";

export const DIAS_EXTENSION_TRIAL = 4 as const;
export const HITO_PRODUCTOS_EXTENSION = 5 as const;
export const HITOS_REQUERIDOS_EXTENSION = 2 as const;

const MS_POR_DIA = 86_400_000;

export interface EntradaExtensionTrial {
  readonly esDemo: boolean;
  readonly estadoCobro: EstadoCobroSuscripcion | null | undefined;
  readonly origenSuscripcion?: OrigenSuscripcion | null | undefined;
  readonly tienePreapprovalMp?: boolean | undefined;
  readonly trialHasta: string | null | undefined;
  readonly trialExtendidoEn: string | null | undefined;
  readonly whatsappVerificado: boolean;
  readonly productos: number;
  readonly proveedores: number;
  readonly ahoraMs: number;
}

export type MotivoNoElegibleExtension =
  | "demo"
  | "no_prueba"
  | "con_preapproval_mp"
  | "ya_extendido"
  | "sin_trial_hasta"
  | "vencida"
  | "falta_whatsapp"
  | "hitos_insuficientes";

export type ResultadoExtensionTrial =
  | {
      readonly elegible: true;
      readonly nuevoTrialHastaIso: string;
      readonly hitosCumplidos: number;
      readonly hitosRequeridos: number;
    }
  | {
      readonly elegible: false;
      readonly motivo: MotivoNoElegibleExtension;
      readonly hitosCumplidos: number;
      readonly hitosRequeridos: number;
    };

export function contarHitosExtensionTrial(entrada: {
  readonly whatsappVerificado: boolean;
  readonly productos: number;
  readonly proveedores: number;
}): number {
  let hitos = 0;
  if (entrada.whatsappVerificado) hitos += 1;
  if (entrada.productos >= HITO_PRODUCTOS_EXTENSION) hitos += 1;
  if (entrada.proveedores >= 1) hitos += 1;
  return hitos;
}

export function evaluarExtensionTrial(entrada: EntradaExtensionTrial): ResultadoExtensionTrial {
  const hitosCumplidos = contarHitosExtensionTrial(entrada);
  if (entrada.esDemo) {
    return { elegible: false, motivo: "demo", hitosCumplidos, hitosRequeridos: HITOS_REQUERIDOS_EXTENSION };
  }
  if (entrada.estadoCobro !== "prueba") {
    return { elegible: false, motivo: "no_prueba", hitosCumplidos, hitosRequeridos: HITOS_REQUERIDOS_EXTENSION };
  }
  if (entrada.origenSuscripcion === "mercadopago" || entrada.tienePreapprovalMp) {
    return {
      elegible: false,
      motivo: "con_preapproval_mp",
      hitosCumplidos,
      hitosRequeridos: HITOS_REQUERIDOS_EXTENSION,
    };
  }
  if (entrada.trialExtendidoEn) {
    return { elegible: false, motivo: "ya_extendido", hitosCumplidos, hitosRequeridos: HITOS_REQUERIDOS_EXTENSION };
  }
  if (!entrada.trialHasta) {
    return { elegible: false, motivo: "sin_trial_hasta", hitosCumplidos, hitosRequeridos: HITOS_REQUERIDOS_EXTENSION };
  }
  const hastaAR = aFechaArOpcional(entrada.trialHasta);
  if (!hastaAR) {
    return { elegible: false, motivo: "vencida", hitosCumplidos, hitosRequeridos: HITOS_REQUERIDOS_EXTENSION };
  }
  const hoyAR = fechaAR(entrada.ahoraMs);
  if (hoyAR > hastaAR) {
    return { elegible: false, motivo: "vencida", hitosCumplidos, hitosRequeridos: HITOS_REQUERIDOS_EXTENSION };
  }
  if (!entrada.whatsappVerificado) {
    return { elegible: false, motivo: "falta_whatsapp", hitosCumplidos, hitosRequeridos: HITOS_REQUERIDOS_EXTENSION };
  }
  if (hitosCumplidos < HITOS_REQUERIDOS_EXTENSION) {
    return {
      elegible: false,
      motivo: "hitos_insuficientes",
      hitosCumplidos,
      hitosRequeridos: HITOS_REQUERIDOS_EXTENSION,
    };
  }
  const hastaMs = Date.parse(entrada.trialHasta);
  const nuevoTrialHastaIso =
    entrada.trialHasta.includes("T") && !Number.isNaN(hastaMs)
      ? new Date(hastaMs + DIAS_EXTENSION_TRIAL * MS_POR_DIA).toISOString()
      : `${sumarDiasAR(hastaAR, DIAS_EXTENSION_TRIAL)}T15:00:00.000Z`;
  return {
    elegible: true,
    nuevoTrialHastaIso,
    hitosCumplidos,
    hitosRequeridos: HITOS_REQUERIDOS_EXTENSION,
  };
}
