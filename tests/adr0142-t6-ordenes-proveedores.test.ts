import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cashMovements } from "../src/db/schema.js";
import { paymentOrderEvents, paymentOrders } from "../src/db/schema-pagos.js";
import { supplierInvoices, supplierPayments } from "../src/db/schema-proveedores.js";
import { getTenantDb } from "../src/lib/db.js";
import * as cajaRepo from "../src/lib/repos/caja.js";
import { clavePagoOrden, confirmarPagoOrdenRepo } from "../src/lib/repos/ordenes-pago.js";
import * as serverDb from "../src/lib/server-db.js";
import { control, resetStore, store } from "../src/lib/store.js";
import { tenantPorDefecto } from "../src/lib/tenant-mode.js";
import { crearSesion } from "../src/modules/auth/sesiones.js";
import type { PaymentOrder } from "../src/modules/payments/ordenes.js";
import type { Factura } from "../src/modules/purchases/facturas.js";
import { POST as postConfirmPaid } from "../src/pages/api/payment-orders/confirm-paid.js";
import { POST as postProvPay } from "../src/pages/api/supplier-invoices/payments.js";
import { ctx } from "./helpers/ctx.js";
import { activarTenantPgEnSingle, filaPg } from "./helpers/pg-tenant-fixture.js";


const TENANT_DEF = tenantPorDefecto();
const DUENO_SUB = "dueno-1";

function cookieDueno(): string {
  control.tenants.set(TENANT_DEF, {
    id: TENANT_DEF,
    nombreComercio: "Kiosco Test",
    slug: "kiosco-test",
    estado: "activo",
    plan: "base",
    moneda: "ARS",
    ownerGoogleSub: DUENO_SUB,
    esDemo: false,
  });
  control.memberships.set(`m-${TENANT_DEF}-${DUENO_SUB}`, {
    id: `m-${TENANT_DEF}-${DUENO_SUB}`,
    tenantId: TENANT_DEF,
    googleSub: DUENO_SUB,
    rol: "dueno",
    permisos: [],
    estado: "activo",
  });
  const ahora = new Date();
  const c = crearSesion({ googleSub: DUENO_SUB, tenantId: TENANT_DEF, ahora });
  control.sessions.set(c.registro.idHash, {
    idHash: c.registro.idHash,
    googleSub: DUENO_SUB,
    tenantId: TENANT_DEF,
    expiraAt: c.registro.expiraAt,
    expiraAbsoluta: c.registro.expiraAbsoluta,
    lastSeenAt: ahora.toISOString(),
    reauthAt: ahora.toISOString(),
  });
  return `__Host-sesion=${c.idPlano}`;
}

function modoSingleSinDb() {
  delete process.env.TENANT_MODE;
  delete process.env.TENANT_DATABASE_URL;
  delete process.env["TENANT_DATABASE_URL_tenant-a"];
  delete process.env["TENANT_DATABASE_URL_tenant-b"];
}

const CUIT = "20933331726";
const AHORA = "2026-10-15T12:00:00.000Z";

