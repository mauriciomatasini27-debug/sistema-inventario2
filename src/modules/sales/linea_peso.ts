import { esCantidadValida, esCantidadValidaParaUnidad, MAX_GRAMOS } from "../../lib/cantidades.js";
import { formatearPesos } from "../../lib/pesos.js";

export { esCantidadValida, esCantidadValidaParaUnidad, MAX_GRAMOS } from "../../lib/cantidades.js";

export const UNIDADES_VENTA = ["unidad", "kg", "docena"] as const;
export type UnidadVenta = (typeof UNIDADES_VENTA)[number];
export const UNIDADES_POR_DOCENA = 12;

export function esUnidadVenta(valor: unknown): valor is UnidadVenta {
  return valor === "unidad" || valor === "kg" || valor === "docena";
}

export function unidadVentaDesdePorPeso(porPeso: boolean | undefined): UnidadVenta {
  return porPeso === true ? "kg" : "unidad";
}

export function porPesoDesdeUnidadVenta(unidad: UnidadVenta): boolean {
  return unidad === "kg";
}

export function etiquetaPrecioPorUnidad(unidad: UnidadVenta): string {
  if (unidad === "kg") return "/kg";
  if (unidad === "docena") return "/doc";
  return "c/u";
}

export function etiquetaCortaUnidad(unidad: UnidadVenta): string {
  if (unidad === "kg") return "kg";
  if (unidad === "docena") return "doc";
  return "u";
}

export type MotivoPeso = "vacio" | "cero" | "negativo" | "decimales" | "invalido" | "excede_maximo";

export type ResultadoGramos =
  | { readonly ok: true; readonly gramos: number }
  | { readonly ok: false; readonly motivo: MotivoPeso };

function limpiarEntradaPeso(texto: string): string {
  return texto
    .replace(/[\u00a0\u202f\u200b]/g, "")
    .replace(/\u2212/g, "-")
    .trim();
}

function esEnteroSeguro(valor: number | bigint): boolean {
  return typeof valor === "bigint" || Number.isSafeInteger(valor);
}

function aBigIntEntero(valor: number | bigint, nombre: string): bigint {
  if (typeof valor === "bigint") return valor;
  if (!Number.isSafeInteger(valor)) {
    throw new RangeError(`${nombre} debe ser un entero finito seguro`);
  }
  return BigInt(valor);
}

function divRoundHalfAwayFromZero(numerador: bigint, divisor: bigint): bigint {
  const mitad = divisor / 2n;
  return numerador >= 0n
    ? (numerador + mitad) / divisor
    : -((-numerador + mitad) / divisor);
}

function digitosDelEntero(texto: string): string | null {
  if (/^\d+$/.test(texto)) return texto;
  const grupos = texto.split(".");
  // P10-94 [tenant]: 1000 kg = 1_000_000 g es válido, así que la parte entera admite 4 dígitos.
  if (grupos[0] === undefined || !/^\d{1,4}$/.test(grupos[0])) return null;
  for (const grupo of grupos.slice(1)) {
    if (!/^\d{3}$/.test(grupo)) return null;
  }
  return grupos.join("");
}

function separar(texto: string, indice: number): [string, string] {
  return [texto.slice(0, indice), texto.slice(indice + 1)];
}

