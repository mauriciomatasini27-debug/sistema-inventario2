import { randomUUID } from "node:crypto";
import { inArray } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { productCodes, products } from "../src/db/schema.js";
import { getTenantDb } from "../src/lib/db.js";
import { buscarProductoPorCodigo, listarProductos } from "../src/lib/repos/catalogo.js";
import { control, resetStore, store } from "../src/lib/store.js";
import { conTenant } from "../src/lib/tenant-mode.js";
import { crearSesion } from "../src/modules/auth/sesiones.js";
import { GET as getProducts, PATCH as patchProducts, POST as postProducts } from "../src/pages/api/products.js";
import { ctx } from "./helpers/ctx.js";

const AHORA = new Date();

function registrarUsuario(tenantId: string, sub: string, rol: "dueno" | "empleado"): string {
  if (!control.tenants.has(tenantId)) {
    control.tenants.set(tenantId, {
      id: tenantId,
      nombreComercio: `Kiosco ${tenantId.slice(0, 6)}`,
      slug: `kiosco-${tenantId}`,
      estado: "activo",
      plan: "base",
      moneda: "ARS",
      ownerGoogleSub: rol === "dueno" ? sub : "otro-dueno",
      esDemo: false,
    });
  }
  control.memberships.set(`m-${tenantId}-${sub}`, {
    id: `m-${tenantId}-${sub}`,
    tenantId,
    googleSub: sub,
    rol,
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

describe("P10-118 · archivado de productos en memoria", () => {
  const prevUrl = process.env.TENANT_DATABASE_URL;
  const prevMode = process.env.TENANT_MODE;

  beforeEach(() => {
    delete process.env.TENANT_DATABASE_URL;
    delete process.env.TENANT_MODE;
    resetStore();
  });

  afterEach(() => {
    if (prevUrl === undefined) delete process.env.TENANT_DATABASE_URL;
    else process.env.TENANT_DATABASE_URL = prevUrl;
    if (prevMode === undefined) delete process.env.TENANT_MODE;
    else process.env.TENANT_MODE = prevMode;
  });

  it("PATCH /api/products?sku= archiva y desarchiva el producto y GET /api/products refleja el cambio", async () => {
    const cookieDueno = registrarUsuario("t-arch-mem-118", "dueno-arch-118", "dueno");
    const alta = (await postProducts(
      ctx("http://x/api/products", {
        method: "POST",
        headers: { cookie: cookieDueno },
        body: { sku: "FIDEOS-118", nombre: "Fideos 500g", precio_centavos: 180_000 },
      }),
    )) as Response;
    expect(alta.status).toBe(201);

    const archivar = (await patchProducts(
      ctx("http://x/api/products?sku=FIDEOS-118", {
        method: "PATCH",
        headers: { cookie: cookieDueno },
        body: { archivado: true },
      }),
    )) as Response;
    expect(archivar.status).toBe(200);
    const bodyArch = (await archivar.json()) as { archivado: boolean };
    expect(bodyArch.archivado).toBe(true);

    const lista1 = (await getProducts(
      ctx("http://x/api/products", { headers: { cookie: cookieDueno } }),
    )) as Response;
    const items1 = (await lista1.json()) as { productos: Array<{ sku: string; archivado: boolean }> };
    expect(items1.productos.find((p) => p.sku === "FIDEOS-118")?.archivado).toBe(true);

    const desarchivar = (await patchProducts(
      ctx("http://x/api/products?sku=FIDEOS-118", {
        method: "PATCH",
        headers: { cookie: cookieDueno },
        body: { archivado: false },
      }),
    )) as Response;
    expect(desarchivar.status).toBe(200);
    const bodyDes = (await desarchivar.json()) as { archivado: boolean };
    expect(bodyDes.archivado).toBe(false);
  });
});

const PG_URL = process.env.PG_TEST_URL ?? process.env.PG_TEST_URL_A ?? "";
const hayPG = Boolean(PG_URL);

describe.skipIf(!hayPG)("P10-118 PostgreSQL shared: persistencia y aislamiento de products.archivado", () => {
  const tenantA = randomUUID();
  const tenantB = randomUUID();
  const skuComun = `ARCH118-${Math.floor(100000 + Math.random() * 899999)}`;
  const codigoA = `COD-ARCH-${Math.floor(100000 + Math.random() * 899999)}`;
  const prevMode = process.env.TENANT_MODE;
  const prevUrl = process.env.TENANT_DATABASE_URL;

  beforeEach(() => {
    resetStore();
    process.env.TENANT_MODE = "shared";
    process.env.TENANT_DATABASE_URL = PG_URL;
  });

  afterEach(async () => {
    const db = getTenantDb(tenantA);
    await db.delete(productCodes).where(inArray(productCodes.tenantId, [tenantA, tenantB]));
    await db.delete(products).where(inArray(products.tenantId, [tenantA, tenantB]));
    if (prevMode === undefined) delete process.env.TENANT_MODE;
    else process.env.TENANT_MODE = prevMode;
    if (prevUrl === undefined) delete process.env.TENANT_DATABASE_URL;
    else process.env.TENANT_DATABASE_URL = prevUrl;
    resetStore();
  });

  it("archivar un SKU en tenant A persiste tras cold start y no archiva el mismo SKU en tenant B", async () => {
    const cookieA = registrarUsuario(tenantA, "dueno-arch-pg-a", "dueno");
    const cookieB = registrarUsuario(tenantB, "dueno-arch-pg-b", "dueno");

    const altaA = (await conTenant(tenantA, () =>
      postProducts(
        ctx("http://x/api/products", {
          method: "POST",
          headers: { cookie: cookieA },
          body: { sku: skuComun, nombre: "Arroz A", precio_centavos: 150_000, codigo: codigoA },
        }),
      ),
    )) as Response;
    expect(altaA.status).toBe(201);

    const altaB = (await conTenant(tenantB, () =>
      postProducts(
        ctx("http://x/api/products", {
          method: "POST",
          headers: { cookie: cookieB },
          body: { sku: skuComun, nombre: "Arroz B", precio_centavos: 160_000 },
        }),
      ),
    )) as Response;
    expect(altaB.status).toBe(201);

    const patchA = (await conTenant(tenantA, () =>
      patchProducts(
        ctx(`http://x/api/products?sku=${encodeURIComponent(skuComun)}`, {
          method: "PATCH",
          headers: { cookie: cookieA },
          body: { archivado: true },
        }),
      ),
    )) as Response;
    expect(patchA.status).toBe(200);

    // Simula cold start limpiando el espejo en memoria del proceso.
    conTenant(tenantA, () => {
      store.productos.clear();
      store.codigos.clear();
    });
    conTenant(tenantB, () => {
      store.productos.clear();
      store.codigos.clear();
    });

    const listaA = await conTenant(tenantA, () => listarProductos(""));
    const itemA = listaA.fichas.find((f) => f.sku === skuComun);
    expect(itemA?.archivado).toBe(true);

    const porCodigoA = await conTenant(tenantA, () => buscarProductoPorCodigo(codigoA));
    expect(porCodigoA?.ficha.archivado).toBe(true);

    const listaB = await conTenant(tenantB, () => listarProductos(""));
    const itemB = listaB.fichas.find((f) => f.sku === skuComun);
    expect(itemB?.archivado).toBe(false);

    // Desarchiva en tenant A y verifica nuevamente tras cold start.
    const unarchiveA = (await conTenant(tenantA, () =>
      patchProducts(
        ctx(`http://x/api/products?sku=${encodeURIComponent(skuComun)}`, {
          method: "PATCH",
          headers: { cookie: cookieA },
          body: { archivado: false },
        }),
      ),
    )) as Response;
    expect(unarchiveA.status).toBe(200);

    conTenant(tenantA, () => store.productos.clear());
    const listaA2 = await conTenant(tenantA, () => listarProductos(""));
    expect(listaA2.fichas.find((f) => f.sku === skuComun)?.archivado).toBe(false);
  });
});
