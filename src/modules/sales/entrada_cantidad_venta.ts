import { mensajePesos, parsearPesos } from "../../lib/pesos.js";
import {
  convertirGramosDirectos,
  convertirKgAGramos,
  formatearKilogramos,
  gramosDesdeImporte,
  mensajeErrorGramos,
  mensajeErrorPeso,
  type UnidadVenta,
} from "./linea_peso.js";

export type ModoEntradaPeso = "g" | "kg" | "importe";

export const MODO_PESO_DEFECTO: ModoEntradaPeso = "g";
export const PASO_GRAMOS_VENTA = 50;
export const UMBRAL_AVISO_KG_GRAMOS = 25_000;

export const CHIPS_PESO_GRAMOS = [
  { etiqueta: "100g", gramos: 100 },
  { etiqueta: "150g", gramos: 150 },
  { etiqueta: "250g", gramos: 250 },
  { etiqueta: "500g", gramos: 500 },
  { etiqueta: "1kg", gramos: 1000 },
] as const;

export const CHIPS_DOCENA = [
  { etiqueta: "¼ doc (3)", unidades: 3 },
  { etiqueta: "½ doc (6)", unidades: 6 },
  { etiqueta: "1 doc (12)", unidades: 12 },
  { etiqueta: "Maple (30)", unidades: 30 },
] as const;

export type ResultadoEntradaPeso =
  | { readonly ok: true; readonly gramos: number; readonly avisoPesoAlto: string | null }
  | { readonly ok: false; readonly mensaje: string };

export function avisoPesoAltoKg(gramos: number): string | null {
  if (!Number.isInteger(gramos) || gramos <= UMBRAL_AVISO_KG_GRAMOS) return null;
  return `Confirmá el peso: cargaste ${formatearKilogramos(gramos)} kg (más de 25 kg). Si querías gramos, cambiá a g.`;
}

export function parsearEntradaPesoVenta(args: {
  readonly modo: ModoEntradaPeso;
  readonly texto: string;
  readonly precioPorKgCentavos: number;
}): ResultadoEntradaPeso {
  if (args.modo === "g") {
    const r = convertirGramosDirectos(args.texto);
    if (!r.ok) return { ok: false, mensaje: mensajeErrorGramos(r.motivo) };
    return { ok: true, gramos: r.gramos, avisoPesoAlto: null };
  }
  if (args.modo === "kg") {
    const r = convertirKgAGramos(args.texto);
    if (!r.ok) return { ok: false, mensaje: mensajeErrorPeso(r.motivo) };
    return { ok: true, gramos: r.gramos, avisoPesoAlto: avisoPesoAltoKg(r.gramos) };
  }
  if (!Number.isInteger(args.precioPorKgCentavos) || args.precioPorKgCentavos <= 0) {
    return {
      ok: false,
      mensaje: "Cargá primero el precio por kilo para calcular el peso desde el importe.",
    };
  }
  const parseo = parsearPesos(args.texto);
  if (!parseo.ok) return { ok: false, mensaje: mensajePesos(parseo.motivo) };
  const gramos = gramosDesdeImporte(parseo.centavos, args.precioPorKgCentavos);
  if (!gramos.ok) return { ok: false, mensaje: mensajeErrorPeso(gramos.motivo) };
  return { ok: true, gramos: gramos.gramos, avisoPesoAlto: null };
}

export function pasoCantidadCarrito(unidad: UnidadVenta): number {
  return unidad === "kg" ? PASO_GRAMOS_VENTA : 1;
}

export function textoEtiquetaCantidad(unidad: UnidadVenta, modoPeso: ModoEntradaPeso): string {
  if (unidad === "docena") return "Unidades (docena)";
  if (unidad === "kg") {
    if (modoPeso === "g") return "Peso (g)";
    if (modoPeso === "importe") return "Importe ($)";
    return "Peso (kg)";
  }
  return "Cantidad";
}

export function textoEtiquetaPrecio(unidad: UnidadVenta): string {
  if (unidad === "kg") return "Precio ($/kg)";
  if (unidad === "docena") return "Precio ($/doc)";
  return "Precio (pesos)";
}

export function textoPlaceholderCantidad(unidad: UnidadVenta, modoPeso: ModoEntradaPeso): string {
  if (unidad === "docena") return "Ej. 6";
  if (unidad === "kg") {
    if (modoPeso === "g") return "Ej. 250";
    if (modoPeso === "importe") return "Ej. 1.500";
    return "Ej. 1,250";
  }
  return "1";
}
