import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { and, eq, inArray } from "drizzle-orm";
import { products, stockLots, stockMovements } from "../src/db/schema.js";
import { getTenantDb } from "../src/lib/db.js";
import { crearAlmacenLotes, crearAlmacenStock } from "../src/lib/repos/_almacen.js";
import { asegurarLoteGenerico } from "../src/lib/repos/lote-generico.js";
import { resetStore } from "../src/lib/store.js";
import { conTenant } from "../src/lib/tenant-mode.js";
import { ctx } from "./helpers/ctx.js";
import { asegurarBasePrivada } from "./helpers/pg-privada.js";
import { filaPg } from "./helpers/pg-tenant-fixture.js";
import { POST as POSTCounts, PATCH as PATCHCounts } from "../src/pages/api/counts.js";
import { idLoteGenerico } from "../src/modules/inventario/lote-generico.js";

const hayPG = Boolean(process.env.PG_TEST_URL_A);
const sufijo = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e6)}`.replace(/[^a-z0-9]/g, "").slice(0, 10);

describe.skipIf(!hayPG)("P4: conteo con lotes reales en base y espejo en memoria vacío", () => {
  let basePriv = "";
  const skus: string[] = [];
  const keys: string[] = [];
  const ENV = ["TENANT_MODE", "TENANT_DATABASE_URL", "TENANT_DATABASE_URL_tenant-a"] as const;
  let snap: Record<string, string | undefined> = {};

  beforeAll(async () => {
    basePriv = await asegurarBasePrivada("aud_vta_05_review_p4", process.env.PG_TEST_URL_A ?? "");
  });

  afterAll(async () => {
    if (!basePriv) return;
    process.env.TENANT_MODE = "multi";
    process.env["TENANT_DATABASE_URL_tenant-a"] = basePriv;
    delete process.env.TENANT_DATABASE_URL;
    await conTenant("tenant-a", async () => {
      const db = getTenantDb();
      if (keys.length > 0) await db.delete(stockMovements).where(inArray(stockMovements.idemKey, keys));
      if (skus.length > 0) {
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
    resetStore();
  });

  afterEach(() => {
    for (const k of ENV) {
      if (snap[k] === undefined) delete process.env[k];
      else process.env[k] = snap[k];
    }
  });

  async function contarYConfirmar(tenant: string, sku: string, fisico: number, key: string, motivo: string): Promise<void> {
    const creado = (await conTenant(tenant, () =>
      POSTCounts(
        ctx("http://x/api/counts", {
          body: { contado_por: "emp1", lineas: [{ sku, fisico }] },
          headers: { "Idempotency-Key": key },
        }),
      ),
    )) as Response;
    expect(creado.status).toBe(201);
    const { id } = (await creado.json()) as { id: string };
    keys.push(`conteo:${id}:${sku}`);
    const confirmado = (await conTenant(tenant, () =>
      PATCHCounts(
        ctx(`http://x/api/counts?id=${id}`, {
          method: "PATCH",
          body: { rol: "dueno", confirmado_por: "due1", motivo },
        }),
      ),
    )) as Response;
    expect(confirmado.status).toBe(200);
  }

  it("no sienta el Lote genérico con el teórico completo ni deja resto negativo", async () => {
    const sku = `REVP4${sufijo}`.toUpperCase();
    skus.push(sku);
    keys.push(`rev-p4-alta-${sufijo}`);
    await conTenant("tenant-a", async () => {
      const db = getTenantDb();
      await db.insert(products).values(filaPg({ sku, nombre: sku, precioCentavos: 1000n, stockActual: 10, origen: "alta_al_vender" }));
      await db.insert(stockLots).values(
        [6, 4].map((cantidad) => filaPg({ sku, cantidad, cantidadRestante: cantidad, venceEl: null, costoCentavos: 100n })),
      );
      await db.insert(stockMovements).values(filaPg({ idemKey: `rev-p4-alta-${sufijo}`, sku, loteId: null, delta: 10, tipo: "ALTA" }));
    });
    // Reinicio: el espejo de Stock disponible se rehidrató pero el de Lotes está vacío.
    await conTenant("tenant-a", () => {
      crearAlmacenStock().guardar(sku, 10);
    });

    await contarYConfirmar("tenant-a", sku, 9, `rev-p4-count-${sufijo}`, "faltante");

    await conTenant("tenant-a", async () => {
      const db = getTenantDb();
      const lotes = await db.select().from(stockLots).where(eq(stockLots.sku, sku));
      const generico = lotes.find((l) => l.id === idLoteGenerico(sku));
      expect(generico).toBeDefined();
      expect(generico?.cantidadRestante).toBe(0);
      expect(lotes.every((l) => l.cantidadRestante >= 0)).toBe(true);
      expect(lotes.reduce((a, l) => a + l.cantidadRestante, 0)).toBe(9);
      const prod = await db.select({ stock: products.stockActual }).from(products).where(eq(products.sku, sku));
      expect(prod[0]?.stock).toBe(9);
      const movs = await db.select().from(stockMovements).where(eq(stockMovements.sku, sku));
      expect(movs.reduce((a, m) => a + m.delta, 0)).toBe(9);
    });
  });

  it("ajuste negativo multi-lote reparte en FEFO sin dejar negativo el Lote genérico", async () => {
    const sku = `REVP4F${sufijo}`.toUpperCase();
    skus.push(sku);
    keys.push(`rev-p4-fefo-alta-${sufijo}`);
    let idPronto = "";
    let idLejos = "";
    await conTenant("tenant-a", async () => {
      const db = getTenantDb();
      await db.insert(products).values(filaPg({ sku, nombre: sku, precioCentavos: 1000n, stockActual: 10 }));
      const [lejos] = await db
        .insert(stockLots)
        .values(filaPg({ sku, cantidad: 5, cantidadRestante: 5, venceEl: new Date("2027-06-01"), costoCentavos: 100n }))
        .returning({ id: stockLots.id });
      const [pronto] = await db
        .insert(stockLots)
        .values(filaPg({ sku, cantidad: 5, cantidadRestante: 5, venceEl: new Date("2027-01-01"), costoCentavos: 100n }))
        .returning({ id: stockLots.id });
      idPronto = pronto!.id;
      idLejos = lejos!.id;
      await db.insert(stockMovements).values(filaPg({ idemKey: `rev-p4-fefo-alta-${sufijo}`, sku, loteId: null, delta: 10, tipo: "ALTA" }));
    });
    await conTenant("tenant-a", () => {
      crearAlmacenStock().guardar(sku, 10);
    });

    await contarYConfirmar("tenant-a", sku, 3, `rev-p4-fefo-${sufijo}`, "rotura");

    await conTenant("tenant-a", async () => {
      const db = getTenantDb();
      const lotes = await db.select().from(stockLots).where(eq(stockLots.sku, sku));
      expect(lotes.find((l) => l.id === idPronto)?.cantidadRestante).toBe(0);
      expect(lotes.find((l) => l.id === idLejos)?.cantidadRestante).toBe(3);
      expect(lotes.find((l) => l.id === idLoteGenerico(sku))?.cantidadRestante).toBe(0);
      const prod = await db.select({ stock: products.stockActual }).from(products).where(eq(products.sku, sku));
      expect(prod[0]?.stock).toBe(3);
      const movs = await db.select().from(stockMovements).where(eq(stockMovements.sku, sku));
      expect(movs.reduce((a, m) => a + m.delta, 0)).toBe(3);
    });
  });

  it("estado vacío: conteo positivo sin lotes previos crea Lote genérico con la diferencia", async () => {
    const sku = `REVP4V${sufijo}`.toUpperCase();
    skus.push(sku);
    await conTenant("tenant-a", async () => {
      const db = getTenantDb();
      await db.insert(products).values(filaPg({ sku, nombre: sku, precioCentavos: 1000n, stockActual: 0 }));
      crearAlmacenStock().guardar(sku, 0);
    });

    await contarYConfirmar("tenant-a", sku, 3, `rev-p4-vacio-${sufijo}`, "hallazgo");

    await conTenant("tenant-a", async () => {
      const db = getTenantDb();
      const lotes = await db.select().from(stockLots).where(eq(stockLots.sku, sku));
      expect(lotes).toHaveLength(1);
      expect(lotes[0]?.id).toBe(idLoteGenerico(sku));
      expect(lotes[0]?.cantidadRestante).toBe(3);
      const prod = await db.select({ stock: products.stockActual }).from(products).where(eq(products.sku, sku));
      expect(prod[0]?.stock).toBe(3);
    });
  });

  it("aislamiento de Tenant en modo shared: conteo negativo de Comercio A no toca Lotes de Comercio B", async () => {
    const sku = `REVP4ISO${sufijo}`.toUpperCase();
    skus.push(sku);
    const tenantA = "11111111-1111-4111-8111-111111111111";
    const tenantB = "22222222-2222-4222-8222-222222222222";
    process.env.TENANT_MODE = "shared";
    process.env.TENANT_DATABASE_URL = basePriv;
    let loteA = "";
    let loteB = "";
    await conTenant(tenantA, async () => {
      const db = getTenantDb();
      await db.insert(products).values(filaPg({ sku, nombre: sku, precioCentavos: 1000n, stockActual: 5 }));
      const [f] = await db
        .insert(stockLots)
        .values(filaPg({ sku, cantidad: 5, cantidadRestante: 5, venceEl: new Date("2027-06-01"), costoCentavos: 100n }))
        .returning({ id: stockLots.id });
      loteA = f!.id;
      crearAlmacenStock().guardar(sku, 5);
    });
    await conTenant(tenantB, async () => {
      const db = getTenantDb();
      await db.insert(products).values(filaPg({ sku, nombre: sku, precioCentavos: 1000n, stockActual: 5 }));
      const [f] = await db
        .insert(stockLots)
        .values(filaPg({ sku, cantidad: 5, cantidadRestante: 5, venceEl: new Date("2026-12-01"), costoCentavos: 100n }))
        .returning({ id: stockLots.id });
      loteB = f!.id;
      crearAlmacenStock().guardar(sku, 5);
    });

    await contarYConfirmar(tenantA, sku, 3, `rev-p4-iso-${sufijo}`, "faltante");

    await conTenant(tenantA, async () => {
      const db = getTenantDb();
      const [fa] = await db.select().from(stockLots).where(and(eq(stockLots.tenantId, tenantA), eq(stockLots.id, loteA)));
      const [fb] = await db.select().from(stockLots).where(and(eq(stockLots.tenantId, tenantB), eq(stockLots.id, loteB)));
      expect(fa?.cantidadRestante).toBe(3);
      expect(fb?.cantidadRestante).toBe(5);
    });
  });

  it("fallo de base: asegurarLoteGenerico no espeja el Lote genérico en memoria si Postgres falla", async () => {
    const sku = `REVP4ERR${sufijo}`.toUpperCase();
    const txFalla = {
      select: () => ({
        from: () => ({
          where: async () => {
            throw new Error("base caída");
          },
        }),
      }),
      insert: () => {
        throw new Error("no debería insertar");
      },
    } as unknown as Parameters<typeof asegurarLoteGenerico>[1];

    await expect(conTenant("tenant-a", () => asegurarLoteGenerico(sku, txFalla, 10))).rejects.toThrow("base caída");
    await conTenant("tenant-a", () => {
      expect(crearAlmacenLotes().contiene(idLoteGenerico(sku))).toBe(false);
    });
  });
});
