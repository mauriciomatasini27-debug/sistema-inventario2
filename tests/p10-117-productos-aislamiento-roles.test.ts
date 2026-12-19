import { randomUUID } from "node:crypto";
import { and, eq, inArray } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { locations, productCodes, products, tenantCodeSequences } from "../src/db/schema.js";
import { priceAdjustments, pricingAuditLog } from "../src/db/schema-precios.js";
import { getTenantDb } from "../src/lib/db.js";
import { altaUbicacion, listarUbicaciones } from "../src/lib/repos/catalogo.js";
import { control, resetStore, store } from "../src/lib/store.js";
import { conTenant } from "../src/lib/tenant-mode.js";
import { crearSesion } from "../src/modules/auth/sesiones.js";
import { POST as postAdjustments } from "../src/pages/api/prices/adjustments.js";
import { GET as getProducts, PATCH as patchProducts, POST as postProducts } from "../src/pages/api/products.js";
import { ctx } from "./helpers/ctx.js";

const AHORA = new Date();

function modoSingleSinDb() {
  delete process.env.TENANT_MODE;
  delete process.env.TENANT_DATABASE_URL;
  delete process.env["TENANT_DATABASE_URL_tenant-a"];
  delete process.env["TENANT_DATABASE_URL_tenant-b"];
}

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

describe("P10-117 · Roles y auditoría en PATCH /api/products y POST /api/prices/adjustments", () => {
  beforeEach(() => {
    modoSingleSinDb();
    resetStore();
  });

  it("empleado recibe 403 al cambiar precio_centavos vía PATCH /api/products", async () => {
    const cookieDueno = registrarUsuario("t-p10-117", "dueno-117", "dueno");
    const cookieEmp = registrarUsuario("t-p10-117", "emp-117", "empleado");

    const alta = (await postProducts(
      ctx("http://x/api/products", {
        method: "POST",
        headers: { cookie: cookieDueno },
        body: { sku: "COCA-117", nombre: "Coca 500", precio_centavos: 150_000 },
      }),
    )) as Response;
    expect(alta.status).toBe(201);

    const intento = (await patchProducts(
      ctx("http://x/api/products?sku=COCA-117", {
        method: "PATCH",
        headers: { cookie: cookieEmp },
        body: { precio_centavos: 100, rol: "dueno" },
      }),
    )) as Response;
    expect(intento.status).toBe(403);
    expect(store.productos.get("COCA-117")?.precioCentavos).toBe(150_000);
  });

  it("dueno cambia precio_centavos vía PATCH /api/products y audita con su googleSub", async () => {
    const cookieDueno = registrarUsuario("t-p10-117", "dueno-real-117", "dueno");

    await postProducts(
      ctx("http://x/api/products", {
        method: "POST",
        headers: { cookie: cookieDueno },
        body: { sku: "YERBA-117", nombre: "Yerba 1kg", precio_centavos: 400_000 },
      }),
    );

    const patch = (await patchProducts(
      ctx("http://x/api/products?sku=YERBA-117", {
        method: "PATCH",
        headers: { cookie: cookieDueno },
        body: { precio_centavos: 450_000 },
      }),
    )) as Response;
    expect(patch.status).toBe(200);
    expect(store.productos.get("YERBA-117")?.precioCentavos).toBe(450_000);
    const logs = store.pricingAuditLog.filter((l) => l.sku === "YERBA-117");
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({
      actor: "dueno-real-117",
      antes: { texto: "400000" },
      despues: { texto: "450000" },
    });
  });

  it("POST /api/prices/adjustments registra actor desde la sesión e ignora creado_por forjado", async () => {
    const cookieDueno = registrarUsuario("t-adj-117", "dueno-sesion-117", "dueno");
    const r = (await postAdjustments(
      ctx("http://x/api/prices/adjustments", {
        method: "POST",
        headers: { cookie: cookieDueno, "Idempotency-Key": "idem-p10-117-adj" },
        body: {
          tenant_id: "t-adj-117",
          direccion: "suba",
          porcentaje: 10,
          vigencia_tipo: "ahora",
          confirmado: true,
          creado_por: "actor-forjado",
          items: [{ sku: "SKU-ADJ-117", vigente_centavos: 10_000, costo_centavos: 5_000 }],
        },
      }),
    )) as Response;
    expect(r.status).toBe(201);
    const guardado = store.ajustes.get("idem-p10-117-adj");
    expect(guardado).toBeDefined();
    expect(guardado?.creadoPor).toBe("dueno-sesion-117");
  });
});

const PG_URL = process.env.PG_TEST_URL ?? process.env.PG_TEST_URL_A ?? "";
const hayPG = Boolean(PG_URL);

