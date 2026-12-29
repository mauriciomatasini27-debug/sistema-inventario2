import { and, asc, eq, gte, lt } from "drizzle-orm";
import { products, sales, stockLots, stockMovements, ticketLines } from "../../db/schema.js";
import { supplierInvoices, supplierPayments, suppliers } from "../../db/schema-proveedores.js";
import { serviceAccounts, utilityBills } from "../../db/schema-servicios.js";
import { saleReturns, ticketDiscounts } from "../../db/schema-tickets.js";
import type { LecturasIA } from "../../modules/ia/asistente.js";
import { mesAR } from "../fecha-ar.js";
import { dbVivaTenant } from "../server-db.js";
import { conTenant } from "../tenant-mode.js";
import { dondeTenant } from "../tenant-scope.js";
import { listarTodosLosDescuentosTicket, listarTodasLasLineasTicket } from "../ticket-memoria.js";
import { construirResumen } from "../panel-resumen.js";
import { subtotalPorUnidad } from "../../modules/sales/linea_peso.js";
import {
  calcularComprasProveedores,
  calcularRotacionLenta,
  calcularServiciosGastos,
  calcularTopProductos,
  compararPeriodosVentas,
  margenDeProducto,
  productosMenorMargen,
  resolverPeriodosComparativa,
  buscarProductoPorTexto,
  type CuentaServicioInput,
  type DevolucionTop,
  type FacturaCompraInput,
  type FacturaServicioInput,
  type LineaVentaTop,
  type MovimientoRotacion,
  type PagoCompraInput,
  type ParamsComparativaVentas,
  type ParamsComprasProveedores,
  type ParamsServiciosGastos,
  type ProductoCatalogoCosto,
  type ProductoStock,
  type ProveedorCompraInput,
} from "../../modules/ia/lecturas.js";
import { coincideDifuso, normalizarBusqueda } from "../../modules/inventario/busqueda.js";
import {
  crearAlmacenCuentasServicio,
  crearAlmacenDevolucionVistos,
  crearAlmacenFacturasProv,
  crearAlmacenFacturasServicio,
  crearAlmacenLotes,
  crearAlmacenPagosProv,
  crearAlmacenProductos,
  crearAlmacenStock,
  crearAlmacenSuppliers,
  crearListaMovimientosStock,
} from "./_almacen.js";
import { obtenerBalance } from "./caja.js";
import { listarProductos } from "./catalogo.js";
import { recomendarPreciosCatalogo } from "./precios-recomendacion.js";
import { listarClientesConSaldo } from "./fiado.js";
import { clasificarLotes, listarLotes } from "./lotes.js";
import { leerResumenPanel } from "./panel.js";
import { listarCatalogoVivo } from "./whatsapp.js";

// IA-S4 / IA-S2 (PRD-IA-01, ADR-0044): lecturas reales del asistente. Cada
// herramienta conectada lee datos del tenant del comercio, nunca números
// inventados, y devuelve la fuente usada.
type Fuente = "db" | "memoria";

function limiteDe(params: unknown, porDefecto: number, max: number): number {
  if (typeof params !== "object" || params === null) return porDefecto;
  const valor = (params as { limite?: unknown }).limite;
  return typeof valor === "number" && Number.isInteger(valor) && valor >= 1 ? Math.min(valor, max) : porDefecto;
}

function diasDe(params: unknown, porDefecto: number, max: number, min = 1): number {
  if (typeof params !== "object" || params === null) return porDefecto;
  const valor = (params as { dias?: unknown }).dias;
  return typeof valor === "number" && Number.isInteger(valor) && valor >= min ? Math.min(valor, max) : porDefecto;
}

function productoDe(params: unknown): string | undefined {
  if (typeof params !== "object" || params === null) return undefined;
  const valor = (params as { producto?: unknown }).producto;
  return typeof valor === "string" && valor.trim() !== "" ? valor.trim() : undefined;
}

function fechaDe(params: unknown, clave: "desde" | "hasta"): string | undefined {
  if (typeof params !== "object" || params === null) return undefined;
  const valor = (params as Record<string, unknown>)[clave];
  return typeof valor === "string" && /^\d{4}-\d{2}-\d{2}$/.test(valor) ? valor : undefined;
}

