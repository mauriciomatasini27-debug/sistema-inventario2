import { randomUUID } from "node:crypto";
import { and, eq, inArray } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { productCodes, products, stockLots, stockMovements, tenantCodeSequences } from "../src/db/schema.js";
import { getTenantDb } from "../src/lib/db.js";
import { altaProducto } from "../src/lib/repos/catalogo.js";
import { sumarRestanteLotesPorSkus } from "../src/lib/repos/lotes.js";
import { aplicarMovimiento, listarMovimientos, sumarMovimientosPorSkus } from "../src/lib/repos/stock.js";
import { crearAlmacenLotes } from "../src/lib/repos/_almacen.js";
import { control, resetStore } from "../src/lib/store.js";
import { conTenant } from "../src/lib/tenant-mode.js";
import { crearSesion } from "../src/modules/auth/sesiones.js";
import { derivarStockCatalogoDesdeHistorial } from "../src/modules/stock/stock-disponible.js";
import { GET as getProducts, POST as postProducts } from "../src/pages/api/products.js";
import { ctx } from "./helpers/ctx.js";

const AHORA = new Date();

function modoSingleSinDb() {
  delete process.env.TENANT_MODE;
  delete process.env.TENANT_DATABASE_URL;
}

function registrarDueno(tenantId: string, sub: string): string {
  if (!control.tenants.has(tenantId)) {
    control.tenants.set(tenantId, {
      id: tenantId,
      nombreComercio: `Kiosco ${tenantId.slice(0, 6)}`,
      slug: `kiosco-${tenantId}`,
      estado: "activo",
      plan: "base",
      moneda: "ARS",
      ownerGoogleSub: sub,
      esDemo: false,
    });
  }
  control.memberships.set(`m-${tenantId}-${sub}`, {
    id: `m-${tenantId}-${sub}`,
    tenantId,
    googleSub: sub,
    rol: "dueno",
    permisos: [],
    estado: "activo",
  });
  const c = crearSesion({ googleSub: sub, tenantId, ahora: AHORA });
  control.sessions.set(c.registro.idHash, {
    idHash: c.registro.idHash,
    googleSub: sub,
    tenantId,
    expiraAt: c.registro.expiraAt,
    expiraAbsoluta: c.registro.expiraAbsoluta,
    lastSeenAt: AHORA.toISOString(),
    reauthAt: AHORA.toISOString(),
  });
  return `__Host-sesion=${c.idPlano}`;
}

