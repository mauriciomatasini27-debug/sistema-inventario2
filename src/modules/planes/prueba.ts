import type { EstadoCobroSuscripcion, OrigenSuscripcion } from "../../db/schema-planes.js";
import { fechaAR, parseFechaAR, type FechaAR } from "../../lib/fecha-ar.js";

const DIA_MS_AR = 86_400_000;

export interface EstadoPrueba {
  readonly en_prueba: boolean;
  readonly dias_restantes: number;
  readonly prueba_vencida: boolean;
  readonly hasta: FechaAR | null;
}

export interface EntradaPrueba {
  readonly esDemo?: boolean | undefined;
  readonly trialHasta: string | Date | null | undefined;
  readonly estadoCobro?: EstadoCobroSuscripcion | null | undefined;
  readonly origen?: OrigenSuscripcion | null | undefined;
  readonly hoy?: FechaAR | undefined;
  readonly ahora?: Date | number | undefined;
}

export function aFechaArOpcional(valor: string | Date | null | undefined): FechaAR | null {
  if (!valor) return null;
  if (valor instanceof Date) {
    return Number.isNaN(valor.getTime()) ? null : fechaAR(valor);
  }
  const directa = parseFechaAR(valor);
  if (directa) return directa;
  const ms = Date.parse(valor);
  return Number.isNaN(ms) ? null : fechaAR(ms);
}

export function suscripcionHabilitaComercio(estadoCobro: EstadoCobroSuscripcion | null | undefined): boolean {
  return estadoCobro === "activa" || estadoCobro === "gracia";
}

export function evaluarPrueba(entrada: EntradaPrueba): EstadoPrueba {
  if (entrada.esDemo || suscripcionHabilitaComercio(entrada.estadoCobro)) {
    return { en_prueba: false, dias_restantes: 0, prueba_vencida: false, hasta: null };
  }
  const hasta = aFechaArOpcional(entrada.trialHasta);
  if (!hasta) {
    return { en_prueba: false, dias_restantes: 0, prueba_vencida: false, hasta: null };
  }
  const hoy = entrada.hoy ?? fechaAR(entrada.ahora);
  const diffDias = Math.round(
    (Date.parse(`${hasta}T00:00:00Z`) - Date.parse(`${hoy}T00:00:00Z`)) / DIA_MS_AR,
  );
  if (diffDias < 0) {
    if (entrada.origen === "mercadopago" && entrada.estadoCobro === "prueba") {
      return { en_prueba: false, dias_restantes: 0, prueba_vencida: false, hasta };
    }
    return { en_prueba: false, dias_restantes: 0, prueba_vencida: true, hasta };
  }
  return { en_prueba: true, dias_restantes: diffDias, prueba_vencida: false, hasta };
}

export function esPruebaVencida(entrada: EntradaPrueba): boolean {
  return evaluarPrueba(entrada).prueba_vencida;
}