function rangoFechas(ahora: Date, params: unknown): { desde: Date; hasta: Date; desdeStr?: string; hastaStr?: string } {
  const base = rangoMes(ahora);
  const desdeStr = fechaDe(params, "desde");
  const hastaStr = fechaDe(params, "hasta");
  const desde = desdeStr ? new Date(`${desdeStr}T03:00:00.000Z`) : base.desde;
  const hasta = hastaStr ? new Date(new Date(`${hastaStr}T03:00:00.000Z`).getTime() + 86_400_000) : base.hasta;
  return {
    desde,
    hasta,
    ...(desdeStr ? { desdeStr } : {}),
    ...(hastaStr ? { hastaStr } : {}),
  };
}

function rangoMes(ahora: Date): { desde: Date; hasta: Date } {
  const mes = mesAR(ahora);
  const anio = Number(mes.slice(0, 4));
  const numero = Number(mes.slice(5, 7));
  const siguiente = numero === 12 ? `${anio + 1}-01-01` : `${anio}-${String(numero + 1).padStart(2, "0")}-01`;
  return { desde: new Date(`${mes}-01T03:00:00.000Z`), hasta: new Date(`${siguiente}T03:00:00.000Z`) };
}

function costosMemoria(): Map<string, bigint> {
  const costos = new Map<string, bigint>();
  for (const lote of crearAlmacenLotes().comoMapaSoloLectura().values()) {
    costos.set(lote.sku, BigInt(lote.costoCentavos));
  }
  return costos;
}

async function leerCostosVigentes(): Promise<{ costos: Map<string, bigint>; fuente: Fuente }> {
  const db = dbVivaTenant();
  if (!db) return { costos: costosMemoria(), fuente: "memoria" };
  try {
    const filas = await db
      .select({ sku: stockLots.sku, costo: stockLots.costoCentavos })
      .from(stockLots)
      .where(dondeTenant(stockLots.tenantId))
      .orderBy(asc(stockLots.createdAt));
    const costos = new Map<string, bigint>();
    for (const fila of filas) costos.set(fila.sku, fila.costo);
    return { costos, fuente: "db" };
  } catch (e) {
    crearAlmacenLotes().anteFalloPersistencia(e);
    return { costos: costosMemoria(), fuente: "memoria" };
  }
}

function catalogoStockMemoria(): ProductoStock[] {
  const stock = crearAlmacenStock().comoMapaSoloLectura();
  const fichas = crearAlmacenProductos().comoMapaSoloLectura();
  return [...stock.entries()].map(([sku, cantidad]) => ({
    sku,
    nombre: fichas.get(sku)?.nombre ?? sku,
    stock: cantidad,
  }));
}

async function leerCatalogoStock(): Promise<{ productos: ProductoStock[]; fuente: Fuente }> {
  const db = dbVivaTenant();
  if (!db) return { productos: catalogoStockMemoria(), fuente: "memoria" };
  try {
    const filas = await db
      .select({ sku: products.sku, nombre: products.nombre, stock: products.stockActual })
      .from(products)
      .where(dondeTenant(products.tenantId));
    return { productos: filas, fuente: "db" };
  } catch (e) {
    crearAlmacenProductos().anteFalloPersistencia(e);
    return { productos: catalogoStockMemoria(), fuente: "memoria" };
  }
}

function aMovimientoRotacion(
  fila: { sku: string; delta: number; creadoEn: Date | null },
): MovimientoRotacion {
  return {
    sku: fila.sku,
    tipo: fila.delta > 0 ? "devolucion" : "venta",
    cantidad: Math.abs(fila.delta),
    ocurridoEn: fila.creadoEn?.toISOString() ?? null,
  };
}

function movimientosMemoria(): MovimientoRotacion[] {
  const devoluciones = new Set(crearAlmacenDevolucionVistos().comoMapaSoloLectura().keys());
  return crearListaMovimientosStock()
    .listar()
    .filter((m) => m.tipo === "VENTA" || (m.tipo === "COMPENSATORIO" && devoluciones.has(m.idemKey)))
    .filter((m) => m.delta !== 0)
    .map((m) => aMovimientoRotacion({ sku: m.sku, delta: m.delta, creadoEn: null }));
}