export function convertirKgAGramos(texto: string): ResultadoGramos {
  const limpio = limpiarEntradaPeso(texto);
  if (limpio === "") return { ok: false, motivo: "vacio" };
  if (limpio.startsWith("-")) {
    const abs = limpio.slice(1);
    if (!/^[0-9.,]+$/.test(abs)) return { ok: false, motivo: "invalido" };
    return /^0+(?:[.,]0+)?$/.test(abs) ? { ok: false, motivo: "cero" } : { ok: false, motivo: "negativo" };
  }
  if (!/^[0-9.,]+$/.test(limpio)) return { ok: false, motivo: "invalido" };

  const coma = limpio.lastIndexOf(",");
  const punto = limpio.lastIndexOf(".");
  let entero: string;
  let decimales: string;
  if (coma >= 0 && punto >= 0) {
    const usaComa = coma > punto;
    [entero, decimales] = separar(limpio, usaComa ? coma : punto);
    if (entero.includes(usaComa ? "," : ".")) return { ok: false, motivo: "invalido" };
  } else if (coma >= 0) {
    [entero, decimales] = separar(limpio, coma);
  } else if (punto >= 0) {
    [entero, decimales] = separar(limpio, punto);
  } else {
    entero = limpio;
    decimales = "";
  }

  if (entero === "" && decimales === "") return { ok: false, motivo: "invalido" };
  if (decimales.length > 3) return { ok: false, motivo: "decimales" };
  if (decimales !== "" && !/^\d+$/.test(decimales)) return { ok: false, motivo: "invalido" };
  const digitos = entero === "" ? "0" : digitosDelEntero(entero);
  if (digitos === null) return { ok: false, motivo: "invalido" };

  const gramos = Number(digitos) * 1000 + Number(decimales.padEnd(3, "0"));
  if (!Number.isSafeInteger(gramos)) return { ok: false, motivo: "excede_maximo" };
  if (gramos === 0) return { ok: false, motivo: "cero" };
  if (gramos > MAX_GRAMOS) return { ok: false, motivo: "excede_maximo" };
  return { ok: true, gramos };
}

export function convertirGramosDirectos(texto: string): ResultadoGramos {
  const limpio = limpiarEntradaPeso(texto);
  if (limpio === "") return { ok: false, motivo: "vacio" };
  if (limpio.startsWith("-")) {
    const abs = limpio.slice(1);
    if (!/^\d+$/.test(abs)) return { ok: false, motivo: "invalido" };
    return /^0+$/.test(abs) ? { ok: false, motivo: "cero" } : { ok: false, motivo: "negativo" };
  }
  if (/^\d*[.,]\d+$/.test(limpio)) return { ok: false, motivo: "decimales" };
  if (!/^\d+$/.test(limpio)) return { ok: false, motivo: "invalido" };
  const normalizado = limpio.replace(/^0+(?=\d)/, "");
  const gramos = Number(normalizado);
  if (!Number.isSafeInteger(gramos) || gramos > MAX_GRAMOS) return { ok: false, motivo: "excede_maximo" };
  if (gramos === 0) return { ok: false, motivo: "cero" };
  return { ok: true, gramos };
}

export function gramosDesdeImporte(
  importeCentavos: number | bigint,
  centavosPorKg: number | bigint,
): ResultadoGramos {
  if (!esEnteroSeguro(importeCentavos) || !esEnteroSeguro(centavosPorKg)) {
    return { ok: false, motivo: "invalido" };
  }
  const importe = BigInt(importeCentavos);
  const precio = BigInt(centavosPorKg);
  if (importe < 0n || precio <= 0n) return { ok: false, motivo: "invalido" };
  if (importe === 0n) return { ok: false, motivo: "cero" };
  const gramosBig = divRoundHalfAwayFromZero(importe * 1000n, precio);
  if (gramosBig <= 0n) return { ok: false, motivo: "cero" };
  if (gramosBig > BigInt(MAX_GRAMOS)) return { ok: false, motivo: "excede_maximo" };
  return { ok: true, gramos: Number(gramosBig) };
}

export function subtotalPorPeso(gramos: number | bigint, centavosPorKg: number | bigint): bigint {
  const g = aBigIntEntero(gramos, "gramos");
  const p = aBigIntEntero(centavosPorKg, "centavosPorKg");
  return divRoundHalfAwayFromZero(g * p, 1000n);
}

export function subtotalPorDocena(unidades: number | bigint, centavosPorDocena: number | bigint): bigint {
  const u = aBigIntEntero(unidades, "unidades");
  const p = aBigIntEntero(centavosPorDocena, "centavosPorDocena");
  return divRoundHalfAwayFromZero(u * p, 12n);
}

