import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { products, ticketCounters } from "../src/db/schema.js";
import { getTenantDb } from "../src/lib/db.js";
import { filaContadorTicket } from "../src/lib/repos/ticket-counters.js";
import { conTenant } from "../src/lib/tenant-mode.js";
import { POST as postProducts } from "../src/pages/api/products.js";
import { POST as postReturns } from "../src/pages/api/returns.js";
import { POST as postSales } from "../src/pages/api/sales.js";
import { GET as getTickets } from "../src/pages/api/tickets.js";
import { estadoInicial, reducir, vistaDe } from "../src/lib/devolucion-borrador.js";
import { resetStore, store } from "../src/lib/store.js";
import { ctx } from "./helpers/ctx.js";

const PG = process.env.PG_TEST_URL_A;

describe("Devoluciones por peso — POST /api/returns", () => {
  beforeEach(() => {
    resetStore();
    delete process.env.TENANT_MODE;
    delete process.env.TENANT_DATABASE_URL;
    delete process.env.CONTROL_DATABASE_URL;
  });

  it("acepta devolución total > 999g de producto porPeso, rechaza parcial (422) y rechaza unidad > 999 (422)", async () => {
    const p1 = await postProducts(
      ctx("/api/products", {
        body: { sku: "QUESO-KG", nombre: "Queso cremoso", precio_centavos: 200000, por_peso: true },
      }),
    );
    expect(p1.status).toBe(201);
    store.stock.set("QUESO-KG", 5000);
    const p2 = await postProducts(
      ctx("/api/products", {
        body: { sku: "GASEOSA-U", nombre: "Gaseosa", precio_centavos: 150000, por_peso: false },
      }),
    );
    expect(p2.status).toBe(201);
    store.stock.set("GASEOSA-U", 10);

    const ventaRes = await postSales(
      ctx("/api/sales", {
        headers: { "Idempotency-Key": "v-peso-1" },
        body: {
          lineas: [
            { product_id: "QUESO-KG", qty: 1500, precio_centavos: 200000, por_peso: true },
            { product_id: "GASEOSA-U", qty: 2, precio_centavos: 150000 },
          ],
          medio: "Efectivo",
          device_code: "caja-1",
          seq_local: 1,
          client_occurred_at: new Date().toISOString(),
        },
      }),
    );
    expect(ventaRes.status).toBe(201);
    const venta = (await ventaRes.json()) as { sale_id: string };
    expect(store.stock.get("QUESO-KG")).toBe(3500);
    expect(store.stock.get("GASEOSA-U")).toBe(8);

    // 1. Parcial por peso (500g de 1500g) => 422 y no toca stock
    const parcialPeso = await postReturns(
      ctx("/api/returns", {
        headers: { "Idempotency-Key": "ret-peso-parcial" },
        body: {
          sale_id: venta.sale_id,
          monto_centavos: 100000,
          items: [{ product_id: "QUESO-KG", qty: 500 }],
          medio: "Efectivo",
          motivo: "parcial no permitido",
          actor: "cajero",
          client_occurred_at: new Date().toISOString(),
        },
      }),
    );
    expect(parcialPeso.status).toBe(422);
    expect(store.stock.get("QUESO-KG")).toBe(3500);

    // 2. Unidad > 999 => 422
    const unidadExcedida = await postReturns(
      ctx("/api/returns", {
        headers: { "Idempotency-Key": "ret-unidad-1000" },
        body: {
          sale_id: venta.sale_id,
          monto_centavos: 150000,
          items: [{ product_id: "GASEOSA-U", qty: 1000 }],
          medio: "Efectivo",
          motivo: "unidad excedida",
          actor: "cajero",
          client_occurred_at: new Date().toISOString(),
        },
      }),
    );
    expect(unidadExcedida.status).toBe(422);

    // 3. Devolución total por peso (1500g) => 201 y reingresa 1500g al stock
    const totalPeso = await postReturns(
      ctx("/api/returns", {
        headers: { "Idempotency-Key": "ret-peso-total" },
        body: {
          sale_id: venta.sale_id,
          monto_centavos: 300000,
          items: [{ product_id: "QUESO-KG", qty: 1500 }],
          medio: "Efectivo",
          motivo: "producto vencido",
          actor: "cajero",
          client_occurred_at: new Date().toISOString(),
        },
      }),
    );
    expect(totalPeso.status).toBe(201);
    expect(store.stock.get("QUESO-KG")).toBe(5000);

    // 4. Reintento sobre la misma línea por peso ya devuelta => 422
    const segundaPeso = await postReturns(
      ctx("/api/returns", {
        headers: { "Idempotency-Key": "ret-peso-segunda" },
        body: {
          sale_id: venta.sale_id,
          monto_centavos: 100,
          items: [{ product_id: "QUESO-KG", qty: 1500 }],
          medio: "Efectivo",
          motivo: "repetida",
          actor: "cajero",
          client_occurred_at: new Date().toISOString(),
        },
      }),
    );
    expect(segundaPeso.status).toBe(422);

    // 5. Devolución parcial de unidad (1 de 2) sigue funcionando
    const parcialUnidad = await postReturns(
      ctx("/api/returns", {
        headers: { "Idempotency-Key": "ret-unidad-parcial" },
        body: {
          sale_id: venta.sale_id,
          monto_centavos: 150000,
          items: [{ product_id: "GASEOSA-U", qty: 1 }],
          medio: "Efectivo",
          motivo: "sobro una",
          actor: "cajero",
          client_occurred_at: new Date().toISOString(),
        },
      }),
    );
    expect(parcialUnidad.status).toBe(201);
    expect(store.stock.get("GASEOSA-U")).toBe(9);
  });

  it("GET /api/tickets expone por_peso, qty_vendida, ya_devuelto y qty_disponible; borrador bloquea cantidad al total", async () => {
    const p1 = await postProducts(
      ctx("/api/products", {
        body: { sku: "JAMON-KG", nombre: "Jamón cocido", precio_centavos: 400000, por_peso: true },
      }),
    );
    expect(p1.status).toBe(201);
    store.stock.set("JAMON-KG", 3000);

    const ventaRes = await postSales(
      ctx("/api/sales", {
        headers: { "Idempotency-Key": "v-peso-ticket-1" },
        body: {
          lineas: [{ product_id: "JAMON-KG", qty: 1500, precio_centavos: 400000, por_peso: true }],
          medio: "Efectivo",
          device_code: "caja-1",
          seq_local: 2,
          client_occurred_at: new Date().toISOString(),
        },
      }),
    );
    expect(ventaRes.status).toBe(201);
    const venta = (await ventaRes.json()) as { sale_id: string; ticket_definitivo: string | null; ticket_provisorio: string };
    const numero = venta.ticket_definitivo ?? venta.ticket_provisorio;

    const ticketRes = await getTickets(ctx(`/api/tickets?incluir_devoluciones=1&numero=${encodeURIComponent(numero)}`));
    expect(ticketRes.status).toBe(200);
    const ticketJson = (await ticketRes.json()) as {
      lineas: Array<{
        sku: string;
        qty: number;
        por_peso: boolean;
        qty_vendida: number;
        ya_devuelto: number;
        qty_disponible: number;
        neto_centavos: string;
      }>;
    };
    expect(ticketJson.lineas[0]).toMatchObject({
      sku: "JAMON-KG",
      qty: 1500,
      por_peso: true,
      qty_vendida: 1500,
      ya_devuelto: 0,
      qty_disponible: 1500,
    });

    // Borrador bloquea cantidad al total y formatea en kg
    const p0 = reducir(estadoInicial(), { tipo: "buscar", numero });
    const p1B = reducir(p0.estado, { tipo: "respuestaTicket", status: 200, json: ticketJson, busqueda: 1 });
    const vista1 = vistaDe(p1B.estado, (c) => `$${(c / 100).toFixed(2)}`);
    expect(vista1.lineas[0]).toMatchObject({
      porPeso: true,
      bloquearCantidad: true,
      qty: 1500,
      valorMostrado: "1,500 kg",
    });

    // Intentar editar cantidad parcial en el borrador no cambia qty (sigue 1500)
    const pEdit = reducir(p1B.estado, { tipo: "cantidad", lineaId: vista1.lineas[0]!.lineaId, qty: 500 });
    const vistaEdit = vistaDe(pEdit.estado, (c) => `$${(c / 100).toFixed(2)}`);
    expect(vistaEdit.lineas[0]!.qty).toBe(1500);

    // Confirmación muestra "1,500 kg" en vez de "1500 unidades"
    const pMotivo = reducir(pEdit.estado, { tipo: "motivo", texto: "Producto vencido" });
    const vistaConf = vistaDe(pMotivo.estado, (c) => `$${(c / 100).toFixed(2)}`);
    expect(vistaConf.confirmacion?.mensaje).toContain("1,500 kg");

    // Confirmar devolución total y verificar que GET /api/tickets refleja ya_devuelto y qty_disponible = 0
    const retRes = await postReturns(
      ctx("/api/returns", {
        headers: { "Idempotency-Key": "ret-peso-ticket-1" },
        body: {
          sale_id: venta.sale_id,
          monto_centavos: 600000,
          items: [{ product_id: "JAMON-KG", qty: 1500 }],
          medio: "Efectivo",
          motivo: "devolucion total",
          actor: "cajero",
          client_occurred_at: new Date().toISOString(),
        },
      }),
    );
    expect(retRes.status).toBe(201);

    const ticketDespues = await getTickets(ctx(`/api/tickets?incluir_devoluciones=1&numero=${encodeURIComponent(numero)}`));
    const ticketDespuesJson = (await ticketDespues.json()) as {
      lineas: Array<{ ya_devuelto: number; qty_disponible: number }>;
    };
    expect(ticketDespuesJson.lineas[0]).toMatchObject({
      ya_devuelto: 1500,
      qty_disponible: 0,
    });

    // Reabrir ticket ya devuelto no pre-selecciona la línea por peso
    const pReabrir = reducir(
      reducir(estadoInicial(), { tipo: "buscar", numero }).estado,
      { tipo: "respuestaTicket", status: 200, json: ticketDespuesJson, busqueda: 1 },
    );
    const vistaReabrir = vistaDe(pReabrir.estado, (c) => `$${(c / 100).toFixed(2)}`);
    expect(vistaReabrir.lineas[0]!.qty).toBe(0);
  });
});

