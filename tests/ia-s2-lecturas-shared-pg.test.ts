import { randomUUID } from "node:crypto";
import { inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { products, sales, stockLots, stockMovements, ticketLines } from "../src/db/schema.js";
import { supplierInvoices, supplierPayments, suppliers } from "../src/db/schema-proveedores.js";
import { serviceAccounts, utilityBills } from "../src/db/schema-servicios.js";
import { saleReturns, ticketDiscounts } from "../src/db/schema-tickets.js";
import { getTenantDb } from "../src/lib/db.js";
import { crearLecturasIA } from "../src/lib/repos/ia-lecturas.js";
import { conTenant } from "../src/lib/tenant-mode.js";
import { filaPg } from "./helpers/pg-tenant-fixture.js";

const hayPG = Boolean(process.env.PG_TEST_URL_A);
const sufijo = Date.now().toString(36);
const tenantA = randomUUID();
const tenantB = randomUUID();

const skuCompartido = `IAS-CMP-${sufijo}`.toUpperCase();
const skuLentoA = `IAS-LA-${sufijo}`.toUpperCase();
const skuSoloB = `IAS-SB-${sufijo}`.toUpperCase();

const prodA1 = randomUUID();
const prodA2 = randomUUID();
const prodB1 = randomUUID();
const prodB2 = randomUUID();
const saleA = randomUUID();
const saleB = randomUUID();
const facA = randomUUID();
const facB = randomUUID();
const ctaServA = randomUUID();
const ctaServB = randomUUID();
const billServA = randomUUID();
const billServB = randomUUID();
const cuitCompartido = "30711111111";
const cuitSoloB = "30722222222";
const keyA = `ias-a-${sufijo}`;
const keyB = `ias-b-${sufijo}`;
const momento = new Date("2099-06-15T12:00:00.000Z");
const momentoDespues = new Date("2099-06-15T12:05:00.000Z");

const ENV_KEYS = ["TENANT_MODE", "TENANT_DATABASE_URL", "CONTROL_DATABASE_URL"] as const;
let envPrevio: Partial<Record<(typeof ENV_KEYS)[number], string | undefined>> = {};

async function borrarRastro() {
  for (const tenant of [tenantA, tenantB]) {
    await conTenant(tenant, async () => {
      const db = getTenantDb();
      await db.delete(saleReturns).where(inArray(saleReturns.idempotencyKey, [`${keyB}-dev`]));
      await db.delete(ticketDiscounts).where(inArray(ticketDiscounts.saleId, [saleA, saleB]));
      await db.delete(ticketLines).where(inArray(ticketLines.saleId, [saleA, saleB]));
      await db.delete(stockMovements).where(inArray(stockMovements.idemKey, [keyA, keyB, `${keyB}-dev`]));
      await db.delete(sales).where(inArray(sales.id, [saleA, saleB]));
      await db.delete(stockLots).where(inArray(stockLots.sku, [skuCompartido, skuLentoA, skuSoloB]));
      await db.delete(products).where(inArray(products.sku, [skuCompartido, skuLentoA, skuSoloB]));
      await db.delete(suppliers).where(inArray(suppliers.cuit, [cuitCompartido, cuitSoloB]));
      await db.delete(utilityBills).where(inArray(utilityBills.id, [billServA, billServB]));
      await db.delete(serviceAccounts).where(inArray(serviceAccounts.id, [ctaServA, ctaServB]));
    });
  }
}

describe.skipIf(!hayPG)("IA-P0 aislamiento cross-tenant en lecturas IA (TENANT_MODE=shared)", () => {
  beforeAll(async () => {
    for (const k of ENV_KEYS) envPrevio[k] = process.env[k];
    process.env.TENANT_MODE = "shared";
    process.env.TENANT_DATABASE_URL = process.env.PG_TEST_URL_A;
    delete process.env.CONTROL_DATABASE_URL;

    await borrarRastro();

    await conTenant(tenantA, async () => {
      const db = getTenantDb();
      await db.insert(products).values([
        filaPg({ id: prodA1, sku: skuCompartido, nombre: "Yerba Compartida A", precioCentavos: 10000n, stockActual: 10 }),
        filaPg({ id: prodA2, sku: skuLentoA, nombre: "Lento A", precioCentavos: 5000n, stockActual: 5, minStock: 10 }),
      ]);
      await db.insert(stockLots).values(
        filaPg({
          sku: skuCompartido,
          cantidad: 10,
          cantidadRestante: 10,
          costoCentavos: 6000n,
          createdAt: momento,
        }),
      );
      await db.insert(sales).values(
        filaPg({
          id: saleA,
          idempotencyKey: keyA,
          medio: "Efectivo",
          totalCentavos: 40000n,
          clientOccurredAt: momento,
          createdAt: momento,
        }),
      );
      await db.insert(ticketLines).values(filaPg({ saleId: saleA, productId: prodA1, qty: 4, precioCentavos: 10000n }));
      await db.insert(ticketDiscounts).values({
        saleId: saleA,
        lineaIdx: 0,
        sku: skuCompartido,
        brutoCentavos: 40000n,
        netoCentavos: 40000n,
      });
      await db.insert(stockMovements).values(
        filaPg({ idemKey: keyA, sku: skuCompartido, delta: -4, tipo: "VENTA", createdAt: momento }),
      );
      await db.insert(suppliers).values(
        filaPg({ cuit: cuitCompartido, nombre: "Proveedor A", activo: true, createdAt: momento }),
      );
      await db.insert(supplierInvoices).values(
        filaPg({
          id: facA,
          idempotencyKey: `${keyA}-fac`,
          supplierCuit: cuitCompartido,
          nombreProveedor: "Proveedor A",
          tipo: "factura",
          fechaIso: "2099-06-15",
          totalCentavos: 50000n,
          items: [],
          creadoPor: "test",
          createdAt: momento,
        }),
      );
      await db.insert(supplierPayments).values(
        filaPg({
          idempotencyKey: `${keyA}-pag`,
          facturaId: facA,
          supplierCuit: cuitCompartido,
          montoCentavos: 15000n,
          metodo: "Efectivo",
          creadoPor: "test",
          createdAt: momento,
        }),
      );
      await db.insert(serviceAccounts).values(
        filaPg({
          id: ctaServA,
          servicio: "luz",
          proveedor: "Edenor A",
          titular: "Comercio A",
          activa: true,
          createdAt: momento,
        }),
      );
      await db.insert(utilityBills).values(
        filaPg({
          id: billServA,
          accountId: ctaServA,
          messageId: `${keyA}-serv`,
          periodo: "2099-06",
          vencimiento: "2099-06-20",
          montoCentavos: 32000n,
          estado: "pendiente",
          origen: "pdf_digital",
          createdAt: momento,
        }),
      );
    });

    await conTenant(tenantB, async () => {
      const db = getTenantDb();
      await db.insert(products).values([
        filaPg({ id: prodB1, sku: skuCompartido, nombre: "Yerba Compartida B", precioCentavos: 15000n, stockActual: 20 }),
        filaPg({ id: prodB2, sku: skuSoloB, nombre: "Producto Solo B", precioCentavos: 8000n, stockActual: 7, minStock: 10 }),
      ]);
      await db.insert(stockLots).values(
        filaPg({
          sku: skuCompartido,
          cantidad: 20,
          cantidadRestante: 20,
          costoCentavos: 9000n,
          createdAt: momentoDespues,
        }),
      );
      await db.insert(sales).values(
        filaPg({
          id: saleB,
          idempotencyKey: keyB,
          medio: "Efectivo",
          totalCentavos: 30000n,
          clientOccurredAt: momento,
          createdAt: momento,
        }),
      );
      await db.insert(ticketLines).values(filaPg({ saleId: saleB, productId: prodB1, qty: 2, precioCentavos: 15000n }));
      await db.insert(saleReturns).values(
        filaPg({
          idempotencyKey: `${keyB}-dev`,
          saleId: saleB,
          numeroDevolucion: `D-IAS-${sufijo}`,
          montoCentavos: 30000n,
          acumuladoNuevoCentavos: 30000n,
          medio: "Efectivo",
          motivo: "devolucion B",
          actor: "test",
        }),
      );
      await db.insert(stockMovements).values([
        filaPg({ idemKey: keyB, sku: skuLentoA, delta: -3, tipo: "VENTA", createdAt: momento }),
        filaPg({ idemKey: `${keyB}-dev`, sku: skuCompartido, delta: 2, tipo: "COMPENSATORIO", createdAt: momento }),
      ]);
      await db.insert(suppliers).values([
        filaPg({ cuit: cuitCompartido, nombre: "Proveedor B", activo: true, createdAt: momento }),
        filaPg({ cuit: cuitSoloB, nombre: "Solo B", activo: true, createdAt: momento }),
      ]);
      await db.insert(supplierInvoices).values([
        filaPg({
          id: facB,
          idempotencyKey: `${keyB}-fac`,
          supplierCuit: cuitCompartido,
          nombreProveedor: "Proveedor B",
          tipo: "factura",
          fechaIso: "2099-06-15",
          totalCentavos: 90000n,
          items: [],
          creadoPor: "test",
          createdAt: momento,
        }),
        filaPg({
          idempotencyKey: `${keyB}-fac-2`,
          supplierCuit: cuitSoloB,
          nombreProveedor: "Solo B",
          tipo: "factura",
          fechaIso: "2099-06-15",
          totalCentavos: 40000n,
          items: [],
          creadoPor: "test",
          createdAt: momento,
        }),
      ]);
      await db.insert(serviceAccounts).values(
        filaPg({
          id: ctaServB,
          servicio: "gas",
          proveedor: "Metrogas B",
          titular: "Comercio B",
          activa: true,
          createdAt: momento,
        }),
      );
      await db.insert(utilityBills).values(
        filaPg({
          id: billServB,
          accountId: ctaServB,
          messageId: `${keyB}-serv`,
          periodo: "2099-06",
          vencimiento: "2099-06-22",
          montoCentavos: 77000n,
          estado: "pendiente",
          origen: "pdf_digital",
          createdAt: momento,
        }),
      );
    });
  });

  afterAll(async () => {
    if (hayPG) await borrarRastro();
    for (const k of ENV_KEYS) {
      const v = envPrevio[k];
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  });

  it("margen_producto no mezcla costos de lotes del tenant B", async () => {
    const lecturas = crearLecturasIA({ ahora: () => momento });
    const r = await lecturas.margen_producto!({ tenantId: tenantA }, { producto: skuCompartido });

    expect(r).toEqual({
      producto: {
        sku: skuCompartido,
        nombre: "Yerba Compartida A",
        precioCentavos: "10000",
        costoCentavos: "6000",
        margenCentavos: "4000",
        margenPorcentaje: 40,
      },
      fuente: "db",
    });
  });

  it("rotacion_lenta no filtra catálogo ni movimientos del tenant B", async () => {
    const lecturas = crearLecturasIA({ ahora: () => momento });
    const r = (await lecturas.rotacion_lenta!({ tenantId: tenantA }, {})) as {
      productos: Array<{ sku: string; unidadesVendidas: number }>;
      fuente: string;
    };

    expect(r.fuente).toBe("db");
    expect(r.productos.some((p) => p.sku === skuSoloB)).toBe(false);
    const lentoA = r.productos.find((p) => p.sku === skuLentoA);
    expect(lentoA?.unidadesVendidas).toBe(0);
    const compartidoA = r.productos.find((p) => p.sku === skuCompartido);
    expect(compartidoA?.unidadesVendidas).toBe(4);
  });

  it("top_productos no descuenta devoluciones del tenant B", async () => {
    const lecturas = crearLecturasIA({ ahora: () => momento });
    const r = await lecturas.top_productos!({ tenantId: tenantA }, {});

    expect(r).toEqual({
      productos: [{ sku: skuCompartido, nombre: "Yerba Compartida A", cantidad: 4, totalCentavos: "40000" }],
      fuente: "db",
    });
  });

  it("stock_bajo no devuelve productos con stock bajo del tenant B", async () => {
    const lecturas = crearLecturasIA({ ahora: () => momento });
    const r = await lecturas.stock_bajo!({ tenantId: tenantA }, {});

    expect(r).toEqual([{ sku: skuLentoA, nombre: "Lento A", stock: 5, minimo: 10 }]);
  });

  it("comparar_ventas aísla ventas y devoluciones por tenant en TENANT_MODE=shared", async () => {
    const lecturas = crearLecturasIA({ ahora: () => momento });
    const rA = await lecturas.comparar_ventas!({ tenantId: tenantA }, { preset: "hoy_vs_ayer" });

    expect(rA).toEqual({
      periodoA: {
        desde: "2099-06-15",
        hasta: "2099-06-15",
        etiqueta: "2099-06-15",
        totalCentavos: "40000",
        tickets: 1,
      },
      periodoB: {
        desde: "2099-06-14",
        hasta: "2099-06-14",
        etiqueta: "2099-06-14",
        totalCentavos: "0",
        tickets: 0,
      },
      diferenciaCentavos: "40000",
      variacionPorcentaje: null,
      tendencia: "subio",
      fuente: "db",
    });
  });

  it("compras_proveedores aísla proveedores, facturas y pagos por tenant en TENANT_MODE=shared", async () => {
    const lecturas = crearLecturasIA({ ahora: () => momento });
    const rA = (await lecturas.compras_proveedores!({ tenantId: tenantA }, {})) as {
      totalCompradoCentavos: string;
      cantidadFacturas: number;
      saldoPendienteCentavos: string;
      porProveedor: Array<{ cuit: string; nombre: string; totalCompradoCentavos: string; saldoPendienteCentavos: string }>;
      fuente: string;
    };

    expect(rA.fuente).toBe("db");
    expect(rA.totalCompradoCentavos).toBe("50000");
    expect(rA.cantidadFacturas).toBe(1);
    expect(rA.saldoPendienteCentavos).toBe("35000");
    expect(rA.porProveedor).toEqual([
      {
        cuit: cuitCompartido,
        nombre: "Proveedor A",
        totalCompradoCentavos: "50000",
        cantidadFacturas: 1,
        saldoPendienteCentavos: "35000",
      },
    ]);
  });

  it("servicios_gastos aísla cuentas y facturas de servicios por tenant en TENANT_MODE=shared", async () => {
    const lecturas = crearLecturasIA({ ahora: () => momento });
    const rA = (await lecturas.servicios_gastos!({ tenantId: tenantA }, {})) as {
      totalPeriodoCentavos: string;
      pendienteTotalCentavos: string;
      cantidadFacturasPeriodo: number;
      porServicio: Array<{ servicio: string; totalCentavos: string }>;
      fuente: string;
    };

    expect(rA.fuente).toBe("db");
    expect(rA.totalPeriodoCentavos).toBe("32000");
    expect(rA.pendienteTotalCentavos).toBe("32000");
    expect(rA.cantidadFacturasPeriodo).toBe(1);
    expect(rA.porServicio).toEqual([
      {
        servicio: "luz",
        cantidadFacturas: 1,
        totalCentavos: "32000",
        pagadoCentavos: "0",
        pendienteCentavos: "32000",
      },
    ]);
  });
});
