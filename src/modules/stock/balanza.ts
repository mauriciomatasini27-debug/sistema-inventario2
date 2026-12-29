import { MAX_GRAMOS } from "../../lib/cantidades.js";
import { gramosDesdeImporte, type ResultadoGramos } from "../sales/linea_peso.js";

const PREFIJOS_PESO_AR = new Set(["20", "21", "22"]);
const PREFIJOS_IMPORTE_AR = new Set(["23", "24", "25", "26", "27", "28", "29"]);

export type DecimalesImporteBalanza = 0 | 1 | 2;

export type EtiquetaBalanza =
  | {
      tipo: "peso";
      prefijo: string;
      plu: string;
      pluNormalizado: string;
      gramos: number;
      ean13: string;
    }
  | {
      tipo: "importe";
      prefijo: string;
      plu: string;
      pluNormalizado: string;
      importeCentavos: bigint;
      decimalesImporte: DecimalesImporteBalanza;
      ean13: string;
    };

export function normalizarPluBalanza(plu: string): string {
  const sinCeros = plu.replace(/^0+/, "");
  return sinCeros.length > 0 ? sinCeros : "0";
}

export function calcularDigitoVerificadorEan13(primeros12: string): number {
  if (!/^\d{12}$/.test(primeros12)) {
    throw new RangeError("calcularDigitoVerificadorEan13 requiere exactamente 12 dígitos numéricos");
  }
  let suma = 0;
  let peso = 3;
  for (let i = 11; i >= 0; i -= 1) {
    suma += (primeros12.charCodeAt(i) - 48) * peso;
    peso = peso === 3 ? 1 : 3;
  }
  return (10 - (suma % 10)) % 10;
}

export function validarDigitoEan13(digitos: string): boolean {
  if (!/^\d{13}$/.test(digitos)) return false;
  return digitos.charCodeAt(12) - 48 === calcularDigitoVerificadorEan13(digitos.slice(0, 12));
}

function valorAImporteCentavos(valor: number, decimalesImporte: DecimalesImporteBalanza): bigint {
  const multiplicador = decimalesImporte === 0 ? 100n : decimalesImporte === 1 ? 10n : 1n;
  return BigInt(valor) * multiplicador;
}

export function parsearCodigoBalanza(
  raw: string,
  decimalesImporte: DecimalesImporteBalanza = 0,
): EtiquetaBalanza | null {
  const digitos = raw.replace(/[\s-]+/g, "");
  if (!/^2\d{12}$/.test(digitos)) return null;
  if (!validarDigitoEan13(digitos)) return null;

  const prefijo = digitos.slice(0, 2);
  const plu = digitos.slice(2, 7);
  if (/^0+$/.test(plu)) return null;
  const pluNormalizado = normalizarPluBalanza(plu);
  const valor = Number(digitos.slice(7, 12));
  if (!Number.isInteger(valor) || valor <= 0) return null;

  if (PREFIJOS_PESO_AR.has(prefijo)) {
    if (valor > MAX_GRAMOS) return null;
    return { tipo: "peso", prefijo, plu, pluNormalizado, gramos: valor, ean13: digitos };
  }
  if (PREFIJOS_IMPORTE_AR.has(prefijo)) {
    return {
      tipo: "importe",
      prefijo,
      plu,
      pluNormalizado,
      importeCentavos: valorAImporteCentavos(valor, decimalesImporte),
      decimalesImporte,
      ean13: digitos,
    };
  }
  return null;
}

export function esCodigoBalanza(raw: string): boolean {
  return parsearCodigoBalanza(raw) !== null;
}

export function resolverPesoEtiquetaBalanza(
  etiqueta: EtiquetaBalanza,
  centavosPorKg: number | bigint,
): ResultadoGramos {
  if (etiqueta.tipo === "peso") {
    if (etiqueta.gramos <= 0) return { ok: false, motivo: "cero" };
    if (etiqueta.gramos > MAX_GRAMOS) return { ok: false, motivo: "excede_maximo" };
    return { ok: true, gramos: etiqueta.gramos };
  }
  return gramosDesdeImporte(etiqueta.importeCentavos, centavosPorKg);
}