async function leerMovimientosRotacion(desde: Date): Promise<{ movimientos: MovimientoRotacion[]; fuente: Fuente }> {
  const db = dbVivaTenant();
  if (!db) return { movimientos: movimientosMemoria(), fuente: "memoria" };
  try {
    const ventas = await db
      .select({
        sku: stockMovements.sku,
        delta: stockMovements.delta,
        creadoEn: stockMovements.createdAt,
      })
      .from(stockMovements)
      .where(dondeTenant(stockMovements.tenantId, and(eq(stockMovements.tipo, "VENTA"), gte(stockMovements.createdAt, desde))));
    const devoluciones = await db
      .select({
        sku: stockMovements.sku,
        delta: stockMovements.delta,
        creadoEn: stockMovements.createdAt,
      })
      .from(stockMovements)
      .innerJoin(
        saleReturns,
        and(eq(saleReturns.idempotencyKey, stockMovements.idemKey), eq(saleReturns.tenantId, stockMovements.tenantId)),
      )
      .where(
        dondeTenant(
          stockMovements.tenantId,
          and(eq(stockMovements.tipo, "COMPENSATORIO"), gte(stockMovements.createdAt, desde)),
        ),
      );
    return { movimientos: [...ventas, ...devoluciones].map(aMovimientoRotacion), fuente: "db" };
  } catch (e) {
    crearListaMovimientosStock().anteFalloPersistencia(e);
    return { movimientos: movimientosMemoria(), fuente: "memoria" };
  }
}

function ventasTopMemoria(): { ventas: LineaVentaTop[]; devoluciones: DevolucionTop[] } {
  const fichas = crearAlmacenProductos().comoMapaSoloLectura();
  const lineas = listarTodasLasLineasTicket();
  const descuentos = listarTodosLosDescuentosTicket();
  const lineasPorVenta = new Map<string, typeof lineas>();
  for (const linea of lineas) {
    const lista = lineasPorVenta.get(linea.sale_id) ?? [];
    lista.push(linea);
    lineasPorVenta.set(linea.sale_id, lista);
  }
  const descuentosPorVenta = new Map<string, typeof descuentos>();
  for (const descuento of descuentos) {
    const lista = descuentosPorVenta.get(descuento.sale_id) ?? [];
    lista.push(descuento);
    descuentosPorVenta.set(descuento.sale_id, lista);
  }

  const ventas: LineaVentaTop[] = [];
  for (const [saleId, filas] of lineasPorVenta) {
    const deLaVenta = (descuentosPorVenta.get(saleId) ?? []).sort((a, b) => a.linea_idx - b.linea_idx);
    const porSku = new Map(deLaVenta.map((d) => [d.sku, d] as const));
    filas.forEach((linea, indice) => {
      const descuento = porSku.get(linea.product_id) ?? deLaVenta[indice];
      const sku = descuento?.sku ?? linea.product_id;
      ventas.push({
        sku,
        nombre: fichas.get(sku)?.nombre ?? sku,
        cantidad: linea.qty,
        totalCentavos: descuento ? BigInt(descuento.neto_centavos) : BigInt(linea.precio_centavos) * BigInt(linea.qty),
      });
    });
  }
  const devoluciones = movimientosMemoria()
    .filter((m) => m.tipo === "devolucion")
    .map((m) => ({ sku: m.sku, cantidad: m.cantidad }));
  return { ventas, devoluciones };
}

