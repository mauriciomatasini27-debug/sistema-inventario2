import { randomUUID } from "node:crypto";
import { and, eq, inArray, sql } from "drizzle-orm";
import { stockLots, stockMovements } from "../../db/schema.js";
import { dbVivaTenant } from "../server-db.js";
import { dondeTenant, filaConTenant } from "../tenant-scope.js";
import { costoUnitarioPorSku } from "../../modules/inventario/inventario.js";
import { crearAlmacenLotes, crearAlmacenStock, crearListaMovimientosStock } from "./_almacen.js";
import { aplicarEnMemoria, aplicarMovimiento, movimientoDuplicado } from "./stock.js";
import { escribirPreciosIngresoEnTx, reflejarPreciosIngresoEnMemoria } from "./precios.js";

// PERS2-S19 (ADR-0059): lotes para el job de vencimientos. DB primero via
// dbVivaTenant(); solo en single sin base usa la memoria particionada. En
// multi sin base dbVivaTenant lanza BaseNoDisponible y se propaga (503).

export interface LoteVista {
  id: string;
  sku: string;
  cantidadRestante: number;
  venceEl: string | null;
}

// Lotes del tenant con DB viva (stock_lots), memoria particionada solo en
// single sin base. En multi sin base propaga BaseNoDisponible.
export async function listarLotes(): Promise<LoteVista[]> {
  const almacenLotes = crearAlmacenLotes();
  const db = dbVivaTenant();
  if (!db) return [...almacenLotes.comoMapaSoloLectura().values()].map((l) => ({ id: l.id, sku: l.sku, cantidadRestante: l.cantidadRestante, venceEl: l.venceEl }));
  try {
    const w = dondeTenant(stockLots.tenantId);
    const filas = w ? await db.select().from(stockLots).where(w) : await db.select().from(stockLots);
    return filas.map((f) => ({ id: f.id, sku: f.sku, cantidadRestante: f.cantidadRestante, venceEl: f.venceEl ? f.venceEl.toISOString() : null }));
  } catch (e) {
    almacenLotes.anteFalloPersistencia(e);
    return [...almacenLotes.comoMapaSoloLectura().values()].map((l) => ({ id: l.id, sku: l.sku, cantidadRestante: l.cantidadRestante, venceEl: l.venceEl }));
  }
}

function sumarLotesMemoria(lotes: Iterable<{ sku: string; cantidadRestante: number }>, clavesSet: ReadonlySet<string>): Map<string, number> {
  const suma = new Map<string, number>();
  for (const lote of lotes) {
    const skuUpper = lote.sku.toUpperCase();
    if (!clavesSet.has(lote.sku) && !clavesSet.has(skuUpper)) continue;
    suma.set(skuUpper, (suma.get(skuUpper) ?? 0) + lote.cantidadRestante);
  }
  return suma;
}

export async function sumarRestanteLotesPorSkus(skus: readonly string[]): Promise<Map<string, number>> {
  const clavesSet = new Set<string>();
  for (const s of skus) {
    const trimmed = s.trim();
    if (!trimmed) continue;
    clavesSet.add(trimmed);
    clavesSet.add(trimmed.toUpperCase());
  }
  if (clavesSet.size === 0) return new Map();
  const claves = [...clavesSet];
  const almacenLotes = crearAlmacenLotes();
  const db = dbVivaTenant();
  if (!db) return sumarLotesMemoria(almacenLotes.comoMapaSoloLectura().values(), clavesSet);
  try {
    const filtro = inArray(stockLots.sku, claves);
    const w = dondeTenant(stockLots.tenantId, filtro);
    const filas = await db
      .select({
        sku: stockLots.sku,
        total: sql<number>`coalesce(sum(${stockLots.cantidadRestante}), 0)`,
      })
      .from(stockLots)
      .where(w ?? filtro)
      .groupBy(stockLots.sku);
    const suma = new Map<string, number>();
    for (const f of filas) suma.set(f.sku.toUpperCase(), Number(f.total));
    return suma;
  } catch (e) {
    almacenLotes.anteFalloPersistencia(e);
    return sumarLotesMemoria(almacenLotes.comoMapaSoloLectura().values(), clavesSet);
  }
}

export interface AlertaLote {
  lote_id: string;
  sku: string;
  vence_el: string;
  dias: number;
  cantidad_restante: number;
}

