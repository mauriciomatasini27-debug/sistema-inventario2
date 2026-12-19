import { fechaAR, mesAR, parseFechaAR, sumarDiasAR, type FechaAR } from "../../lib/fecha-ar.js";
import { coincideDifuso, normalizarBusqueda } from "../inventario/busqueda.js";
import { fichaProducto } from "../pricing/precios.js";
import { derivar_estado, dias_para_vencer, type EstadoGuardado } from "../utilities/facturas_servicios.js";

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

export function sumarNetoEnPeriodo(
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

export interface ProveedorCompraInput {
  readonly cuit: string;
  readonly nombre: string;
}

export interface FacturaCompraInput {
  readonly id: string;
  readonly supplierCuit: string;
  readonly nombreProveedor: string | null;
  readonly tipo: string;
  readonly fechaIso: string;
  readonly totalCentavos: bigint;
  readonly compensatoriaDe: string | null;
}

export interface PagoCompraInput {
  readonly facturaId: string | null;
  readonly supplierCuit: string;
  readonly montoCentavos: bigint;
}

export interface ParamsComprasProveedores {
  readonly desde?: string;
  readonly hasta?: string;
  readonly proveedor?: string;
  readonly limite?: number;
}

export interface ProveedorResumenIA {
  readonly cuit: string;
  readonly nombre: string;
  readonly totalCompradoCentavos: string;
  readonly cantidadFacturas: number;
  readonly saldoPendienteCentavos: string;
}

export interface CompraProveedorItemIA {
  readonly id: string;
  readonly cuit: string;
  readonly nombreProveedor: string;
  readonly fechaIso: string;
  readonly totalCentavos: string;
  readonly saldoPendienteCentavos: string;
}

export type FacturaPendienteIA = CompraProveedorItemIA;
export type CompraRecienteIA = CompraProveedorItemIA;

export interface ResultadoComprasProveedores {
  readonly periodo: { readonly desde: string; readonly hasta: string };
  readonly totalCompradoCentavos: string;
  readonly cantidadFacturas: number;
  readonly saldoPendienteCentavos: string;
  readonly porProveedor: ProveedorResumenIA[];
  readonly facturasPendientes: FacturaPendienteIA[];
  readonly comprasRecientes: CompraRecienteIA[];
}

function normalizarCuitSimple(valor: string): string {
  return valor.replace(/\D/g, "");
}

function coincideProveedorFiltro(
  cuit: string,
  nombre: string,
  filtro: string,
): boolean {
  const consulta = normalizarBusqueda(filtro);
  const digitosFiltro = normalizarCuitSimple(filtro);
  if (digitosFiltro.length >= 4 && normalizarCuitSimple(cuit).includes(digitosFiltro)) {
    return true;
  }
  if (consulta !== "" && normalizarBusqueda(nombre).includes(consulta)) {
    return true;
  }
  return coincideDifuso([nombre], filtro);
}

export function calcularComprasProveedores(input: {
  ahora: Date;
  proveedores: readonly ProveedorCompraInput[];
  facturas: readonly FacturaCompraInput[];
  pagos: readonly PagoCompraInput[];
  params: ParamsComprasProveedores;
}): ResultadoComprasProveedores {
  const limite = Math.min(Math.max(input.params.limite ?? 10, 1), 20);
  const filtroProveedor = input.params.proveedor?.trim();
  const tieneRangoExplicito = input.params.desde !== undefined || input.params.hasta !== undefined;
  const periodo = {
    desde: input.params.desde ?? (tieneRangoExplicito ? "0000-01-01" : `${mesAR(input.ahora)}-01`),
    hasta: input.params.hasta ?? (tieneRangoExplicito ? "9999-12-31" : fechaAR(input.ahora)),
  };

  const nombresPorCuit = new Map<string, string>();
  for (const p of input.proveedores) {
    nombresPorCuit.set(normalizarCuitSimple(p.cuit), p.nombre);
  }
  for (const f of input.facturas) {
    const cuit = normalizarCuitSimple(f.supplierCuit);
    if (!nombresPorCuit.has(cuit) && f.nombreProveedor) {
      nombresPorCuit.set(cuit, f.nombreProveedor);
    }
  }

  let cuitsPermitidos: Set<string> | null = null;
  if (filtroProveedor) {
    cuitsPermitidos = new Set<string>();
    for (const [cuit, nombre] of nombresPorCuit.entries()) {
      if (coincideProveedorFiltro(cuit, nombre, filtroProveedor)) {
        cuitsPermitidos.add(cuit);
      }
    }
  }

  const compensadas = new Set<string>();
  for (const f of input.facturas) {
    if (f.tipo === "nota_credito" && f.compensatoriaDe) {
      compensadas.add(f.compensatoriaDe);
    }
  }

  const facturasActivas = input.facturas.filter((f) => {
    if (f.tipo !== "factura" || compensadas.has(f.id)) return false;
    const cuit = normalizarCuitSimple(f.supplierCuit);
    return cuitsPermitidos === null || cuitsPermitidos.has(cuit);
  });

  const pagadoPorFactura = new Map<string, bigint>();
  const pagadoPorCuit = new Map<string, bigint>();
  for (const pago of input.pagos) {
    if (pago.facturaId && compensadas.has(pago.facturaId)) continue;
    const cuit = normalizarCuitSimple(pago.supplierCuit);
    if (cuitsPermitidos !== null && !cuitsPermitidos.has(cuit)) continue;
    pagadoPorCuit.set(cuit, (pagadoPorCuit.get(cuit) ?? 0n) + pago.montoCentavos);
    if (pago.facturaId) {
      pagadoPorFactura.set(
        pago.facturaId,
        (pagadoPorFactura.get(pago.facturaId) ?? 0n) + pago.montoCentavos,
      );
    }
  }

  const resumenPorCuit = new Map<
    string,
    {
      cuit: string;
      nombre: string;
      totalComprado: bigint;
      cantidadFacturas: number;
      facturadoTotal: bigint;
    }
  >();

  let totalCompradoPeriodo = 0n;
  let cantidadFacturasPeriodo = 0;
  let facturadoGlobal = 0n;

  const facturasPendientesLista: Array<FacturaPendienteIA & { saldoBigInt: bigint }> = [];
  const comprasEnVista: CompraRecienteIA[] = [];

  for (const f of facturasActivas) {
    const cuit = normalizarCuitSimple(f.supplierCuit);
    const nombre = nombresPorCuit.get(cuit) ?? f.nombreProveedor ?? cuit;
    const enPeriodo = f.fechaIso >= periodo.desde && f.fechaIso <= periodo.hasta;

    const entry = resumenPorCuit.get(cuit) ?? {
      cuit,
      nombre,
      totalComprado: 0n,
      cantidadFacturas: 0,
      facturadoTotal: 0n,
    };
    entry.facturadoTotal += f.totalCentavos;
    facturadoGlobal += f.totalCentavos;

    if (enPeriodo) {
      entry.totalComprado += f.totalCentavos;
      entry.cantidadFacturas += 1;
      totalCompradoPeriodo += f.totalCentavos;
      cantidadFacturasPeriodo += 1;
    }
    resumenPorCuit.set(cuit, entry);

    const pagadoFactura = pagadoPorFactura.get(f.id) ?? 0n;
    const saldoFactura = f.totalCentavos > pagadoFactura ? f.totalCentavos - pagadoFactura : 0n;

    if (saldoFactura > 0n) {
      facturasPendientesLista.push({
        id: f.id,
        cuit,
        nombreProveedor: nombre,
        fechaIso: f.fechaIso,
        totalCentavos: f.totalCentavos.toString(),
        saldoPendienteCentavos: saldoFactura.toString(),
        saldoBigInt: saldoFactura,
      });
    }

    if (!tieneRangoExplicito || enPeriodo) {
      comprasEnVista.push({
        id: f.id,
        cuit,
        nombreProveedor: nombre,
        fechaIso: f.fechaIso,
        totalCentavos: f.totalCentavos.toString(),
        saldoPendienteCentavos: saldoFactura.toString(),
      });
    }
  }

  let pagadoGlobal = 0n;
  for (const cuit of resumenPorCuit.keys()) {
    pagadoGlobal += pagadoPorCuit.get(cuit) ?? 0n;
  }
  const saldoPendienteGlobal = facturadoGlobal - pagadoGlobal;

  const porProveedor: ProveedorResumenIA[] = [...resumenPorCuit.values()]
    .map((item) => {
      const pagado = pagadoPorCuit.get(item.cuit) ?? 0n;
      const saldo = item.facturadoTotal - pagado;
      return {
        cuit: item.cuit,
        nombre: item.nombre,
        totalCompradoCentavos: item.totalComprado.toString(),
        cantidadFacturas: item.cantidadFacturas,
        saldoPendienteCentavos: saldo.toString(),
        _ordenCompra: item.totalComprado,
        _ordenSaldo: saldo,
      };
    })
    .sort((a, b) => {
      if (a._ordenCompra !== b._ordenCompra) return a._ordenCompra > b._ordenCompra ? -1 : 1;
      if (a._ordenSaldo !== b._ordenSaldo) return a._ordenSaldo > b._ordenSaldo ? -1 : 1;
      return a.nombre.localeCompare(b.nombre, "es");
    })
    .slice(0, limite)
    .map(({ _ordenCompra: _, _ordenSaldo: __, ...rest }) => rest);

  facturasPendientesLista.sort((a, b) => {
    if (a.fechaIso !== b.fechaIso) return a.fechaIso > b.fechaIso ? -1 : 1;
    return a.saldoBigInt > b.saldoBigInt ? -1 : 1;
  });

  comprasEnVista.sort((a, b) => (a.fechaIso !== b.fechaIso ? (a.fechaIso > b.fechaIso ? -1 : 1) : 0));

  return {
    periodo,
    totalCompradoCentavos: totalCompradoPeriodo.toString(),
    cantidadFacturas: cantidadFacturasPeriodo,
    saldoPendienteCentavos: saldoPendienteGlobal.toString(),
    porProveedor,
    facturasPendientes: facturasPendientesLista
      .slice(0, limite)
      .map(({ saldoBigInt: _, ...rest }) => rest),
    comprasRecientes: comprasEnVista.slice(0, limite),
  };
}

export interface CuentaServicioInput {
  readonly id: string;
  readonly servicio: string;
  readonly proveedor: string;
  readonly alias: string | null;
}

export interface FacturaServicioInput {
  readonly id: string;
  readonly accountId: string;
  readonly periodo: string;
  readonly vencimiento: string;
  readonly montoCentavos: bigint;
  readonly estado: EstadoGuardado;
}

export interface ParamsServiciosGastos {
  readonly desde?: string;
  readonly hasta?: string;
  readonly servicio?: string;
  readonly proximosDias?: number;
  readonly limite?: number;
}

export interface ServicioResumenIA {
  readonly servicio: string;
  readonly cantidadFacturas: number;
  readonly totalCentavos: string;
  readonly pagadoCentavos: string;
  readonly pendienteCentavos: string;
}

export interface FacturaServicioResumenIA {
  readonly id: string;
  readonly servicio: string;
  readonly proveedor: string;
  readonly alias: string | null;
  readonly periodo: string;
  readonly vencimiento: string;
  readonly diasParaVencer: number;
  readonly montoCentavos: string;
  readonly estado: "pendiente" | "vencida";
}

export interface ResultadoServiciosGastos {
  readonly periodo: { readonly desde: string; readonly hasta: string };
  readonly hoyIso: string;
  readonly proximosDias: number;
  readonly totalPeriodoCentavos: string;
  readonly pagadoPeriodoCentavos: string;
  readonly pendienteTotalCentavos: string;
  readonly vencidoTotalCentavos: string;
  readonly cantidadFacturasPeriodo: number;
  readonly cantidadProximas: number;
  readonly cantidadVencidas: number;
  readonly porServicio: ServicioResumenIA[];
  readonly proximosVencimientos: FacturaServicioResumenIA[];
  readonly facturasVencidas: FacturaServicioResumenIA[];
}

function coincideServicioFiltro(cuenta: CuentaServicioInput, filtro: string): boolean {
  const consulta = normalizarBusqueda(filtro);
  if (consulta === "") return true;
  const campos = [cuenta.servicio, cuenta.proveedor, cuenta.alias ?? ""].filter((c) => c !== "");
  if (campos.some((c) => normalizarBusqueda(c).includes(consulta))) return true;
  return coincideDifuso(campos, filtro);
}

function resumenFacturaServicio(
  f: FacturaServicioInput,
  cuenta: CuentaServicioInput | undefined,
  diasParaVencer: number,
  estado: "pendiente" | "vencida",
): FacturaServicioResumenIA {
  return {
    id: f.id,
    servicio: cuenta?.servicio ?? "otro",
    proveedor: cuenta?.proveedor ?? "Sin proveedor",
    alias: cuenta?.alias ?? null,
    periodo: f.periodo,
    vencimiento: f.vencimiento,
    diasParaVencer,
    montoCentavos: f.montoCentavos.toString(),
    estado,
  };
}

function compararPorVencimiento(a: FacturaServicioResumenIA, b: FacturaServicioResumenIA): number {
  return a.vencimiento < b.vencimiento ? -1 : a.vencimiento > b.vencimiento ? 1 : 0;
}

export function calcularServiciosGastos(input: {
  ahora: Date;
  cuentas: readonly CuentaServicioInput[];
  facturas: readonly FacturaServicioInput[];
  params: ParamsServiciosGastos;
}): ResultadoServiciosGastos {
  const limite = Math.min(Math.max(input.params.limite ?? 10, 1), 20);
  const proximosDias = Math.min(Math.max(input.params.proximosDias ?? 15, 1), 90);
  const hoyIso = fechaAR(input.ahora);
  const mesActual = mesAR(input.ahora);
  const tieneRangoExplicito = input.params.desde !== undefined || input.params.hasta !== undefined;
  const periodo = {
    desde: input.params.desde ?? (tieneRangoExplicito ? "0000-01-01" : `${mesActual}-01`),
    hasta: input.params.hasta ?? (tieneRangoExplicito ? "9999-12-31" : `${mesActual}-31`),
  };

  const cuentasPorId = new Map<string, CuentaServicioInput>();
  for (const c of input.cuentas) {
    cuentasPorId.set(c.id, c);
  }

  const filtroServicio = input.params.servicio?.trim();

  let totalPeriodo = 0n;
  let pagadoPeriodo = 0n;
  let pendienteTotal = 0n;
  let vencidoTotal = 0n;
  let cantidadFacturasPeriodo = 0;

  const porServicioMap = new Map<
    string,
    { servicio: string; cantidadFacturas: number; total: bigint; pagado: bigint; pendiente: bigint }
  >();
  const proximasLista: FacturaServicioResumenIA[] = [];
  const vencidasLista: FacturaServicioResumenIA[] = [];

  for (const f of input.facturas) {
    const cuenta = cuentasPorId.get(f.accountId);
    if (filtroServicio) {
      if (!cuenta || !coincideServicioFiltro(cuenta, filtroServicio)) continue;
    }

    const servicio = cuenta?.servicio ?? "otro";
    const estadoVista = derivar_estado({ estado: f.estado, vencimiento: f.vencimiento }, hoyIso);
    const dias = dias_para_vencer(hoyIso, f.vencimiento);

    if (estadoVista === "pendiente") {
      pendienteTotal += f.montoCentavos;
      if (dias >= 0 && dias <= proximosDias) {
        proximasLista.push(resumenFacturaServicio(f, cuenta, dias, "pendiente"));
      }
    } else if (estadoVista === "vencida") {
      pendienteTotal += f.montoCentavos;
      vencidoTotal += f.montoCentavos;
      vencidasLista.push(resumenFacturaServicio(f, cuenta, dias, "vencida"));
    }

    const periodoDesde = periodo.desde.slice(0, 7);
    const periodoHasta = periodo.hasta.slice(0, 7);
    const enPeriodo = f.periodo >= periodoDesde && f.periodo <= periodoHasta;
    if (enPeriodo) {
      totalPeriodo += f.montoCentavos;
      cantidadFacturasPeriodo += 1;
      if (estadoVista === "pagada") pagadoPeriodo += f.montoCentavos;

      const entry = porServicioMap.get(servicio) ?? {
        servicio,
        cantidadFacturas: 0,
        total: 0n,
        pagado: 0n,
        pendiente: 0n,
      };
      entry.cantidadFacturas += 1;
      entry.total += f.montoCentavos;
      if (estadoVista === "pagada") {
        entry.pagado += f.montoCentavos;
      } else {
        entry.pendiente += f.montoCentavos;
      }
      porServicioMap.set(servicio, entry);
    }
  }

  proximasLista.sort(compararPorVencimiento);
  vencidasLista.sort(compararPorVencimiento);

  const porServicio: ServicioResumenIA[] = [...porServicioMap.values()]
    .sort((a, b) => {
      if (a.total !== b.total) return a.total > b.total ? -1 : 1;
      return a.servicio.localeCompare(b.servicio, "es");
    })
    .slice(0, limite)
    .map((item) => ({
      servicio: item.servicio,
      cantidadFacturas: item.cantidadFacturas,
      totalCentavos: item.total.toString(),
      pagadoCentavos: item.pagado.toString(),
      pendienteCentavos: item.pendiente.toString(),
    }));

  return {
    periodo,
    hoyIso,
    proximosDias,
    totalPeriodoCentavos: totalPeriodo.toString(),
    pagadoPeriodoCentavos: pagadoPeriodo.toString(),
    pendienteTotalCentavos: pendienteTotal.toString(),
    vencidoTotalCentavos: vencidoTotal.toString(),
    cantidadFacturasPeriodo,
    cantidadProximas: proximasLista.length,
    cantidadVencidas: vencidasLista.length,
    porServicio,
    proximosVencimientos: proximasLista.slice(0, limite),
    facturasVencidas: vencidasLista.slice(0, limite),
  };
}
