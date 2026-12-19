import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  locationAuditLog,
  locations,
  productCodes,
  products,
  stockImports,
  stockLots,
  stockMovements,
  tenantCodeSequences,
} from "../src/db/schema.js";
import { costHistory, productMarkups } from "../src/db/schema-precios.js";
import { getTenantDb } from "../src/lib/db.js";
import { altaProducto, asignarUbicacionMasiva } from "../src/lib/repos/catalogo.js";
import { aplicarImportacionStock } from "../src/lib/repos/importaciones.js";
import { resetStore } from "../src/lib/store.js";
import { conTenant } from "../src/lib/tenant-mode.js";
import { POST as postProducts } from "../src/pages/api/products.js";
import { ctx } from "./helpers/ctx.js";

describe("POST /api/products con Idempotency-Key en modo memoria", () => {
  const prevMode = process.env.TENANT_MODE;
  const prevUrl = process.env.TENANT_DATABASE_URL;

  beforeEach(() => {
    delete process.env.TENANT_MODE;
    delete process.env.TENANT_DATABASE_URL;
    resetStore();
  });

  afterEach(() => {
    if (prevMode === undefined) delete process.env.TENANT_MODE;
    else process.env.TENANT_MODE = prevMode;
    if (prevUrl === undefined) delete process.env.TENANT_DATABASE_URL;
    else process.env.TENANT_DATABASE_URL = prevUrl;
    resetStore();
  });

  it("reintentar un alta sin SKU ni código con la misma Idempotency-Key devuelve 200 con el mismo producto y no duplica", async () => {
    const idemKey = `idem-mem-${randomUUID()}`;
    const r1 = (await postProducts(
      ctx("http://x/api/products", {
        method: "POST",
        headers: { "Idempotency-Key": idemKey },
        body: { nombre: "Alfajor triple", precio_centavos: 1500 },
      }),
    )) as Response;
    expect(r1.status).toBe(201);
    const j1 = (await r1.json()) as { sku: string; codigo: string | null };
    expect(j1.sku).toMatch(/^INT-/);
    expect(j1.codigo).toBe("1001");

    const r2 = (await postProducts(
      ctx("http://x/api/products", {
        method: "POST",
        headers: { "Idempotency-Key": idemKey },
        body: { nombre: "Alfajor triple", precio_centavos: 1500 },
      }),
    )) as Response;
    expect(r2.status).toBe(200);
    const j2 = (await r2.json()) as { sku: string; codigo: string | null };
    expect(j2.sku).toBe(j1.sku);
    expect(j2.codigo).toBe(j1.codigo);
  });
});

const PG_URL = process.env.PG_TEST_URL ?? process.env.PG_TEST_URL_A ?? "";
const hayPG = Boolean(PG_URL);