async function ventasTopDb(desde: Date, hasta: Date): Promise<{ ventas: LineaVentaTop[]; devoluciones: DevolucionTop[] }> {
  const db = dbVivaTenant();
  if (!db) return ventasTopMemoria();
  const lineas = await db
    .select({
      saleId: ticketLines.saleId,
      productId: ticketLines.productId,
      sku: products.sku,
      nombre: products.nombre,
      qty: ticketLines.qty,
      precio: ticketLines.precioCentavos,
      unidadVenta: ticketLines.unidadVenta,
    })
    .from(ticketLines)
    .innerJoin(sales, eq(sales.id, ticketLines.saleId))
    .leftJoin(products, eq(products.id, ticketLines.productId))
    .where(dondeTenant(sales.tenantId, and(gte(sales.clientOccurredAt, desde), lt(sales.clientOccurredAt, hasta))));
  const descuentos = await db
    .select({ saleId: ticketDiscounts.saleId, sku: ticketDiscounts.sku, neto: ticketDiscounts.netoCentavos })
    .from(ticketDiscounts)
    .innerJoin(sales, eq(sales.id, ticketDiscounts.saleId))
    .where(dondeTenant(sales.tenantId, and(gte(sales.clientOccurredAt, desde), lt(sales.clientOccurredAt, hasta))));
  const devolucionesFilas = await db
    .select({ sku: stockMovements.sku, delta: stockMovements.delta })
    .from(stockMovements)
    .innerJoin(
      saleReturns,
      and(eq(saleReturns.idempotencyKey, stockMovements.idemKey), eq(saleReturns.tenantId, stockMovements.tenantId)),
    )
    .where(
      dondeTenant(
        stockMovements.tenantId,
        and(
          eq(stockMovements.tipo, "COMPENSATORIO"),
          gte(stockMovements.createdAt, desde),
          lt(stockMovements.createdAt, hasta),
        ),
      ),
    );

  const ventasConDescuento = new Set(descuentos.map((d) => d.saleId));
  const porSku = new Map<string, { sku: string; nombre: string; cantidad: number; totalCentavos: bigint }>();
  for (const linea of lineas) {
    const sku = linea.sku ?? linea.productId;
    const acumulado = porSku.get(sku) ?? {
      sku,
      nombre: linea.nombre ?? sku,
      cantidad: 0,
      totalCentavos: 0n,
    };
    acumulado.cantidad += linea.qty;
    if (!ventasConDescuento.has(linea.saleId)) {
      acumulado.totalCentavos += subtotalPorUnidad(linea.qty, linea.precio, linea.unidadVenta ?? "unidad");
    }
    porSku.set(sku, acumulado);
  }
  for (const descuento of descuentos) {
    const acumulado = porSku.get(descuento.sku);
    if (acumulado) acumulado.totalCentavos += descuento.neto;
  }
  return {
    ventas: [...porSku.values()],
    devoluciones: devolucionesFilas
      .filter((f) => f.delta > 0)
      .map((f) => ({ sku: f.sku, cantidad: f.delta })),
  };
}

async function leerVentasTop(
  desde: Date,
  hasta: Date,
): Promise<{ ventas: LineaVentaTop[]; devoluciones: DevolucionTop[]; fuente: Fuente }> {
  const db = dbVivaTenant();
  if (!db) return { ...ventasTopMemoria(), fuente: "memoria" };
  try {
    return { ...(await ventasTopDb(desde, hasta)), fuente: "db" };
  } catch (e) {
    crearListaMovimientosStock().anteFalloPersistencia(e);
    return { ...ventasTopMemoria(), fuente: "memoria" };
  }
}

async function leerVentasComparativa(
  ahora: Date,
  desdeMin: Date,
  hastaMax: Date,
): Promise<{
  ventas: Array<{ totalCentavos: bigint; ocurridoEn: Date }>;
  devoluciones: Array<{ montoCentavos: bigint; ocurridoEn: Date }>;
  fuente: Fuente;
}> {
  const db = dbVivaTenant();
  if (!db) {
    const { datos, fuente } = await leerResumenPanel(ahora);
    return { ventas: [...datos.ventas], devoluciones: [...datos.devoluciones], fuente };
  }
  const ventasFilas = await db
    .select({ total: sales.totalCentavos, ocurrido: sales.clientOccurredAt })
    .from(sales)
    .where(dondeTenant(sales.tenantId, and(gte(sales.clientOccurredAt, desdeMin), lt(sales.clientOccurredAt, hastaMax))));
  const devolucionesFilas = await db
    .select({ monto: saleReturns.montoCentavos, ocurrido: saleReturns.createdAt })
    .from(saleReturns)
    .innerJoin(sales, eq(saleReturns.saleId, sales.id))
    .where(dondeTenant(sales.tenantId, and(gte(saleReturns.createdAt, desdeMin), lt(saleReturns.createdAt, hastaMax))));
  return {
    ventas: ventasFilas.map((f) => ({ totalCentavos: f.total, ocurridoEn: f.ocurrido })),
    devoluciones: devolucionesFilas.map((f) => ({ montoCentavos: f.monto, ocurridoEn: f.ocurrido })),
    fuente: "db",
  };
}