describe.skipIf(!PG)("Devoluciones por peso — Postgres local (shared)", () => {
  const tA = randomUUID();
  let prevMode: string | undefined;
  let prevUrl: string | undefined;
  let prevControl: string | undefined;

  beforeAll(async () => {
    const m = process.env.TENANT_MODE;
    const u = process.env.TENANT_DATABASE_URL;
    process.env.TENANT_MODE = "shared";
    process.env.TENANT_DATABASE_URL = PG;
    await conTenant(tA, () =>
      getTenantDb().insert(ticketCounters).values(filaContadorTicket("devolucion", 0)).onConflictDoNothing(),
    );
    if (m === undefined) delete process.env.TENANT_MODE;
    else process.env.TENANT_MODE = m;
    if (u === undefined) delete process.env.TENANT_DATABASE_URL;
    else process.env.TENANT_DATABASE_URL = u;
  });

  beforeEach(() => {
    prevMode = process.env.TENANT_MODE;
    prevUrl = process.env.TENANT_DATABASE_URL;
    prevControl = process.env.CONTROL_DATABASE_URL;
    resetStore();
    process.env.TENANT_MODE = "shared";
    process.env.TENANT_DATABASE_URL = PG;
    delete process.env.CONTROL_DATABASE_URL;
  });

  afterEach(() => {
    if (prevMode === undefined) delete process.env.TENANT_MODE;
    else process.env.TENANT_MODE = prevMode;
    if (prevUrl === undefined) delete process.env.TENANT_DATABASE_URL;
    else process.env.TENANT_DATABASE_URL = prevUrl;
    if (prevControl === undefined) delete process.env.CONTROL_DATABASE_URL;
    else process.env.CONTROL_DATABASE_URL = prevControl;
    resetStore();
  });

  it("persiste venta por peso, rechaza parcial (422), reingresa gramos en total (201) y actualiza GET /api/tickets", async () => {
    const sku = `PG-PESO-${randomUUID().slice(0, 8)}`;
    await conTenant(tA, () =>
      getTenantDb().insert(products).values({
        tenantId: tA,
        sku,
        nombre: "Queso PG",
        precioCentavos: 200000n,
        stockActual: 4000,
        porPeso: true,
        unidadVenta: "kg",
      }),
    );

    const ventaRes = await conTenant(tA, () =>
      postSales(
        ctx("/api/sales", {
          headers: { "Idempotency-Key": `v-pg-${randomUUID()}` },
          body: {
            lineas: [{ product_id: sku, qty: 1500, precio_centavos: 200000, por_peso: true }],
            medio: "Efectivo",
            device_code: "caja-pg-peso",
            seq_local: 1,
            client_occurred_at: new Date().toISOString(),
          },
        }),
      ),
    );
    expect(ventaRes.status).toBe(201);
    const venta = (await ventaRes.json()) as { sale_id: string; ticket_definitivo: string | null; ticket_provisorio: string };
    const numero = venta.ticket_definitivo ?? venta.ticket_provisorio;

    const parcial = await conTenant(tA, () =>
      postReturns(
        ctx("/api/returns", {
          headers: { "Idempotency-Key": `r-pg-parcial-${randomUUID()}` },
          body: {
            sale_id: venta.sale_id,
            monto_centavos: 100000,
            items: [{ product_id: sku, qty: 500 }],
            medio: "Efectivo",
            motivo: "parcial",
            actor: "cajero",
            client_occurred_at: new Date().toISOString(),
          },
        }),
      ),
    );
    expect(parcial.status).toBe(422);

    const total = await conTenant(tA, () =>
      postReturns(
        ctx("/api/returns", {
          headers: { "Idempotency-Key": `r-pg-total-${randomUUID()}` },
          body: {
            sale_id: venta.sale_id,
            monto_centavos: 300000,
            items: [{ product_id: sku, qty: 1500 }],
            medio: "Efectivo",
            motivo: "total",
            actor: "cajero",
            client_occurred_at: new Date().toISOString(),
          },
        }),
      ),
    );
    expect(total.status).toBe(201);

    const [prod] = await conTenant(tA, () =>
      getTenantDb()
        .select({ stockActual: products.stockActual })
        .from(products)
        .where(and(eq(products.tenantId, tA), eq(products.sku, sku))),
    );
    expect(prod?.stockActual).toBe(4000);

    const ticketRes = await conTenant(tA, () =>
      getTickets(ctx(`/api/tickets?incluir_devoluciones=1&numero=${encodeURIComponent(numero)}`)),
    );
    expect(ticketRes.status).toBe(200);
    const ticketJson = (await ticketRes.json()) as {
      lineas: Array<{ por_peso: boolean; qty_vendida: number; ya_devuelto: number; qty_disponible: number }>;
    };
    expect(ticketJson.lineas[0]).toMatchObject({
      por_peso: true,
      qty_vendida: 1500,
      ya_devuelto: 1500,
      qty_disponible: 0,
    });
  });
});