export interface PromoVencer {
  sku: string;
  lote_id: string;
  vence_en_dias: number;
}

export interface ClasificacionLotes {
  alertas_15d: AlertaLote[];
  alertas_7d: AlertaLote[];
  alertas_3d: AlertaLote[];
  vencidos: Array<AlertaLote & { accion: "baja_merma" }>;
  promo_bot: boolean;
  promos_vencer: PromoVencer[];
}

// Clasificación CAT-S4 (15/7/3 días + vencidos), pura como la ruta actual.
// Un vencido con restante <= 0 ya fue dado de baja: no se reporta de nuevo
// (la idempotencia del job se apoya en esto más el idemKey merma:vencido:).
export function clasificarLotes(lotes: ReadonlyArray<LoteVista>, ahoraMs: number): ClasificacionLotes {
  const alertas15: AlertaLote[] = [];
  const alertas7: AlertaLote[] = [];
  const alertas3: AlertaLote[] = [];
  const vencidos: Array<AlertaLote & { accion: "baja_merma" }> = [];
  for (const l of lotes) {
    if (!l.venceEl) continue;
    const dias = Math.ceil((new Date(l.venceEl).getTime() - ahoraMs) / 86400_000);
    const item = { lote_id: l.id, sku: l.sku, vence_el: l.venceEl, dias, cantidad_restante: l.cantidadRestante };
    if (dias < 0) {
      if (l.cantidadRestante > 0) vencidos.push({ ...item, accion: "baja_merma" });
    } else if (dias <= 3) alertas3.push(item);
    else if (dias <= 7) alertas7.push(item);
    else if (dias <= 15) alertas15.push(item);
  }
  const promos_vencer: PromoVencer[] = alertas3.map((a) => ({ sku: a.sku, lote_id: a.lote_id, vence_en_dias: a.dias }));
  return { alertas_15d: alertas15, alertas_7d: alertas7, alertas_3d: alertas3, vencidos, promo_bot: alertas3.length > 0, promos_vencer };
}

export interface BajaMerma {
  lote_id: string;
  sku: string;
  cantidad: number;
}

// AUD-VTA-05-T01 [tenant]: bloquear el lote en tx antes de leer el restante evita descalzar los tres números si entra una venta concurrente.
export async function darDeBajaVencidos(vencidos: ReadonlyArray<{ lote_id: string; sku: string; cantidad_restante: number }>): Promise<BajaMerma[]> {
  const bajas: BajaMerma[] = [];
  const almacenLotes = crearAlmacenLotes();
  const db = dbVivaTenant();
  for (const v of vencidos) {
    if (v.cantidad_restante <= 0) continue;
    const idemKey = `merma:vencido:${v.lote_id}`;
    if (db) {
      const aplicado = await db.transaction(async (tx) => {
        const wLote = dondeTenant(stockLots.tenantId, eq(stockLots.id, v.lote_id)) ?? eq(stockLots.id, v.lote_id);
        const filas = await tx
          .select({ cantidadRestante: stockLots.cantidadRestante })
          .from(stockLots)
          .where(wLote)
          .for("update");
        const actual = filas[0]?.cantidadRestante ?? 0;
        if (actual <= 0) return null;
        const wDup =
          dondeTenant(stockMovements.tenantId, and(eq(stockMovements.idemKey, idemKey), eq(stockMovements.tipo, "MERMA"))) ??
          and(eq(stockMovements.idemKey, idemKey), eq(stockMovements.tipo, "MERMA"));
        const dup = await tx.select({ id: stockMovements.id }).from(stockMovements).where(wDup).limit(1);
        if (dup[0]) return null;
        const registro = {
          idemKey,
          sku: v.sku,
          loteId: v.lote_id,
          delta: -actual,
          tipo: "MERMA" as const,
          motivo: "vencido",
        };
        await aplicarMovimiento({ ...registro, proyeccion: { bajarCantidades: true, restoMinimo: actual }, tx });
        return { registro, actual };
      });
      if (!aplicado) continue;
      aplicarEnMemoria(aplicado.registro, crearAlmacenStock(), crearListaMovimientosStock(), almacenLotes, {
        bajarCantidades: true,
        restoMinimo: aplicado.actual,
        exigirResto: false,
      });
      bajas.push({ lote_id: v.lote_id, sku: v.sku, cantidad: aplicado.actual });
      continue;
    }
    const actual = almacenLotes.obtener(v.lote_id)?.cantidadRestante ?? v.cantidad_restante;
    if (actual <= 0 || (await movimientoDuplicado(idemKey, "MERMA"))) continue;
    await aplicarMovimiento({
      idemKey,
      sku: v.sku,
      loteId: v.lote_id,
      delta: -actual,
      tipo: "MERMA",
      motivo: "vencido",
      proyeccion: { bajarCantidades: true, restoMinimo: actual },
    });
    bajas.push({ lote_id: v.lote_id, sku: v.sku, cantidad: actual });
  }
  return bajas;
}