function sembrarFacturaMemoria(totalCentavos: bigint, id = randomUUID()): Factura {
  const f: Factura = {
    id,
    idempotencyKey: `fac-${id}`,
    draftId: `borr-${id}`,
    supplierCuit: CUIT,
    nombreProveedor: "Distribuidora Sur",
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

function sembrarNotaCreditoMemoria(factura: Factura, totalCentavos: bigint): Factura {
  const id = randomUUID();
  const nc: Factura = {
    id,
    idempotencyKey: `nc-${id}`,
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

function sembrarOrdenProvMemoria(facturaId: string, montoCentavos: bigint): PaymentOrder {
  const id = randomUUID();
  const orden: PaymentOrder = {
    id,
    numero: `OP-${id.slice(0, 6)}`,
    payeeId: randomUUID(),
    tipo: "proveedor",
    concepto: "Pago Distribuidora Sur",
    montoCentavos,
    venceElMs: Date.parse("2026-10-20T00:00:00.000Z"),
    medioSugerido: "Transferencia",
    instruccion: "transferencia",
    categoria: "pago_proveedores",
    estado: "preparada",
    version: 1,
    idempotencyKey: `prep-${id}`,
    supplierInvoiceId: facturaId,
    eventos: [],
  };
  store.paymentOrders.set(orden.id, orden);
  return orden;
}

describe("ADR-0142 T6 memoria: orden ligada a supplier_invoice_id, pago parcial, NC y 409", () => {
  beforeEach(() => {
    modoSingleSinDb();
    resetStore();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    modoSingleSinDb();
    resetStore();
  });

  it("pago parcial descuenta NC, crea 1 egreso y 1 supplier_payment, y deja saldo pendiente pagable despues", async () => {
    const factura = sembrarFacturaMemoria(100_000n);
    sembrarNotaCreditoMemoria(factura, 20_000n);
    const orden1 = sembrarOrdenProvMemoria(factura.id, 50_000n);
    const spyEgreso = vi.spyOn(cajaRepo, "registrarEgresoEnTx");

    const r1 = (await postConfirmPaid(
      ctx("http://x/api/payment-orders/confirm-paid", {
        body: {
          order_id: orden1.id,
          version_esperada: 1,
          medio: "Transferencia",
          actor: "dueno-1",
        },
        headers: { "Idempotency-Key": `k1-${randomUUID()}`, cookie: cookieDueno() },
      }),
    )) as Response;
    expect(r1.status).toBe(200);
    const j1 = (await r1.json()) as { cash_movement_id: string };
    expect(j1.cash_movement_id).toBeTruthy();

    expect(spyEgreso).toHaveBeenCalledWith(
      null,
      expect.objectContaining({
        key: clavePagoOrden(orden1.id),
        categoriaId: "pago_proveedor",
        montoCentavos: 50_000n,
      }),
    );
    expect(store.movements).toHaveLength(1);
    expect(store.movements[0]?.idempotency_key).toBe(clavePagoOrden(orden1.id));
    expect(store.movements[0]?.monto_centavos).toBe("50000");
    expect(store.pagosProv.size).toBe(1);

    const ordenExceso = sembrarOrdenProvMemoria(factura.id, 35_000n);
    const rExceso = (await postConfirmPaid(
      ctx("http://x/api/payment-orders/confirm-paid", {
        body: {
          order_id: ordenExceso.id,
          version_esperada: 1,
          medio: "Transferencia",
          actor: "dueno-1",
        },
        headers: { "Idempotency-Key": `k-exc-${randomUUID()}`, cookie: cookieDueno() },
      }),
    )) as Response;
    expect(rExceso.status).toBe(409);
    expect(store.movements).toHaveLength(1);
    expect(store.pagosProv.size).toBe(1);

    const rSaldo = (await postProvPay(
      ctx("http://x/api/supplier-invoices/payments", {
        body: {
          factura_id: factura.id,
          supplier_cuit: CUIT,
          monto_centavos: 30_000,
          metodo: "Efectivo",
          fecha_iso: "2026-10-16",
          creado_por: "dueno-1",
        },
        headers: { "Idempotency-Key": `k-saldo-${randomUUID()}`, cookie: cookieDueno() },
      }),
    )) as Response;
    expect(rSaldo.status).toBe(201);
    expect(store.movements).toHaveLength(2);
    expect(store.pagosProv.size).toBe(2);

    const ordenSaldada = sembrarOrdenProvMemoria(factura.id, 1_000n);
    const rSaldada = await confirmarPagoOrdenRepo({
      key: `k-sald-${randomUUID()}`,
      orderId: ordenSaldada.id,
      versionEsperada: 1,
      medio: "Transferencia",
      actor: "dueno-1",
    });
    expect(rSaldada.status).toBe(409);
    expect(store.movements).toHaveLength(2);
    expect(store.pagosProv.size).toBe(2);
  });

  it("rechaza con 422 si supplier_invoice_id no es UUID valido y con 409 si la orden ya fue pagada", async () => {
    const ordenMala = sembrarOrdenProvMemoria("no-es-uuid", 10_000n);
    const rBad = await confirmarPagoOrdenRepo({
      key: `k-bad-${randomUUID()}`,
      orderId: ordenMala.id,
      versionEsperada: 1,
      medio: "Transferencia",
      actor: "dueno-1",
    });
    expect(rBad.status).toBe(422);
    expect(store.movements).toHaveLength(0);

    const factura = sembrarFacturaMemoria(40_000n);
    const ordenOk = sembrarOrdenProvMemoria(factura.id, 40_000n);
    const r1 = await confirmarPagoOrdenRepo({
      key: `k-ok1-${randomUUID()}`,
      orderId: ordenOk.id,
      versionEsperada: 1,
      medio: "Transferencia",
      actor: "dueno-1",
    });
    expect(r1.status).toBe(200);

    const r2 = await confirmarPagoOrdenRepo({
      key: `k-ok2-${randomUUID()}`,
      orderId: ordenOk.id,
      versionEsperada: 1,
      medio: "Transferencia",
      actor: "dueno-1",
    });
    expect(r2.status).toBe(409);
    expect(store.movements).toHaveLength(1);
    expect(store.pagosProv.size).toBe(1);
  });
});

describe("ADR-0142 T6 DB tx: validacion uuid antes de consultar, FOR UPDATE en supplier_invoices y 1 solo egreso", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    delete process.env.DEFAULT_TENANT_ID;
    modoSingleSinDb();
    resetStore();
  });

  it("si supplier_invoice_id no es UUID valido devuelve 422 sin tocar supplier_invoices", async () => {
    const orderId = randomUUID();
    const tablasConsultadas: unknown[] = [];
    const filaOrden = {
      id: orderId,
      numero: "OP-0020",
      idempotencyKey: `prep-${orderId}`,
      payeeId: randomUUID(),
      tipo: "proveedor",
      categoria: "pago_proveedores",
      concepto: "Pago prov",
      montoCentavos: 20_000n,
      moneda: "ARS",
      venceEl: new Date("2026-10-20T00:00:00.000Z"),
      metodoSugerido: "Transferencia",
      instruccionTipo: "transferencia",
      instruccionSnapshot: { medioSugerido: "Transferencia" },
      linkDominio: null,
      referencia: null,
      estado: "preparada",
      version: 1,
      cashMovementId: null,
      servicioId: null,
      supplierInvoiceId: "texto-no-uuid",
      nota: null,
      comprobanteRef: null,
      paidAmountCentavos: null,
      paidMethod: null,
      cancelMotivo: null,
      creadoPor: "dueno-1",
      confirmadoPor: null,
    };

    const tx = {
      select: () => ({
        from: (tabla: unknown) => {
          tablasConsultadas.push(tabla);
          return {
            where: () => ({
              for: () => ({ limit: async () => [filaOrden] }),
              limit: async () => [filaOrden],
            }),
          };
        },
      }),
    };
    const fakeDb = {
      transaction: async <T>(fn: (t: unknown) => Promise<T>): Promise<T> => fn(tx),
    };
    vi.spyOn(serverDb, "dbVivaTenant").mockReturnValue(fakeDb as unknown as serverDb.TenantDb);
    const spyEgreso = vi.spyOn(cajaRepo, "registrarEgresoEnTx");

    const r = await confirmarPagoOrdenRepo({
      key: `k-${randomUUID()}`,
      orderId,
      versionEsperada: 1,
      medio: "Transferencia",
      actor: "dueno-1",
    });

    expect(r.status).toBe(422);
    expect(tablasConsultadas).toEqual([paymentOrders]);
    expect(spyEgreso).not.toHaveBeenCalled();
  });

  it("lockea supplier_invoices con FOR UPDATE, inserta 1 supplier_payment y emite exactamente 1 egreso", async () => {
    activarTenantPgEnSingle();
    const orderId = randomUUID();
    const facId = randomUUID();
    const movId = randomUUID();
    const locks: unknown[] = [];
    const inserts: unknown[] = [];

    const filaOrden = {
      id: orderId,
      numero: "OP-0021",
      idempotencyKey: `prep-${orderId}`,
      payeeId: randomUUID(),
      tipo: "proveedor",
      categoria: "pago_proveedores",
      concepto: "Pago prov",
      montoCentavos: 40_000n,
      moneda: "ARS",
      venceEl: new Date("2026-10-20T00:00:00.000Z"),
      metodoSugerido: "Transferencia",
      instruccionTipo: "transferencia",
      instruccionSnapshot: { medioSugerido: "Transferencia" },
      linkDominio: null,
      referencia: null,
      estado: "preparada",
      version: 1,
      cashMovementId: null,
      servicioId: null,
      supplierInvoiceId: facId,
      nota: null,
      comprobanteRef: null,
      paidAmountCentavos: null,
      paidMethod: null,
      cancelMotivo: null,
      creadoPor: "dueno-1",
      confirmadoPor: null,
    };

    const filaFactura = {
      id: facId,
      supplierCuit: CUIT,
      tipo: "factura",
      totalCentavos: 100_000n,
    };

    const tx = {
      select: () => ({
        from: (tabla: unknown) => ({
          where: () => {
            if (tabla === paymentOrders) {
              return {
                for: () => {
                  locks.push(tabla);
                  return { limit: async () => [filaOrden] };
                },
              };
            }
            if (tabla === supplierInvoices) {
              const res = Promise.resolve([{ totalCentavos: 15_000n }]) as Promise<unknown> & {
                for: () => { limit: () => Promise<unknown[]> };
              };
              res.for = () => {
                locks.push(tabla);
                return { limit: async () => [filaFactura] };
              };
              return res;
            }
            if (tabla === supplierPayments) {
              return Promise.resolve([{ montoCentavos: 10_000n }]);
            }
            return Promise.resolve([]);
          },
        }),
      }),
      insert: (tabla: unknown) => ({
        values: () => {
          inserts.push(tabla);
          if (tabla === supplierPayments) {
            return {
              onConflictDoNothing: () => ({
                returning: async () => [{ id: randomUUID() }],
              }),
            };
          }
          return Promise.resolve();
        },
      }),
      update: () => ({
        set: () => ({
          where: () => ({
            returning: async () => [{ id: orderId }],
          }),
        }),
      }),
    };

    const fakeDb = {
      transaction: async <T>(fn: (t: unknown) => Promise<T>): Promise<T> => fn(tx),
    };
    vi.spyOn(serverDb, "dbVivaTenant").mockReturnValue(fakeDb as unknown as serverDb.TenantDb);
    const spyEgreso = vi.spyOn(cajaRepo, "registrarEgresoEnTx").mockResolvedValue({
      estado: "aplicado",
      movimiento: {
        id: movId,
        idempotency_key: clavePagoOrden(orderId),
        tipo: "egreso",
        metodo: "Transferencia",
        origen: "retiro",
        monto_centavos: "40000",
      },
    });

    const r = await confirmarPagoOrdenRepo({
      key: `k-${randomUUID()}`,
      orderId,
      versionEsperada: 1,
      medio: "Transferencia",
      actor: "dueno-1",
    });

    expect(r.status).toBe(200);
    expect(locks).toEqual([paymentOrders, supplierInvoices]);
    expect(inserts).toEqual([supplierPayments, paymentOrderEvents]);
    expect(spyEgreso).toHaveBeenCalledTimes(1);
    expect(spyEgreso).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({
        key: clavePagoOrden(orderId),
        categoriaId: "pago_proveedor",
        montoCentavos: 40_000n,
      }),
    );
  });
});

