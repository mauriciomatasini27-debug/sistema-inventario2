import { and, eq, ne } from "drizzle-orm";
import { stockLots } from "../../db/schema.js";
import { idLoteGenerico } from "../../modules/inventario/lote-generico.js";
import { dbVivaTenant, type TenantDb } from "../server-db.js";
import { dondeTenant, filaConTenant } from "../tenant-scope.js";
import { crearAlmacenLotes } from "./_almacen.js";

type DbLotes = Pick<TenantDb, "insert" | "select">;

interface RestanteLote {
  id: string;
  cantidadRestante: number;
  venceEl: Date | null;
}

export interface ParteAjusteLote {
  readonly loteId: string;
  readonly delta: number;
  readonly restoMinimo: number;
}

export async function asegurarLoteGenerico(sku: string, tx?: DbLotes, teorico?: number): Promise<string> {
  const id = idLoteGenerico(sku);
  const almacenLotes = crearAlmacenLotes();
  const db = tx ?? dbVivaTenant() ?? undefined;
  if (db) {
    const wSku = dondeTenant(stockLots.tenantId, eq(stockLots.sku, sku)) ?? eq(stockLots.sku, sku);
    const filas = await db
      .select({ id: stockLots.id, cantidad: stockLots.cantidad, cantidadRestante: stockLots.cantidadRestante })
      .from(stockLots)
      .where(wSku);
    const existente = filas.find((f) => f.id === id);
    if (existente) {
      if (!almacenLotes.contiene(id)) {
        almacenLotes.guardar(id, {
          id,
          sku,
          cantidad: existente.cantidad,
          cantidadRestante: existente.cantidadRestante,
          venceEl: null,
          costoCentavos: "0",
        });
      }
      return id;
    }
    const sumaReales = filas.filter((f) => f.id !== id).reduce((a, f) => a + f.cantidadRestante, 0);
    const restanteInicial = teorico !== undefined ? Math.max(0, teorico - sumaReales) : 0;
    await db
      .insert(stockLots)
      .values(
        filaConTenant({
          id,
          sku,
          cantidad: restanteInicial,
          cantidadRestante: restanteInicial,
          venceEl: null,
          costoCentavos: 0n,
        }),
      )
      .onConflictDoNothing();
    if (!almacenLotes.contiene(id)) {
      almacenLotes.guardar(id, {
        id,
        sku,
        cantidad: restanteInicial,
        cantidadRestante: restanteInicial,
        venceEl: null,
        costoCentavos: "0",
      });
    }
    return id;
  }

  if (!almacenLotes.contiene(id)) {
    const reales = await lotesReales(sku, undefined);
    const restanteInicial =
      teorico !== undefined ? Math.max(0, teorico - reales.reduce((a, l) => a + l.cantidadRestante, 0)) : 0;
    almacenLotes.guardar(id, {
      id,
      sku,
      cantidad: restanteInicial,
      cantidadRestante: restanteInicial,
      venceEl: null,
      costoCentavos: "0",
    });
  }
  return id;
}

async function lotesReales(sku: string, db?: DbLotes): Promise<RestanteLote[]> {
  if (!db) {
    return [...crearAlmacenLotes().comoMapaSoloLectura().values()]
      .filter((l) => l.sku === sku && l.id !== idLoteGenerico(sku))
      .map((l) => ({ id: l.id, cantidadRestante: l.cantidadRestante, venceEl: l.venceEl ? new Date(l.venceEl) : null }));
  }
  const w = dondeTenant(stockLots.tenantId, and(eq(stockLots.sku, sku), ne(stockLots.id, idLoteGenerico(sku))));
  return db
    .select({ id: stockLots.id, cantidadRestante: stockLots.cantidadRestante, venceEl: stockLots.venceEl })
    .from(stockLots)
    .where(w ?? and(eq(stockLots.sku, sku), ne(stockLots.id, idLoteGenerico(sku))));
}

// AUD-VTA-05-T02 [tenant]: un ajuste negativo reparte en FEFO sobre los lotes reales del comercio para no dejar negativo el genérico.
export async function lotesParaAjuste(
  sku: string,
  delta: number,
  teorico?: number,
  tx?: DbLotes,
): Promise<ParteAjusteLote[]> {
  const generico = await asegurarLoteGenerico(sku, tx, teorico);
  if (delta >= 0) return [{ loteId: generico, delta, restoMinimo: 0 }];
  const reales = (await lotesReales(sku, tx ?? dbVivaTenant() ?? undefined))
    .filter((l) => l.cantidadRestante > 0)
    .sort((a, b) => (a.venceEl?.getTime() ?? Infinity) - (b.venceEl?.getTime() ?? Infinity) || a.id.localeCompare(b.id));
  const partes: ParteAjusteLote[] = [];
  let pendiente = -delta;
  for (const l of reales) {
    if (pendiente <= 0) break;
    const tomar = Math.min(l.cantidadRestante, pendiente);
    partes.push({ loteId: l.id, delta: -tomar, restoMinimo: tomar });
    pendiente -= tomar;
  }
  if (pendiente > 0) {
    partes.push({ loteId: generico, delta: -pendiente, restoMinimo: 0 });
  }
  return partes;
}
