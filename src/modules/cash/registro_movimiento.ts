import { dbVivaTenant } from "../../lib/server-db.js";
import { insertarMovimientosCaja, listarMovimientosCaja, type FilaMovimientoCaja } from "../../lib/repos/movimientos-caja.js";
import { store, type StoredMovement } from "../../lib/store.js";
import type { Medio } from "../../lib/validation.js";
import { puede_registrar, type OrigenMov, type Rol } from "./caja.js";

export interface RegistrarMovimientoInput {
  readonly key: string;
  readonly tipo: "ingreso" | "egreso";
  readonly metodo: Medio;
  readonly categoria_id: string;
  readonly origen: string;
  readonly sale_id?: string | undefined;
  readonly monto_centavos: number;
  readonly nota?: string | undefined;
  readonly rol?: Rol | undefined;
  readonly actor?: string | undefined;
}

export type RegistroMovimientoFallo =
  | { readonly ok: false; readonly codigo: "DUPLICADO"; readonly status: 409; readonly original: unknown }
  | { readonly ok: false; readonly codigo: "VENTA_EXIGE_SALE_ID"; readonly status: 422 }
  | { readonly ok: false; readonly codigo: "REQUIERE_DUENO"; readonly status: 403 };

function esConflictoUnico(e: unknown): boolean {
  return typeof e === "object" && e !== null && "code" in e && (e as { code: unknown }).code === "23505";
}

function filaMovimientoJson(f: FilaMovimientoCaja): Record<string, unknown> {
  return { ...f, montoCentavos: f.montoCentavos.toString() };
}

function espejoMemoria(i: RegistrarMovimientoInput): StoredMovement {
  const mov: StoredMovement = {
    id: crypto.randomUUID(),
    tipo: i.tipo,
    metodo: i.metodo,
    monto_centavos: String(i.monto_centavos),
    origen: i.origen,
    categoria_id: i.categoria_id,
    ...(i.sale_id !== undefined ? { sale_id: i.sale_id } : {}),
    ...(i.nota !== undefined ? { nota: i.nota } : {}),
    ...(i.actor !== undefined ? { actor: i.actor } : {}),
    idempotency_key: i.key,
    ocurrido_en: new Date().toISOString(),
  };
  store.movements.push(mov);
  return mov;
}

function reglasDominio(i: RegistrarMovimientoInput): RegistroMovimientoFallo | null {
  if (i.origen === "venta" && i.sale_id === undefined) {
    return { ok: false, codigo: "VENTA_EXIGE_SALE_ID", status: 422 };
  }
  if (!puede_registrar({ origen: i.origen as OrigenMov, categoria_id: i.categoria_id, rol: i.rol ?? "dueno" })) {
    return { ok: false, codigo: "REQUIERE_DUENO", status: 403 };
  }
  return null;
}

function respuestaDuplicado(fila: FilaMovimientoCaja | undefined): RegistroMovimientoFallo {
  return { ok: false, codigo: "DUPLICADO", status: 409, original: fila ? filaMovimientoJson(fila) : null };
}

export async function registrar_movimiento_db_first(
  i: RegistrarMovimientoInput,
): Promise<{ ok: true; mov: StoredMovement; fuente: "db" | "memoria" } | RegistroMovimientoFallo> {
  const regla = reglasDominio(i);
  if (regla) return regla;

  const db = dbVivaTenant();
  if (!db) {
    const dup = store.movements.find((m) => m.idempotency_key === i.key);
    if (dup) return { ok: false, codigo: "DUPLICADO", status: 409, original: dup };
    return { ok: true, mov: espejoMemoria(i), fuente: "memoria" };
  }

  try {
    const previo = await listarMovimientosCaja(db, { tipo: "clave", idempotencyKey: i.key });
    const fila = previo[0];
    if (fila) return { ok: false, codigo: "DUPLICADO", status: 409, original: filaMovimientoJson(fila) };
  } catch {
    const dup = store.movements.find((m) => m.idempotency_key === i.key);
    if (dup) return { ok: false, codigo: "DUPLICADO", status: 409, original: dup };
    return { ok: true, mov: espejoMemoria(i), fuente: "memoria" };
  }

  try {
    const res = await insertarMovimientosCaja(db, [{
      saleId: i.sale_id ?? null,
      idempotencyKey: i.key,
      tipo: i.tipo,
      metodo: i.metodo,
      categoriaId: i.categoria_id,
      origen: i.origen,
      montoCentavos: BigInt(i.monto_centavos),
      nota: i.nota ?? null,
    }]);
    if (res.estado === "ya_aplicado") {
      return respuestaDuplicado(res.movimientos[0]);
    }
  } catch (e) {
    if (esConflictoUnico(e)) {
      try {
        const previo = await listarMovimientosCaja(db, { tipo: "clave", idempotencyKey: i.key });
        return respuestaDuplicado(previo[0]);
      } catch {
        return { ok: true, mov: espejoMemoria(i), fuente: "memoria" };
      }
    }
    return { ok: true, mov: espejoMemoria(i), fuente: "memoria" };
  }
  const mov = espejoMemoria(i);
  return { ok: true, mov, fuente: "db" };
}
