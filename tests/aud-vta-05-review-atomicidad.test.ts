import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { eq, inArray } from "drizzle-orm";
import { products, stockLots, stockMovements } from "../src/db/schema.js";
import { costHistory } from "../src/db/schema-precios.js";
import { getTenantDb } from "../src/lib/db.js";
import { crearAlmacenLotes, crearAlmacenStock } from "../src/lib/repos/_almacen.js";
import { darDeBajaVencidos, crearLote } from "../src/lib/repos/lotes.js";
import { resetStore } from "../src/lib/store.js";
import { conTenant } from "../src/lib/tenant-mode.js";
import { asegurarBasePrivada } from "./helpers/pg-privada.js";
import { filaPg } from "./helpers/pg-tenant-fixture.js";

let fallarMovimiento = false;
let movimientosFallados = 0;
vi.mock("../src/lib/repos/stock.js", async (importOriginal) => {
  const real = await importOriginal<typeof import("../src/lib/repos/stock.js")>();
  return {
    ...real,
    aplicarMovimiento: async (...args: Parameters<typeof real.aplicarMovimiento>) => {
      if (fallarMovimiento) {
        movimientosFallados += 1;
        throw new Error("movimiento falló a propósito");
      }
      return real.aplicarMovimiento(...args);
    },
  };
});

