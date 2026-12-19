import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { cashMovements } from "../src/db/schema.js";
import { getTenantDb } from "../src/lib/db.js";
import { registrarEgresoEnTx, registrarEgresoRetiro } from "../src/lib/repos/caja.js";
import { insertarMovimientosCaja, type MovimientoCajaNuevo } from "../src/lib/repos/movimientos-caja.js";
import { resetStore, store } from "../src/lib/store.js";
import { activarTenantPgEnSingle, filaPg } from "./helpers/pg-tenant-fixture.js";

function modoSingleSinDb() {
  delete process.env.TENANT_MODE;
  delete process.env.TENANT_DATABASE_URL;
  delete process.env["TENANT_DATABASE_URL_tenant-a"];
  delete process.env["TENANT_DATABASE_URL_tenant-b"];
}

describe("ADR-0142 T1 memoria: registrarEgresoEnTx y compatibilidad registrarEgresoRetiro", () => {
  beforeEach(() => {
    modoSingleSinDb();
    resetStore();
  });

  afterEach(() => {
    modoSingleSinDb();
    resetStore();
  });

  it("registrarEgresoEnTx aplica una vez y ante replay devuelve ya_aplicado sin duplicar", async () => {
    const key = `t1-mem-${randomUUID()}`;
    const r1 = await registrarEgresoEnTx(null, {
      key,
      montoCentavos: 2500n,
      metodo: "Efectivo",
      origen: "servicio:1",
      categoriaId: "luz",
    });
    expect(r1.estado).toBe("aplicado");
    expect(r1.movimiento.idempotency_key).toBe(key);
    expect(r1.movimiento.monto_centavos).toBe("2500");

    const r2 = await registrarEgresoEnTx(null, {
      key,
      montoCentavos: 2500n,
      metodo: "Efectivo",
      origen: "servicio:1",
      categoriaId: "luz",
    });
    expect(r2.estado).toBe("ya_aplicado");
    expect(r2.movimiento.id).toBe(r1.movimiento.id);
    expect(store.movements.filter((m) => m.idempotency_key === key)).toHaveLength(1);
  });

  it("registrarEgresoRetiro sigue funcionando en expand-contract", async () => {
    const key = `t1-legacy-${randomUUID()}`;
    const mov = await registrarEgresoRetiro({
      key,
      montoCentavos: 1000n,
      metodo: "Transferencia",
      origen: "legacy",
      categoriaId: "pago_proveedor",
    });
    expect(mov.idempotency_key).toBe(key);
    expect(store.movements.filter((m) => m.idempotency_key === key)).toHaveLength(1);
  });
});

const PG_URL = process.env.PG_TEST_URL ?? process.env.PG_TEST_URL_A ?? "";
const hayPG = Boolean(PG_URL);

function modoSinglePG(url: string) {
  modoSingleSinDb();
  process.env.TENANT_MODE = "single";
  process.env.TENANT_DATABASE_URL = url;
  process.env.DEFAULT_TENANT_ID = filaPg({ x: 0 }).tenantId;
  activarTenantPgEnSingle();
}

describe.skipIf(!hayPG)("ADR-0142 T1 PG: idempotencia sin abortar tx y propagacion de errores", () => {
  const claves: string[] = [];

  beforeEach(() => {
    modoSingleSinDb();
    resetStore();
  });

  afterEach(async () => {
    if (claves.length > 0 && PG_URL) {
      modoSinglePG(PG_URL);
      const db = getTenantDb();
      for (const k of claves.splice(0)) {
        await db.delete(cashMovements).where(eq(cashMovements.idempotencyKey, k));
      }
    }
    delete process.env.DEFAULT_TENANT_ID;
    modoSingleSinDb();
    resetStore();
  });

  it("insertarMovimientosCaja resuelve replay con ya_aplicado sin abortar la tx activa", async () => {
    modoSinglePG(PG_URL);
    const db = getTenantDb();
    const key = `t1-pg-idem-${randomUUID()}`;
    claves.push(key);
    const fila: MovimientoCajaNuevo = {
      idempotencyKey: key,
      tipo: "egreso",
      metodo: "Efectivo",
      categoriaId: "luz",
      origen: "test-t1",
      montoCentavos: 4200n,
    };

    const res = await db.transaction(async (tx) => {
      const primero = await insertarMovimientosCaja(tx, [fila]);
      const segundo = await insertarMovimientosCaja(tx, [fila]);
      // Verifica que la tx sigue viva despues del conflicto idempotente
      const vivos = await tx.select().from(cashMovements).where(eq(cashMovements.idempotencyKey, key));
      return { primero, segundo, vivos };
    });

    expect(res.primero.estado).toBe("aplicado");
    expect(res.primero.movimientos).toHaveLength(1);
    expect(res.segundo.estado).toBe("ya_aplicado");
    expect(res.segundo.movimientos).toHaveLength(1);
    expect(res.segundo.movimientos[0]?.id).toBe(res.primero.movimientos[0]?.id);
    expect(res.vivos).toHaveLength(1);
  });

  it("registrarEgresoEnTx exige tx activa con DB viva y no espeja en memoria", async () => {
    modoSinglePG(PG_URL);
    const key = `t1-pg-sin-tx-${randomUUID()}`;
    await expect(
      registrarEgresoEnTx(null, {
        key,
        montoCentavos: 1500n,
        metodo: "Efectivo",
        origen: "test-t1",
        categoriaId: "luz",
      }),
    ).rejects.toThrow();
    expect(store.movements).toHaveLength(0);
  });

  it("registrarEgresoEnTx hace rollback completo ante error en tx y deja 0 mutaciones en memoria", async () => {
    modoSinglePG(PG_URL);
    const db = getTenantDb();
    const key = `t1-pg-rb-${randomUUID()}`;
    claves.push(key);

    await expect(
      db.transaction(async (tx) => {
        await registrarEgresoEnTx(tx, {
          key,
          montoCentavos: 3300n,
          metodo: "Transferencia",
          origen: "test-t1-rb",
          categoriaId: "gas",
        });
        throw new Error("fallo_simulado_despues_de_egreso");
      }),
    ).rejects.toThrow("fallo_simulado_despues_de_egreso");

    const filas = await db.select().from(cashMovements).where(eq(cashMovements.idempotencyKey, key));
    expect(filas).toHaveLength(0);
    expect(store.movements).toHaveLength(0);
  });

  it("registrarEgresoEnTx resuelve replay idempotente en tx dejando 1 sola fila en DB y 0 en memoria", async () => {
    modoSinglePG(PG_URL);
    const db = getTenantDb();
    const key = `t1-pg-egreso-idem-${randomUUID()}`;
    claves.push(key);

    const { r1, r2 } = await db.transaction(async (tx) => {
      const r1 = await registrarEgresoEnTx(tx, {
        key,
        montoCentavos: 5100n,
        metodo: "Efectivo",
        origen: "test-t1-idem",
        categoriaId: "luz",
      });
      const r2 = await registrarEgresoEnTx(tx, {
        key,
        montoCentavos: 5100n,
        metodo: "Efectivo",
        origen: "test-t1-idem",
        categoriaId: "luz",
      });
      return { r1, r2 };
    });

    expect(r1.estado).toBe("aplicado");
    expect(r2.estado).toBe("ya_aplicado");
    expect(r2.movimiento.id).toBe(r1.movimiento.id);
    const filas = await db.select().from(cashMovements).where(eq(cashMovements.idempotencyKey, key));
    expect(filas).toHaveLength(1);
    expect(store.movements).toHaveLength(0);
  });
});