describe.skipIf(!hayPG)("Catálogo PostgreSQL shared: batching de ubicaciones, importaciones e Idempotency-Key", () => {
  const tenantId = randomUUID();
  const prevMode = process.env.TENANT_MODE;
  const prevUrl = process.env.TENANT_DATABASE_URL;

  beforeEach(() => {
    resetStore();
    process.env.TENANT_MODE = "shared";
    process.env.TENANT_DATABASE_URL = PG_URL;
  });

  afterEach(async () => {
    const db = getTenantDb(tenantId);
    await db.delete(locationAuditLog).where(eq(locationAuditLog.tenantId, tenantId));
    await db.delete(stockMovements).where(eq(stockMovements.tenantId, tenantId));
    await db.delete(stockLots).where(eq(stockLots.tenantId, tenantId));
    await db.delete(stockImports).where(eq(stockImports.tenantId, tenantId));
    await db.delete(costHistory).where(eq(costHistory.tenantId, tenantId));
    await db.delete(productMarkups).where(eq(productMarkups.tenantId, tenantId));
    await db.delete(productCodes).where(eq(productCodes.tenantId, tenantId));
    await db.delete(products).where(eq(products.tenantId, tenantId));
    await db.delete(locations).where(eq(locations.tenantId, tenantId));
    await db.delete(tenantCodeSequences).where(eq(tenantCodeSequences.tenantId, tenantId));
    if (prevMode === undefined) delete process.env.TENANT_MODE;
    else process.env.TENANT_MODE = prevMode;
    if (prevUrl === undefined) delete process.env.TENANT_DATABASE_URL;
    else process.env.TENANT_DATABASE_URL = prevUrl;
    resetStore();
  });

  it("asignarUbicacionMasiva actualiza en lote dentro de una transacción y audita solo cambios reales", async () => {
    const db = getTenantDb(tenantId);
    const locId = randomUUID();
    await db.insert(locations).values({ id: locId, tenantId, nombre: "Góndola Batch", archivada: false });

    const s1 = `PR4-U1-${randomUUID().slice(0, 6).toUpperCase()}`;
    const s2 = `PR4-U2-${randomUUID().slice(0, 6).toUpperCase()}`;
    const s3 = `PR4-U3-${randomUUID().slice(0, 6).toUpperCase()}`;
    await conTenant(tenantId, () =>
      altaProducto({ sku: s1, nombre: "Uno", precioCentavos: 1000, sector: "general", controlaVencimiento: false }),
    );
    await conTenant(tenantId, () =>
      altaProducto({ sku: s2, nombre: "Dos", precioCentavos: 2000, sector: "general", controlaVencimiento: false }),
    );
    await conTenant(tenantId, () =>
      altaProducto({
        sku: s3,
        nombre: "Tres ya asignado",
        precioCentavos: 3000,
        sector: "general",
        controlaVencimiento: false,
        locationId: locId,
      }),
    );

    const res = await conTenant(tenantId, () =>
      asignarUbicacionMasiva({
        locationId: locId,
        skus: [s1, s2, s3, s1, "NO-EXISTE"],
        actor: "dueno-batch",
      }),
    );
    expect(res).toEqual({ ok: true, asignados: 3, no_encontrados: ["NO-EXISTE"] });

    const prods = await db
      .select({ sku: products.sku, locationId: products.locationId })
      .from(products)
      .where(eq(products.tenantId, tenantId));
    expect(prods.every((p) => p.locationId === locId)).toBe(true);

    const logs = await db
      .select({ sku: locationAuditLog.sku, despues: locationAuditLog.despues })
      .from(locationAuditLog)
      .where(eq(locationAuditLog.tenantId, tenantId));
    expect(logs.map((l) => l.sku).sort()).toEqual([s1, s2].sort());
  });

  it("aplicarImportacionStock crea markups y lotes genéricos en lote para múltiples filas nuevas", async () => {
    const db = getTenantDb(tenantId);
    const pref = randomUUID().slice(0, 6).toUpperCase();
    const res = await conTenant(tenantId, () =>
      aplicarImportacionStock({
        idemKey: `imp-batch-${randomUUID()}`,
        archivo: { nombre: "planilla.csv", sha256: "abc123", formato: "csv" },
        creadoPor: "dueno-imp",
        filasValidas: [
          { sku: `IMP-${pref}-1`, nombre: "Arroz", precioCentavos: 1500, cantidad: 10, sector: "almacen" },
          { sku: `IMP-${pref}-2`, nombre: "Fideos", precioCentavos: 1200, cantidad: 20, sector: "almacen" },
          { sku: `IMP-${pref}-3`, nombre: "Aceite", precioCentavos: 3500, cantidad: 5, sector: "almacen" },
        ],
        totalFilas: 3,
        filasError: 0,
      }),
    );
    expect(res.estado).toBe("nueva");

    const markups = await db
      .select({ sku: productMarkups.sku, modo: productMarkups.modo })
      .from(productMarkups)
      .where(eq(productMarkups.tenantId, tenantId));
    expect(markups).toHaveLength(3);
    expect(markups.every((m) => m.modo === "manual")).toBe(true);

    const lotes = await db
      .select({ sku: stockLots.sku, cantidadRestante: stockLots.cantidadRestante })
      .from(stockLots)
      .where(eq(stockLots.tenantId, tenantId));
    expect(lotes).toHaveLength(3);
    const porSku = new Map(lotes.map((l) => [l.sku, l.cantidadRestante]));
    expect(porSku.get(`IMP-${pref}-1`)).toBe(10);
    expect(porSku.get(`IMP-${pref}-2`)).toBe(20);
    expect(porSku.get(`IMP-${pref}-3`)).toBe(5);
  });
});
