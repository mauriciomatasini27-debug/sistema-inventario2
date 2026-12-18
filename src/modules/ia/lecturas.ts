import { fechaAR, mesAR, parseFechaAR, sumarDiasAR, type FechaAR } from "../../lib/fecha-ar.js";
import { coincideDifuso, normalizarBusqueda } from "../inventario/busqueda.js";
import { fichaProducto } from "../pricing/precios.js";

export interface LineaVentaTop {
  readonly sku: string;
  readonly nombre: string;
  readonly cantidad: number;
  readonly totalCentavos: bigint;
}

export interface DevolucionTop {
  readonly sku: string;
  readonly cantidad: number;
}

export interface TopProducto {
  readonly sku: string;
  readonly nombre: string;
  readonly cantidad: number;
  readonly totalCentavos: string;
}

export function calcularTopProductos(
  ventas: readonly LineaVentaTop[],
  devoluciones: readonly DevolucionTop[],
  limite: number,
): TopProducto[] {
  const porSku = new Map<string, { sku: string; nombre: string; cantidad: number; totalCentavos: bigint }>();
  for (const venta of ventas) {
    const acumulado = porSku.get(venta.sku);
    if (acumulado) {
      acumulado.cantidad += venta.cantidad;
      acumulado.totalCentavos += venta.totalCentavos;
      if (acumulado.nombre === "" && venta.nombre !== "") acumulado.nombre = venta.nombre;
    } else {
      porSku.set(venta.sku, {
        sku: venta.sku,
        nombre: venta.nombre,
        cantidad: venta.cantidad,
        totalCentavos: venta.totalCentavos,
      });
    }
  }
  for (const devolucion of devoluciones) {
    const acumulado = porSku.get(devolucion.sku);
    if (acumulado) acumulado.cantidad -= devolucion.cantidad;
  }
  return [...porSku.values()]
    .filter((p) => p.cantidad > 0)
    .sort((a, b) => {
      if (a.cantidad !== b.cantidad) return b.cantidad - a.cantidad;
      return a.sku < b.sku ? -1 : a.sku > b.sku ? 1 : 0;
    })
    .slice(0, limite)
    .map((p) => ({
      sku: p.sku,
      nombre: p.nombre,
      cantidad: p.cantidad,
      totalCentavos: p.totalCentavos.toString(),
    }));
}

export interface ProductoCatalogoCosto {
  readonly sku: string;
  readonly nombre: string;
  readonly precioCentavos: bigint;
  readonly costoCentavos: bigint | null;
}

export interface MargenProducto {
  readonly sku: string;
  readonly nombre: string;
  readonly precioCentavos: string;
  readonly costoCentavos: string | null;
  readonly margenCentavos: string | null;
  readonly margenPorcentaje: number | null;
}

export function margenDeProducto(producto: ProductoCatalogoCosto): MargenProducto {
  if (producto.costoCentavos === null) {
    return {
      sku: producto.sku,
      nombre: producto.nombre,
      precioCentavos: producto.precioCentavos.toString(),
      costoCentavos: null,
      margenCentavos: null,
      margenPorcentaje: null,
    };
  }
  const ficha = fichaProducto({
    costoCentavos: producto.costoCentavos,
    precioCentavos: producto.precioCentavos,
  });
  return {
    sku: producto.sku,
    nombre: producto.nombre,
    precioCentavos: producto.precioCentavos.toString(),
    costoCentavos: producto.costoCentavos.toString(),
    margenCentavos: ficha.gananciaCentavos.toString(),
    margenPorcentaje: ficha.margenBp === null ? null : ficha.margenBp / 100,
  };
}

export function buscarProductoPorTexto(
  catalogo: readonly ProductoCatalogoCosto[],
  texto: string,
): ProductoCatalogoCosto | null {
  const buscado = normalizarBusqueda(texto);
  const exacto = catalogo.find((p) => normalizarBusqueda(p.sku) === buscado);
  if (exacto) return exacto;
  return catalogo.find((p) => coincideDifuso([p.sku, p.nombre], texto)) ?? null;
}

export function productosMenorMargen(
  catalogo: readonly ProductoCatalogoCosto[],
  limite = 5,
): MargenProducto[] {
  return catalogo
    .map(margenDeProducto)
    .filter((p) => p.margenPorcentaje !== null)
    .sort((a, b) => {
      if (a.margenPorcentaje !== b.margenPorcentaje) {
        return (a.margenPorcentaje ?? 0) - (b.margenPorcentaje ?? 0);
      }
      return a.sku < b.sku ? -1 : a.sku > b.sku ? 1 : 0;
    })
    .slice(0, limite);
}

export interface ProductoStock {
  readonly sku: string;
  readonly nombre: string;
  readonly stock: number;
}

export interface MovimientoRotacion {
  readonly sku: string;
  readonly tipo: "venta" | "devolucion";
  readonly cantidad: number;
  readonly ocurridoEn: string | null;
}

