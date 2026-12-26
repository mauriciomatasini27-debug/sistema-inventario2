import { and, count, eq, inArray, isNotNull, lt, notExists, sql } from "drizzle-orm";
import { products, stockMovements } from "../../db/schema.js";
import { intentarLeer, type TenantDb } from "../server-db.js";
import { dondeTenant } from "../tenant-scope.js";
import { listarAltasAlVender } from "../ticket-memoria.js";
import {
  crearAlmacenProductos,
  crearAlmacenStock,
  crearListaMovimientosStock,
  type FichaCatalogo,
} from "./_almacen.js";

const ORIGENES_PRECIO_PENDIENTE = ["plantilla_rubro", "alta_al_vender"] as const;

export interface ResumenProductos {
  readonly totalProductos: number;
  readonly preciosPendientes: number;
  readonly stockInicialPendiente: number;
  readonly alertasStockBajo: number;
}

function esOrigenPrecioPendiente(ficha: FichaCatalogo, altas: ReadonlySet<string>): boolean {
  return (
    ficha.origen === "plantilla_rubro" ||
    ficha.origen === "alta_al_vender" ||
    altas.has(ficha.sku)
  );
}

function leerResumenMemoria(): ResumenProductos {
  const productos = [...crearAlmacenProductos().comoMapaSoloLectura().values()].filter((p) => !p.archivado);
  const stock = crearAlmacenStock().comoMapaSoloLectura();
  const altas = new Set(listarAltasAlVender());
  const conAlta = new Set(
    crearListaMovimientosStock()
      .listar()
      .filter((m) => m.tipo === "ALTA")
      .map((m) => m.sku),
  );

  let preciosPendientes = 0;
  let stockInicialPendiente = 0;
  let alertasStockBajo = 0;

  for (const p of productos) {
    if (p.precioCentavos === 0 && esOrigenPrecioPendiente(p, altas)) {
      preciosPendientes += 1;
    }
    if ((p.origen === "alta_al_vender" || altas.has(p.sku)) && !conAlta.has(p.sku)) {
      stockInicialPendiente += 1;
    }
    if (p.minStock !== null && (stock.get(p.sku) ?? 0) < p.minStock) {
      alertasStockBajo += 1;
    }
  }

  return {
    totalProductos: productos.length,
    preciosPendientes,
    stockInicialPendiente,
    alertasStockBajo,
  };
}

async function leerResumenDb(db: TenantDb): Promise<ResumenProductos> {
  const activos = eq(products.archivado, false);
  const wActivos = dondeTenant(products.tenantId, activos) ?? activos;

  const condPrecio = and(
    activos,
    eq(products.precioCentavos, 0n),
    inArray(products.origen, [...ORIGENES_PRECIO_PENDIENTE]),
  );
  const wPrecio = dondeTenant(products.tenantId, condPrecio) ?? condPrecio;

  const movAlta =
    dondeTenant(
      stockMovements.tenantId,
      and(eq(stockMovements.sku, products.sku), eq(stockMovements.tipo, "ALTA")),
    ) ?? and(eq(stockMovements.sku, products.sku), eq(stockMovements.tipo, "ALTA"));
  const condStockInicial = and(
    activos,
    eq(products.origen, "alta_al_vender"),
    notExists(db.select({ uno: sql`1` }).from(stockMovements).where(movAlta)),
  );
  const wStockInicial = dondeTenant(products.tenantId, condStockInicial) ?? condStockInicial;

  const condAlertas = and(
    activos,
    isNotNull(products.minStock),
    lt(products.stockActual, products.minStock),
  );
  const wAlertas = dondeTenant(products.tenantId, condAlertas) ?? condAlertas;

  const [totales, precios, stockInicial, alertas] = await Promise.all([
    db.select({ total: count() }).from(products).where(wActivos),
    db.select({ total: count() }).from(products).where(wPrecio),
    db.select({ total: count() }).from(products).where(wStockInicial),
    db.select({ total: count() }).from(products).where(wAlertas),
  ]);

  return {
    totalProductos: Number(totales[0]?.total ?? 0),
    preciosPendientes: Number(precios[0]?.total ?? 0),
    stockInicialPendiente: Number(stockInicial[0]?.total ?? 0),
    alertasStockBajo: Number(alertas[0]?.total ?? 0),
  };
}

export async function leerResumenProductos(): Promise<{
  resumen: ResumenProductos;
  fuente: "db" | "memoria";
}> {
  const enDb = await intentarLeer((db) => leerResumenDb(db));
  if (enDb === null) return { resumen: leerResumenMemoria(), fuente: "memoria" };
  return { resumen: enDb, fuente: "db" };
}
