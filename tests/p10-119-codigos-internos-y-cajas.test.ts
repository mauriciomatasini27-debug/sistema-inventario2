import { randomUUID } from "node:crypto";
import { inArray } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { productCodes, products, tenantCodeSequences } from "../src/db/schema.js";
import { getTenantDb } from "../src/lib/db.js";
import {
  agregarCodigoProducto,
  buscarProductoPorCodigo,
  quitarCodigoProducto,
} from "../src/lib/repos/catalogo.js";
import { control, resetStore, store } from "../src/lib/store.js";
import { conTenant } from "../src/lib/tenant-mode.js";
import { crearSesion } from "../src/modules/auth/sesiones.js";
import { GET as getProducts, POST as postProducts } from "../src/pages/api/products.js";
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

describe("P10-119 · códigos internos correlativos y códigos de caja en memoria", () => {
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

  it("asigna códigos internos 1001/1002 sin SKU ni código y soporta agregar, actualizar y quitar código de caja", async () => {
    const cookieDueno = registrarUsuario("t-cod-mem-119", "dueno-cod-119", "dueno");

    const alta1 = (await postProducts(
      ctx("http://x/api/products", {
        method: "POST",
        headers: { cookie: cookieDueno },
        body: { nombre: "Maní pelado 100g", precio_centavos: 120_000 },
      }),
    )) as Response;
    expect(alta1.status).toBe(201);
    const j1 = (await alta1.json()) as { sku: string; codigo: string | null };
    expect(j1.sku).toBeTruthy();
    expect(j1.codigo).toBe("1001");

    const alta2 = (await postProducts(
      ctx("http://x/api/products", {
        method: "POST",
        headers: { cookie: cookieDueno },
        body: { nombre: "Nueces peladas 100g", precio_centavos: 250_000 },
      }),
    )) as Response;
    expect(alta2.status).toBe(201);
    const j2 = (await alta2.json()) as { sku: string; codigo: string | null };
    expect(j2.codigo).toBe("1002");

    const addCaja = await agregarCodigoProducto(j1.sku, {
      codigo: "CAJA-MANI-12",
      tipo: "caja",
      multiplicador: 12,
    });
    expect(addCaja).toEqual({
      ok: true,
      detalle: { sku: j1.sku, codigo: "CAJA-MANI-12", tipo: "caja", multiplicador: 12 },
    });

    const updCaja = await agregarCodigoProducto(j1.sku, {
      codigo: "CAJA-MANI-12",
      tipo: "caja",
      multiplicador: 24,
    });
    expect(updCaja).toEqual({
      ok: true,
      detalle: { sku: j1.sku, codigo: "CAJA-MANI-12", tipo: "caja", multiplicador: 24 },
    });

    const resMatch = (await getProducts(
      ctx("http://x/api/products?codigo=CAJA-MANI-12", { headers: { cookie: cookieDueno } }),
    )) as Response;
    expect(resMatch.status).toBe(200);
    const jMatch = (await resMatch.json()) as {
      productos: Array<{ sku: string }>;
      codigo_match: { codigo: string; tipo: string; multiplicador: number };
    };
    expect(jMatch.productos[0]?.sku).toBe(j1.sku);
    expect(jMatch.codigo_match).toEqual({ codigo: "CAJA-MANI-12", tipo: "caja", multiplicador: 24 });

    const resLista = (await getProducts(
      ctx("http://x/api/products?panel=1", { headers: { cookie: cookieDueno } }),
    )) as Response;
    const jLista = (await resLista.json()) as {
      productos: Array<{ sku: string; codigo: string | null; codigos: Array<{ codigo: string; tipo: string; multiplicador: number }> }>;
    };
    const item1 = jLista.productos.find((p) => p.sku === j1.sku);
    expect(item1?.codigo).toBe("1001");
    expect(item1?.codigos).toHaveLength(2);

    const quitar = await quitarCodigoProducto(j1.sku, "CAJA-MANI-12");
    expect(quitar).toEqual({ ok: true });
    expect(await buscarProductoPorCodigo("CAJA-MANI-12")).toBeNull();
  });
});

const PG_URL = process.env.PG_TEST_URL ?? process.env.PG_TEST_URL_A ?? "";
const hayPG = Boolean(PG_URL);

describe.skipIf(!hayPG)("P10-119 PostgreSQL shared: secuencias aisladas por tenant y códigos de caja", () => {
  const tenantA = randomUUID();
  const tenantB = randomUUID();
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
    await db.delete(tenantCodeSequences).where(inArray(tenantCodeSequences.tenantId, [tenantA, tenantB]));
    if (prevMode === undefined) delete process.env.TENANT_MODE;
    else process.env.TENANT_MODE = prevMode;
    if (prevUrl === undefined) delete process.env.TENANT_DATABASE_URL;
    else process.env.TENANT_DATABASE_URL = prevUrl;
    resetStore();
  });

  it("secuencia interna arranca en 1001 en ambos tenants y actualizar multiplicador de caja persiste tras cold start", async () => {
    const cookieA = registrarUsuario(tenantA, "dueno-seq-a", "dueno");
    const cookieB = registrarUsuario(tenantB, "dueno-seq-b", "dueno");

    const altaA = (await conTenant(tenantA, () =>
      postProducts(
        ctx("http://x/api/products", {
          method: "POST",
          headers: { cookie: cookieA },
          body: { nombre: "Yerba suelta A", precio_centavos: 300_000 },
        }),
      ),
    )) as Response;
    expect(altaA.status).toBe(201);
    const jA = (await altaA.json()) as { sku: string; codigo: string };
    expect(jA.codigo).toBe("1001");

    const altaB = (await conTenant(tenantB, () =>
      postProducts(
        ctx("http://x/api/products", {
          method: "POST",
          headers: { cookie: cookieB },
          body: { nombre: "Yerba suelta B", precio_centavos: 310_000 },
        }),
      ),
    )) as Response;
    expect(altaB.status).toBe(201);
    const jB = (await altaB.json()) as { sku: string; codigo: string };
    expect(jB.codigo).toBe("1001");

    const codCaja = `CAJA-PG-${Math.floor(100000 + Math.random() * 899999)}`;
    const add1 = await conTenant(tenantA, () =>
      agregarCodigoProducto(jA.sku, { codigo: codCaja, tipo: "caja", multiplicador: 12 }),
    );
    expect(add1.ok).toBe(true);

    // Actualizar el mismo código en el mismo SKU debe persistir el nuevo multiplicador en Postgres.
    const add2 = await conTenant(tenantA, () =>
      agregarCodigoProducto(jA.sku, { codigo: codCaja, tipo: "caja", multiplicador: 24 }),
    );
    expect(add2.ok).toBe(true);

    conTenant(tenantA, () => {
      store.productos.clear();
      store.codigos.clear();
      store.codigosMeta.clear();
    });

    const found = await conTenant(tenantA, () => buscarProductoPorCodigo(codCaja));
    expect(found?.ficha.sku).toBe(jA.sku);
    expect(found?.codigoMatch).toEqual({ codigo: codCaja, tipo: "caja", multiplicador: 24 });

    const notInB = await conTenant(tenantB, () => buscarProductoPorCodigo(codCaja));
    expect(notInB).toBeNull();
  });
});
