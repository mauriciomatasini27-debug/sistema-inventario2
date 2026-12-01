import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq, sql } from "drizzle-orm";
import { ctx } from "./helpers/ctx.js";
import { asegurarBasePrivada } from "./helpers/pg-privada.js";
import { activarTenantPgEnSingle, filaPg, restaurarDefaultTenantIdAnterior } from "./helpers/pg-tenant-fixture.js";
import { resetStore } from "../src/lib/store.js";
import { getTenantDb } from "../src/lib/db.js";
import {
  cashMovements,
  idMappings,
  outbox,
  products,
  sales,
  stockLots,
  stockMovements,
  ticketCounters,
  ticketLines,
  ticketPayments,
  tickets,
} from "../src/db/schema.js";
import { ticketDiscounts } from "../src/db/schema-tickets.js";
import { whereContadorTicket } from "../src/lib/repos/ticket-counters.js";
import { POST as POSTPush } from "../src/pages/api/sync/push.js";
import { POST as POSTPromote } from "../src/pages/api/sync/promote.js";

const URL_A = process.env.PG_TEST_URL_A;

function singleSinDb() {
  delete process.env.TENANT_MODE;
  delete process.env.TENANT_DATABASE_URL;
  delete process.env["TENANT_DATABASE_URL_tenant-a"];
  delete process.env.DEFAULT_TENANT_ID;
}

function pushCtx(opId: string, device: string, seq: number, payload: Record<string, unknown>) {
  return ctx("http://localhost/api/sync/push", {
    body: {
      op_id: opId,
      device_code: device,
      device_seq: seq,
      hlc: `${Date.now()}:${seq}`,
      modulo: "sales",
      payload,
      client_occurred_at: new Date().toISOString(),
    },
    headers: { "Idempotency-Key": opId },
  });
}

function promoteCtx(opId: string, device: string, seq: number) {
  return ctx("http://localhost/api/sync/promote", {
    body: { op_id: opId, device_code: device, device_seq: seq },
    headers: { "Idempotency-Key": opId },
  });
}

describe("P10-17 promote single sin base: la memoria sigue numerando T-*", () => {
  it("sin base responde 201 con el número del contador en memoria", async () => {
    singleSinDb();
    resetStore();
    const opId = crypto.randomUUID();

    const push = (await POSTPush(pushCtx(opId, "caja-p1017-mem", 1, { seq: 1 }))) as Response;
    expect(push.status).toBe(201);

    const pm = (await POSTPromote(promoteCtx(opId, "caja-p1017-mem", 1))) as Response;
    expect(pm.status).toBe(201);
    expect(((await pm.json()) as Record<string, unknown>)["ticket_definitivo"]).toBe("T-000001");
  });
});