export interface LoteDetalle {
  id: string;
  sku: string;
  cantidad: number;
  cantidadRestante: number;
  venceEl: string | null;
  costoCentavos: string;
}

// Lista CAT-S3 ordenada FEFO (vence_el ASC, nulls last): union del espejo en
// memoria y stock_lots con DB viva; memoria solo en single sin base.
export async function listarLotesDetalle(sku: string | null): Promise<LoteDetalle[]> {
  const almacenLotes = crearAlmacenLotes();
  const db = dbVivaTenant();
  if (!db) return ordenarFefo(filtrarLotes(sku));
  try {
    const w = dondeTenant(stockLots.tenantId);
    const filas = w ? await db.select().from(stockLots).where(w) : await db.select().from(stockLots);
    const union = new Map<string, LoteDetalle>();
    for (const l of almacenLotes.comoMapaSoloLectura().values()) {
      union.set(l.id, { id: l.id, sku: l.sku, cantidad: l.cantidad, cantidadRestante: l.cantidadRestante, venceEl: l.venceEl, costoCentavos: l.costoCentavos });
    }
    for (const f of filas) {
      if (!union.has(f.id)) {
        union.set(f.id, {
          id: f.id,
          sku: f.sku,
          cantidad: f.cantidad,
          cantidadRestante: f.cantidadRestante,
          venceEl: f.venceEl ? f.venceEl.toISOString() : null,
          costoCentavos: f.costoCentavos.toString(),
        });
      }
    }
    return ordenarFefo(sku ? [...union.values()].filter((l) => l.sku === sku) : [...union.values()]);
  } catch (e) {
    almacenLotes.anteFalloPersistencia(e);
    return ordenarFefo(filtrarLotes(sku));
  }
}

function filtrarLotes(sku: string | null): LoteDetalle[] {
  let lista = [...crearAlmacenLotes().comoMapaSoloLectura().values()];
  if (sku) lista = lista.filter((l) => l.sku === sku);
  return ordenarFefo(lista.map((l) => ({ id: l.id, sku: l.sku, cantidad: l.cantidad, cantidadRestante: l.cantidadRestante, venceEl: l.venceEl, costoCentavos: l.costoCentavos })));
}

function ordenarFefo(lista: LoteDetalle[]): LoteDetalle[] {
  return [...lista].sort((a, b) => {
    if (!a.venceEl && !b.venceEl) return a.id < b.id ? -1 : 1;
    if (!a.venceEl) return 1;
    if (!b.venceEl) return -1;
    return a.venceEl < b.venceEl ? -1 : 1;
  });
}

// P10-16 GP4: costo unitario vigente por SKU (promedio ponderado por cantidad
// restante) para congelarlo en la línea de venta.
export async function costosVigentesPorSku(): Promise<Map<string, bigint>> {
  const lotes = await listarLotesDetalle(null);
  return costoUnitarioPorSku(
    lotes.map((l) => ({ sku: l.sku, cantidad: l.cantidadRestante, costoCentavos: BigInt(l.costoCentavos) })),
  );
}

export function costosVigentesMemoria(): Map<string, bigint> {
  const lotes = [...crearAlmacenLotes().comoMapaSoloLectura().values()];
  return costoUnitarioPorSku(
    lotes.map((l) => ({ sku: l.sku, cantidad: l.cantidadRestante, costoCentavos: BigInt(l.costoCentavos) })),
  );
}

// Invariante CAT-S3, pura: stock = suma de restantes de lotes = suma de
// deltas de movimientos. Sin IO.
export function invarianteStockLotesMovs(args: { stockActual: number; lotesCantidadRestante: number; movsDeltaSum: number }): boolean {
  return args.stockActual === args.lotesCantidadRestante && args.lotesCantidadRestante === args.movsDeltaSum;
}

