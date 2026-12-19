import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cashMovements } from "../src/db/schema.js";
import { supplierInvoices, supplierPayments } from "../src/db/schema-proveedores.js";
import { getTenantDb } from "../src/lib/db.js";
import * as cajaRepo from "../src/lib/repos/caja.js";
import { registrarPagoProveedorRepo } from "../src/lib/repos/facturas-proveedor.js";
import * as serverDb from "../src/lib/server-db.js";
import { resetStore, store } from "../src/lib/store.js";
import type { Factura } from "../src/modules/purchases/facturas.js";
import { POST as postPay } from "../src/pages/api/supplier-invoices/payments.js";
import { ctx } from "./helpers/ctx.js";
import { activarTenantPgEnSingle, filaPg } from "./helpers/pg-tenant-fixture.js";

function modoSingleSinDb() {
  delete process.env.TENANT_MODE;
  delete process.env.TENANT_DATABASE_URL;
  delete process.env["TENANT_DATABASE_URL_tenant-a"];
  delete process.env["TENANT_DATABASE_URL_tenant-b"];
}

const CUIT = "20933331726";
const AHORA = "2026-10-15T12:00:00.000Z";

function sembrarFacturaMemoria(totalCentavos: bigint, key = `f-${randomUUID()}`): Factura {
  const f: Factura = {
    id: `fac-${key}`,
    idempotencyKey: key,
    draftId: `borr-${key}`,
    supplierCuit: CUIT,
    nombreProveedor: "Distribuidora Norte",
    tipo: "factura",
    fechaIso: "2026-10-10",
    totalCentavos,
    items: [],
    compensatoriaDe: null,
    creadoPor: "dueno-1",
    creadoEn: AHORA,
  };
  store.facturasProv.set(f.id, f);
  return f;
}

function sembrarNotaCreditoMemoria(factura: Factura, totalCentavos: bigint, key = `nc-${randomUUID()}`): Factura {
  const nc: Factura = {
    id: `nc-${key}`,
    idempotencyKey: key,
    draftId: factura.draftId,
    supplierCuit: factura.supplierCuit,
    nombreProveedor: factura.nombreProveedor,
    tipo: "nota_credito",
    fechaIso: factura.fechaIso,
    totalCentavos,
    items: [],
    compensatoriaDe: factura.id,
    creadoPor: "dueno-1",
    creadoEn: AHORA,
  };
  store.facturasProv.set(nc.id, nc);
  return nc;
}

