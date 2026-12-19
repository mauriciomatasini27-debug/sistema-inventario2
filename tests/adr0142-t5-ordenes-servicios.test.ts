import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cashMovements } from "../src/db/schema.js";
import { paymentOrderEvents, paymentOrders } from "../src/db/schema-pagos.js";
import { utilityBills } from "../src/db/schema-servicios.js";
import { getTenantDb } from "../src/lib/db.js";
import * as cajaRepo from "../src/lib/repos/caja.js";
import { clavePagoOrden, confirmarPagoOrdenRepo } from "../src/lib/repos/ordenes-pago.js";
import { registrarFactura } from "../src/lib/repos/servicios.js";
import * as serverDb from "../src/lib/server-db.js";
import { control, resetStore, store } from "../src/lib/store.js";
import { tenantPorDefecto } from "../src/lib/tenant-mode.js";
import { crearSesion } from "../src/modules/auth/sesiones.js";
import type { PaymentOrder } from "../src/modules/payments/ordenes.js";
import { POST as postConfirmPaid } from "../src/pages/api/payment-orders/confirm-paid.js";
import { POST as postUtilityPay } from "../src/pages/api/utility-bills/pay.js";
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

const CUENTA_UUID = "0b0b0b0b-0b0b-4b0b-8b0b-0b0b0b0b0b0b";

function sembrarOrdenMemoria(over: Partial<PaymentOrder> = {}): PaymentOrder {
  const id = over.id ?? randomUUID();
  const orden: PaymentOrder = {
    id,
    numero: `OP-${id.slice(0, 6)}`,
    payeeId: randomUUID(),
    tipo: "servicio",
    concepto: "ARCA mensual",
    montoCentavos: 25_000n,
    venceElMs: Date.parse("2026-10-20T00:00:00.000Z"),
    medioSugerido: "Transferencia",
    instruccion: "transferencia",
    categoria: "arca",
    estado: "preparada",
    version: 1,
    idempotencyKey: `prep-${id}`,
    eventos: [],
    ...over,
  };
  store.paymentOrders.set(orden.id, orden);
  return orden;
}

async function sembrarServicioMemoria(montoCentavos = 18_000n, estado: "pendiente" | "pagada" = "pendiente") {
  const res = await registrarFactura({
    accountId: CUENTA_UUID,
    messageId: `t5-msg-${randomUUID()}`,
    periodo: "2026-10",
    vencimiento: "2026-10-25",
    montoCentavos,
    necesitaRevision: false,
    origen: "pdf_digital",
    confianzaMonto: "alta",
    confianzaVencimiento: "alta",
  });
  if (!res.ok) throw new Error(`alta inesperada: ${res.codigo}`);
  if (estado === "pagada") {
    store.utilityBills.set(res.factura.id, { ...res.factura, estado: "pagada" });
  }
  return store.utilityBills.get(res.factura.id)!;
}

