import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { locations, productCodes, productPhotos, products, tenantCodeSequences } from "../src/db/schema.js";
import { costHistory, pricingAuditLog, productMarkups } from "../src/db/schema-precios.js";
import { getTenantDb } from "../src/lib/db.js";
import {
  actualizarProducto,
  agregarCodigoProducto,
  altaProducto,
  buscarProductoPorCodigo,
  listarProductos,
} from "../src/lib/repos/catalogo.js";
import { reemplazarCodigo, type PersistenciaCodigos } from "../src/lib/repos/codigo-producto.js";
import { resetStore, store } from "../src/lib/store.js";
import { conTenant } from "../src/lib/tenant-mode.js";

function modoSingleSinDb() {
  delete process.env.TENANT_MODE;
  delete process.env.TENANT_DATABASE_URL;
  resetStore();
}

describe("Catálogo: códigos y protección de cajas en modo memoria", () => {
  const prevMode = process.env.TENANT_MODE;
  const prevUrl = process.env.TENANT_DATABASE_URL;

  beforeEach(() => {
    modoSingleSinDb();
  });

  afterEach(() => {
    if (prevMode === undefined) delete process.env.TENANT_MODE;
    else process.env.TENANT_MODE = prevMode;
    if (prevUrl === undefined) delete process.env.TENANT_DATABASE_URL;
    else process.env.TENANT_DATABASE_URL = prevUrl;
    resetStore();
  });

  it("reemplazarCodigo detecta 23505 envuelto en error.cause (DrizzleQueryError)", async () => {
    const persistencia: PersistenciaCodigos = {
      async codigoViejo() {
        return null;
      },
      async dueno() {
        return null;
      },
      async borrar() {},
      async guardar() {
        throw new Error("Failed query", { cause: Object.assign(new Error("duplicate key"), { code: "23505" }) });
      },
    };
    const r = await reemplazarCodigo("SKU-WRAP", "COD-WRAP", persistencia);
    expect(r).toEqual({ ok: false, codigo: "CODIGO_DUPLICADO" });
  });

  it("editar o limpiar el código primario nunca borra el código de caja", async () => {
    const alta = await altaProducto({
      sku: "MEM-CAJA-1",
      nombre: "Galletitas",
      precioCentavos: 1500,
      sector: "general",
      controlaVencimiento: false,
      codigo: "7790040123458",
    });
    expect(alta.ok).toBe(true);

    const addCaja = await agregarCodigoProducto("MEM-CAJA-1", {
      codigo: "CAJA-GALL-12",
      tipo: "caja",
      multiplicador: 12,
    });
    expect(addCaja.ok).toBe(true);

    const edit = await actualizarProducto("MEM-CAJA-1", { codigo: "4006381333931" });
    expect(edit.ok).toBe(true);

    expect(await buscarProductoPorCodigo("7790040123458")).toBeNull();
    const matchNuevo = await buscarProductoPorCodigo("4006381333931");
    expect(matchNuevo?.ficha.sku).toBe("MEM-CAJA-1");
    const matchCaja = await buscarProductoPorCodigo("CAJA-GALL-12");
    expect(matchCaja?.ficha.sku).toBe("MEM-CAJA-1");
    expect(matchCaja?.codigoMatch).toEqual({ codigo: "CAJA-GALL-12", tipo: "caja", multiplicador: 12 });

    const limpiar = await actualizarProducto("MEM-CAJA-1", { codigo: "" });
    expect(limpiar.ok).toBe(true);
    expect(await buscarProductoPorCodigo("4006381333931")).toBeNull();
    const matchCajaPostLimpiar = await buscarProductoPorCodigo("CAJA-GALL-12");
    expect(matchCajaPostLimpiar?.codigoMatch).toEqual({ codigo: "CAJA-GALL-12", tipo: "caja", multiplicador: 12 });
  });
});

const PG_URL = process.env.PG_TEST_URL ?? process.env.PG_TEST_URL_A ?? "";
const hayPG = Boolean(PG_URL);

