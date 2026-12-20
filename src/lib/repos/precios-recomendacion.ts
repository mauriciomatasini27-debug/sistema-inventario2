import { and, eq, gte, lt } from "drizzle-orm";
import { sales } from "../../db/schema.js";
import { cashReversals } from "../../db/schema-caja.js";
import { saleReturns } from "../../db/schema-tickets.js";
import { leerVarEntorno } from "../env.js";
import { dbVivaTenant } from "../server-db.js";
import { dondeTenant } from "../tenant-scope.js";
import { crearAlmacenReversiones, crearListaMovimientos } from "./_almacen.js";
import { listarProductos } from "./catalogo.js";
import { listarMovimientosCaja } from "./movimientos-caja.js";
import { leerResumenPanel } from "./panel.js";
import { leerCostosReferenciaPorSkus, leerPriceSettings } from "./precios.js";
import {
  agregarVentana90d,
  margenObjetivoPorDefectoBp,
  rangoVentana90dAR,
  type MovimientoEgreso90d,
  type ResumenVentana90d,
} from "../../modules/pricing/agregacion-90d.js";
import { recomendarPrecio, type Recomendacion } from "../../modules/pricing/recomendacion.js";

export type FuenteRecomendacion = "db" | "memoria";

export interface ProductoRecomendado {
  readonly sku: string;
  readonly nombre: string;
  readonly precioVigenteCentavos: bigint;
  readonly costoCentavos: bigint;
  readonly margenNetoObjetivoBp: number;
  readonly sinRetiro: Recomendacion;
  readonly conRetiro: Recomendacion;
}

export interface ResultadoRecomendacionCatalogo {
  readonly ventana: ResumenVentana90d;
  readonly tasas: {
    readonly impuestosBp: number;
    readonly comisionesBp: number;
    readonly pasoCentavos: bigint;
    readonly margenNetoObjetivoBp: number;
  };
  readonly productos: readonly ProductoRecomendado[];
  readonly fuente: FuenteRecomendacion;
}

function leerFechaDespliegueEnv(): Date | null {
  const raw = leerVarEntorno("FECHA_DESPLIEGUE_EGRESOS")?.trim();
  if (!raw) return null;
  const d = new Date(raw);
  return Number.isNaN(d.getTime()) ? null : d;
}

async function leerMovimientosYVentas90d(ahora: Date): Promise<{
  ventas: Array<{ totalCentavos: bigint; ocurridoEn: Date }>;
  devoluciones: Array<{ montoCentavos: bigint; ocurridoEn: Date }>;
  movimientos: MovimientoEgreso90d[];
  fuente: FuenteRecomendacion;
}> {
  const { instanteDesde, instanteHasta } = rangoVentana90dAR(ahora);
  const db = dbVivaTenant();
  if (!db) {
    const { datos } = await leerResumenPanel(ahora);
    const revertidosMem = crearAlmacenReversiones().comoMapaSoloLectura();
    const movsMem: MovimientoEgreso90d[] = crearListaMovimientos()
      .listar()
      .filter((m) => !revertidosMem.has(m.id))
      .map((m) => ({
        tipo: m.tipo,
        categoriaId: m.categoria_id ?? m.origen,
        montoCentavos: BigInt(m.monto_centavos),
        ocurridoEn: m.ocurrido_en ? new Date(m.ocurrido_en) : ahora,
      }));
    return {
      ventas: [...datos.ventas],
      devoluciones: [...datos.devoluciones],
      movimientos: movsMem,
      fuente: "memoria",
    };
  }

  const [ventasFilas, devolucionesFilas, cajaFilas, reversionesFilas] = await Promise.all([
    db
      .select({ total: sales.totalCentavos, ocurrido: sales.clientOccurredAt })
      .from(sales)
      .where(dondeTenant(sales.tenantId, and(gte(sales.clientOccurredAt, instanteDesde), lt(sales.clientOccurredAt, instanteHasta)))),
    db
      .select({ monto: saleReturns.montoCentavos, ocurrido: saleReturns.createdAt })
      .from(saleReturns)
      .innerJoin(sales, eq(saleReturns.saleId, sales.id))
      .where(dondeTenant(sales.tenantId, and(gte(saleReturns.createdAt, instanteDesde), lt(saleReturns.createdAt, instanteHasta)))),
    listarMovimientosCaja(db, { tipo: "rango_egresos", desde: instanteDesde, hasta: instanteHasta }),
    db
      .select({ revierteA: cashReversals.revierteA })
      .from(cashReversals)
      .where(dondeTenant(cashReversals.tenantId)),
  ]);

  const revertidos = new Set(reversionesFilas.map((r) => r.revierteA));

  return {
    ventas: ventasFilas.map((f) => ({ totalCentavos: f.total, ocurridoEn: f.ocurrido })),
    devoluciones: devolucionesFilas.map((f) => ({ montoCentavos: f.monto, ocurridoEn: f.ocurrido })),
    movimientos: cajaFilas
      .filter((f) => !revertidos.has(f.id))
      .map((f) => ({
        tipo: f.tipo,
        categoriaId: f.categoriaId,
        montoCentavos: f.montoCentavos,
        ocurridoEn: f.createdAt,
      })),
    fuente: "db",
  };
}