function comprasProveedoresMemoria(): {
  proveedores: ProveedorCompraInput[];
  facturas: FacturaCompraInput[];
  pagos: PagoCompraInput[];
  fuente: Fuente;
} {
  const proveedores: ProveedorCompraInput[] = [];
  for (const s of crearAlmacenSuppliers().comoMapaSoloLectura().values()) {
    proveedores.push({ cuit: s.cuit, nombre: s.nombre });
  }
  const facturas: FacturaCompraInput[] = [];
  for (const f of crearAlmacenFacturasProv().comoMapaSoloLectura().values()) {
    facturas.push({
      id: f.id,
      supplierCuit: f.supplierCuit,
      nombreProveedor: f.nombreProveedor,
      tipo: f.tipo,
      fechaIso: f.fechaIso,
      totalCentavos: f.totalCentavos,
      compensatoriaDe: f.compensatoriaDe,
    });
  }
  const pagos: PagoCompraInput[] = [];
  for (const p of crearAlmacenPagosProv().comoMapaSoloLectura().values()) {
    pagos.push({
      facturaId: p.facturaId,
      supplierCuit: p.supplierCuit,
      montoCentavos: p.montoCentavos,
    });
  }
  return { proveedores, facturas, pagos, fuente: "memoria" };
}

async function leerComprasProveedores(): Promise<{
  proveedores: ProveedorCompraInput[];
  facturas: FacturaCompraInput[];
  pagos: PagoCompraInput[];
  fuente: Fuente;
}> {
  const db = dbVivaTenant();
  if (!db) return comprasProveedoresMemoria();
  try {
    const [filasProv, filasFac, filasPag] = await Promise.all([
      db
        .select({ cuit: suppliers.cuit, nombre: suppliers.nombre })
        .from(suppliers)
        .where(dondeTenant(suppliers.tenantId)),
      db
        .select({
          id: supplierInvoices.id,
          supplierCuit: supplierInvoices.supplierCuit,
          nombreProveedor: supplierInvoices.nombreProveedor,
          tipo: supplierInvoices.tipo,
          fechaIso: supplierInvoices.fechaIso,
          totalCentavos: supplierInvoices.totalCentavos,
          compensatoriaDe: supplierInvoices.compensatoriaDe,
        })
        .from(supplierInvoices)
        .where(dondeTenant(supplierInvoices.tenantId)),
      db
        .select({
          facturaId: supplierPayments.facturaId,
          supplierCuit: supplierPayments.supplierCuit,
          montoCentavos: supplierPayments.montoCentavos,
        })
        .from(supplierPayments)
        .where(dondeTenant(supplierPayments.tenantId)),
    ]);
    return {
      proveedores: filasProv,
      facturas: filasFac,
      pagos: filasPag,
      fuente: "db",
    };
  } catch (e) {
    crearAlmacenFacturasProv().anteFalloPersistencia(e);
    return comprasProveedoresMemoria();
  }
}

function serviciosGastosMemoria(): {
  cuentas: CuentaServicioInput[];
  facturas: FacturaServicioInput[];
  fuente: Fuente;
} {
  const cuentas: CuentaServicioInput[] = [];
  for (const c of crearAlmacenCuentasServicio().comoMapaSoloLectura().values()) {
    cuentas.push({
      id: c.id,
      servicio: c.servicio,
      proveedor: c.proveedor,
      alias: c.alias,
    });
  }
  const facturas: FacturaServicioInput[] = [];
  for (const f of crearAlmacenFacturasServicio().comoMapaSoloLectura().values()) {
    facturas.push({
      id: f.id,
      accountId: f.accountId,
      periodo: f.periodo,
      vencimiento: f.vencimiento,
      montoCentavos: f.montoCentavos,
      estado: f.estado,
    });
  }
  return { cuentas, facturas, fuente: "memoria" };
}

async function leerServiciosGastos(): Promise<{
  cuentas: CuentaServicioInput[];
  facturas: FacturaServicioInput[];
  fuente: Fuente;
}> {
  const db = dbVivaTenant();
  if (!db) return serviciosGastosMemoria();
  try {
    const [filasCuentas, filasFacturas] = await Promise.all([
      db
        .select({
          id: serviceAccounts.id,
          servicio: serviceAccounts.servicio,
          proveedor: serviceAccounts.proveedor,
          alias: serviceAccounts.alias,
        })
        .from(serviceAccounts)
        .where(dondeTenant(serviceAccounts.tenantId)),
      db
        .select({
          id: utilityBills.id,
          accountId: utilityBills.accountId,
          periodo: utilityBills.periodo,
          vencimiento: utilityBills.vencimiento,
          montoCentavos: utilityBills.montoCentavos,
          estado: utilityBills.estado,
        })
        .from(utilityBills)
        .where(dondeTenant(utilityBills.tenantId)),
    ]);
    return {
      cuentas: filasCuentas,
      facturas: filasFacturas.map((f) => ({
        ...f,
        montoCentavos: BigInt(f.montoCentavos),
        estado: f.estado === "pagada" ? "pagada" : "pendiente",
      })),
      fuente: "db",
    };
  } catch (e) {
    crearAlmacenFacturasServicio().anteFalloPersistencia(e);
    return serviciosGastosMemoria();
  }
}

