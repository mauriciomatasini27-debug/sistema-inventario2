import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { ctx } from "./helpers/ctx.js";
import { asegurarBasePrivada } from "./helpers/pg-privada.js";
import { control, resetStore, store } from "../src/lib/store.js";
import { conTenant } from "../src/lib/tenant-mode.js";
import { getTenantDb } from "../src/lib/db.js";
import { crearSesion } from "../src/modules/auth/sesiones.js";
import { altaProducto } from "../src/lib/repos/catalogo.js";
import { productCodes, products } from "../src/db/schema.js";
import {
  costHistory,
  priceAdjustments,
  priceSettings,
  pricingAuditLog,
  productMarkups,
} from "../src/db/schema-precios.js";
import { GET as getSettings, PUT as putSettings } from "../src/pages/api/prices/settings.js";
import { GET as getCosts, POST as postCosts } from "../src/pages/api/prices/costs.js";
import { GET as getMarkups, PUT as putMarkups } from "../src/pages/api/prices/markups.js";
import { POST as postAdjust } from "../src/pages/api/prices/adjustments.js";
import { GET as getProducts, POST as postProducts } from "../src/pages/api/products.js";

const AHORA = new Date();

function modoSingleSinDb() {
  delete process.env.TENANT_MODE;
  delete process.env.TENANT_DATABASE_URL;
  delete process.env["TENANT_DATABASE_URL_tenant-a"];
  delete process.env["TENANT_DATABASE_URL_tenant-b"];
  delete process.env["TENANT_DATABASE_URL_tenant-sin-db"];
}

function sesion(sub: string, tenantId: string | null = null): string {
  const c = crearSesion({ googleSub: sub, tenantId, ahora: AHORA });
  control.sessions.set(c.registro.idHash, {
    idHash: c.registro.idHash,
    googleSub: sub,
    tenantId,
    expiraAt: c.registro.expiraAt,
    expiraAbsoluta: c.registro.expiraAbsoluta,
    lastSeenAt: AHORA.toISOString(),
  });
  return c.idPlano;
}