export function subtotalPorUnidad(
  cantidad: number | bigint,
  precioCentavos: number | bigint,
  unidad: UnidadVenta,
): bigint {
  if (unidad === "kg") return subtotalPorPeso(cantidad, precioCentavos);
  if (unidad === "docena") return subtotalPorDocena(cantidad, precioCentavos);
  return aBigIntEntero(cantidad, "cantidad") * aBigIntEntero(precioCentavos, "precioCentavos");
}

export function subtotalLinea(cantidad: number, precioCentavos: number | bigint, porPeso: boolean | undefined): bigint {
  return subtotalPorUnidad(cantidad, precioCentavos, unidadVentaDesdePorPeso(porPeso));
}

export function formatearKilogramos(gramos: number): string {
  return `${Math.floor(gramos / 1000)},${String(gramos % 1000).padStart(3, "0")}`;
}

const FRACCION_DOCENA: Record<number, string> = {
  3: "1/4",
  6: "1/2",
  9: "3/4",
};

export function formatearDocenas(unidades: number): string {
  if (!Number.isFinite(unidades) || !Number.isInteger(unidades)) {
    return `${unidades} u`;
  }
  if (unidades === 0) return "0 u";
  const signo = unidades < 0 ? "-" : "";
  const abs = Math.abs(unidades);
  const enteras = Math.floor(abs / UNIDADES_POR_DOCENA);
  const resto = abs % UNIDADES_POR_DOCENA;
  if (resto === 0) return `${signo}${enteras} doc (${unidades} u)`;
  const fraccion = FRACCION_DOCENA[resto];
  if (fraccion) {
    const base = enteras > 0 ? `${enteras} ${fraccion}` : fraccion;
    return `${signo}${base} doc (${unidades} u)`;
  }
  return `${unidades} u`;
}

export function formatearCantidadPorUnidad(cantidad: number, unidad: UnidadVenta): string {
  if (unidad === "kg") return `${formatearKilogramos(cantidad)} kg`;
  if (unidad === "docena") return formatearDocenas(cantidad);
  return `${cantidad} u`;
}

export function descripcionLineaPeso(gramos: number, centavosPorKg: number): string {
  return `${formatearKilogramos(gramos)} kg × ${formatearPesos(centavosPorKg)}/kg = ${formatearPesos(subtotalPorPeso(gramos, centavosPorKg))}`;
}

export function descripcionLineaDocena(unidades: number, centavosPorDocena: number): string {
  return `${formatearDocenas(unidades)} × ${formatearPesos(centavosPorDocena)}/doc = ${formatearPesos(subtotalPorDocena(unidades, centavosPorDocena))}`;
}

export function mensajeErrorPeso(motivo: MotivoPeso): string {
  switch (motivo) {
    case "vacio":
      return "Escribí el peso en kilogramos";
    case "cero":
      return "El peso tiene que ser mayor a cero";
    case "negativo":
      return "El peso no puede ser negativo";
    case "decimales":
      return "Usá hasta 3 decimales para el peso (ej. 1,250)";
    case "invalido":
      return "Peso inválido, ej. 1,250 kg";
    case "excede_maximo":
      return `El peso no puede superar los ${formatearKilogramos(MAX_GRAMOS)} kg`;
  }
}

export function mensajeErrorGramos(motivo: MotivoPeso): string {
  switch (motivo) {
    case "vacio":
      return "Escribí el peso en gramos";
    case "cero":
      return "El peso tiene que ser mayor a 0 g";
    case "negativo":
      return "El peso no puede ser negativo";
    case "decimales":
      return "Ingresá gramos enteros, sin puntos ni comas (ej. 350 o 1000)";
    case "invalido":
      return "Peso inválido, ej. 350 g";
    case "excede_maximo":
      return `El peso no puede superar los ${formatearKilogramos(MAX_GRAMOS)} kg`;
  }
}
