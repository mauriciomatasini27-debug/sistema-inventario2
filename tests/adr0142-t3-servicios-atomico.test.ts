import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cashMovements } from "../src/db/schema.js";
import { utilityBills } from "../src/db/schema-servicios.js";
import { getTenantDb } from "../src/lib/db.js";
import * as cajaRepo from "../src/lib/repos/caja.js";
import { pagarFactura, registrarFactura } from "../src/lib/repos/servicios.js";
import * as serverDb from "../src/lib/server-db.js";
import { resetStore, store } from "../src/lib/store.js";
import { POST as payBill } from "../src/pages/api/utility-bills/pay.js";
import { ctx } from "./helpers/ctx.js";
import { activarTenantPgEnSingle, filaPg } from "./helpers/pg-tenant-fixture.js";

function modoSingleSinDb() {
  delete process.env.TENANT_MODE;
  delete process.env.TENANT_DATABASE_URL;
  delete process.env["TENANT_DATABASE_URL_tenant-a"];
  delete process.env["TENANT_DATABASE_URL_tenant-b"];
}

const CUENTA_UUID = "0a0a0a0a-0a0a-4a0a-8a0a-0a0a0a0a0a0a";

async function crearFacturaMemoria(montoCentavos = 48_000n) {
  const res = await registrarFactura({
    accountId: CUENTA_UUID,
    messageId: `t3-msg-${randomUUID()}`,
    periodo: "2026-10",
    vencimiento: "2026-10-20",
    montoCentavos,
    necesitaRevision: false,
    origen: "pdf_digital",
    confianzaMonto: "alta",
    confianzaVencimiento: "alta",
  });
  if (!res.ok) throw new Error(`alta inesperada: ${res.codigo}`);
  return res.factura;
}

describe("ADR-0142 T3 memoria: clave determinista, 409 ya pagada e idempotencia", () => {
  beforeEach(() => {
    modoSingleSinDb();
    resetStore();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    modoSingleSinDb();
    resetStore();
  });

  it("usa clave determinista servicio-pago:<bill_id> y categoria_para(servicio)", async () => {
    const fLuz = await crearFacturaMemoria(48_000n);
    const rLuz = await pagarFactura({
      billId: fLuz.id,
      servicio: "luz",
      proveedor: "EPEC",
      numeroCuenta: "1001",
      medio: "Transferencia",
    });
    expect(rLuz).toEqual({ ok: true, billId: fLuz.id, estado: "pagada" });
    const movLuz = store.movements.find((m) => m.idempotency_key === `servicio-pago:${fLuz.id}`);
    expect(movLuz).toBeDefined();
    expect(movLuz?.monto_centavos).toBe("48000");
    expect(movLuz?.metodo).toBe("Transferencia");
    expect(store.movements).toHaveLength(1);

    const fTasas = await crearFacturaMemoria(19_500n);
    const spyEgreso = vi.spyOn(cajaRepo, "registrarEgresoEnTx");
    const rTasas = await pagarFactura({
      billId: fTasas.id,
      servicio: "tasas",
      proveedor: "Municipalidad",
      numeroCuenta: null,
      medio: "Debito",
    });
    expect(rTasas).toEqual({ ok: true, billId: fTasas.id, estado: "pagada" });
    expect(spyEgreso).toHaveBeenCalledWith(
      null,
      expect.objectContaining({
        key: `servicio-pago:${fTasas.id}`,
        categoriaId: "tasas_municipales",
        montoCentavos: 19_500n,
      }),
    );
  });

  it("si la factura ya esta pagada responde 409 sin crear cash_movements", async () => {
    const factura = await crearFacturaMemoria(32_000n);
    const body = {
      bill_id: factura.id,
      servicio: "gas",
      proveedor: "Ecogas",
      numero_cuenta: "555",
      medio: "Efectivo",
    };
    const p1 = (await payBill(ctx("http://x/api/utility-bills/pay", { body }))) as Response;
    expect(p1.status).toBe(200);
    expect(store.movements).toHaveLength(1);

    const p2 = (await payBill(ctx("http://x/api/utility-bills/pay", { body }))) as Response;
    expect(p2.status).toBe(409);
    expect(store.movements).toHaveLength(1);
  });

  it("replay idempotente con misma clave servicio-pago:<bill_id> deja exactamente 1 fila", async () => {
    const factura = await crearFacturaMemoria(25_000n);
    const clave = `servicio-pago:${factura.id}`;
    await cajaRepo.registrarEgresoEnTx(null, {
      key: clave,
      montoCentavos: 25_000n,
      metodo: "Transferencia",
      origen: "retiro",
      categoriaId: "internet",
    });
    expect(store.movements.filter((m) => m.idempotency_key === clave)).toHaveLength(1);

    const res = await pagarFactura({
      billId: factura.id,
      servicio: "internet",
      proveedor: "Fibertel",
      numeroCuenta: "999",
      medio: "Transferencia",
    });
    expect(res).toEqual({ ok: true, billId: factura.id, estado: "pagada" });
    expect(store.movements).toHaveLength(1);
    expect(store.movements.filter((m) => m.idempotency_key === clave)).toHaveLength(1);
  });

  it("con requerirDb lanza BaseNoDisponible sin mutar memoria", async () => {
    const factura = await crearFacturaMemoria(10_000n);
    await expect(
      pagarFactura(
        {
          billId: factura.id,
          servicio: "agua",
          proveedor: "Aguas",
          numeroCuenta: null,
          medio: "Efectivo",
        },
        { requerirDb: true },
      ),
    ).rejects.toBeInstanceOf(serverDb.BaseNoDisponible);
    expect(store.movements).toHaveLength(0);
    expect(store.utilityBills.get(factura.id)?.estado).toBe("pendiente");
  });
});