function registrarUsuario(tenantId: string, sub: string, rol: "dueno" | "empleado") {
  if (!control.tenants.has(tenantId)) {
    control.tenants.set(tenantId, {
      id: tenantId,
      nombreComercio: "Kiosco T1",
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
}

describe("T1 #540 · price_settings, cost_history, product_markups y ajustes (single sin DB)", () => {
  beforeEach(() => {
    modoSingleSinDb();
    resetStore();
  });

  it("comercio sin fila en price_settings lee 30% (3000 bp) y $10 (1000) sin escribir nada; primer guardado crea fila y audita", async () => {
    registrarUsuario("t1", "dueno-1", "dueno");
    const tok = sesion("dueno-1", "t1");
    const headers = { cookie: `__Host-sesion=${tok}` };

    const g1 = (await getSettings(ctx("http://x/api/prices/settings", { method: "GET", headers }))) as Response;
    expect(g1.status).toBe(200);
    const b1 = (await g1.json()) as {
      markup_defecto_bp: number;
      paso_centavos: number;
      existe_fila: boolean;
    };
    expect(b1.markup_defecto_bp).toBe(3000);
    expect(b1.paso_centavos).toBe(1000);
    expect(b1.existe_fila).toBe(false);
    expect(store.priceSettings.size).toBe(0);
    expect(store.pricingAuditLog.length).toBe(0);

    const p1 = (await putSettings(
      ctx("http://x/api/prices/settings", {
        method: "PUT",
        headers,
        body: { markup_defecto_bp: 4500, paso_centavos: 5000, motivo: "margen kiosco" },
      }),
    )) as Response;
    expect(p1.status).toBe(200);
    expect(store.priceSettings.size).toBe(1);
    expect(store.pricingAuditLog.length).toBe(1);
    expect(store.pricingAuditLog[0]?.actor).toBe("dueno-1");
    expect(store.pricingAuditLog[0]?.despues.texto).toContain("markup_bp=4500");

    const g2 = (await getSettings(ctx("http://x/api/prices/settings", { method: "GET", headers }))) as Response;
    const b2 = (await g2.json()) as { markup_defecto_bp: number; paso_centavos: number; existe_fila: boolean };
    expect(b2.markup_defecto_bp).toBe(4500);
    expect(b2.paso_centavos).toBe(5000);
    expect(b2.existe_fila).toBe(true);
  });

  it("permisos por rol y offline: empleado recibe 403 en settings, costs y markups, y costo oculto en panel; dueño offline 403", async () => {
    registrarUsuario("t1", "dueno-1", "dueno");
    registrarUsuario("t1", "emp-1", "empleado");
    const tokEmp = sesion("emp-1", "t1");
    const tokDueno = sesion("dueno-1", "t1");
    const hEmp = { cookie: `__Host-sesion=${tokEmp}` };
    const hDueno = { cookie: `__Host-sesion=${tokDueno}` };

    // Crear producto con costo para comprobar ocultamiento al empleado
    await postProducts(
      ctx("http://x/api/products", {
        method: "POST",
        headers: hDueno,
        body: { sku: "T1-ROL", nombre: "Prod Rol", precio_centavos: 4000, costo_centavos: 2500 },
      }),
    );

    expect(
      ((await getSettings(ctx("http://x/api/prices/settings", { method: "GET", headers: hEmp }))) as Response).status,
    ).toBe(403);
    expect(
      (
        (await putSettings(
          ctx("http://x/api/prices/settings", {
            method: "PUT",
            headers: hEmp,
            body: { markup_defecto_bp: 4000 },
          }),
        )) as Response
      ).status,
    ).toBe(403);
    expect(
      (
        (await putSettings(
          ctx("http://x/api/prices/settings", {
            method: "PUT",
            headers: { ...hDueno, "x-offline-grant": "grant-1" },
            body: { markup_defecto_bp: 4000 },
          }),
        )) as Response
      ).status,
    ).toBe(403);
    expect(store.priceSettings.size).toBe(0);

    // Empleado bloqueado en /api/prices/costs y /api/prices/markups
    expect(
      ((await getCosts(ctx("http://x/api/prices/costs?sku=T1-ROL", { method: "GET", headers: hEmp }))) as Response)
        .status,
    ).toBe(403);
    expect(
      (
        (await postCosts(
          ctx("http://x/api/prices/costs", {
            method: "POST",
            headers: hEmp,
            body: { sku: "T1-ROL", costo_centavos: 2600, precio_vigente_centavos: 4000, motivo: "intruso" },
          }),
        )) as Response
      ).status,
    ).toBe(403);
    expect(
      (
        (await getMarkups(
          ctx("http://x/api/prices/markups?sku=T1-ROL", { method: "GET", headers: hEmp }),
        )) as Response
      ).status,
    ).toBe(403);
    expect(
      (
        (await putMarkups(
          ctx("http://x/api/prices/markups", {
            method: "PUT",
            headers: hEmp,
            body: { sku: "T1-ROL", modo: "markup_fijo", markup_bp: 3000 },
          }),
        )) as Response
      ).status,
    ).toBe(403);

    // Panel GET /api/products?panel=1 oculta costo_referencia_centavos al empleado y lo muestra al dueño
    const gpEmp = (await getProducts(ctx("http://x/api/products?panel=1", { method: "GET", headers: hEmp }))) as Response;
    const bEmp = (await gpEmp.json()) as {
      productos: Array<{ sku: string; costo_referencia_centavos: number | null }>;
    };
    expect(bEmp.productos.find((p) => p.sku === "T1-ROL")?.costo_referencia_centavos).toBeNull();

    const gpDueno = (await getProducts(
      ctx("http://x/api/products?panel=1", { method: "GET", headers: hDueno }),
    )) as Response;
    const bDueno = (await gpDueno.json()) as {
      productos: Array<{ sku: string; costo_referencia_centavos: number | null }>;
    };
    expect(bDueno.productos.find((p) => p.sku === "T1-ROL")?.costo_referencia_centavos).toBe(2500);
  });

  it("POST /api/prices/adjustments normaliza SKU en minúsculas, mueve el precio vigente y audita", async () => {
    registrarUsuario("t1", "dueno-1", "dueno");
    const tok = sesion("dueno-1", "t1");
    const headers = { "Idempotency-Key": "aj-t1-mem-1", cookie: `__Host-sesion=${tok}` };

    await postProducts(
      ctx("http://x/api/products", {
        method: "POST",
        headers: { cookie: `__Host-sesion=${tok}` },
        body: { sku: "T1-LOWER", nombre: "Prod Lower", precio_centavos: 15000 },
      }),
    );

    const r = (await postAdjust(
      ctx("http://x/api/prices/adjustments", {
        method: "POST",
        headers,
        body: {
          tenant_id: "t1",
          direccion: "suba",
          porcentaje: 10,
          vigencia_tipo: "ahora",
          aplica_en: null,
          confirmado: true,
          creado_por: "dueno-1",
          items: [{ sku: "  t1-lower  ", vigente_centavos: 15000 }],
        },
      }),
    )) as Response;
    expect(r.status).toBe(201);
    expect(store.prices.get("T1-LOWER")).toBe(17000);
    expect(store.pricingAuditLog.length).toBe(1);
  });

  it("alta con Costo $0 explícito escribe cost_history y product_markups; sin Costo no escribe cost_history y queda manual", async () => {
    registrarUsuario("t1", "dueno-1", "dueno");
    const tok = sesion("dueno-1", "t1");
    const headers = { cookie: `__Host-sesion=${tok}` };

    const rCero = (await postProducts(
      ctx("http://x/api/products", {
        method: "POST",
        headers,
        body: {
          sku: "T1-COSTO-CERO",
          nombre: "Prod Costo Cero",
          precio_centavos: 2000,
          costo_centavos: 0,
          modo_precio: "markup_fijo",
          markup_bp: 3000,
        },
      }),
    )) as Response;
    expect(rCero.status).toBe(201);
    expect(store.costHistory.filter((c) => c.sku === "T1-COSTO-CERO")).toHaveLength(1);
    expect(store.costHistory.find((c) => c.sku === "T1-COSTO-CERO")?.costoCentavos).toBe(0n);
    expect(store.productMarkups.get("T1-COSTO-CERO")?.modo).toBe("markup_fijo");
    expect(store.productMarkups.get("T1-COSTO-CERO")?.markupBp).toBe(3000);

    const rVacio = (await postProducts(
      ctx("http://x/api/products", {
        method: "POST",
        headers,
        body: {
          sku: "T1-SIN-COSTO",
          nombre: "Prod Sin Costo",
          precio_centavos: 5000,
        },
      }),
    )) as Response;
    expect(rVacio.status).toBe(201);
    expect(store.costHistory.filter((c) => c.sku === "T1-SIN-COSTO")).toHaveLength(0);
    expect(store.productMarkups.get("T1-SIN-COSTO")?.modo).toBe("manual");

    const gc0 = (await getCosts(
      ctx("http://x/api/prices/costs?sku=T1-SIN-COSTO", { method: "GET", headers }),
    )) as Response;
    expect(gc0.status).toBe(200);
    expect(((await gc0.json()) as { costo_referencia_centavos: number }).costo_referencia_centavos).toBe(0);

    await postCosts(
      ctx("http://x/api/prices/costs", {
        method: "POST",
        headers,
        body: { sku: "T1-SIN-COSTO", costo_centavos: 3000, precio_vigente_centavos: 5000, motivo: "compra 1" },
      }),
    );
    await postCosts(
      ctx("http://x/api/prices/costs", {
        method: "POST",
        headers,
        body: { sku: "T1-SIN-COSTO", costo_centavos: 3500, precio_vigente_centavos: 5000, motivo: "compra 2" },
      }),
    );
    const gc2 = (await getCosts(
      ctx("http://x/api/prices/costs?sku=T1-SIN-COSTO", { method: "GET", headers }),
    )) as Response;
    const bCost = (await gc2.json()) as { costo_referencia_centavos: number; historial: unknown[] };
    expect(bCost.costo_referencia_centavos).toBe(3500);
    expect(bCost.historial).toHaveLength(2);

    const gp = (await getProducts(ctx("http://x/api/products?panel=1", { method: "GET", headers }))) as Response;
    expect(gp.status).toBe(200);
    const bodyPanel = (await gp.json()) as {
      productos: Array<{ sku: string; costo_referencia_centavos: number }>;
    };
    expect(bodyPanel.productos.find((p) => p.sku === "T1-SIN-COSTO")?.costo_referencia_centavos).toBe(3500);

    const pm = (await putMarkups(
      ctx("http://x/api/prices/markups", {
        method: "PUT",
        headers,
        body: { sku: "T1-SIN-COSTO", modo: "markup_fijo", markup_bp: 4000 },
      }),
    )) as Response;
    expect(pm.status).toBe(200);
    const gm = (await getMarkups(
      ctx("http://x/api/prices/markups?sku=T1-SIN-COSTO", { method: "GET", headers }),
    )) as Response;
    expect(((await gm.json()) as { modo: string; markup_bp: number }).markup_bp).toBe(4000);
  });

  it("fallo de base de datos en modo multi sin URL responde 503", async () => {
    process.env.TENANT_MODE = "multi";
    delete process.env["TENANT_DATABASE_URL_tenant-sin-db"];
    registrarUsuario("tenant-sin-db", "dueno-503", "dueno");
    const tok = sesion("dueno-503", "tenant-sin-db");
    const headers = { cookie: `__Host-sesion=${tok}` };

    const rSet = (await conTenant("tenant-sin-db", () =>
      getSettings(ctx("http://x/api/prices/settings", { method: "GET", headers })),
    )) as Response;
    expect(rSet.status).toBe(503);

    const rCost = (await conTenant("tenant-sin-db", () =>
      getCosts(ctx("http://x/api/prices/costs?sku=X", { method: "GET", headers })),
    )) as Response;
    expect(rCost.status).toBe(503);

    const rMarkup = (await conTenant("tenant-sin-db", () =>
      getMarkups(ctx("http://x/api/prices/markups?sku=X", { method: "GET", headers })),
    )) as Response;
    expect(rMarkup.status).toBe(503);

    modoSingleSinDb();
  });
});

const hayPG = Boolean(process.env.PG_TEST_URL_A && process.env.PG_TEST_URL_B);
const sufijo = `${Date.now().toString(36)}-${Math.floor(Math.random() * 1e6)}`;

async function fijarMultiPrivada() {
  const urlA = await asegurarBasePrivada("precios_t1_a", process.env.PG_TEST_URL_A ?? "");
  const urlB = await asegurarBasePrivada("precios_t1_b", process.env.PG_TEST_URL_B ?? "");
  process.env.TENANT_MODE = "multi";
  process.env["TENANT_DATABASE_URL_tenant-a"] = urlA;
  process.env["TENANT_DATABASE_URL_tenant-b"] = urlB;
}

describe.skipIf(!hayPG)("T1 #540 · Postgres multi-tenant (transacciones, aislamiento y concurrencia)", () => {
  const skuAj = `T1-AJ-${sufijo}`.toUpperCase();
  const skuAlta = `T1-ALTA-${sufijo}`.toUpperCase();
  const skuVacio = `T1-VAC-${sufijo}`.toUpperCase();
  const skuRollback = `T1-RB-${sufijo}`.toUpperCase();
  const idemKey = `t1-idem-${sufijo}`;

  beforeAll(async () => {
    await fijarMultiPrivada();
    resetStore();
  });

  afterAll(async () => {
    for (const t of ["tenant-a", "tenant-b"]) {
      const db = getTenantDb(t);
      if (!db) continue;
      await db.delete(priceAdjustments).where(eq(priceAdjustments.idempotencyKey, idemKey));
      await db.delete(costHistory).where(eq(costHistory.sku, skuAlta));
      await db.delete(costHistory).where(eq(costHistory.sku, skuRollback));
      await db.delete(productMarkups).where(eq(productMarkups.sku, skuAlta));
      await db.delete(productMarkups).where(eq(productMarkups.sku, skuVacio));
      await db.delete(productMarkups).where(eq(productMarkups.sku, skuRollback));
      await db.delete(productCodes).where(eq(productCodes.sku, skuAj));
      await db.delete(productCodes).where(eq(productCodes.sku, skuAlta));
      await db.delete(productCodes).where(eq(productCodes.sku, skuVacio));
      await db.delete(productCodes).where(eq(productCodes.sku, skuRollback));
      await db.delete(products).where(eq(products.sku, skuAj));
      await db.delete(products).where(eq(products.sku, skuAlta));
      await db.delete(products).where(eq(products.sku, skuVacio));
      await db.delete(products).where(eq(products.sku, skuRollback));
      await db.delete(priceSettings);
    }
    modoSingleSinDb();
    resetStore();
  });

  it("ajuste aplicado con SKU en minúsculas actualiza products.precio_centavos y pricing_audit_log en la misma tx; reintento 409", async () => {
    registrarUsuario("tenant-a", "dueno-pg", "dueno");
    const tok = sesion("dueno-pg", "tenant-a");
    const headers = { "Idempotency-Key": idemKey, cookie: `__Host-sesion=${tok}` };

    await conTenant("tenant-a", async () => {
      await postProducts(
        ctx("http://x/api/products", {
          method: "POST",
          headers: { cookie: `__Host-sesion=${tok}` },
          body: { sku: skuAj, nombre: "Prod Ajuste PG", precio_centavos: 10000 },
        }),
      );
    });

    const r1 = (await conTenant("tenant-a", () =>
      postAdjust(
        ctx("http://x/api/prices/adjustments", {
          method: "POST",
          headers,
          body: {
            tenant_id: "tenant-a",
            direccion: "suba",
            porcentaje: 20,
            vigencia_tipo: "ahora",
            aplica_en: null,
            confirmado: true,
            creado_por: "dueno-pg",
            items: [{ sku: `  ${skuAj.toLowerCase()}  `, vigente_centavos: 10000 }],
          },
        }),
      ),
    )) as Response;
    expect(r1.status).toBe(201);
    const { ajuste_id } = (await r1.json()) as { ajuste_id: string };

    const db = getTenantDb("tenant-a")!;
    const prod = await db.select().from(products).where(eq(products.sku, skuAj)).limit(1);
    expect(prod[0]?.precioCentavos).toBe(12000n);

    const audits = await db.select().from(pricingAuditLog).where(eq(pricingAuditLog.ajusteId, ajuste_id));
    expect(audits).toHaveLength(1);
    expect(audits[0]?.actor).toBe("dueno-pg");

    const r2 = (await conTenant("tenant-a", () =>
      postAdjust(
        ctx("http://x/api/prices/adjustments", {
          method: "POST",
          headers,
          body: {
            tenant_id: "tenant-a",
            direccion: "suba",
            porcentaje: 20,
            vigencia_tipo: "ahora",
            aplica_en: null,
            confirmado: true,
            creado_por: "dueno-pg",
            items: [{ sku: `  ${skuAj.toLowerCase()}  `, vigente_centavos: 10000 }],
          },
        }),
      ),
    )) as Response;
    expect(r2.status).toBe(409);
  });

  it("alta con Costo $0, alta sin Costo y rollback atómico ante fallo dentro de la tx en Postgres", async () => {
    registrarUsuario("tenant-a", "dueno-pg", "dueno");
    const tok = sesion("dueno-pg", "tenant-a");
    const headers = { cookie: `__Host-sesion=${tok}` };

    const r1 = (await conTenant("tenant-a", () =>
      postProducts(
        ctx("http://x/api/products", {
          method: "POST",
          headers,
          body: {
            sku: skuAlta,
            nombre: "Alta Costo 0 PG",
            precio_centavos: 1500,
            costo_centavos: 0,
            modo_precio: "markup_fijo",
            markup_bp: 3000,
          },
        }),
      ),
    )) as Response;
    expect(r1.status).toBe(201);

    const r2 = (await conTenant("tenant-a", () =>
      postProducts(
        ctx("http://x/api/products", {
          method: "POST",
          headers,
          body: {
            sku: skuVacio,
            nombre: "Alta Sin Costo PG",
            precio_centavos: 2500,
          },
        }),
      ),
    )) as Response;
    expect(r2.status).toBe(201);

    const db = getTenantDb("tenant-a")!;
    const ch1 = await db.select().from(costHistory).where(eq(costHistory.sku, skuAlta));
    const pm1 = await db.select().from(productMarkups).where(eq(productMarkups.sku, skuAlta));
    expect(ch1).toHaveLength(1);
    expect(ch1[0]?.costoCentavos).toBe(0n);
    expect(pm1[0]?.modo).toBe("markup_fijo");

    const ch2 = await db.select().from(costHistory).where(eq(costHistory.sku, skuVacio));
    const pm2 = await db.select().from(productMarkups).where(eq(productMarkups.sku, skuVacio));
    expect(ch2).toHaveLength(0);
    expect(pm2[0]?.modo).toBe("manual");

    // Fallo dentro de la tx (overflow int4 en product_photos.bytes) hace rollback completo de products/cost_history/product_markups
    await expect(
      conTenant("tenant-a", () =>
        altaProducto({
          sku: skuRollback,
          nombre: "Rollback PG",
          precioCentavos: 1000,
          sector: "general",
          controlaVencimiento: false,
          costoCentavos: 500,
          modoPrecio: "markup_fijo",
          markupBp: 3000,
          foto: { url: "https://example.com/rb.jpg", ancho: 100, alto: 100, bytes: 2_147_483_648 },
        }),
      ),
    ).rejects.toThrow();

    expect(await db.select().from(products).where(eq(products.sku, skuRollback))).toHaveLength(0);
    expect(await db.select().from(costHistory).where(eq(costHistory.sku, skuRollback))).toHaveLength(0);
    expect(await db.select().from(productMarkups).where(eq(productMarkups.sku, skuRollback))).toHaveLength(0);
  });

  it("price_settings en Postgres: fila perezosa, guardados concurrentes sin duplicar fila y aislamiento tenant-a vs tenant-b", async () => {
    registrarUsuario("tenant-a", "dueno-pg-a", "dueno");
    registrarUsuario("tenant-b", "dueno-pg-b", "dueno");
    const tokA = sesion("dueno-pg-a", "tenant-a");
    const tokB = sesion("dueno-pg-b", "tenant-b");
    const hA = { cookie: `__Host-sesion=${tokA}` };
    const hB = { cookie: `__Host-sesion=${tokB}` };
    const dbA = getTenantDb("tenant-a")!;
    const dbB = getTenantDb("tenant-b")!;
    await dbA.delete(priceSettings);
    await dbB.delete(priceSettings);

    const g1 = (await conTenant("tenant-a", () =>
      getSettings(ctx("http://x/api/prices/settings", { method: "GET", headers: hA })),
    )) as Response;
    expect(g1.status).toBe(200);
    expect(((await g1.json()) as { existe_fila: boolean }).existe_fila).toBe(false);
    expect(await dbA.select().from(priceSettings)).toHaveLength(0);

    // Dos guardados concurrentes en tenant-a convergen en una sola fila por onConflictDoUpdate
    const [p1, p2] = (await Promise.all([
      conTenant("tenant-a", () =>
        putSettings(
          ctx("http://x/api/prices/settings", {
            method: "PUT",
            headers: hA,
            body: { markup_defecto_bp: 3500 },
          }),
        ),
      ),
      conTenant("tenant-a", () =>
        putSettings(
          ctx("http://x/api/prices/settings", {
            method: "PUT",
            headers: hA,
            body: { markup_defecto_bp: 4000 },
          }),
        ),
      ),
    ])) as [Response, Response];
    expect(p1.status).toBe(200);
    expect(p2.status).toBe(200);

    const filasA = await dbA.select().from(priceSettings);
    expect(filasA).toHaveLength(1);
    expect([3500, 4000]).toContain(filasA[0]?.markupDefectoBp);

    // Aislamiento: tenant-b sigue sin fila y ve los valores de fábrica (3000 bp)
    const gB = (await conTenant("tenant-b", () =>
      getSettings(ctx("http://x/api/prices/settings", { method: "GET", headers: hB })),
    )) as Response;
    expect(gB.status).toBe(200);
    const bodyB = (await gB.json()) as { markup_defecto_bp: number; existe_fila: boolean };
    expect(bodyB.markup_defecto_bp).toBe(3000);
    expect(bodyB.existe_fila).toBe(false);
    expect(await dbB.select().from(priceSettings)).toHaveLength(0);
  });
});