describe("ADR-0142 T4 memoria: prefijo prov-pago, notas de credito, 409 saldo e idempotencia", () => {
  beforeEach(() => {
    modoSingleSinDb();
    resetStore();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    modoSingleSinDb();
    resetStore();
  });

  it("descuenta pagos previos y notas de credito, rechaza exceso y factura saldada con 409", async () => {
    const factura = sembrarFacturaMemoria(100_000n);
    sembrarNotaCreditoMemoria(factura, 30_000n);
    const spyEgreso = vi.spyOn(cajaRepo, "registrarEgresoEnTx");

    // Pago 1: 40.000 (quedan 30.000)
    const k1 = `k1-${randomUUID()}`;
    const p1 = (await postPay(
      ctx("http://x/api/supplier-invoices/payments", {
        body: {
          factura_id: factura.id,
          supplier_cuit: CUIT,
          monto_centavos: 40_000,
          metodo: "Transferencia",
          fecha_iso: "2026-10-15",
          creado_por: "dueno-1",
        },
        headers: { "Idempotency-Key": k1 },
      }),
    )) as Response;
    expect(p1.status).toBe(201);
    expect(spyEgreso).toHaveBeenCalledWith(
      null,
      expect.objectContaining({
        key: `prov-pago:${k1}`,
        montoCentavos: 40_000n,
        categoriaId: "pago_proveedor",
      }),
    );
    expect(store.movements.filter((m) => m.idempotency_key === `prov-pago:${k1}`)).toHaveLength(1);

    // Intento que excede saldo pendiente (30.001 > 30.000) => 409 sin crear movimiento
    const pExceso = (await postPay(
      ctx("http://x/api/supplier-invoices/payments", {
        body: {
          factura_id: factura.id,
          supplier_cuit: CUIT,
          monto_centavos: 30_001,
          metodo: "Efectivo",
          fecha_iso: "2026-10-15",
          creado_por: "dueno-1",
        },
        headers: { "Idempotency-Key": `k-exc-${randomUUID()}` },
      }),
    )) as Response;
    expect(pExceso.status).toBe(409);
    expect(store.movements).toHaveLength(1);

    // Pago 2 exacto por el saldo restante (30.000) => 201
    const k2 = `k2-${randomUUID()}`;
    const p2 = (await postPay(
      ctx("http://x/api/supplier-invoices/payments", {
        body: {
          factura_id: factura.id,
          supplier_cuit: CUIT,
          monto_centavos: 30_000,
          metodo: "Efectivo",
          fecha_iso: "2026-10-15",
          creado_por: "dueno-1",
        },
        headers: { "Idempotency-Key": k2 },
      }),
    )) as Response;
    expect(p2.status).toBe(201);
    expect(store.movements).toHaveLength(2);

    // Pago 3 sobre factura ya saldada => 409 sin crear movimiento
    const pSaldada = (await postPay(
      ctx("http://x/api/supplier-invoices/payments", {
        body: {
          factura_id: factura.id,
          supplier_cuit: CUIT,
          monto_centavos: 1,
          metodo: "Efectivo",
          fecha_iso: "2026-10-15",
          creado_por: "dueno-1",
        },
        headers: { "Idempotency-Key": `k-sal-${randomUUID()}` },
      }),
    )) as Response;
    expect(pSaldada.status).toBe(409);
    expect(store.movements).toHaveLength(2);
  });

  it("replay con misma clave devuelve 409 y deja exactamente 1 fila en cash_movements", async () => {
    const factura = sembrarFacturaMemoria(50_000n);
    const key = `k-rep-${randomUUID()}`;
    const req = () =>
      postPay(
        ctx("http://x/api/supplier-invoices/payments", {
          body: {
            factura_id: factura.id,
            supplier_cuit: CUIT,
            monto_centavos: 20_000,
            metodo: "Transferencia",
            fecha_iso: "2026-10-15",
            creado_por: "dueno-1",
          },
          headers: { "Idempotency-Key": key },
        }),
      ) as Promise<Response>;

    expect((await req()).status).toBe(201);
    expect((await req()).status).toBe(409);
    expect(store.movements).toHaveLength(1);
    expect(store.movements[0]?.idempotency_key).toBe(`prov-pago:${key}`);
  });
});

