import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { productCodes, productPhotos, products, tenantCodeSequences } from "../src/db/schema.js";
import { costHistory, pricingAuditLog, productMarkups } from "../src/db/schema-precios.js";
import { getTenantDb } from "../src/lib/db.js";
import { actualizarProducto, altaProducto, buscarProductoPorCodigo, listarProductos } from "../src/lib/repos/catalogo.js";
import { leerCostosReferenciaPorSkus, registrarAjuste } from "../src/lib/repos/precios.js";
import { resetStore } from "../src/lib/store.js";
import { conTenant } from "../src/lib/tenant-mode.js";

function modoSingleSinDb() {
  delete process.env.TENANT_MODE;
  delete process.env.TENANT_DATABASE_URL;
}

describe("Catálogo: espejo sincronizado en modo memoria", () => {
  beforeEach(() => {
    modoSingleSinDb();
    resetStore();
  });

  it("registrarAjuste refleja el nuevo precio en listarProductos cuando no hay DB", async () => {
    const alta = await altaProducto({
      sku: "MEM-PRECIO-1",
      nombre: "Fideos",
      precioCentavos: 1000,
      sector: "general",
      controlaVencimiento: false,
    });
    expect(alta.ok).toBe(true);

    const ajuste = await registrarAjuste({
      idempotencyKey: "aj-mem-1",
      direccion: "suba",
      porcentaje: 20,
      vigenciaTipo: "ahora",
      aplicaEn: null,
      confirmado: true,
      online: true,
      creadoPor: "dueno",
      ahoraIso: new Date().toISOString(),
      pasoCentavos: 100n,
      items: [{ sku: "MEM-PRECIO-1", vigenteCentavos: 1000n, costoCentavos: 500n }],
    });
    expect(ajuste.ok).toBe(true);

    const { fichas } = await listarProductos("");
    expect(fichas.find((f) => f.sku === "MEM-PRECIO-1")?.precioCentavos).toBe(1200);
  });
});

const PG_URL = process.env.PG_TEST_URL ?? process.env.PG_TEST_URL_A ?? "";
const hayPG = Boolean(PG_URL);

describe.skipIf(!hayPG)("Catálogo PostgreSQL shared: DB-first y DISTINCT ON en fotos/costos", () => {
  const tenantId = randomUUID();
  const sku = `DBF-${randomUUID().slice(0, 8).toUpperCase()}`;
  const codigo = `7790895${Math.floor(100000 + Math.random() * 899999)}`;
  const prevMode = process.env.TENANT_MODE;
  const prevUrl = process.env.TENANT_DATABASE_URL;

  beforeEach(() => {
    resetStore();
    process.env.TENANT_MODE = "shared";
    process.env.TENANT_DATABASE_URL = PG_URL;
  });

  afterEach(async () => {
    const db = getTenantDb(tenantId);
    await db.delete(pricingAuditLog).where(eq(pricingAuditLog.tenantId, tenantId));
    await db.delete(productMarkups).where(eq(productMarkups.tenantId, tenantId));
    await db.delete(costHistory).where(eq(costHistory.tenantId, tenantId));
    await db.delete(productPhotos).where(eq(productPhotos.tenantId, tenantId));
    await db.delete(productCodes).where(eq(productCodes.tenantId, tenantId));
    await db.delete(products).where(eq(products.tenantId, tenantId));
    await db.delete(tenantCodeSequences).where(eq(tenantCodeSequences.tenantId, tenantId));
    if (prevMode === undefined) delete process.env.TENANT_MODE;
    else process.env.TENANT_MODE = prevMode;
    if (prevUrl === undefined) delete process.env.TENANT_DATABASE_URL;
    else process.env.TENANT_DATABASE_URL = prevUrl;
    resetStore();
  });

  it("Postgres prevalece sobre el espejo en RAM en listar, buscarPorCodigo y actualizarProducto", async () => {
    const alta = await conTenant(tenantId, () =>
      altaProducto({
        sku,
        nombre: "Azúcar",
        precioCentavos: 1000,
        sector: "almacen",
        codigo,
        controlaVencimiento: false,
      }),
    );
    expect(alta.ok).toBe(true);

    // Simular un ajuste externo (o de otra instancia serverless) directo en Postgres mientras la RAM guarda 1000.
    const db = getTenantDb(tenantId);
    await db
      .update(products)
      .set({ precioCentavos: 1500n })
      .where(and(eq(products.tenantId, tenantId), eq(products.sku, sku)));

    const listado = await conTenant(tenantId, () => listarProductos(""));
    expect(listado.fichas.find((f) => f.sku === sku)?.precioCentavos).toBe(1500);

    const porCod = await conTenant(tenantId, () => buscarProductoPorCodigo(codigo));
    expect(porCod?.ficha.precioCentavos).toBe(1500);

    const patch = await conTenant(tenantId, () =>
      actualizarProducto(sku, { precioCentavos: 1800, actor: "dueno-dbf" }),
    );
    expect(patch.ok).toBe(true);

    const auditoria = await db
      .select()
      .from(pricingAuditLog)
      .where(and(eq(pricingAuditLog.tenantId, tenantId), eq(pricingAuditLog.sku, sku)));
    expect(auditoria).toHaveLength(1);
    expect(auditoria[0]?.antes).toEqual({ texto: "1500" });
    expect(auditoria[0]?.despues).toEqual({ texto: "1800" });
  });

  it("DISTINCT ON devuelve la foto más reciente y el costo más reciente por SKU", async () => {
    const sku2 = `DBF2-${randomUUID().slice(0, 8).toUpperCase()}`;
    const codigo2 = `7790895${Math.floor(100000 + Math.random() * 899999)}`;
    const alta = await conTenant(tenantId, () =>
      altaProducto({
        sku: sku2,
        nombre: "Harina",
        precioCentavos: 900,
        sector: "almacen",
        codigo: codigo2,
        controlaVencimiento: false,
      }),
    );
    expect(alta.ok).toBe(true);

    const db = getTenantDb(tenantId);
    const tViejo = new Date("2026-01-01T10:00:00.000Z");
    const tNuevo = new Date("2026-06-01T10:00:00.000Z");

    await db.insert(productPhotos).values([
      { tenantId, sku: sku2, url: "https://cdn.example/vieja.jpg", ancho: 400, alto: 400, bytes: 1000, createdAt: tViejo },
      { tenantId, sku: sku2, url: "https://cdn.example/nueva.jpg", ancho: 400, alto: 400, bytes: 1000, createdAt: tNuevo },
    ]);
    await db.insert(costHistory).values([
      { tenantId, sku: sku2, costoCentavos: 400n, precioVigenteCentavos: 900n, motivo: "alta", creadoPor: "dueno", createdAt: tViejo },
      { tenantId, sku: sku2, costoCentavos: 650n, precioVigenteCentavos: 900n, motivo: "ingreso", creadoPor: "dueno", createdAt: tNuevo },
    ]);

    const listado = await conTenant(tenantId, () => listarProductos(""));
    expect(listado.fichas.find((f) => f.sku === sku2)?.fotoUrl).toBe("https://cdn.example/nueva.jpg");

    const costos = await conTenant(tenantId, () => leerCostosReferenciaPorSkus([sku2]));
    expect(costos.get(sku2)).toBe(650n);
  });
});