describe("ADR-0142 T5 memoria: confirmacion de orden, categoria real, servicio_id e idempotencia", () => {
  beforeEach(() => {
    modoSingleSinDb();
    resetStore();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    modoSingleSinDb();
    resetStore();
  });

  it("confirma orden con clave op-pago:<id>, categoria mapeada real y replay devuelve 409 sin duplicar", async () => {
    const orden = sembrarOrdenMemoria({ categoria: "arca", montoCentavos: 25_000n });
    const spyEgreso = vi.spyOn(cajaRepo, "registrarEgresoEnTx");

    const r1 = (await postConfirmPaid(
      ctx("http://x/api/payment-orders/confirm-paid", {
        body: {
          order_id: orden.id,
          version_esperada: 1,
          medio: "Transferencia",
          actor: "dueno-1",
        },
        headers: { "Idempotency-Key": `k-${randomUUID()}`, cookie: cookieDueno() },
      }),
    )) as Response;
    expect(r1.status).toBe(200);
    const j1 = (await r1.json()) as { estado: string; cash_movement_id: string };
    expect(j1.estado).toBe("pagada");
    expect(j1.cash_movement_id).toBeTruthy();

    expect(spyEgreso).toHaveBeenCalledWith(
      null,
      expect.objectContaining({
        key: clavePagoOrden(orden.id),
        categoriaId: "arca",
        montoCentavos: 25_000n,
      }),
    );
    expect(store.movements).toHaveLength(1);
    expect(store.movements[0]?.idempotency_key).toBe(clavePagoOrden(orden.id));
    expect(store.movements[0]?.monto_centavos).toBe("25000");

    const r2 = (await postConfirmPaid(
      ctx("http://x/api/payment-orders/confirm-paid", {
        body: {
          order_id: orden.id,
          version_esperada: 1,
          medio: "Transferencia",
          actor: "dueno-1",
        },
        headers: { "Idempotency-Key": `k-${randomUUID()}`, cookie: cookieDueno() },
      }),
    )) as Response;
    expect(r2.status).toBe(409);
    expect(store.movements).toHaveLength(1);
  });

  it("con servicio_id exige pago total, marca utility_bills pagada y bloquea pago directo posterior con 409", async () => {
    const bill = await sembrarServicioMemoria(18_000n);
    const orden = sembrarOrdenMemoria({
      categoria: "servicios",
      concepto: "Boleta EPEC",
      montoCentavos: 18_000n,
      servicioId: bill.id,
    });

    const parcial = (await postConfirmPaid(
      ctx("http://x/api/payment-orders/confirm-paid", {
        body: {
          order_id: orden.id,
          version_esperada: 1,
          monto_pagado_centavos: 10_000,
          medio: "Transferencia",
          actor: "dueno-1",
        },
        headers: { "Idempotency-Key": `k-parcial-${randomUUID()}`, cookie: cookieDueno() },
      }),
    )) as Response;
    expect(parcial.status).toBe(422);
    expect(store.utilityBills.get(bill.id)?.estado).toBe("pendiente");
    expect(store.movements).toHaveLength(0);

    const ok = (await postConfirmPaid(
      ctx("http://x/api/payment-orders/confirm-paid", {
        body: {
          order_id: orden.id,
          version_esperada: 1,
          medio: "Transferencia",
          actor: "dueno-1",
        },
        headers: { "Idempotency-Key": `k-ok-${randomUUID()}`, cookie: cookieDueno() },
      }),
    )) as Response;
    expect(ok.status).toBe(200);
    expect(store.utilityBills.get(bill.id)?.estado).toBe("pagada");
    expect(store.movements).toHaveLength(1);

    const directo = (await postUtilityPay(
      ctx("http://x/api/utility-bills/pay", {
        body: {
          bill_id: bill.id,
          servicio: "luz",
          proveedor: "EPEC",
          numero_cuenta: "1001",
          medio: "Transferencia",
        },
      }),
    )) as Response;
    expect(directo.status).toBe(409);
    expect(store.movements).toHaveLength(1);
  });

  it("con servicio_id ya pagado rechaza con 409 sin emitir egreso", async () => {
    const bill = await sembrarServicioMemoria(12_000n, "pagada");
    const orden = sembrarOrdenMemoria({
      categoria: "servicios",
      montoCentavos: 12_000n,
      servicioId: bill.id,
    });

    const r = await confirmarPagoOrdenRepo({
      key: `k-${randomUUID()}`,
      orderId: orden.id,
      versionEsperada: 1,
      medio: "Efectivo",
      actor: "dueno-1",
    });
    expect(r.status).toBe(409);
    expect(store.movements).toHaveLength(0);
    expect(store.paymentOrders.get(orden.id)?.estado).toBe("preparada");
  });
});