export function crearLecturasIA(opts: { ahora?: () => Date; betaIaPrecios?: boolean } = {}): LecturasIA {
  const ahora = opts.ahora ?? (() => new Date());
  const betaIaPrecios = opts.betaIaPrecios ?? false;
  return {
    stock_bajo: (ctx, params) =>
      conTenant(ctx.tenantId, async () => {
        const limite = limiteDe(params, 10, 50);
        const producto = productoDe(params);
        const catalogo = await listarCatalogoVivo(ctx.tenantId);
        if (producto !== undefined) {
          const buscado = normalizarBusqueda(producto);
          return catalogo
            .filter(
              (p) =>
                normalizarBusqueda(p.sku) === buscado || coincideDifuso([p.sku, p.nombre], producto),
            )
            .slice(0, limite)
            .map((p) => ({ sku: p.sku, nombre: p.nombre, stock: p.stock, minimo: p.umbral }));
        }
        return catalogo
          .filter((p) => p.umbral > 0 && p.stock <= p.umbral)
          .sort((a, b) => a.stock - b.stock)
          .slice(0, limite)
          .map((p) => ({ sku: p.sku, nombre: p.nombre, stock: p.stock, minimo: p.umbral }));
      }),
    deudores: (ctx, params) =>
      conTenant(ctx.tenantId, async () => {
        const limite = limiteDe(params, 10, 20);
        const { clientes } = await listarClientesConSaldo(ahora().getTime());
        return clientes
          .filter((c) => c.saldoCentavos > 0n)
          .sort((a, b) => (a.saldoCentavos === b.saldoCentavos ? 0 : a.saldoCentavos > b.saldoCentavos ? -1 : 1))
          .slice(0, limite)
          .map((c) => ({ nombre: c.nombre, saldoCentavos: c.saldoCentavos.toString(), diasAtraso: c.diasMax }));
      }),
    por_vencer: (ctx, params) =>
      conTenant(ctx.tenantId, async () => {
        const dias = diasDe(params, 15, 90);
        const clasificacion = clasificarLotes(await listarLotes(), ahora().getTime());
        return [
          ...clasificacion.vencidos,
          ...clasificacion.alertas_3d,
          ...clasificacion.alertas_7d,
          ...clasificacion.alertas_15d,
        ]
          .filter((a) => a.dias <= dias)
          .sort((a, b) => a.dias - b.dias)
          .map((a) => ({ sku: a.sku, dias: a.dias, cantidadRestante: a.cantidad_restante, venceEl: a.vence_el }));
      }),
    caja_dia: (ctx) =>
      conTenant(ctx.tenantId, async () => {
        const balance = await obtenerBalance();
        return { totalCentavos: balance.total, porMedio: balance.porMedio, fuente: balance.fuente };
      }),
    ventas_periodo: (ctx, params) =>
      conTenant(ctx.tenantId, async () => {
        const { datos, fuente } = await leerResumenPanel(ahora());
        const desdeStr = fechaDe(params, "desde");
        const hastaStr = fechaDe(params, "hasta");
        if (desdeStr !== undefined || hastaStr !== undefined) {
          const { desde, hasta } = rangoFechas(ahora(), params);
          const ventasEnRango = datos.ventas.filter((v) => v.ocurridoEn >= desde && v.ocurridoEn < hasta);
          const devEnRango = datos.devoluciones.filter((d) => d.ocurridoEn >= desde && d.ocurridoEn < hasta);
          const bruto = ventasEnRango.reduce((acc, v) => acc + v.totalCentavos, 0n);
          const devuelto = devEnRango.reduce((acc, d) => acc + d.montoCentavos, 0n);
          return {
            ...(desdeStr ? { desde: desdeStr } : {}),
            ...(hastaStr ? { hasta: hastaStr } : {}),
            ventasPeriodoCentavos: (bruto - devuelto).toString(),
            ticketsPeriodo: ventasEnRango.length,
            fuente,
          };
        }
        const resumen = construirResumen(ahora(), datos);
        return {
          ventasMesCentavos: resumen.ventas_mes_centavos,
          ticketsHoy: resumen.tickets_hoy,
          fuente,
        };
      }),
    comparar_ventas: (ctx, params) =>
      conTenant(ctx.tenantId, async () => {
        const p = typeof params === "object" && params !== null ? (params as ParamsComparativaVentas) : {};
        const { periodoA, periodoB } = resolverPeriodosComparativa(ahora(), p);
        const minDesdeStr = periodoA.desde < periodoB.desde ? periodoA.desde : periodoB.desde;
        const maxHastaStr = periodoA.hasta > periodoB.hasta ? periodoA.hasta : periodoB.hasta;
        const desdeMin = new Date(`${minDesdeStr}T03:00:00.000Z`);
        const hastaMax = new Date(new Date(`${maxHastaStr}T03:00:00.000Z`).getTime() + 86_400_000);
        const { ventas, devoluciones, fuente } = await leerVentasComparativa(ahora(), desdeMin, hastaMax);
        return {
          ...compararPeriodosVentas({
            ventas,
            devoluciones,
            periodoA,
            periodoB,
          }),
          fuente,
        };
      }),
    compras_proveedores: (ctx, params) =>
      conTenant(ctx.tenantId, async () => {
        const p = typeof params === "object" && params !== null ? (params as ParamsComprasProveedores) : {};
        const datos = await leerComprasProveedores();
        return {
          ...calcularComprasProveedores({
            ahora: ahora(),
            proveedores: datos.proveedores,
            facturas: datos.facturas,
            pagos: datos.pagos,
            params: {
              ...(typeof p.desde === "string" ? { desde: p.desde } : {}),
              ...(typeof p.hasta === "string" ? { hasta: p.hasta } : {}),
              ...(typeof p.proveedor === "string" ? { proveedor: p.proveedor } : {}),
              ...(typeof p.limite === "number" ? { limite: p.limite } : {}),
            },
          }),
          fuente: datos.fuente,
        };
      }),
    servicios_gastos: (ctx, params) =>
      conTenant(ctx.tenantId, async () => {
        const p = typeof params === "object" && params !== null ? (params as ParamsServiciosGastos) : {};
        const datos = await leerServiciosGastos();
        return {
          ...calcularServiciosGastos({
            ahora: ahora(),
            cuentas: datos.cuentas,
            facturas: datos.facturas,
            params: {
              ...(typeof p.desde === "string" ? { desde: p.desde } : {}),
              ...(typeof p.hasta === "string" ? { hasta: p.hasta } : {}),
              ...(typeof p.servicio === "string" ? { servicio: p.servicio } : {}),
              ...(typeof p.proximosDias === "number" ? { proximosDias: p.proximosDias } : {}),
              ...(typeof p.limite === "number" ? { limite: p.limite } : {}),
            },
          }),
          fuente: datos.fuente,
        };
      }),
    top_productos: (ctx, params) =>
      conTenant(ctx.tenantId, async () => {
        const limite = limiteDe(params, 5, 20);
        const { desde, hasta } = rangoFechas(ahora(), params);
        const { ventas, devoluciones, fuente } = await leerVentasTop(desde, hasta);
        return { productos: calcularTopProductos(ventas, devoluciones, limite), fuente };
      }),
    margen_producto: (ctx, params) =>
      conTenant(ctx.tenantId, async () => {
        const texto = productoDe(params);
        const catalogo = await listarProductos("");
        const costos = await leerCostosVigentes();
        const items: ProductoCatalogoCosto[] = catalogo.fichas.map((ficha) => ({
          sku: ficha.sku,
          nombre: ficha.nombre,
          precioCentavos: BigInt(ficha.precioCentavos),
          costoCentavos: costos.costos.get(ficha.sku) ?? null,
        }));
        const fuente: Fuente = catalogo.fuente === "db" && costos.fuente === "db" ? "db" : "memoria";
        if (texto !== undefined) {
          const encontrado = buscarProductoPorTexto(items, texto);
          return { producto: encontrado ? margenDeProducto(encontrado) : null, fuente };
        }
        return { productos: productosMenorMargen(items), fuente };
      }),
    ...(betaIaPrecios
      ? {
          recomendar_precio_producto: (ctx, params) =>
            conTenant(ctx.tenantId, async () => {
              const texto = productoDe(params);
              const margenRaw =
                typeof params === "object" && params !== null && "margenNetoObjetivoBp" in params
                  ? (params as { margenNetoObjetivoBp?: unknown }).margenNetoObjetivoBp
                  : undefined;
              const margenNetoObjetivoBp =
                typeof margenRaw === "number" && Number.isInteger(margenRaw) ? margenRaw : undefined;
              const resultado = await recomendarPreciosCatalogo({
                ahora: ahora(),
                ...(margenNetoObjetivoBp !== undefined ? { margenNetoObjetivoBp } : {}),
              });
              const candidatos: ProductoCatalogoCosto[] = resultado.productos.map((p) => ({
                sku: p.sku,
                nombre: p.nombre,
                precioCentavos: p.precioVigenteCentavos,
                costoCentavos: p.costoCentavos,
              }));
              const elegido = texto ? buscarProductoPorTexto(candidatos, texto) : candidatos[0] ?? null;
              const item = elegido
                ? resultado.productos.find((p) => p.sku === elegido.sku) ?? null
                : null;
              if (!item) {
                return { producto: null, fuente: resultado.fuente };
              }
              const serializar = (r: typeof item.sinRetiro) => ({
                estado: r.estado,
                precioBrutoCentavos: r.precioBrutoCentavos === null ? null : r.precioBrutoCentavos.toString(),
                precioSugeridoCentavos: r.precioSugeridoCentavos === null ? null : r.precioSugeridoCentavos.toString(),
                cargaFijaBp: r.cargaFijaBp,
                cargaTotalBp: r.cargaTotalBp,
                denominadorBp: r.denominadorBp,
                conRetiro: r.conRetiro,
                confianza: r.confianza,
                advertencias: [...r.advertencias],
              });
              return {
                producto: {
                  sku: item.sku,
                  nombre: item.nombre,
                  precioVigenteCentavos: item.precioVigenteCentavos.toString(),
                  costoCentavos: item.costoCentavos.toString(),
                  sinRetiro: serializar(item.sinRetiro),
                  conRetiro: serializar(item.conRetiro),
                  cargaSobrePrecio: {
                    impuestosBp: resultado.tasas.impuestosBp,
                    comisionesBp: resultado.tasas.comisionesBp,
                    margenNetoObjetivoBp: item.margenNetoObjetivoBp,
                    cargaFijaSinRetiroBp: item.sinRetiro.cargaFijaBp,
                    cargaFijaConRetiroBp: item.conRetiro.cargaFijaBp,
                    cargaTotalSinRetiroBp: item.sinRetiro.cargaTotalBp,
                    cargaTotalConRetiroBp: item.conRetiro.cargaTotalBp,
                  },
                  confianza: item.sinRetiro.confianza,
                  advertencias: [...item.sinRetiro.advertencias],
                },
                ventana: {
                  desde: resultado.ventana.desde,
                  hasta: resultado.ventana.hasta,
                  gastosFijosCentavos: resultado.ventana.gastosFijosCentavos.toString(),
                  retiroDuenoCentavos: resultado.ventana.retiroDuenoCentavos.toString(),
                  ventasNetasCentavos: resultado.ventana.ventasNetasCentavos.toString(),
                },
                fuente: resultado.fuente,
              };
            }),
        }
      : {}),
    rotacion_lenta: (ctx, params) =>
      conTenant(ctx.tenantId, async () => {
        const dias = diasDe(params, 30, 365, 7);
        const limite = limiteDe(params, 10, 20);
        const desde = new Date(ahora().getTime() - dias * 86_400_000);
        const catalogo = await leerCatalogoStock();
        const movimientos = await leerMovimientosRotacion(desde);
        const fuente: Fuente = catalogo.fuente === "db" && movimientos.fuente === "db" ? "db" : "memoria";
        return {
          productos: calcularRotacionLenta(catalogo.productos, movimientos.movimientos, limite),
          fuente,
        };
      }),
  };
}
