import { and, asc, eq, gte, inArray, lt, type SQL } from "drizzle-orm";
import { cashMovements } from "../../db/schema.js";
import type { TenantDb } from "../server-db.js";
import { dondeTenant, filaConTenant } from "../tenant-scope.js";

type InsertCaja = typeof cashMovements.$inferInsert;

export type MovimientoCajaNuevo = Omit<InsertCaja, "tenantId" | "createdAt">;

export type FilaMovimientoCaja = typeof cashMovements.$inferSelect;

export type FiltroMovimientoCaja =
  | { readonly tipo: "todos" }
  | { readonly tipo: "id"; readonly id: string }
  | { readonly tipo: "clave"; readonly idempotencyKey: string }
  | { readonly tipo: "venta"; readonly saleId: string }
  | { readonly tipo: "metodo"; readonly metodo: string }
  | { readonly tipo: "rango_egresos"; readonly desde: Date; readonly hasta: Date };

export type TxCaja = Parameters<Parameters<TenantDb["transaction"]>[0]>[0];
export type SesionCaja = TenantDb | TxCaja;

export type ResultadoInsertarMovimientosCaja = {
  readonly estado: "aplicado" | "ya_aplicado";
  readonly movimientos: FilaMovimientoCaja[];
};

export async function insertarMovimientosCaja(
  db: SesionCaja,
  filas: readonly MovimientoCajaNuevo[],
): Promise<ResultadoInsertarMovimientosCaja> {
  if (filas.length === 0) return { estado: "aplicado", movimientos: [] };
  const lote: InsertCaja[] = filas.map((fila) => filaConTenant(fila));
  const insertados = await db
    .insert(cashMovements)
    .values(lote)
    .onConflictDoNothing({ target: [cashMovements.tenantId, cashMovements.idempotencyKey] })
    .returning();
  if (insertados.length === lote.length) {
    return { estado: "aplicado", movimientos: insertados };
  }
  const claves = lote.map((f) => f.idempotencyKey);
  const existentes = await db
    .select()
    .from(cashMovements)
    .where(dondeTenant(cashMovements.tenantId, inArray(cashMovements.idempotencyKey, claves)))
    .orderBy(asc(cashMovements.createdAt), asc(cashMovements.id));
  return { estado: "ya_aplicado", movimientos: existentes };
}

export async function listarMovimientosCaja(
  db: SesionCaja,
  filtro: FiltroMovimientoCaja = { tipo: "todos" },
): Promise<FilaMovimientoCaja[]> {
  const extra = predicado(filtro);
  const where = dondeTenant(cashMovements.tenantId, extra);
  const q = db.select().from(cashMovements).where(where).orderBy(asc(cashMovements.createdAt), asc(cashMovements.id));
  if (filtro.tipo === "id" || filtro.tipo === "clave") return q.limit(1);
  return q;
}

function predicado(f: FiltroMovimientoCaja): SQL | undefined {
  switch (f.tipo) {
    case "todos":
      return undefined;
    case "id":
      return eq(cashMovements.id, f.id);
    case "clave":
      return eq(cashMovements.idempotencyKey, f.idempotencyKey);
    case "venta":
      return eq(cashMovements.saleId, f.saleId);
    case "metodo":
      return eq(cashMovements.metodo, f.metodo);
    case "rango_egresos":
      return and(
        eq(cashMovements.tipo, "egreso"),
        gte(cashMovements.createdAt, f.desde),
        lt(cashMovements.createdAt, f.hasta),
      );
    default: {
      const _nunca: never = f;
      return _nunca;
    }
  }
}