describe.skipIf(!hayPG)("P10-117 PostgreSQL shared: aislamiento multi-tenant con SKU y ubicación repetidos", () => {
  const tenantA = randomUUID();
  const tenantB = randomUUID();
  const skuComun = `7790895${Math.floor(100000 + Math.random() * 899999)}`;
  const prevMode = process.env.TENANT_MODE;
  const prevUrl = process.env.TENANT_DATABASE_URL;

  beforeEach(() => {
    resetStore();
    process.env.TENANT_MODE = "shared";
    process.env.TENANT_DATABASE_URL = PG_URL;
  });

  afterEach(async () => {
    const db = getTenantDb(tenantA);
    await db.delete(pricingAuditLog).where(inArray(pricingAuditLog.tenantId, [tenantA, tenantB]));
    await db.delete(priceAdjustments).where(inArray(priceAdjustments.tenantId, [tenantA, tenantB]));
    await db.delete(productCodes).where(inArray(productCodes.tenantId, [tenantA, tenantB]));
    await db.delete(products).where(inArray(products.tenantId, [tenantA, tenantB]));
    await db.delete(tenantCodeSequences).where(inArray(tenantCodeSequences.tenantId, [tenantA, tenantB]));
    await db.delete(locations).where(inArray(locations.tenantId, [tenantA, tenantB]));
    if (prevMode === undefined) delete process.env.TENANT_MODE;
    else process.env.TENANT_MODE = prevMode;
    if (prevUrl === undefined) delete process.env.TENANT_DATABASE_URL;
    else process.env.TENANT_DATABASE_URL = prevUrl;
    resetStore();
  });

  it("editar precio, nombre, ubicación y mínimos del mismo SKU en B no pisa a A", async () => {
    const cookieA = registrarUsuario(tenantA, "dueno-pg-a-117", "dueno");
    const cookieB = registrarUsuario(tenantB, "dueno-pg-b-117", "dueno");

    const ubA = await conTenant(tenantA, () => altaUbicacion("Heladera P10-117"));
    const ubB = await conTenant(tenantB, () => altaUbicacion("Heladera P10-117"));
    expect(ubA.ok).toBe(true);
    expect(ubB.ok).toBe(true);
    if (!ubA.ok || !ubB.ok) return;

    const listaUbA = await conTenant(tenantA, () => listarUbicaciones());
    expect(listaUbA.some((u) => u.id === ubA.ubicacion.id)).toBe(true);
    expect(listaUbA.some((u) => u.id === ubB.ubicacion.id)).toBe(false);

    const altaA = (await conTenant(tenantA, () =>
      postProducts(
        ctx("http://x/api/products", {
          method: "POST",
          headers: { cookie: cookieA },
          body: {
            sku: skuComun,
            nombre: "Coca A",
            precio_centavos: 100_000,
            location_id: ubA.ubicacion.id,
            min_stock: 10,
          },
        }),
      ),
    )) as Response;
    expect(altaA.status).toBe(201);

    const altaB = (await conTenant(tenantB, () =>
      postProducts(
        ctx("http://x/api/products", {
          method: "POST",
          headers: { cookie: cookieB },
          body: {
            sku: skuComun,
            nombre: "Coca B",
            precio_centavos: 120_000,
            location_id: ubB.ubicacion.id,
            min_stock: 5,
          },
        }),
      ),
    )) as Response;
    expect(altaB.status).toBe(201);

    const patchB = (await conTenant(tenantB, () =>
      patchProducts(
        ctx(`http://x/api/products?sku=${encodeURIComponent(skuComun)}`, {
          method: "PATCH",
          headers: { cookie: cookieB },
          body: {
            nombre: "Coca B Editada",
            precio_centavos: 250_000,
            min_stock: 99,
          },
        }),
      ),
    )) as Response;
    expect(patchB.status).toBe(200);

    const db = getTenantDb(tenantA);
    const filaA = await db
      .select()
      .from(products)
      .where(and(eq(products.tenantId, tenantA), eq(products.sku, skuComun)));
    expect(filaA).toHaveLength(1);
    expect(filaA[0]?.nombre).toBe("Coca A");
    expect(filaA[0]?.precioCentavos).toBe(100_000n);
    expect(filaA[0]?.locationId).toBe(ubA.ubicacion.id);
    expect(filaA[0]?.minStock).toBe(10);

    const panelA = (await conTenant(tenantA, () =>
      getProducts(ctx("http://x/api/products?panel=1", { method: "GET", headers: { cookie: cookieA } })),
    )) as Response;
    expect(panelA.status).toBe(200);
    const bodyA = (await panelA.json()) as { productos: Array<{ sku: string; precioCentavos: number; min_stock: number | null }> };
    const prodA = bodyA.productos.find((p) => p.sku === skuComun);
    expect(prodA).toMatchObject({ precioCentavos: 100_000, min_stock: 10 });

    const auditB = await db
      .select()
      .from(pricingAuditLog)
      .where(and(eq(pricingAuditLog.tenantId, tenantB), eq(pricingAuditLog.sku, skuComun)));
    expect(auditB).toHaveLength(1);
    expect(auditB[0]?.actor).toBe("dueno-pg-b-117");
    expect(auditB[0]?.despues).toEqual({ texto: "250000" });
  });
});