const hayPG = Boolean(process.env.PG_TEST_URL_A);
const sufijo = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e6)}`.replace(/[^a-z0-9]/g, "").slice(0, 10);

describe.skipIf(!hayPG)("P1/P5: baja y alta de Lote con un solo escritor atómico", () => {
  let basePriv = "";
  const skus: string[] = [];
  const keys: string[] = [];
  const ENV = ["TENANT_MODE", "TENANT_DATABASE_URL", "TENANT_DATABASE_URL_tenant-a"] as const;
  let snap: Record<string, string | undefined> = {};

  beforeAll(async () => {
    basePriv = await asegurarBasePrivada("aud_vta_05_review_atom", process.env.PG_TEST_URL_A ?? "");
  });

  afterAll(async () => {
    if (!basePriv) return;
    process.env.TENANT_MODE = "multi";
    process.env["TENANT_DATABASE_URL_tenant-a"] = basePriv;
    await conTenant("tenant-a", async () => {
      const db = getTenantDb();
      if (keys.length > 0) await db.delete(stockMovements).where(inArray(stockMovements.idemKey, keys));
      if (skus.length > 0) {
        await db.delete(costHistory).where(inArray(costHistory.sku, skus));
        await db.delete(stockLots).where(inArray(stockLots.sku, skus));
        await db.delete(products).where(inArray(products.sku, skus));
      }
    });
    for (const k of ENV) delete process.env[k];
  });

  beforeEach(() => {
    snap = Object.fromEntries(ENV.map((k) => [k, process.env[k]]));
    process.env.TENANT_MODE = "multi";
    process.env["TENANT_DATABASE_URL_tenant-a"] = basePriv;
    delete process.env.TENANT_DATABASE_URL;
    fallarMovimiento = false;
    movimientosFallados = 0;
    resetStore();
  });

  afterEach(() => {
    fallarMovimiento = false;
    for (const k of ENV) {
      if (snap[k] === undefined) delete process.env[k];
      else process.env[k] = snap[k];
    }
  });

  async function sembrarVencido(sku: string, cantidad: number): Promise<string> {
    const db = getTenantDb();
    await db.insert(products).values(filaPg({ sku, nombre: sku, precioCentavos: 1000n, stockActual: cantidad }));
    const filas = await db
      .insert(stockLots)
      .values(filaPg({ sku, cantidad, cantidadRestante: cantidad, venceEl: new Date("2020-01-01"), costoCentavos: 100n }))
      .returning({ id: stockLots.id });
    const loteId = filas[0]?.id;
    if (!loteId) throw new Error("lote no creado");
    keys.push(`merma:vencido:${loteId}`);
    crearAlmacenStock().guardar(sku, cantidad);
    crearAlmacenLotes().guardar(loteId, {
      id: loteId,
      sku,
      cantidad,
      cantidadRestante: cantidad,
      venceEl: "2020-01-01T00:00:00.000Z",
      costoCentavos: "100",
    });
    return loteId;
  }

  it("P1: la baja de vencidos deja restante, Stock disponible y MERMA juntos en la base", async () => {
    const sku = `REVP1${sufijo}`.toUpperCase();
    skus.push(sku);
    await conTenant("tenant-a", async () => {
      const db = getTenantDb();
      const loteId = await sembrarVencido(sku, 5);
      const bajas = await darDeBajaVencidos([{ lote_id: loteId, sku, cantidad_restante: 5 }]);
      expect(bajas).toEqual([{ lote_id: loteId, sku, cantidad: 5 }]);
      const lotes = await db.select().from(stockLots).where(eq(stockLots.id, loteId));
      expect(lotes[0]?.cantidadRestante).toBe(0);
      const prod = await db.select({ stock: products.stockActual }).from(products).where(eq(products.sku, sku));
      expect(prod[0]?.stock).toBe(0);
      const movs = await db.select().from(stockMovements).where(eq(stockMovements.idemKey, `merma:vencido:${loteId}`));
      expect(movs).toHaveLength(1);
      expect(movs[0]).toMatchObject({ delta: -5, tipo: "MERMA", motivo: "vencido" });
      expect(crearAlmacenLotes().obtener(loteId)?.cantidadRestante).toBe(0);
      expect(crearAlmacenStock().obtener(sku)).toBe(0);
    });
  });

  it("P1: si falla el movimiento, la baja no deja rastro en memoria ni en la base", async () => {
    const sku = `REVP1F${sufijo}`.toUpperCase();
    skus.push(sku);
    await conTenant("tenant-a", async () => {
      const db = getTenantDb();
      const loteId = await sembrarVencido(sku, 5);
      fallarMovimiento = true;
      await expect(darDeBajaVencidos([{ lote_id: loteId, sku, cantidad_restante: 5 }])).rejects.toThrow("movimiento falló a propósito");
      const lotes = await db.select().from(stockLots).where(eq(stockLots.id, loteId));
      expect(lotes[0]?.cantidadRestante).toBe(5);
      const movs = await db.select().from(stockMovements).where(eq(stockMovements.sku, sku));
      expect(movs).toHaveLength(0);
      expect(crearAlmacenLotes().obtener(loteId)?.cantidadRestante).toBe(5);
      expect(crearAlmacenStock().obtener(sku)).toBe(5);
    });
  });

  it("P1: segunda corrida de darDeBajaVencidos con MERMA ya registrada es idempotente y no vuelve a escribir en stock_lots", async () => {
    const sku = `REVP1ID${sufijo}`.toUpperCase();
    skus.push(sku);
    await conTenant("tenant-a", async () => {
      const db = getTenantDb();
      const loteId = await sembrarVencido(sku, 5);
      const primera = await darDeBajaVencidos([{ lote_id: loteId, sku, cantidad_restante: 5 }]);
      expect(primera).toHaveLength(1);
      await db.update(stockLots).set({ cantidadRestante: 2 }).where(eq(stockLots.id, loteId));
      const segunda = await darDeBajaVencidos([{ lote_id: loteId, sku, cantidad_restante: 5 }]);
      expect(segunda).toEqual([]);
      const lotes = await db.select().from(stockLots).where(eq(stockLots.id, loteId));
      expect(lotes[0]?.cantidadRestante).toBe(2);
    });
  });

  it("P1: aislamiento de Tenant en modo shared impide dar de baja un Lote de otro Comercio", async () => {
    const sku = `REVP1ISO${sufijo}`.toUpperCase();
    skus.push(sku);
    const tenantA = "11111111-1111-4111-8111-111111111111";
    const tenantB = "22222222-2222-4222-8222-222222222222";
    process.env.TENANT_MODE = "shared";
    process.env.TENANT_DATABASE_URL = basePriv;
    let loteDeB = "";
    await conTenant(tenantB, async () => {
      loteDeB = await sembrarVencido(sku, 4);
    });
    const bajasEnA = await conTenant(tenantA, () =>
      darDeBajaVencidos([{ lote_id: loteDeB, sku, cantidad_restante: 4 }]),
    );
    expect(bajasEnA).toEqual([]);
    await conTenant(tenantB, async () => {
      const db = getTenantDb();
      const lotes = await db.select().from(stockLots).where(eq(stockLots.id, loteDeB));
      expect(lotes[0]?.cantidadRestante).toBe(4);
    });
  });

  it("P5: si falla el movimiento, no queda el Lote recién insertado", async () => {
    const sku = `REVP5${sufijo}`.toUpperCase();
    skus.push(sku);
    const key = `rev-p5-alta-${sufijo}`;
    keys.push(key);
    await conTenant("tenant-a", async () => {
      const db = getTenantDb();
      await db.insert(products).values(filaPg({ sku, nombre: sku, precioCentavos: 1000n, stockActual: 0 }));
      fallarMovimiento = true;
      await expect(
        crearLote({ sku, cantidad: 4, venceEl: null, costoCentavos: 100, controlaVencimiento: false, idemKey: key }),
      ).rejects.toThrow();
      expect(movimientosFallados).toBe(1);
      expect(await db.select().from(stockLots).where(eq(stockLots.sku, sku))).toHaveLength(0);
      expect(await db.select().from(stockMovements).where(eq(stockMovements.idemKey, key))).toHaveLength(0);
      expect([...crearAlmacenLotes().comoMapaSoloLectura().values()].some((l) => l.sku === sku)).toBe(false);
      expect(crearAlmacenStock().obtener(sku)).toBeUndefined();
    });
  });

  it("P5: alta de Lote con escritor único actualiza restante, Stock disponible y preserva Costo/Precio de venta", async () => {
    const sku = `REVP5OK${sufijo}`.toUpperCase();
    skus.push(sku);
    const key = `rev-p5-ok-${sufijo}`;
    keys.push(key);
    await conTenant("tenant-a", async () => {
      const db = getTenantDb();
      await db.insert(products).values(filaPg({ sku, nombre: sku, precioCentavos: 1000n, stockActual: 0 }));
      const r = await crearLote({
        sku,
        cantidad: 6,
        venceEl: null,
        costoCentavos: 500,
        controlaVencimiento: false,
        idemKey: key,
        registrarCosto: true,
        actualizarPrecio: true,
        nuevoPrecioCentavos: 1300,
        precioAnteriorCentavos: 1000,
      });
      expect(r.ok).toBe(true);
      if (!r.ok) return;
      const lotes = await db.select().from(stockLots).where(eq(stockLots.id, r.lote.id));
      expect(lotes[0]?.cantidadRestante).toBe(6);
      const prod = await db
        .select({ stock: products.stockActual, precio: products.precioCentavos })
        .from(products)
        .where(eq(products.sku, sku));
      expect(prod[0]?.stock).toBe(6);
      expect(prod[0]?.precio).toBe(1300n);
      const costos = await db.select().from(costHistory).where(eq(costHistory.sku, sku));
      expect(costos).toHaveLength(1);
      expect(costos[0]?.costoCentavos).toBe(500n);
      expect(crearAlmacenLotes().obtener(r.lote.id)?.cantidadRestante).toBe(6);
      expect(crearAlmacenStock().obtener(sku)).toBe(6);
    });
  });
});