describe("ADR-0142 T3 DB viva simulada: atomicidad, rollback y cero espejo en memoria", () => {
  beforeEach(() => {
    modoSingleSinDb();
    resetStore();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    modoSingleSinDb();
    resetStore();
  });

  function crearFakeDb(estadoInicial: "pendiente" | "pagada", montoCentavos = 61_000n) {
    const billId = randomUUID();
    let estado = estadoInicial;
    let rolledBack = false;
    let committed = false;

    const filaActual = () => ({
      id: billId,
      tenantId: null,
      accountId: CUENTA_UUID,
      messageId: `fake-msg-${billId}`,
      periodo: "2026-10",
      vencimiento: "2026-10-25",
      montoCentavos,
      estado,
      necesitaRevision: false,
      canal: "manual",
      gmailAttachmentId: null,
      attachmentSha256: null,
      origen: "pdf_digital",
      confianza: { monto: "alta", vencimiento: "alta" },
      createdAt: new Date(),
    });

    const tx = {
      select: () => ({
        from: () => ({
          where: () => ({
            for: () => ({
              limit: async () => [filaActual()],
            }),
          }),
        }),
      }),
      update: () => ({
        set: (vals: { estado?: "pendiente" | "pagada" }) => ({
          where: () => ({
            returning: async () => {
              if (estado !== "pendiente") return [];
              if (vals.estado) estado = vals.estado;
              return [{ id: billId }];
            },
          }),
        }),
      }),
    };

    const fakeDb = {
      transaction: async <T>(fn: (t: unknown) => Promise<T>): Promise<T> => {
        const snapshotEstado = estado;
        try {
          const out = await fn(tx);
          committed = true;
          return out;
        } catch (err) {
          estado = snapshotEstado;
          rolledBack = true;
          throw err;
        }
      },
    };

    return {
      billId,
      tx,
      fakeDb,
      getEstado: () => estado,
      wasRolledBack: () => rolledBack,
      wasCommitted: () => committed,
    };
  }

  it("ejecuta update y registrarEgresoEnTx en la misma tx sin espejar en memoria", async () => {
    const env = crearFakeDb("pendiente", 75_000n);
    vi.spyOn(serverDb, "dbVivaTenant").mockReturnValue(env.fakeDb as unknown as serverDb.TenantDb);
    const spyEgreso = vi.spyOn(cajaRepo, "registrarEgresoEnTx").mockResolvedValue({
      estado: "aplicado",
      movimiento: {
        id: randomUUID(),
        tipo: "egreso",
        metodo: "Transferencia",
        monto_centavos: "75000",
        origen: "retiro",
        idempotency_key: `servicio-pago:${env.billId}`,
        ocurrido_en: new Date().toISOString(),
      },
    });
    const spyLegacy = vi.spyOn(cajaRepo, "registrarEgresoRetiro");

    const res = await pagarFactura({
      billId: env.billId,
      servicio: "arca",
      proveedor: "ARCA",
      numeroCuenta: "20-12345678-9",
      medio: "Transferencia",
    });

    expect(res).toEqual({ ok: true, billId: env.billId, estado: "pagada" });
    expect(env.wasCommitted()).toBe(true);
    expect(env.getEstado()).toBe("pagada");
    expect(spyEgreso).toHaveBeenCalledTimes(1);
    expect(spyEgreso).toHaveBeenCalledWith(
      env.tx,
      expect.objectContaining({
        key: `servicio-pago:${env.billId}`,
        montoCentavos: 75_000n,
        metodo: "Transferencia",
        origen: "retiro",
        categoriaId: "arca",
      }),
    );
    expect(spyLegacy).not.toHaveBeenCalled();
    expect(store.movements).toHaveLength(0);
    expect(store.utilityBills.size).toBe(0);
  });

  it("ante fallo simulado de DB propaga el error, revierte la tx y deja 0 mutaciones en memoria", async () => {
    const env = crearFakeDb("pendiente", 80_000n);
    vi.spyOn(serverDb, "dbVivaTenant").mockReturnValue(env.fakeDb as unknown as serverDb.TenantDb);
    const spyEgreso = vi
      .spyOn(cajaRepo, "registrarEgresoEnTx")
      .mockRejectedValue(new Error("fallo_simulado_db"));
    const spyLegacy = vi.spyOn(cajaRepo, "registrarEgresoRetiro");

    await expect(
      pagarFactura({
        billId: env.billId,
        servicio: "luz",
        proveedor: "EPEC",
        numeroCuenta: "123",
        medio: "Debito",
      }),
    ).rejects.toThrow("fallo_simulado_db");

    expect(env.wasRolledBack()).toBe(true);
    expect(env.getEstado()).toBe("pendiente");
    expect(spyEgreso).toHaveBeenCalledTimes(1);
    expect(spyLegacy).not.toHaveBeenCalled();
    expect(store.movements).toHaveLength(0);
    expect(store.utilityBills.size).toBe(0);
  });

  it("si la factura ya esta pagada en DB devuelve YA_PAGADA sin llamar a registrarEgresoEnTx", async () => {
    const env = crearFakeDb("pagada", 40_000n);
    vi.spyOn(serverDb, "dbVivaTenant").mockReturnValue(env.fakeDb as unknown as serverDb.TenantDb);
    const spyEgreso = vi.spyOn(cajaRepo, "registrarEgresoEnTx");

    const res = await pagarFactura({
      billId: env.billId,
      servicio: "otro",
      proveedor: "Otro",
      numeroCuenta: null,
      medio: "Efectivo",
    });

    expect(res).toEqual({ ok: false, codigo: "YA_PAGADA", error: "factura ya pagada" });
    expect(spyEgreso).not.toHaveBeenCalled();
    expect(store.movements).toHaveLength(0);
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

describe.skipIf(!hayPG)("ADR-0142 T3 PG: pago atomico, rollback completo e idempotencia", () => {
  const billIds: string[] = [];
  const movementKeys: string[] = [];

  beforeEach(() => {
    modoSingleSinDb();
    resetStore();
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    if (PG_URL && (billIds.length > 0 || movementKeys.length > 0)) {
      modoSinglePG(PG_URL);
      const db = getTenantDb();
      for (const k of movementKeys.splice(0)) {
        await db.delete(cashMovements).where(eq(cashMovements.idempotencyKey, k));
      }
      for (const id of billIds.splice(0)) {
        await db.delete(utilityBills).where(eq(utilityBills.id, id));
      }
    }
    delete process.env.DEFAULT_TENANT_ID;
    modoSingleSinDb();
    resetStore();
  });

  async function insertarFacturaPg(montoCentavos = 54_000n) {
    const db = getTenantDb();
    const id = randomUUID();
    billIds.push(id);
    movementKeys.push(`servicio-pago:${id}`);
    await db.insert(utilityBills).values(
      filaPg({
        id,
        accountId: CUENTA_UUID,
        messageId: `t3-pg-msg-${id}`,
        periodo: "2026-10",
        vencimiento: "2026-10-25",
        montoCentavos,
        estado: "pendiente",
        necesitaRevision: false,
        origen: "pdf_digital",
        confianza: { monto: "alta", vencimiento: "alta" },
        canal: "manual",
      }),
    );
    return id;
  }

  it("paga factura en una tx con clave servicio-pago:<bill_id>, segundo pago 409 y 0 mutaciones en memoria", async () => {
    modoSinglePG(PG_URL);
    const db = getTenantDb();
    const billId = await insertarFacturaPg(54_000n);
    const body = {
      bill_id: billId,
      servicio: "luz",
      proveedor: "EPEC",
      numero_cuenta: "1234",
      medio: "Transferencia",
    };

    const p1 = (await payBill(ctx("http://x/api/utility-bills/pay", { body }))) as Response;
    expect(p1.status).toBe(200);
    expect(await p1.json()).toEqual({ bill_id: billId, estado: "pagada" });

    const p2 = (await payBill(ctx("http://x/api/utility-bills/pay", { body }))) as Response;
    expect(p2.status).toBe(409);

    const filasBill = await db.select().from(utilityBills).where(eq(utilityBills.id, billId));
    expect(filasBill[0]?.estado).toBe("pagada");

    const filasMov = await db
      .select()
      .from(cashMovements)
      .where(eq(cashMovements.idempotencyKey, `servicio-pago:${billId}`));
    expect(filasMov).toHaveLength(1);
    expect(filasMov[0]?.categoriaId).toBe("luz");
    expect(filasMov[0]?.montoCentavos).toBe(54_000n);
    expect(store.movements).toHaveLength(0);
    expect(store.utilityBills.size).toBe(0);
  });

  it("fallo simulado de DB revierte utility_bills y cash_movements con 0 huerfanas y 0 memoria", async () => {
    modoSinglePG(PG_URL);
    const db = getTenantDb();
    const billId = await insertarFacturaPg(67_000n);

    await expect(
      db.transaction(async (tx) => {
        const res = await pagarFactura(
          {
            billId,
            servicio: "gas",
            proveedor: "Ecogas",
            numeroCuenta: "444",
            medio: "Debito",
          },
          { tx },
        );
        expect(res).toEqual({ ok: true, billId, estado: "pagada" });
        throw new Error("fallo_simulado_post_egreso");
      }),
    ).rejects.toThrow("fallo_simulado_post_egreso");

    const filasBill = await db.select().from(utilityBills).where(eq(utilityBills.id, billId));
    expect(filasBill[0]?.estado).toBe("pendiente");

    const filasMov = await db
      .select()
      .from(cashMovements)
      .where(eq(cashMovements.idempotencyKey, `servicio-pago:${billId}`));
    expect(filasMov).toHaveLength(0);
    expect(store.movements).toHaveLength(0);
    expect(store.utilityBills.size).toBe(0);
  });

  it("replay idempotente con clave servicio-pago:<bill_id> deja exactamente 1 fila en cash_movements", async () => {
    modoSinglePG(PG_URL);
    const db = getTenantDb();
    const billId = await insertarFacturaPg(29_500n);
    const clave = `servicio-pago:${billId}`;

    await db.transaction(async (tx) => {
      await cajaRepo.registrarEgresoEnTx(tx, {
        key: clave,
        montoCentavos: 29_500n,
        metodo: "Efectivo",
        origen: "retiro",
        categoriaId: "agua",
      });
    });

    const res = await pagarFactura({
      billId,
      servicio: "agua",
      proveedor: "Aguas",
      numeroCuenta: null,
      medio: "Efectivo",
    });
    expect(res).toEqual({ ok: true, billId, estado: "pagada" });

    const filasBill = await db.select().from(utilityBills).where(eq(utilityBills.id, billId));
    expect(filasBill[0]?.estado).toBe("pagada");

    const filasMov = await db.select().from(cashMovements).where(eq(cashMovements.idempotencyKey, clave));
    expect(filasMov).toHaveLength(1);
    expect(store.movements).toHaveLength(0);
  });
});