describe("ADR-0142 T4 DB viva simulada: FOR UPDATE, saldo con NC, rollback y cero memoria", () => {
  beforeEach(() => {
    modoSingleSinDb();
    process.env.DEFAULT_TENANT_ID = filaPg({ x: 0 }).tenantId;
    resetStore();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    delete process.env.DEFAULT_TENANT_ID;
    modoSingleSinDb();
    resetStore();
  });

  function crearFakeDbProveedor(opts: {
    totalCentavos: bigint;
    pagosPrevios?: bigint[];
    notasCredito?: bigint[];
  }) {
    const invoiceUuid = randomUUID();
    const invoiceKey = `inv-${invoiceUuid.slice(0, 8)}`;
    const pagosInsertados: Array<{ idempotencyKey: string; montoCentavos: bigint; facturaId: string | null }> = [];
    let forUpdateUsado = false;
    let rolledBack = false;
    let committed = false;

    const filaFactura = {
      id: invoiceUuid,
      tenantId: randomUUID(),
      idempotencyKey: invoiceKey,
      draftId: null,
      supplierCuit: CUIT,
      nombreProveedor: "Prov SA",
      tipo: "factura",
      fechaIso: "2026-10-10",
      totalCentavos: opts.totalCentavos,
      items: [],
      compensatoriaDe: null,
      creadoPor: "dueno-1",
      createdAt: new Date(AHORA),
    };

    const pagosPrev = (opts.pagosPrevios ?? []).map((m) => ({ montoCentavos: m }));
    const ncs = (opts.notasCredito ?? []).map((m) => ({ totalCentavos: m }));

    let selectCount = 0;
    const tx = {
      select: () => ({
        from: (tabla: unknown) => ({
          where: () => {
            if (tabla === supplierPayments) {
              // 1) pre-check de idempotencyKey (con .limit(1)) o 2) lista de pagos previos por facturaId (await directo)
              const resPagos = Object.assign(Promise.resolve([...pagosPrev, ...pagosInsertados]), {
                limit: async () =>
                  pagosInsertados.length > 0
                    ? [
                        {
                          id: randomUUID(),
                          tenantId: filaFactura.tenantId,
                          idempotencyKey: pagosInsertados[0]!.idempotencyKey,
                          facturaId: pagosInsertados[0]!.facturaId,
                          supplierCuit: CUIT,
                          montoCentavos: pagosInsertados[0]!.montoCentavos,
                          metodo: "Transferencia",
                          categoriaId: "pago_proveedor",
                          creadoPor: "dueno-1",
                          createdAt: new Date(AHORA),
                        },
                      ]
                    : [],
              });
              return resPagos;
            }
            if (tabla === supplierInvoices) {
              selectCount += 1;
              return Object.assign(Promise.resolve(ncs), {
                for: (mode: string) => {
                  if (mode === "update") forUpdateUsado = true;
                  return {
                    limit: async () => [filaFactura],
                  };
                },
                limit: async () => [filaFactura],
              });
            }
            return { limit: async () => [] };
          },
        }),
      }),
      insert: (tabla: unknown) => ({
        values: (vals: { idempotencyKey: string; montoCentavos: bigint; facturaId: string | null }) => ({
          onConflictDoNothing: () => ({
            returning: async () => {
              if (tabla === supplierPayments) {
                if (pagosInsertados.some((p) => p.idempotencyKey === vals.idempotencyKey)) return [];
                pagosInsertados.push(vals);
                return [{ id: randomUUID() }];
              }
              return [];
            },
          }),
        }),
      }),
    };

    const fakeDb = {
      transaction: async <T>(fn: (t: unknown) => Promise<T>): Promise<T> => {
        const snapshotLen = pagosInsertados.length;
        try {
          const out = await fn(tx);
          committed = true;
          return out;
        } catch (err) {
          pagosInsertados.length = snapshotLen;
          rolledBack = true;
          throw err;
        }
      },
    };

    return {
      invoiceUuid,
      facturaDomainId: `fac-${invoiceKey}`,
      tx,
      fakeDb,
      pagosInsertados,
      wasForUpdateUsed: () => forUpdateUsado,
      wasRolledBack: () => rolledBack,
      wasCommitted: () => committed,
      getSelectCount: () => selectCount,
    };
  }

  it("usa FOR UPDATE, inserta supplier_payments y llama registrarEgresoEnTx en la misma tx sin espejo", async () => {
    const env = crearFakeDbProveedor({
      totalCentavos: 100_000n,
      pagosPrevios: [20_000n],
      notasCredito: [30_000n],
    });
    vi.spyOn(serverDb, "dbVivaTenant").mockReturnValue(env.fakeDb as unknown as serverDb.TenantDb);
    const key = `k-tx-${randomUUID()}`;
    const spyEgreso = vi.spyOn(cajaRepo, "registrarEgresoEnTx").mockResolvedValue({
      estado: "aplicado",
      movimiento: {
        id: randomUUID(),
        tipo: "egreso",
        metodo: "Transferencia",
        monto_centavos: "50000",
        origen: "retiro",
        idempotency_key: `prov-pago:${key}`,
        ocurrido_en: AHORA,
      },
    });
    const spyLegacy = vi.spyOn(cajaRepo, "registrarEgresoRetiro");

    const res = await registrarPagoProveedorRepo({
      key,
      facturaId: env.facturaDomainId,
      supplierCuit: CUIT,
      montoCentavos: 50_000n,
      metodo: "Transferencia",
      fechaIso: "2026-10-15",
      creadoPor: "dueno-1",
      ahoraIso: AHORA,
    });

    expect(res.status).toBe(201);
    expect(env.wasForUpdateUsed()).toBe(true);
    expect(env.wasCommitted()).toBe(true);
    expect(env.pagosInsertados).toHaveLength(1);
    expect(spyEgreso).toHaveBeenCalledTimes(1);
    expect(spyEgreso).toHaveBeenCalledWith(
      env.tx,
      expect.objectContaining({
        key: `prov-pago:${key}`,
        montoCentavos: 50_000n,
        metodo: "Transferencia",
        categoriaId: "pago_proveedor",
      }),
    );
    expect(spyLegacy).not.toHaveBeenCalled();
    expect(store.movements).toHaveLength(0);
    expect(store.pagosProv.size).toBe(0);
  });

  it("rechaza con 409 si supera el saldo descontando notas de credito y no toca caja", async () => {
    const env = crearFakeDbProveedor({
      totalCentavos: 100_000n,
      pagosPrevios: [20_000n],
      notasCredito: [30_000n],
    });
    vi.spyOn(serverDb, "dbVivaTenant").mockReturnValue(env.fakeDb as unknown as serverDb.TenantDb);
    const spyEgreso = vi.spyOn(cajaRepo, "registrarEgresoEnTx");

    const res = await registrarPagoProveedorRepo({
      key: `k-exc-${randomUUID()}`,
      facturaId: env.facturaDomainId,
      supplierCuit: CUIT,
      montoCentavos: 50_001n,
      metodo: "Transferencia",
      fechaIso: "2026-10-15",
      creadoPor: "dueno-1",
      ahoraIso: AHORA,
    });

    expect(res.status).toBe(409);
    expect(env.wasForUpdateUsed()).toBe(true);
    expect(env.pagosInsertados).toHaveLength(0);
    expect(spyEgreso).not.toHaveBeenCalled();
  });

  it("ante fallo de DB propaga el error, revierte supplier_payments y deja 0 mutaciones en memoria", async () => {
    const env = crearFakeDbProveedor({ totalCentavos: 100_000n });
    vi.spyOn(serverDb, "dbVivaTenant").mockReturnValue(env.fakeDb as unknown as serverDb.TenantDb);
    vi.spyOn(cajaRepo, "registrarEgresoEnTx").mockRejectedValue(new Error("fallo_simulado_db"));

    await expect(
      registrarPagoProveedorRepo({
        key: `k-rb-${randomUUID()}`,
        facturaId: env.facturaDomainId,
        supplierCuit: CUIT,
        montoCentavos: 40_000n,
        metodo: "Efectivo",
        fechaIso: "2026-10-15",
        creadoPor: "dueno-1",
        ahoraIso: AHORA,
      }),
    ).rejects.toThrow("fallo_simulado_db");

    expect(env.wasRolledBack()).toBe(true);
    expect(env.pagosInsertados).toHaveLength(0);
    expect(store.movements).toHaveLength(0);
    expect(store.pagosProv.size).toBe(0);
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

describe.skipIf(!hayPG)("ADR-0142 T4 PG: concurrencia FOR UPDATE, notas de credito, rollback e idempotencia", () => {
  const invoiceIds: string[] = [];
  const paymentKeys: string[] = [];
  const movementKeys: string[] = [];

  beforeEach(() => {
    modoSingleSinDb();
    resetStore();
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    if (PG_URL) {
      modoSinglePG(PG_URL);
      const db = getTenantDb();
      for (const k of movementKeys.splice(0)) {
        await db.delete(cashMovements).where(eq(cashMovements.idempotencyKey, k));
      }
      for (const k of paymentKeys.splice(0)) {
        await db.delete(supplierPayments).where(eq(supplierPayments.idempotencyKey, k));
      }
      for (const id of invoiceIds.splice(0).reverse()) {
        await db.delete(supplierInvoices).where(eq(supplierInvoices.id, id));
      }
    }
    delete process.env.DEFAULT_TENANT_ID;
    modoSingleSinDb();
    resetStore();
  });

  async function insertarFacturaPg(totalCentavos: bigint, compensatoriaDe: string | null = null) {
    const db = getTenantDb();
    const id = randomUUID();
    const key = `t4-pg-inv-${id}`;
    invoiceIds.push(id);
    await db.insert(supplierInvoices).values(
      filaPg({
        id,
        idempotencyKey: key,
        draftId: null,
        supplierCuit: CUIT,
        nombreProveedor: "Distribuidora PG",
        tipo: compensatoriaDe ? "nota_credito" : "factura",
        fechaIso: "2026-10-10",
        totalCentavos,
        items: [],
        compensatoriaDe,
        creadoPor: "dueno-1",
      }),
    );
    return { id, domainId: `fac-${key}` };
  }

  it("descuenta nota de credito compensatoria_de, rechaza exceso y factura saldada con 409", async () => {
    modoSinglePG(PG_URL);
    const db = getTenantDb();
    const fac = await insertarFacturaPg(100_000n);
    await insertarFacturaPg(35_000n, fac.id);

    const kExc = `t4-pg-exc-${randomUUID()}`;
    paymentKeys.push(kExc);
    movementKeys.push(`prov-pago:${kExc}`);
    const rExc = await registrarPagoProveedorRepo({
      key: kExc,
      facturaId: fac.domainId,
      supplierCuit: CUIT,
      montoCentavos: 65_001n,
      metodo: "Transferencia",
      fechaIso: "2026-10-15",
      creadoPor: "dueno-1",
      ahoraIso: AHORA,
    });
    expect(rExc.status).toBe(409);

    const kOk = `t4-pg-ok-${randomUUID()}`;
    paymentKeys.push(kOk);
    movementKeys.push(`prov-pago:${kOk}`);
    const rOk = await registrarPagoProveedorRepo({
      key: kOk,
      facturaId: fac.domainId,
      supplierCuit: CUIT,
      montoCentavos: 65_000n,
      metodo: "Transferencia",
      fechaIso: "2026-10-15",
      creadoPor: "dueno-1",
      ahoraIso: AHORA,
    });
    expect(rOk.status).toBe(201);

    const movs = await db.select().from(cashMovements).where(eq(cashMovements.idempotencyKey, `prov-pago:${kOk}`));
    expect(movs).toHaveLength(1);
    expect(movs[0]?.categoriaId).toBe("pago_proveedor");
    expect(movs[0]?.montoCentavos).toBe(65_000n);

    const kSal = `t4-pg-sal-${randomUUID()}`;
    paymentKeys.push(kSal);
    movementKeys.push(`prov-pago:${kSal}`);
    const rSal = await registrarPagoProveedorRepo({
      key: kSal,
      facturaId: fac.domainId,
      supplierCuit: CUIT,
      montoCentavos: 100n,
      metodo: "Efectivo",
      fechaIso: "2026-10-15",
      creadoPor: "dueno-1",
      ahoraIso: AHORA,
    });
    expect(rSal.status).toBe(409);
    expect(store.movements).toHaveLength(0);
    expect(store.pagosProv.size).toBe(0);
  });

  it("concurrencia real con FOR UPDATE: dos pagos de 60% en paralelo => 1 gana (201) y 1 pierde (409)", async () => {
    modoSinglePG(PG_URL);
    const db = getTenantDb();
    const fac = await insertarFacturaPg(100_000n);
    const kA = `t4-pg-conc-a-${randomUUID()}`;
    const kB = `t4-pg-conc-b-${randomUUID()}`;
    paymentKeys.push(kA, kB);
    movementKeys.push(`prov-pago:${kA}`, `prov-pago:${kB}`);

    const [rA, rB] = await Promise.all([
      registrarPagoProveedorRepo({
        key: kA,
        facturaId: fac.domainId,
        supplierCuit: CUIT,
        montoCentavos: 60_000n,
        metodo: "Transferencia",
        fechaIso: "2026-10-15",
        creadoPor: "dueno-1",
        ahoraIso: AHORA,
      }),
      registrarPagoProveedorRepo({
        key: kB,
        facturaId: fac.domainId,
        supplierCuit: CUIT,
        montoCentavos: 60_000n,
        metodo: "Transferencia",
        fechaIso: "2026-10-15",
        creadoPor: "dueno-1",
        ahoraIso: AHORA,
      }),
    ]);

    const statuses = [rA.status, rB.status].sort((a, b) => a - b);
    expect(statuses).toEqual([201, 409]);

    const pagos = await db.select().from(supplierPayments).where(eq(supplierPayments.facturaId, fac.id));
    expect(pagos).toHaveLength(1);
    const movsA = await db.select().from(cashMovements).where(eq(cashMovements.idempotencyKey, `prov-pago:${kA}`));
    const movsB = await db.select().from(cashMovements).where(eq(cashMovements.idempotencyKey, `prov-pago:${kB}`));
    expect(movsA.length + movsB.length).toBe(1);
  });

  it("rollback completo ante fallo simulado de DB: 0 filas en supplier_payments y cash_movements", async () => {
    modoSinglePG(PG_URL);
    const db = getTenantDb();
    const fac = await insertarFacturaPg(80_000n);
    const key = `t4-pg-rb-${randomUUID()}`;
    paymentKeys.push(key);
    movementKeys.push(`prov-pago:${key}`);

    await expect(
      db.transaction(async (tx) => {
        const res = await registrarPagoProveedorRepo(
          {
            key,
            facturaId: fac.domainId,
            supplierCuit: CUIT,
            montoCentavos: 30_000n,
            metodo: "Efectivo",
            fechaIso: "2026-10-15",
            creadoPor: "dueno-1",
            ahoraIso: AHORA,
          },
          { tx },
        );
        expect(res.status).toBe(201);
        throw new Error("fallo_simulado_post_pago");
      }),
    ).rejects.toThrow("fallo_simulado_post_pago");

    const pagos = await db.select().from(supplierPayments).where(eq(supplierPayments.idempotencyKey, key));
    expect(pagos).toHaveLength(0);
    const movs = await db.select().from(cashMovements).where(eq(cashMovements.idempotencyKey, `prov-pago:${key}`));
    expect(movs).toHaveLength(0);
    expect(store.movements).toHaveLength(0);
  });

  it("replay idempotente deja exactamente 1 fila en cash_movements sin abortar tx", async () => {
    modoSinglePG(PG_URL);
    const db = getTenantDb();
    const fac = await insertarFacturaPg(90_000n);
    const key = `t4-pg-idem-${randomUUID()}`;
    paymentKeys.push(key);
    movementKeys.push(`prov-pago:${key}`);

    // Pre-siembra el movimiento en caja con la misma clave prov-pago:<key>
    await db.transaction(async (tx) => {
      await cajaRepo.registrarEgresoEnTx(tx, {
        key: `prov-pago:${key}`,
        montoCentavos: 45_000n,
        metodo: "Transferencia",
        origen: "retiro",
        categoriaId: "pago_proveedor",
      });
    });

    const r1 = await registrarPagoProveedorRepo({
      key,
      facturaId: fac.domainId,
      supplierCuit: CUIT,
      montoCentavos: 45_000n,
      metodo: "Transferencia",
      fechaIso: "2026-10-15",
      creadoPor: "dueno-1",
      ahoraIso: AHORA,
    });
    expect(r1.status).toBe(201);

    const r2 = await registrarPagoProveedorRepo({
      key,
      facturaId: fac.domainId,
      supplierCuit: CUIT,
      montoCentavos: 45_000n,
      metodo: "Transferencia",
      fechaIso: "2026-10-15",
      creadoPor: "dueno-1",
      ahoraIso: AHORA,
    });
    expect(r2.status).toBe(409);

    const movs = await db.select().from(cashMovements).where(eq(cashMovements.idempotencyKey, `prov-pago:${key}`));
    expect(movs).toHaveLength(1);
    const pagos = await db.select().from(supplierPayments).where(eq(supplierPayments.idempotencyKey, key));
    expect(pagos).toHaveLength(1);
  });
});