export interface CrearLoteInput {
  readonly sku: string;
  readonly cantidad: number;
  readonly venceEl: string | null;
  readonly costoCentavos: number;
  readonly controlaVencimiento: boolean;
  readonly idemKey: string;
  readonly registrarCosto?: boolean | undefined;
  readonly actualizarPrecio?: boolean | undefined;
  readonly nuevoPrecioCentavos?: number | undefined;
  readonly precioAnteriorCentavos?: number | undefined;
  readonly creadoPor?: string | undefined;
}

export type CrearLoteResultado =
  | { ok: true; lote: LoteDetalle; fuente: "db" | "memoria" }
  | { ok: false; codigo: "SIN_VENCIMIENTO"; error: string }
  | { ok: false; codigo: "DUPLICADO"; error: string; original: unknown };

// Ingreso CAT-S3 con FEFO auto: el lote va a stock_lots y el movimiento ALTA
// solo por stock.ts. En multi sin base propaga BaseNoDisponible.
export async function crearLote(input: CrearLoteInput): Promise<CrearLoteResultado> {
  if (input.controlaVencimiento && !input.venceEl) {
    return { ok: false, codigo: "SIN_VENCIMIENTO", error: "controla_vencimiento exige vence_el" };
  }
  if (await movimientoDuplicado(input.idemKey, "ALTA")) {
    const original = crearListaMovimientosStock().listar().find((m) => m.idemKey === input.idemKey && m.tipo === "ALTA") ?? null;
    return { ok: false, codigo: "DUPLICADO", error: "duplicado", original };
  }
  const almacenLotes = crearAlmacenLotes();
  const id = randomUUID();
  const lote: LoteDetalle = {
    id,
    sku: input.sku,
    cantidad: input.cantidad,
    cantidadRestante: input.cantidad,
    venceEl: input.venceEl,
    costoCentavos: String(input.costoCentavos),
  };
  const preciosInput = {
    sku: input.sku,
    costoCentavos: input.costoCentavos,
    precioAnteriorCentavos: input.precioAnteriorCentavos ?? 0,
    registrarCosto: input.registrarCosto ?? false,
    actualizarPrecio: input.actualizarPrecio ?? false,
    ...(input.nuevoPrecioCentavos !== undefined ? { nuevoPrecioCentavos: input.nuevoPrecioCentavos } : {}),
    ...(input.creadoPor !== undefined ? { creadoPor: input.creadoPor } : {}),
  };
  const db = dbVivaTenant();
  const registro = { idemKey: input.idemKey, sku: input.sku, loteId: id, delta: input.cantidad, tipo: "ALTA" as const };
  const proyeccion = { bajarCantidades: true as const, restoMinimo: 0 };
  if (!db) {
    almacenLotes.guardar(id, { ...lote, cantidadRestante: 0 });
    const r = await aplicarMovimiento({ ...registro, proyeccion });
    reflejarPreciosIngresoEnMemoria(preciosInput);
    return { ok: true, lote, fuente: r.fuente };
  }
  try {
    await db.transaction(async (tx) => {
      // CAT-S4: el insert lleva el id generado para que la fila DB y el espejo
      // en memoria compartan id (el UPDATE de baja por id acierta).
      await tx
        .insert(stockLots)
        .values(
          filaConTenant({
            id,
            sku: input.sku,
            cantidad: input.cantidad,
            cantidadRestante: 0,
            venceEl: input.venceEl ? new Date(input.venceEl) : null,
            costoCentavos: BigInt(input.costoCentavos),
          }),
        )
        .onConflictDoNothing();
      await aplicarMovimiento({ ...registro, proyeccion, tx });
      await escribirPreciosIngresoEnTx(tx, preciosInput, new Date());
    });
    almacenLotes.guardar(id, { ...lote, cantidadRestante: 0 });
    aplicarEnMemoria(registro, crearAlmacenStock(), crearListaMovimientosStock(), almacenLotes, {
      ...proyeccion,
      exigirResto: false,
    });
    reflejarPreciosIngresoEnMemoria(preciosInput);
    return { ok: true, lote, fuente: "db" };
  } catch (e) {
    almacenLotes.anteFalloPersistencia(e);
    throw e;
  }
}