describe("ADR-0142 T5 DB tx: atomicidad, cash_movement_id, 409 rollback y sin espejo", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    modoSingleSinDb();
    resetStore();
  });

  function crearFakeDbOrden(opts: {
    orderId: string;
    categoria?: string;
    montoCentavos?: bigint;
    updateReturning?: Array<{ id: string }>;
    fallarEnEvento?: boolean;
  }) {
    const llamadas: string[] = [];
    let cashMovementIdSet: unknown = undefined;
    let rolledBack = false;
    const filaOrden = {
      id: opts.orderId,
      numero: "OP-0010",
      idempotencyKey: `prep-${opts.orderId}`,
      payeeId: randomUUID(),
      tipo: "servicio",
      categoria: opts.categoria ?? "impuestos",
      concepto: "ARCA",
      montoCentavos: opts.montoCentavos ?? 30_000n,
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
      supplierInvoiceId: null,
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
        from: () => ({
          where: () => ({
            for: (modo: string) => {
              llamadas.push(`select.for:${modo}`);
              return { limit: async () => [filaOrden] };
            },
            limit: async () => [filaOrden],
          }),
        }),
      }),
      update: () => ({
        set: (vals: Record<string, unknown>) => {
          cashMovementIdSet = vals.cashMovementId;
          llamadas.push("update:payment_orders");
          return {
            where: () => ({
              returning: async () => opts.updateReturning ?? [{ id: opts.orderId }],
            }),
          };
        },
      }),
      insert: () => ({
        values: async () => {
          llamadas.push("insert:payment_order_events");
          if (opts.fallarEnEvento) throw new Error("boom_event");
        },
      }),
    };

    const fakeDb = {
      transaction: async <T>(fn: (t: unknown) => Promise<T>): Promise<T> => {
        try {
          return await fn(tx);
        } catch (e) {
          rolledBack = true;
          throw e;
        }
      },
    };

    return { fakeDb, llamadas, getCashMovementIdSet: () => cashMovementIdSet, isRolledBack: () => rolledBack };
  }

  it("ejecuta todo en una tx, puebla cash_movement_id y no escribe espejo en memoria", async () => {
    const orderId = randomUUID();
    const movId = randomUUID();
    const { fakeDb, llamadas, getCashMovementIdSet } = crearFakeDbOrden({ orderId, categoria: "impuestos" });
    vi.spyOn(serverDb, "dbVivaTenant").mockReturnValue(fakeDb as unknown as serverDb.TenantDb);
    const spyEgreso = vi.spyOn(cajaRepo, "registrarEgresoEnTx").mockResolvedValue({
      estado: "aplicado",
      movimiento: {
        id: movId,
        idempotency_key: clavePagoOrden(orderId),
        tipo: "egreso",
        metodo: "Transferencia",
        origen: "retiro",
        monto_centavos: "30000",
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
    expect((r.body as { cash_movement_id: string }).cash_movement_id).toBe(movId);
    expect(getCashMovementIdSet()).toBe(movId);
    expect(llamadas).toEqual(["select.for:update", "update:payment_orders", "insert:payment_order_events"]);
    expect(spyEgreso).toHaveBeenCalledTimes(1);
    expect(spyEgreso).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        key: clavePagoOrden(orderId),
        categoriaId: "arca",
        montoCentavos: 30_000n,
      }),
    );
    expect(store.movements).toHaveLength(0);
    expect(store.paymentOrders.size).toBe(0);
  });

  it("conflicto de version (0 filas actualizadas) fuerza rollback de la tx y devuelve 409", async () => {
    const orderId = randomUUID();
    const { fakeDb, isRolledBack } = crearFakeDbOrden({ orderId, updateReturning: [] });
    vi.spyOn(serverDb, "dbVivaTenant").mockReturnValue(fakeDb as unknown as serverDb.TenantDb);
    vi.spyOn(cajaRepo, "registrarEgresoEnTx").mockResolvedValue({
      estado: "aplicado",
      movimiento: {
        id: randomUUID(),
        idempotency_key: clavePagoOrden(orderId),
        tipo: "egreso",
        metodo: "Transferencia",
        origen: "retiro",
        monto_centavos: "30000",
      },
    });

    const r = await confirmarPagoOrdenRepo({
      key: `k-${randomUUID()}`,
      orderId,
      versionEsperada: 1,
      medio: "Transferencia",
      actor: "dueno-1",
    });

    expect(r.status).toBe(409);
    expect(isRolledBack()).toBe(true);
    expect(store.movements).toHaveLength(0);
  });

  it("error de DB al insertar evento hace rollback y propaga sin tocar memoria", async () => {
    const orderId = randomUUID();
    const { fakeDb, isRolledBack } = crearFakeDbOrden({ orderId, fallarEnEvento: true });
    vi.spyOn(serverDb, "dbVivaTenant").mockReturnValue(fakeDb as unknown as serverDb.TenantDb);
    vi.spyOn(cajaRepo, "registrarEgresoEnTx").mockResolvedValue({
      estado: "aplicado",
      movimiento: {
        id: randomUUID(),
        idempotency_key: clavePagoOrden(orderId),
        tipo: "egreso",
        metodo: "Transferencia",
        origen: "retiro",
        monto_centavos: "30000",
      },
    });

    await expect(
      confirmarPagoOrdenRepo({
        key: `k-${randomUUID()}`,
        orderId,
        versionEsperada: 1,
        medio: "Transferencia",
        actor: "dueno-1",
      }),
    ).rejects.toThrow("boom_event");
    expect(isRolledBack()).toBe(true);
    expect(store.movements).toHaveLength(0);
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

describe.skipIf(!hayPG)("ADR-0142 T5 PostgreSQL real: orden + servicio_id atomicos", () => {
  const ordenesCreadas: string[] = [];
  const billsCreados: string[] = [];
  const clavesCaja: string[] = [];

  beforeEach(() => {
    modoSingleSinDb();
    resetStore();
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    if (PG_URL && (ordenesCreadas.length > 0 || billsCreados.length > 0 || clavesCaja.length > 0)) {
      modoSinglePG(PG_URL);
      const db = getTenantDb();
      for (const id of ordenesCreadas.splice(0)) {
        await db.delete(paymentOrderEvents).where(eq(paymentOrderEvents.paymentOrderId, id));
        await db.delete(paymentOrders).where(eq(paymentOrders.id, id));
      }
      for (const id of billsCreados.splice(0)) {
        await db.delete(utilityBills).where(eq(utilityBills.id, id));
      }
      for (const key of clavesCaja.splice(0)) {
        await db.delete(cashMovements).where(eq(cashMovements.idempotencyKey, key));
      }
    }
    delete process.env.DEFAULT_TENANT_ID;
    modoSingleSinDb();
    resetStore();
  });

  it("confirma orden ligada a utility_bills en una tx, puebla cash_movement_id y bloquea replay y pago directo", async () => {
    modoSinglePG(PG_URL);
    const db = getTenantDb();
    const billId = randomUUID();
    const orderId = randomUUID();
    const clave = clavePagoOrden(orderId);
    billsCreados.push(billId);
    ordenesCreadas.push(orderId);
    clavesCaja.push(clave);

    await db.insert(utilityBills).values(
      filaPg({
        id: billId,
        accountId: CUENTA_UUID,
        messageId: `msg-t5-${billId}`,
        periodo: "2026-10",
        vencimiento: "2026-10-28",
        montoCentavos: 22_000n,
        estado: "pendiente",
        necesitaRevision: false,
        origen: "pdf_digital",
        confianza: { monto: "alta", vencimiento: "alta" },
        canal: "manual",
      }),
    );

    await db.insert(paymentOrders).values(
      filaPg({
        id: orderId,
        numero: `OP-T5-${orderId.slice(0, 6)}`,
        idempotencyKey: `prep-t5-${orderId}`,
        payeeId: randomUUID(),
        tipo: "servicio",
        categoria: "servicios",
        concepto: "Boleta EPEC",
        montoCentavos: 22_000n,
        moneda: "ARS",
        venceEl: new Date("2026-10-28T00:00:00.000Z"),
        metodoSugerido: "Transferencia",
        instruccionTipo: "transferencia",
        instruccionSnapshot: { medioSugerido: "Transferencia" },
        estado: "preparada",
        version: 1,
        servicioId: billId,
        creadoPor: "dueno-pg",
      }),
    );

    const r1 = await confirmarPagoOrdenRepo({
      key: `k-pg-${randomUUID()}`,
      orderId,
      versionEsperada: 1,
      medio: "Transferencia",
      actor: "dueno-pg",
    });
    expect(r1.status).toBe(200);
    const movId = (r1.body as { cash_movement_id: string }).cash_movement_id;
    expect(movId).toBeTruthy();

    const [ordenDb] = await db.select().from(paymentOrders).where(eq(paymentOrders.id, orderId));
    expect(ordenDb?.estado).toBe("pagada");
    expect(ordenDb?.cashMovementId).toBe(movId);

    const [billDb] = await db.select().from(utilityBills).where(eq(utilityBills.id, billId));
    expect(billDb?.estado).toBe("pagada");

    const movs = await db.select().from(cashMovements).where(eq(cashMovements.idempotencyKey, clave));
    expect(movs).toHaveLength(1);
    expect(movs[0]?.categoriaId).toBe("servicios");

    const eventos = await db.select().from(paymentOrderEvents).where(eq(paymentOrderEvents.paymentOrderId, orderId));
    expect(eventos).toHaveLength(1);

    const replay = await confirmarPagoOrdenRepo({
      key: `k-pg-rep-${randomUUID()}`,
      orderId,
      versionEsperada: 1,
      medio: "Transferencia",
      actor: "dueno-pg",
    });
    expect(replay.status).toBe(409);

    const directo = (await postUtilityPay(
      ctx("http://x/api/utility-bills/pay", {
        body: {
          bill_id: billId,
          servicio: "luz",
          proveedor: "EPEC",
          numero_cuenta: "1001",
          medio: "Transferencia",
        },
      }),
    )) as Response;
    expect(directo.status).toBe(409);

    const movsDespues = await db.select().from(cashMovements).where(eq(cashMovements.idempotencyKey, clave));
    expect(movsDespues).toHaveLength(1);
  });
});