describe.skipIf(!hayPG)("Catálogo PostgreSQL shared: atomicidad en alta, edición y códigos", () => {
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
    await db.delete(pricingAuditLog).where(eq(pricingAuditLog.tenantId, tenantId));
    await db.delete(costHistory).where(eq(costHistory.tenantId, tenantId));
    await db.delete(productMarkups).where(eq(productMarkups.tenantId, tenantId));
    await db.delete(productPhotos).where(eq(productPhotos.tenantId, tenantId));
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

  it("altaProducto persiste todas las columnas en un solo INSERT atómico y clasifica choque concurrente de SKU como SKU_DUPLICADO", async () => {
    const db = getTenantDb(tenantId);
    const locId = randomUUID();
    await db.insert(locations).values({ id: locId, tenantId, nombre: "Depósito PR3", archivada: false });

    const skuFull = `PR3-FULL-${randomUUID().slice(0, 8).toUpperCase()}`;
    const codFull = `PR3F${Math.floor(100000 + Math.random() * 899999)}`;
    const altaFull = await conTenant(tenantId, () =>
      altaProducto({
        sku: skuFull,
        nombre: "Queso cremoso",
        precioCentavos: 8500,
        sector: "general",
        codigo: codFull,
        locationId: locId,
        minStock: 2,
        reorderQty: 6,
        porPeso: true,
        controlaVencimiento: true,
      }),
    );
    expect(altaFull.ok).toBe(true);

    conTenant(tenantId, () => {
      store.productos.clear();
    });
    const { fichas } = await conTenant(tenantId, () => listarProductos(""));
    const ficha = fichas.find((f) => f.sku === skuFull);
    expect(ficha?.locationId).toBe(locId);
    expect(ficha?.minStock).toBe(2);
    expect(ficha?.reorderQty).toBe(6);
    expect(ficha?.porPeso).toBe(true);
    expect(ficha?.controlaVencimiento).toBe(true);

    const skuRace = `PR3-RACE-${randomUUID().slice(0, 8).toUpperCase()}`;
    const codA = `PR3A${Math.floor(100000 + Math.random() * 899999)}`;
    const codB = `PR3B${Math.floor(100000 + Math.random() * 899999)}`;
    const [r1, r2] = await Promise.all([
      conTenant(tenantId, () =>
        altaProducto({ sku: skuRace, nombre: "Carrera A", precioCentavos: 1000, sector: "general", controlaVencimiento: false, codigo: codA }),
      ),
      conTenant(tenantId, () =>
        altaProducto({ sku: skuRace, nombre: "Carrera B", precioCentavos: 1000, sector: "general", controlaVencimiento: false, codigo: codB }),
      ),
    ]);
    const okRes = [r1, r2].filter((r) => r.ok);
    const failRes = [r1, r2].filter((r) => !r.ok);
    expect(okRes).toHaveLength(1);
    expect(failRes).toHaveLength(1);
    expect(failRes[0]?.ok === false && failRes[0].codigo).toBe("SKU_DUPLICADO");
  });

  it("actualizarProducto preserva código de caja, escribe columnas + auditoría en una sola tx y revierte ante código duplicado", async () => {
    const db = getTenantDb(tenantId);
    const skuA = `PR3-ED-A-${randomUUID().slice(0, 6).toUpperCase()}`;
    const skuB = `PR3-ED-B-${randomUUID().slice(0, 6).toUpperCase()}`;
    const codA1 = `PR3EA1${Math.floor(100000 + Math.random() * 899999)}`;
    const codA2 = `PR3EA2${Math.floor(100000 + Math.random() * 899999)}`;
    const codCaja = `CAJAPR3${Math.floor(100000 + Math.random() * 899999)}`;
    const codB = `PR3EB${Math.floor(100000 + Math.random() * 899999)}`;

    const altaA = await conTenant(tenantId, () =>
      altaProducto({ sku: skuA, nombre: "Yerba 500g", precioCentavos: 3000, sector: "general", controlaVencimiento: false, codigo: codA1 }),
    );
    expect(altaA.ok).toBe(true);

    const altaB = await conTenant(tenantId, () =>
      altaProducto({ sku: skuB, nombre: "Mate cocido", precioCentavos: 1800, sector: "general", controlaVencimiento: false, codigo: codB }),
    );
    expect(altaB.ok).toBe(true);

    const addCaja = await conTenant(tenantId, () =>
      agregarCodigoProducto(skuA, { codigo: codCaja, tipo: "caja", multiplicador: 12 }),
    );
    expect(addCaja.ok).toBe(true);

    const editOk = await conTenant(tenantId, () =>
      actualizarProducto(skuA, {
        nombre: "Yerba 500g suave",
        precioCentavos: 3400,
        codigo: codA2,
        minStock: 4,
        reorderQty: 12,
        porPeso: true,
        archivado: true,
        actor: "dueno-pr3",
      }),
    );
    expect(editOk.ok).toBe(true);

    const codsPostEdit = await db
      .select({ codigo: productCodes.codigo, tipo: productCodes.tipo, multiplicador: productCodes.multiplicador })
      .from(productCodes)
      .where(eq(productCodes.sku, skuA));
    expect(codsPostEdit).toEqual(
      expect.arrayContaining([
        { codigo: codA2, tipo: "unidad", multiplicador: 1 },
        { codigo: codCaja, tipo: "caja", multiplicador: 12 },
      ]),
    );
    expect(codsPostEdit).toHaveLength(2);

    const editChoque = await conTenant(tenantId, () =>
      actualizarProducto(skuA, {
        nombre: "No debe guardarse",
        precioCentavos: 9999,
        codigo: codB,
        actor: "dueno-pr3",
      }),
    );
    expect(editChoque).toEqual({ ok: false, codigo: "CODIGO_DUPLICADO", error: "codigo duplicado" });

    const prodDb = await db
      .select({ nombre: products.nombre, precioCentavos: products.precioCentavos })
      .from(products)
      .where(eq(products.sku, skuA));
    expect(prodDb[0]?.nombre).toBe("Yerba 500g suave");
    expect(Number(prodDb[0]?.precioCentavos)).toBe(3400);

    const audits = await db
      .select({ antes: pricingAuditLog.antes, despues: pricingAuditLog.despues })
      .from(pricingAuditLog)
      .where(eq(pricingAuditLog.sku, skuA));
    expect(audits).toHaveLength(1);
    expect(audits[0]).toEqual({ antes: { texto: "3000" }, despues: { texto: "3400" } });
  });
});