export async function obtenerResumenVentana90d(opciones?: {
  readonly ahora?: Date;
  readonly fechaDespliegueEgresos?: Date | null;
}): Promise<{ resumen: ResumenVentana90d; fuente: FuenteRecomendacion }> {
  const ahora = opciones?.ahora ?? new Date();
  const fechaDespliegue =
    opciones?.fechaDespliegueEgresos !== undefined
      ? opciones.fechaDespliegueEgresos
      : leerFechaDespliegueEnv();
  const datos = await leerMovimientosYVentas90d(ahora);
  const resumen = agregarVentana90d({
    ahora,
    ventas: datos.ventas,
    devoluciones: datos.devoluciones,
    movimientos: datos.movimientos,
    fechaDespliegueEgresos: fechaDespliegue,
  });
  return { resumen, fuente: datos.fuente };
}

export async function recomendarPreciosCatalogo(opciones?: {
  readonly ahora?: Date;
  readonly sku?: string | undefined;
  readonly margenNetoObjetivoBp?: number | undefined;
  readonly fechaDespliegueEgresos?: Date | null;
}): Promise<ResultadoRecomendacionCatalogo> {
  const ahora = opciones?.ahora ?? new Date();
  const [ventanaRes, settingsRes, catalogoRes] = await Promise.all([
    obtenerResumenVentana90d({
      ahora,
      ...(opciones?.fechaDespliegueEgresos !== undefined
        ? { fechaDespliegueEgresos: opciones.fechaDespliegueEgresos }
        : {}),
    }),
    leerPriceSettings(),
    listarProductos(""),
  ]);

  const skuFiltro = opciones?.sku?.trim().toUpperCase();
  const fichas = skuFiltro
    ? catalogoRes.fichas.filter((f) => f.sku.toUpperCase() === skuFiltro)
    : catalogoRes.fichas;

  const costosMap = await leerCostosReferenciaPorSkus(fichas.map((f) => f.sku));
  const settings = settingsRes.settings;
  const margenObjetivoBp =
    opciones?.margenNetoObjetivoBp !== undefined
      ? opciones.margenNetoObjetivoBp
      : margenObjetivoPorDefectoBp(settings.markupDefectoBp);

  const ventana = ventanaRes.resumen;
  const productos: ProductoRecomendado[] = fichas.map((f) => {
    const costoCentavos = BigInt(costosMap.get(f.sku.toUpperCase()) ?? 0n);
    const base = {
      costoCentavos,
      ventasNetasCentavos: ventana.ventasNetasCentavos,
      gastosFijosCentavos: ventana.gastosFijosCentavos,
      retiroDuenoCentavos: ventana.retiroDuenoCentavos,
      impuestosBp: settings.impuestosBp,
      comisionesBp: settings.comisionesBp,
      margenNetoObjetivoBp: margenObjetivoBp,
      pasoCentavos: settings.pasoCentavos,
      diasHistoriaLimpia: ventana.diasHistoriaLimpia,
      incluyePreDespliegue: ventana.incluyePreDespliegue,
    };
    return {
      sku: f.sku,
      nombre: f.nombre,
      precioVigenteCentavos: BigInt(f.precioCentavos),
      costoCentavos,
      margenNetoObjetivoBp: margenObjetivoBp,
      sinRetiro: recomendarPrecio({ ...base, incluirRetiro: false }),
      conRetiro: recomendarPrecio({ ...base, incluirRetiro: true }),
    };
  });

  const fuente: FuenteRecomendacion =
    ventanaRes.fuente === "db" && settingsRes.fuente === "db" && catalogoRes.fuente === "db"
      ? "db"
      : "memoria";

  return {
    ventana,
    tasas: {
      impuestosBp: settings.impuestosBp,
      comisionesBp: settings.comisionesBp,
      pasoCentavos: settings.pasoCentavos,
      margenNetoObjetivoBp: margenObjetivoBp,
    },
    productos,
    fuente,
  };
}