describe("STOCK-R8: agregación de movimientos y lotes por SKU (memoria)", () => {
  beforeEach(() => {
    modoSingleSinDb();
    resetStore();
  });

  it("sumarMovimientosPorSkus ignora sobreventa, conserva delta 0 y filtra SKUs pedidos", async () => {
    await altaProducto({ sku: "AGG-1", nombre: "Prod 1", precioCentavos: 100, sector: "general", controlaVencimiento: false });
    await altaProducto({ sku: "AGG-0", nombre: "Prod 0", precioCentavos: 100, sector: "general", controlaVencimiento: false });
    await altaProducto({ sku: "OTRO", nombre: "Otro", precioCentavos: 100, sector: "general", controlaVencimiento: false });

    await aplicarMovimiento({ idemKey: "k1", sku: "AGG-1", loteId: null, delta: 6, tipo: "ALTA" });
    await aplicarMovimiento({ idemKey: "k2", sku: "AGG-1", loteId: null, delta: -2, tipo: "VENTA" });
    await aplicarMovimiento({
      idemKey: "k3",
      sku: "AGG-1",
      loteId: null,
      delta: -5,
      tipo: "VENTA",
      motivo: "sobreventa",
      proyeccion: { bajarCantidades: false },
    });
    await aplicarMovimiento({ idemKey: "k4", sku: "AGG-0", loteId: null, delta: 0, tipo: "ALTA" });
    await aplicarMovimiento({ idemKey: "k5", sku: "OTRO", loteId: null, delta: 99, tipo: "ALTA" });

    const sumas = await sumarMovimientosPorSkus(["AGG-1", "AGG-0", "SIN-MOV"]);
    expect(sumas.get("AGG-1")).toBe(4);
    expect(sumas.get("AGG-0")).toBe(0);
    expect(sumas.has("SIN-MOV")).toBe(false);
    expect(sumas.has("OTRO")).toBe(false);
  });

  it("sumarRestanteLotesPorSkus conserva 0 para lotes agotados y omite SKUs sin lotes", async () => {
    const almacen = crearAlmacenLotes();
    almacen.guardar("l1", { id: "l1", sku: "LOT-OK", cantidad: 5, cantidadRestante: 3, venceEl: null, costoCentavos: "0" });
    almacen.guardar("l2", { id: "l2", sku: "LOT-OK", cantidad: 4, cantidadRestante: 2, venceEl: null, costoCentavos: "0" });
    almacen.guardar("l3", { id: "l3", sku: "LOT-CERO", cantidad: 4, cantidadRestante: 0, venceEl: null, costoCentavos: "0" });

    const sumas = await sumarRestanteLotesPorSkus(["LOT-OK", "LOT-CERO", "SIN-LOTE"]);
    expect(sumas.get("LOT-OK")).toBe(5);
    expect(sumas.get("LOT-CERO")).toBe(0);
    expect(sumas.has("SIN-LOTE")).toBe(false);

    // Si los lotes están en 0 pero el historial dice 3, debe marcar sin_verificar (null).
    const derivado = derivarStockCatalogoDesdeHistorial(
      [{ sku: "LOT-CERO", minStock: 1, stockActual: 3, restanteLotes: sumas.get("LOT-CERO") }],
      new Map([["LOT-CERO", 3]]),
    );
    expect(derivado.celdas.get("LOT-CERO")).toBeNull();
    expect(derivado.sinVerificar).toBe(1);
  });
});

const PG_URL = process.env.PG_TEST_URL ?? process.env.PG_TEST_URL_A ?? "";
const hayPG = Boolean(PG_URL);