describe.skipIf(!URL_A)("P10-17 promote con base viva: tx fallida responde 503, no 201 de memoria", () => {
  const sufijo = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e6)}`.replace(/[^a-z0-9]/g, "").slice(0, 10);
  const sku = `P1017${sufijo}`.toUpperCase().slice(0, 32);
  const device = `p1017-${sufijo}`.slice(0, 32);
  const opId = crypto.randomUUID();
  let basePriv = "";
  let saleId = "";
  let defaultAnterior: string | undefined;
  let db: ReturnType<typeof getTenantDb>;

  beforeAll(async () => {
    basePriv = await asegurarBasePrivada("p10_17_promote_503", URL_A ?? "");
    defaultAnterior = process.env.DEFAULT_TENANT_ID;
    delete process.env.TENANT_MODE;
    delete process.env["TENANT_DATABASE_URL_tenant-a"];
    process.env.TENANT_DATABASE_URL = basePriv;
    activarTenantPgEnSingle();
    resetStore();
    db = getTenantDb();
    await db.insert(products).values(
      filaPg({
        sku,
        nombre: "Producto P10-17",
        precioCentavos: 15000n,
        stockActual: 10,
      }),
    );
  });

  afterAll(async () => {
    if (basePriv) {
      const tenantDb = getTenantDb();
      await tenantDb.execute(sql.raw("DROP TRIGGER IF EXISTS p10_17_falla_promote ON ticket_counters"));
      await tenantDb.execute(sql.raw("DROP FUNCTION IF EXISTS p10_17_falla_promote()"));
      if (saleId) {
        await tenantDb.delete(ticketDiscounts).where(eq(ticketDiscounts.saleId, saleId));
        await tenantDb.delete(ticketLines).where(eq(ticketLines.saleId, saleId));
        await tenantDb.delete(ticketPayments).where(eq(ticketPayments.saleId, saleId));
        await tenantDb.delete(tickets).where(eq(tickets.saleId, saleId));
        await tenantDb.delete(cashMovements).where(eq(cashMovements.saleId, saleId));
        await tenantDb.delete(stockMovements).where(eq(stockMovements.idemKey, opId));
        await tenantDb.delete(sales).where(eq(sales.id, saleId));
      }
      await tenantDb.delete(outbox).where(eq(outbox.opId, opId));
      await tenantDb.delete(idMappings).where(eq(idMappings.opId, opId));
      await tenantDb.delete(stockLots).where(eq(stockLots.sku, sku));
      await tenantDb.delete(products).where(eq(products.sku, sku));
    }
    delete process.env.TENANT_DATABASE_URL;
    restaurarDefaultTenantIdAnterior(defaultAnterior);
  });

  it("con trigger que fuerza el fallo, responde 503 sin fila nueva ni avance del contador", async () => {
    delete process.env.TENANT_MODE;
    delete process.env["TENANT_DATABASE_URL_tenant-a"];
    process.env.TENANT_DATABASE_URL = basePriv;
    activarTenantPgEnSingle();
    resetStore();

    const push = (await POSTPush(
      pushCtx(opId, device, 1, {
        lineas: [{ product_id: sku, qty: 1, precio_centavos: 15000 }],
        medio: "Efectivo",
        device_code: device,
        seq_local: 1,
        client_occurred_at: new Date().toISOString(),
        offline: true,
      }),
    )) as Response;
    expect(push.status).toBe(201);
    saleId = String(((await push.json()) as Record<string, unknown>)["sale_id"]);

    const ticketsAntes = await db.select().from(tickets).where(eq(tickets.saleId, saleId));
    expect(ticketsAntes).toHaveLength(1);
    expect(ticketsAntes[0]?.definitivo).toBeNull();
    const contadorAntes = (await db.select().from(ticketCounters).where(whereContadorTicket("mostrador")))[0]?.ultimo ?? null;

    await db.execute(
      sql.raw(`
        CREATE OR REPLACE FUNCTION p10_17_falla_promote() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN
          RAISE EXCEPTION 'P10-17 fallo forzado en ticket_counters';
        END $$;
      `),
    );
    await db.execute(
      sql.raw(
        "CREATE TRIGGER p10_17_falla_promote BEFORE UPDATE ON ticket_counters FOR EACH ROW EXECUTE FUNCTION p10_17_falla_promote()",
      ),
    );

    try {
      const pm = (await POSTPromote(promoteCtx(opId, device, 1))) as Response;
      expect(pm.status).toBe(503);
      expect(((await pm.json()) as Record<string, unknown>)["error"]).toBe("base_no_disponible");
    } finally {
      await db.execute(sql.raw("DROP TRIGGER IF EXISTS p10_17_falla_promote ON ticket_counters"));
      await db.execute(sql.raw("DROP FUNCTION IF EXISTS p10_17_falla_promote()"));
    }

    const ticketsDespues = await db.select().from(tickets).where(eq(tickets.saleId, saleId));
    expect(ticketsDespues).toHaveLength(1);
    expect(ticketsDespues[0]?.definitivo).toBeNull();
    const contadorDespues = (await db.select().from(ticketCounters).where(whereContadorTicket("mostrador")))[0]?.ultimo ?? null;
    expect(contadorDespues).toBe(contadorAntes);

    const outboxFila = await db.select().from(outbox).where(eq(outbox.opId, opId));
    expect(outboxFila).toHaveLength(1);
    expect(outboxFila[0]?.estado).not.toBe("confirmado");

    const mapping = await db.select().from(idMappings).where(eq(idMappings.opId, opId));
    expect(mapping).toHaveLength(1);
    expect(mapping[0]?.idDefinitivo.startsWith("srv-")).toBe(true);
  });
});
