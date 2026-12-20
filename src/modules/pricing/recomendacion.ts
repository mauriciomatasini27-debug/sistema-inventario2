import { CARGA_MAX_BP } from "./precios.js";
import { PASO_DEFECTO, redondearArriba } from "./redondeo.js";

export type EstadoRecomendacion = "ok" | "datos_insuficientes" | "carga_excedida";
export type ConfianzaRecomendacion = "alta" | "media" | "baja";

export interface InsumosRecomendacion {
  readonly costoCentavos: bigint;
  readonly ventasNetasCentavos: bigint;
  readonly gastosFijosCentavos: bigint;
  readonly retiroDuenoCentavos?: bigint;
  readonly incluirRetiro?: boolean;
  readonly impuestosBp?: number;
  readonly comisionesBp?: number;
  readonly margenNetoObjetivoBp: number;
  readonly pasoCentavos?: bigint;
  readonly diasHistoriaLimpia?: number;
  readonly incluyePreDespliegue?: boolean;
}

export interface Recomendacion {
  readonly estado: EstadoRecomendacion;
  readonly precioBrutoCentavos: bigint | null;
  readonly precioSugeridoCentavos: bigint | null;
  readonly cargaFijaBp: number | null;
  readonly cargaTotalBp: number | null;
  readonly denominadorBp: number | null;
  readonly conRetiro: boolean;
  readonly confianza: ConfianzaRecomendacion;
  readonly advertencias: ReadonlyArray<string>;
}

function exigirTasaBp(valor: number, nombre: string): number {
  if (!Number.isInteger(valor) || valor < 0 || valor >= CARGA_MAX_BP) {
    throw new Error(`${nombre} inválido (0–${CARGA_MAX_BP - 1} bp)`);
  }
  return valor;
}

// Mitad-arriba con enteros no negativos: (num + den / 2) / den.
function dividirMitadArriba(num: bigint, den: bigint): bigint {
  return (num + den / 2n) / den;
}

function evaluarConfianzaYAdvertencias(args: {
  readonly ventasNetasCentavos: bigint;
  readonly gastosFijosCentavos: bigint;
  readonly diasHistoriaLimpia: number;
  readonly incluyePreDespliegue: boolean;
}): { confianza: ConfianzaRecomendacion; advertencias: string[] } {
  const advertencias: string[] = [];
  if (args.ventasNetasCentavos <= 0n) {
    advertencias.push("Sin ventas netas en la ventana de 90 días para calcular la incidencia de gastos fijos.");
  }
  if (args.gastosFijosCentavos === 0n) {
    advertencias.push("Sin gastos fijos registrados en los últimos 90 días; el precio sugerido no absorbe estructura fija.");
  }
  if (args.incluyePreDespliegue) {
    advertencias.push("La ventana incluye movimientos previos al despliegue del catálogo cerrado de egresos.");
  }
  if (args.diasHistoriaLimpia < 30) {
    advertencias.push("Menos de 30 días de historia limpia post-despliegue.");
  } else if (args.diasHistoriaLimpia < 90) {
    advertencias.push("Menos de 90 días completos de historia limpia post-despliegue.");
  }

  let confianza: ConfianzaRecomendacion = "alta";
  if (args.ventasNetasCentavos <= 0n || args.diasHistoriaLimpia < 30 || args.gastosFijosCentavos === 0n) {
    confianza = "baja";
  } else if (args.diasHistoriaLimpia < 90 || args.incluyePreDespliegue) {
    confianza = "media";
  }

  return { confianza, advertencias };
}