export interface RotacionProducto {
  readonly sku: string;
  readonly nombre: string;
  readonly stock: number;
  readonly unidadesVendidas: number;
  readonly ultimaVentaEl: string | null;
}

export function calcularRotacionLenta(
  catalogo: readonly ProductoStock[],
  movimientos: readonly MovimientoRotacion[],
  limite = 10,
): RotacionProducto[] {
  const porSku = new Map<string, { vendidas: number; ultima: string | null }>();
  for (const movimiento of movimientos) {
    const acumulado = porSku.get(movimiento.sku) ?? { vendidas: 0, ultima: null };
    acumulado.vendidas += movimiento.tipo === "venta" ? movimiento.cantidad : -movimiento.cantidad;
    if (
      movimiento.tipo === "venta" &&
      movimiento.ocurridoEn !== null &&
      (acumulado.ultima === null || movimiento.ocurridoEn > acumulado.ultima)
    ) {
      acumulado.ultima = movimiento.ocurridoEn;
    }
    porSku.set(movimiento.sku, acumulado);
  }
  return catalogo
    .filter((p) => p.stock > 0)
    .map((p) => {
      const acumulado = porSku.get(p.sku);
      return {
        sku: p.sku,
        nombre: p.nombre,
        stock: p.stock,
        unidadesVendidas: acumulado?.vendidas ?? 0,
        ultimaVentaEl: acumulado?.ultima ?? null,
      };
    })
    .sort((a, b) => {
      if (a.unidadesVendidas !== b.unidadesVendidas) return a.unidadesVendidas - b.unidadesVendidas;
      if (a.stock !== b.stock) return b.stock - a.stock;
      return a.sku < b.sku ? -1 : a.sku > b.sku ? 1 : 0;
    })
    .slice(0, limite);
}

export type PresetComparativaVentas = "semana_vs_anterior" | "mes_vs_anterior" | "hoy_vs_ayer";

export interface PeriodoComparativa {
  readonly desde: string;
  readonly hasta: string;
  readonly etiqueta: string;
}

export interface ParamsComparativaVentas {
  readonly desdeA?: string | undefined;
  readonly hastaA?: string | undefined;
  readonly desdeB?: string | undefined;
  readonly hastaB?: string | undefined;
  readonly preset?: PresetComparativaVentas | undefined;
}

export interface VentaComparativaInput {
  readonly totalCentavos: bigint;
  readonly ocurridoEn: Date;
}

export interface DevolucionComparativaInput {
  readonly montoCentavos: bigint;
  readonly ocurridoEn: Date;
}

export interface ResumenPeriodoComparado {
  readonly desde: string;
  readonly hasta: string;
  readonly etiqueta: string;
  readonly totalCentavos: string;
  readonly tickets: number;
}

export interface ResultadoComparativaVentas {
  readonly periodoA: ResumenPeriodoComparado;
  readonly periodoB: ResumenPeriodoComparado;
  readonly diferenciaCentavos: string;
  readonly variacionPorcentaje: number | null;
  readonly tendencia: "subio" | "bajo" | "igual";
}

function etiquetaDePeriodo(desde: string, hasta: string): string {
  return desde === hasta ? desde : `${desde} al ${hasta}`;
}

function normalizarFecha(valor: string | undefined): FechaAR | null {
  return valor === undefined ? null : parseFechaAR(valor);
}

function diasEntre(desde: FechaAR, hasta: FechaAR): number {
  const ms = Date.parse(`${hasta}T00:00:00Z`) - Date.parse(`${desde}T00:00:00Z`);
  return Math.round(ms / 86_400_000);
}

function normalizarRango(desde: FechaAR | null, hasta: FechaAR | null): [FechaAR, FechaAR] {
  const inicio = desde ?? hasta!;
  const fin = hasta ?? desde!;
  return inicio <= fin ? [inicio, fin] : [fin, inicio];
}