describe.skipIf(!hayPG)("STOCK-R8 PostgreSQL shared: aislamiento de stock_movements y agregación por tenant", () => {
  const tenantA = randomUUID();
  const tenantB = randomUUID();
  const skuComun = `COMUN-${randomUUID().slice(0, 8).toUpperCase()}`;
  const prevMode = process.env.TENANT_MODE;
  const prevUrl = process.env.TENANT_DATABASE_URL;

  beforeEach(() => {
    resetStore();
    process.env.TENANT_MODE = "shared";
    process.env.TENANT_DATABASE_URL = PG_URL;
  });

  afterEach(async () => {
    const db = getTenantDb(tenantA);
    await db.delete(stockMovements).where(inArray(stockMovements.tenantId, [tenantA, tenantB]));
    await db.delete(stockLots).where(inArray(stockLots.tenantId, [tenantA, tenantB]));
    await db.delete(productCodes).where(inArray(productCodes.tenantId, [tenantA, tenantB]));
    await db.delete(products).where(inArray(products.tenantId, [tenantA, tenantB]));
    await db.delete(tenantCodeSequences).where(inArray(tenantCodeSequences.tenantId, [tenantA, tenantB]));
    if (prevMode === undefined) delete process.env.TENANT_MODE;
    else process.env.TENANT_MODE = prevMode;
    if (prevUrl === undefined) delete process.env.TENANT_DATABASE_URL;
    else process.env.TENANT_DATABASE_URL = prevUrl;
    resetStore();
  });

  it("listarMovimientos, sumarMovimientosPorSkus y GET /api/products?panel=1 aíslan movimientos entre tenants con mismo SKU", async () => {
    const cookieA = registrarDueno(tenantA, "dueno-agg-a");
    const cookieB = registrarDueno(tenantB, "dueno-agg-b");

    const altaA = (await conTenant(tenantA, () =>
      postProducts(ctx("http://x/api/products", { method: "POST", headers: { cookie: cookieA }, body: { sku: skuComun, nombre: "Yerba A", precio_centavos: 1000 } })),
    )) as Response;
    expect(altaA.status).toBe(201);

    const altaB = (await conTenant(tenantB, () =>
      postProducts(ctx("http://x/api/products", { method: "POST", headers: { cookie: cookieB }, body: { sku: skuComun, nombre: "Yerba B", precio_centavos: 2000 } })),
    )) as Response;
    expect(altaB.status).toBe(201);

    const db = getTenantDb(tenantA);
    const loteA = randomUUID();
    const loteB = randomUUID();
    await db.insert(stockLots).values([
      { tenantId: tenantA, id: loteA, sku: skuComun, cantidad: 10, cantidadRestante: 10 },
      { tenantId: tenantB, id: loteB, sku: skuComun, cantidad: 25, cantidadRestante: 25 },
    ]);
    await db.insert(stockMovements).values([
      { tenantId: tenantA, idemKey: `alta-a-${skuComun}`, sku: skuComun, loteId: loteA, delta: 10, tipo: "ALTA" },
      { tenantId: tenantB, idemKey: `alta-b-${skuComun}`, sku: skuComun, loteId: loteB, delta: 25, tipo: "ALTA" },
      { tenantId: tenantB, idemKey: `sob-b-${skuComun}`, sku: skuComun, loteId: null, delta: -3, tipo: "VENTA", motivo: "sobreventa" },
    ]);
    await db.update(products).set({ stockActual: 10 }).where(and(eq(products.tenantId, tenantA), eq(products.sku, skuComun)));
    await db.update(products).set({ stockActual: 25 }).where(and(eq(products.tenantId, tenantB), eq(products.sku, skuComun)));

    // Limpiar espejos en memoria para verificar la lectura real desde Postgres.
    resetStore();
    const cookieA2 = registrarDueno(tenantA, "dueno-agg-a");
    const cookieB2 = registrarDueno(tenantB, "dueno-agg-b");

    const movsA = await conTenant(tenantA, () => listarMovimientos());
    expect(movsA.every((m) => m.idemKey === `alta-a-${skuComun}`)).toBe(true);
    expect(movsA).toHaveLength(1);

    const sumA = await conTenant(tenantA, () => sumarMovimientosPorSkus([skuComun]));
    const sumB = await conTenant(tenantB, () => sumarMovimientosPorSkus([skuComun]));
    expect(sumA.get(skuComun)).toBe(10);
    expect(sumB.get(skuComun)).toBe(25);

    const lotesA = await conTenant(tenantA, () => sumarRestanteLotesPorSkus([skuComun]));
    const lotesB = await conTenant(tenantB, () => sumarRestanteLotesPorSkus([skuComun]));
    expect(lotesA.get(skuComun)).toBe(10);
    expect(lotesB.get(skuComun)).toBe(25);

    const resA = (await conTenant(tenantA, () =>
      getProducts(ctx("http://x/api/products?panel=1", { method: "GET", headers: { cookie: cookieA2 } })),
    )) as Response;
    expect(resA.status).toBe(200);
    const bodyA = (await resA.json()) as { productos: Array<{ sku: string; stock_disponible: number | null }> };
    expect(bodyA.productos.find((p) => p.sku === skuComun)?.stock_disponible).toBe(10);

    const resB = (await conTenant(tenantB, () =>
      getProducts(ctx("http://x/api/products?panel=1", { method: "GET", headers: { cookie: cookieB2 } })),
    )) as Response;
    expect(resB.status).toBe(200);
    const bodyB = (await resB.json()) as { productos: Array<{ sku: string; stock_disponible: number | null }> };
    expect(bodyB.productos.find((p) => p.sku === skuComun)?.stock_disponible).toBe(25);
  });
});