const PG_URL = process.env.PG_TEST_URL ?? process.env.PG_TEST_URL_A ?? "";
const hayPG = Boolean(PG_URL);

function modoSinglePG(url: string) {
  modoSingleSinDb();
  process.env.TENANT_MODE = "single";
  process.env.TENANT_DATABASE_URL = url;
  activarTenantPgEnSingle();
}

describe.skipIf(!hayPG)("ADR-0142 T6 PostgreSQL real: orden + supplier_invoices + NC + parcial", () => {
  const ordenesCreadas: string[] = [];
  const facturasCreadas: string[] = [];
  const clavesCaja: string[] = [];

  beforeEach(() => {
    modoSingleSinDb();
    resetStore();
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    if (PG_URL && (ordenesCreadas.length > 0 || facturasCreadas.length > 0 || clavesCaja.length > 0)) {
      modoSinglePG(PG_URL);
      const db = getTenantDb();
      for (const id of ordenesCreadas.splice(0)) {
        await db.delete(paymentOrderEvents).where(eq(paymentOrderEvents.paymentOrderId, id));
        await db.delete(paymentOrders).where(eq(paymentOrders.id, id));
      }
      for (const id of facturasCreadas.splice(0)) {
        await db.delete(supplierPayments).where(eq(supplierPayments.facturaId, id));
        await db.delete(supplierInvoices).where(eq(supplierInvoices.id, id));
      }
      for (const key of clavesCaja.splice(0)) {
        await db.delete(cashMovements).where(eq(cashMovements.idempotencyKey, key));
      }
    }
    delete process.env.DEFAULT_TENANT_ID;
    modoSingleSinDb();
    resetStore();
  });

  it("pago parcial por orden descuenta NC, crea 1 egreso y 1 supplier_payment, y rechaza exceso y repeticion con 409", async () => {
    modoSinglePG(PG_URL);
    const db = getTenantDb();
    const facId = randomUUID();
    const ncId = randomUUID();
    const ord1Id = randomUUID();
    const ord2Id = randomUUID();
    const ord3Id = randomUUID();
    facturasCreadas.push(ncId, facId);
    ordenesCreadas.push(ord1Id, ord2Id, ord3Id);
    clavesCaja.push(clavePagoOrden(ord1Id), clavePagoOrden(ord2Id), clavePagoOrden(ord3Id));

    await db.insert(supplierInvoices).values(
      filaPg({
        id: facId,
        idempotencyKey: `fac-t6-${facId}`,
        supplierCuit: CUIT,
        nombreProveedor: "Distribuidora Sur",
        tipo: "factura",
        fechaIso: "2026-10-10",
        totalCentavos: 100_000n,
        itemsJson: [],
        creadoPor: "dueno-pg",
      }),
    );

    await db.insert(supplierInvoices).values(
      filaPg({
        id: ncId,
        idempotencyKey: `nc-t6-${ncId}`,
        supplierCuit: CUIT,
        nombreProveedor: "Distribuidora Sur",
        tipo: "nota_credito",
        fechaIso: "2026-10-11",
        totalCentavos: 25_000n,
        itemsJson: [],
        compensatoriaDe: facId,
        creadoPor: "dueno-pg",
      }),
    );

    for (const [id, monto] of [
      [ord1Id, 45_000n],
      [ord2Id, 35_000n],
      [ord3Id, 30_000n],
    ] as const) {
      await db.insert(paymentOrders).values(
        filaPg({
          id,
          numero: `OP-T6-${id.slice(0, 6)}`,
          idempotencyKey: `prep-t6-${id}`,
          payeeId: randomUUID(),
          tipo: "proveedor",
          categoria: "pago_proveedores",
          concepto: "Pago factura",
          montoCentavos: monto,
          moneda: "ARS",
          venceEl: new Date("2026-10-20T00:00:00.000Z"),
          metodoSugerido: "Transferencia",
          instruccionTipo: "transferencia",
          instruccionSnapshot: { medioSugerido: "Transferencia" },
          estado: "preparada",
          version: 1,
          supplierInvoiceId: facId,
          creadoPor: "dueno-pg",
        }),
      );
    }

    const r1 = await confirmarPagoOrdenRepo({
      key: `k1-${randomUUID()}`,
      orderId: ord1Id,
      versionEsperada: 1,
      medio: "Transferencia",
      actor: "dueno-pg",
    });
    expect(r1.status).toBe(200);
    const mov1Id = (r1.body as { cash_movement_id: string }).cash_movement_id;

    const [ord1Db] = await db.select().from(paymentOrders).where(eq(paymentOrders.id, ord1Id));
    expect(ord1Db?.cashMovementId).toBe(mov1Id);

    const movs1 = await db.select().from(cashMovements).where(eq(cashMovements.idempotencyKey, clavePagoOrden(ord1Id)));
    expect(movs1).toHaveLength(1);
    expect(movs1[0]?.categoriaId).toBe("pago_proveedor");

    const pagos1 = await db.select().from(supplierPayments).where(eq(supplierPayments.facturaId, facId));
    expect(pagos1).toHaveLength(1);
    expect(pagos1[0]?.montoCentavos).toBe(45_000n);

    const rExceso = await confirmarPagoOrdenRepo({
      key: `k2-${randomUUID()}`,
      orderId: ord2Id,
      versionEsperada: 1,
      medio: "Transferencia",
      actor: "dueno-pg",
    });
    expect(rExceso.status).toBe(409);

    const rSaldo = await confirmarPagoOrdenRepo({
      key: `k3-${randomUUID()}`,
      orderId: ord3Id,
      versionEsperada: 1,
      medio: "Transferencia",
      actor: "dueno-pg",
    });
    expect(rSaldo.status).toBe(200);

    const pagos2 = await db.select().from(supplierPayments).where(eq(supplierPayments.facturaId, facId));
    expect(pagos2).toHaveLength(2);

    const rRep = await confirmarPagoOrdenRepo({
      key: `k3-rep-${randomUUID()}`,
      orderId: ord3Id,
      versionEsperada: 1,
      medio: "Transferencia",
      actor: "dueno-pg",
    });
    expect(rRep.status).toBe(409);
  });
});