export function resolverPeriodosComparativa(
  ahora: Date,
  params: ParamsComparativaVentas,
): { periodoA: PeriodoComparativa; periodoB: PeriodoComparativa } {
  const hoy = fechaAR(ahora);
  const desdeA = normalizarFecha(params.desdeA);
  const hastaA = normalizarFecha(params.hastaA);
  const desdeB = normalizarFecha(params.desdeB);
  const hastaB = normalizarFecha(params.hastaB);

  if (desdeA !== null || hastaA !== null) {
    const [dA, hA] = normalizarRango(desdeA, hastaA);
    let dB: FechaAR;
    let hB: FechaAR;
    if (desdeB !== null || hastaB !== null) {
      [dB, hB] = normalizarRango(desdeB, hastaB);
    } else {
      const span = diasEntre(dA, hA);
      hB = sumarDiasAR(dA, -1);
      dB = sumarDiasAR(hB, -span);
    }
    return {
      periodoA: { desde: dA, hasta: hA, etiqueta: etiquetaDePeriodo(dA, hA) },
      periodoB: { desde: dB, hasta: hB, etiqueta: etiquetaDePeriodo(dB, hB) },
    };
  }

  if (desdeB !== null || hastaB !== null) {
    const [dB, hB] = normalizarRango(desdeB, hastaB);
    const span = diasEntre(dB, hB);
    const dA = sumarDiasAR(hB, 1);
    const hA = sumarDiasAR(dA, span);
    return {
      periodoA: { desde: dA, hasta: hA, etiqueta: etiquetaDePeriodo(dA, hA) },
      periodoB: { desde: dB, hasta: hB, etiqueta: etiquetaDePeriodo(dB, hB) },
    };
  }

  if (params.preset === "hoy_vs_ayer") {
    const ayer = sumarDiasAR(hoy, -1);
    return {
      periodoA: { desde: hoy, hasta: hoy, etiqueta: etiquetaDePeriodo(hoy, hoy) },
      periodoB: { desde: ayer, hasta: ayer, etiqueta: etiquetaDePeriodo(ayer, ayer) },
    };
  }

  if (params.preset === "semana_vs_anterior") {
    const diaSemana = new Date(`${hoy}T12:00:00Z`).getUTCDay();
    const diasDesdeLunes = (diaSemana + 6) % 7;
    const lunesA = sumarDiasAR(hoy, -diasDesdeLunes);
    const lunesB = sumarDiasAR(lunesA, -7);
    const domingoB = sumarDiasAR(lunesA, -1);
    return {
      periodoA: { desde: lunesA, hasta: hoy, etiqueta: etiquetaDePeriodo(lunesA, hoy) },
      periodoB: { desde: lunesB, hasta: domingoB, etiqueta: etiquetaDePeriodo(lunesB, domingoB) },
    };
  }

  const mesActual = mesAR(ahora);
  const inicioMesA = `${mesActual}-01` as FechaAR;
  const finMesB = sumarDiasAR(inicioMesA, -1);
  const inicioMesB = `${finMesB.slice(0, 7)}-01` as FechaAR;
  return {
    periodoA: { desde: inicioMesA, hasta: hoy, etiqueta: etiquetaDePeriodo(inicioMesA, hoy) },
    periodoB: { desde: inicioMesB, hasta: finMesB, etiqueta: etiquetaDePeriodo(inicioMesB, finMesB) },
  };
}

function rangoInstantesAR(periodo: PeriodoComparativa): { desde: Date; hasta: Date } {
  const desde = new Date(`${periodo.desde}T03:00:00.000Z`);
  const hasta = new Date(new Date(`${periodo.hasta}T03:00:00.000Z`).getTime() + 86_400_000);
  return { desde, hasta };
}

function sumarNetoEnPeriodo(
  ventas: readonly VentaComparativaInput[],
  devoluciones: readonly DevolucionComparativaInput[],
  periodo: PeriodoComparativa,
): { total: bigint; tickets: number } {
  const { desde, hasta } = rangoInstantesAR(periodo);
  let bruto = 0n;
  let tickets = 0;
  for (const v of ventas) {
    if (v.ocurridoEn >= desde && v.ocurridoEn < hasta) {
      bruto += v.totalCentavos;
      tickets += 1;
    }
  }
  let devuelto = 0n;
  for (const d of devoluciones) {
    if (d.ocurridoEn >= desde && d.ocurridoEn < hasta) {
      devuelto += d.montoCentavos;
    }
  }
  return { total: bruto - devuelto, tickets };
}

export function compararPeriodosVentas(input: {
  ventas: readonly VentaComparativaInput[];
  devoluciones: readonly DevolucionComparativaInput[];
  periodoA: PeriodoComparativa;
  periodoB: PeriodoComparativa;
}): ResultadoComparativaVentas {
  const a = sumarNetoEnPeriodo(input.ventas, input.devoluciones, input.periodoA);
  const b = sumarNetoEnPeriodo(input.ventas, input.devoluciones, input.periodoB);
  const diferencia = a.total - b.total;
  let variacionPorcentaje: number | null;
  if (b.total === 0n) {
    variacionPorcentaje = a.total === 0n ? 0 : null;
  } else {
    variacionPorcentaje = Math.round((Number(diferencia) / Number(b.total)) * 10_000) / 100;
  }
  const tendencia = diferencia > 0n ? "subio" : diferencia < 0n ? "bajo" : "igual";
  return {
    periodoA: {
      ...input.periodoA,
      totalCentavos: a.total.toString(),
      tickets: a.tickets,
    },
    periodoB: {
      ...input.periodoB,
      totalCentavos: b.total.toString(),
      tickets: b.tickets,
    },
    diferenciaCentavos: diferencia.toString(),
    variacionPorcentaje,
    tendencia,
  };
}