export function recomendarPrecio(insumos: InsumosRecomendacion): Recomendacion {
  if (insumos.costoCentavos < 0n) throw new Error("costo negativo");
  if (insumos.gastosFijosCentavos < 0n) throw new Error("gastos fijos negativos");

  const incluirRetiro = insumos.incluirRetiro ?? false;
  const retiroDueno = insumos.retiroDuenoCentavos ?? 0n;
  if (retiroDueno < 0n) throw new Error("retiro negativo");
  const retiroAplicado = incluirRetiro ? retiroDueno : 0n;

  const impuestosBp = exigirTasaBp(insumos.impuestosBp ?? 0, "impuestosBp");
  const comisionesBp = exigirTasaBp(insumos.comisionesBp ?? 0, "comisionesBp");
  const margenNetoObjetivoBp = exigirTasaBp(insumos.margenNetoObjetivoBp, "margenNetoObjetivoBp");

  const paso = insumos.pasoCentavos ?? PASO_DEFECTO;
  redondearArriba(0n, paso);

  const diasHistoriaLimpia = insumos.diasHistoriaLimpia ?? 90;
  if (!Number.isInteger(diasHistoriaLimpia) || diasHistoriaLimpia < 0) {
    throw new Error("días de historia limpia inválidos");
  }
  const incluyePreDespliegue = insumos.incluyePreDespliegue ?? false;

  const { confianza, advertencias } = evaluarConfianzaYAdvertencias({
    ventasNetasCentavos: insumos.ventasNetasCentavos,
    gastosFijosCentavos: insumos.gastosFijosCentavos,
    diasHistoriaLimpia,
    incluyePreDespliegue,
  });

  if (insumos.ventasNetasCentavos <= 0n) {
    return Object.freeze({
      estado: "datos_insuficientes" as const,
      precioBrutoCentavos: null,
      precioSugeridoCentavos: null,
      cargaFijaBp: null,
      cargaTotalBp: null,
      denominadorBp: null,
      conRetiro: incluirRetiro,
      confianza,
      advertencias: Object.freeze(advertencias),
    });
  }

  const gastosTotales = insumos.gastosFijosCentavos + retiroAplicado;
  const cargaFijaBp = Number(dividirMitadArriba(gastosTotales * 10_000n, insumos.ventasNetasCentavos));
  const cargaTotalBp = cargaFijaBp + impuestosBp + comisionesBp + margenNetoObjetivoBp;
  const denominadorBp = 10_000 - cargaTotalBp;

  if (cargaTotalBp >= CARGA_MAX_BP) {
    advertencias.push("La carga total sobre el precio alcanza o supera el 60%; ajustá gastos o margen objetivo.");
    return Object.freeze({
      estado: "carga_excedida" as const,
      precioBrutoCentavos: null,
      precioSugeridoCentavos: null,
      cargaFijaBp,
      cargaTotalBp,
      denominadorBp,
      conRetiro: incluirRetiro,
      confianza,
      advertencias: Object.freeze(advertencias),
    });
  }

  const denominador = 10_000n - BigInt(cargaTotalBp);
  const precioBrutoCentavos = dividirMitadArriba(insumos.costoCentavos * 10_000n, denominador);
  const precioSugeridoCentavos = redondearArriba(precioBrutoCentavos, paso);

  return Object.freeze({
    estado: "ok" as const,
    precioBrutoCentavos,
    precioSugeridoCentavos,
    cargaFijaBp,
    cargaTotalBp,
    denominadorBp,
    conRetiro: incluirRetiro,
    confianza,
    advertencias: Object.freeze(advertencias),
  });
}

export interface RecomendacionConFallback {
  readonly recomendacion: Recomendacion;
  readonly usoFallbackMarkup: boolean;
}

export function recomendarPrecioConFallback(
  insumos: InsumosRecomendacion & { readonly markupDefectoBp: number },
): RecomendacionConFallback {
  const base = recomendarPrecio(insumos);
  if (base.estado !== "datos_insuficientes" || insumos.costoCentavos <= 0n || insumos.markupDefectoBp <= 0) {
    return Object.freeze({ recomendacion: base, usoFallbackMarkup: false });
  }
  const paso = insumos.pasoCentavos ?? PASO_DEFECTO;
  const precioBrutoCentavos = dividirMitadArriba(
    insumos.costoCentavos * BigInt(10_000 + insumos.markupDefectoBp),
    10_000n,
  );
  const precioSugeridoCentavos = redondearArriba(precioBrutoCentavos, paso);
  return Object.freeze({
    usoFallbackMarkup: true,
    recomendacion: Object.freeze({
      ...base,
      precioBrutoCentavos,
      precioSugeridoCentavos,
      advertencias: Object.freeze([
        ...base.advertencias,
        "Estimado con el recargo por defecto hasta juntar ventas en caja.",
      ]),
    }),
  });
}
