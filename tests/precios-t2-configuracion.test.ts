import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { and, eq, inArray } from "drizzle-orm";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { ctx } from "./helpers/ctx.js";
import { control, resetStore, store } from "../src/lib/store.js";
import { conTenant } from "../src/lib/tenant-mode.js";
import { getTenantDb } from "../src/lib/db.js";
import { crearSesion } from "../src/modules/auth/sesiones.js";
import { productCodes, products } from "../src/db/schema.js";
import {
  costHistory,
  priceAdjustments,
  priceSettings,
  pricingAuditLog,
  productMarkups,
} from "../src/db/schema-precios.js";
import { previsualizarRecalculoMarkup } from "../src/modules/pricing/precios.js";
import { GET as getSettings, PUT as putSettings } from "../src/pages/api/prices/settings.js";
import { GET as getRecalc, POST as postRecalc } from "../src/pages/api/prices/recalculate.js";
import { POST as postProducts } from "../src/pages/api/products.js";
import { ENTRADAS_MAS, gruposMasVisibles } from "../src/lib/panel-modulos.js";

const AHORA = new Date();

function modoSingleSinDb() {
  delete process.env.TENANT_MODE;
  delete process.env.TENANT_DATABASE_URL;
  delete process.env["TENANT_DATABASE_URL_tenant-a"];
  delete process.env["TENANT_DATABASE_URL_tenant-b"];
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
      nombreComercio: "Kiosco T2",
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

async function alta(
  headers: Record<string, string>,
  body: {
    sku: string;
    nombre: string;
    precio_centavos: number;
    costo_centavos?: number;
    modo_precio?: "markup_fijo" | "manual";
    markup_bp?: number;
  },
): Promise<Response> {
  return (await postProducts(
    ctx("http://x/api/products", { method: "POST", headers, body }),
  )) as Response;
}

function leerLineas(j: { lineas?: Array<Record<string, unknown>> }) {
  return j.lineas ?? [];
}

describe("T2 #544 · recálculo puro de markup fijo", () => {
  it("incluye markup_fijo (también con costo 0) y omite manual con su motivo", () => {
    const lineas = previsualizarRecalculoMarkup(
      [
        { sku: "A", modo: "markup_fijo", costoCentavos: 10_000n, precioActualCentavos: 12_000n },
        { sku: "B", modo: "manual", costoCentavos: 10_000n, precioActualCentavos: 15_000n },
        { sku: "C", modo: "markup_fijo", costoCentavos: 0n, precioActualCentavos: 500n },
      ],
      3_000,
      1_000n,
    );

    expect(lineas[0]).toMatchObject({ sku: "A", incluido: true, motivo: null, nuevoCentavos: 13_000n });
    expect(lineas[1]).toMatchObject({ sku: "B", incluido: false, motivo: "manual", nuevoCentavos: null });
    expect(lineas[2]).toMatchObject({ sku: "C", incluido: true, nuevoCentavos: 0n });
  });

  it("usa el redondeo hacia arriba y acepta el tope de 1000% del markup por defecto", () => {
    const [redondeo] = previsualizarRecalculoMarkup(
      [{ sku: "R", modo: "markup_fijo", costoCentavos: 10_001n, precioActualCentavos: 0n }],
      3_000,
      1_000n,
    );
    // 10.001 × 1,30 = 13.001,30 -> arriba a $140 (14.000 centavos).
    expect(redondeo?.nuevoCentavos).toBe(14_000n);

    const [tope] = previsualizarRecalculoMarkup(
      [{ sku: "T", modo: "markup_fijo", costoCentavos: 10_000n, precioActualCentavos: 0n }],
      100_000,
      1_000n,
    );
    expect(tope?.nuevoCentavos).toBe(110_000n);
  });

  it("rechaza un markup por defecto fuera de 0,01%–1000%", () => {
    expect(() => previsualizarRecalculoMarkup([], 0, 1_000n)).toThrow();
    expect(() => previsualizarRecalculoMarkup([], 100_001, 1_000n)).toThrow();
  });
});

describe("T2 #544 · configuración y recálculo (single sin DB)", () => {
  beforeEach(() => {
    modoSingleSinDb();
    resetStore();
  });

  it("sin fila en price_settings la previa usa 30% y $10 y no escribe nada", async () => {
    registrarUsuario("t2", "dueno-t2", "dueno");
    const tok = sesion("dueno-t2", "t2");
    const headers = { cookie: `__Host-sesion=${tok}` };

    await alta(headers, {
      sku: "T2-SIN-FILA",
      nombre: "Sin fila",
      precio_centavos: 12_000,
      costo_centavos: 10_000,
      modo_precio: "markup_fijo",
      markup_bp: 3_000,
    });

    const r = (await getRecalc(
      ctx("http://x/api/prices/recalculate", { method: "GET", headers }),
    )) as Response;
    expect(r.status).toBe(200);
    const j = (await r.json()) as {
      markup_defecto_bp: number;
      paso_centavos: number;
      incluidos: number;
      omitidos: number;
      lineas: Array<{ sku: string; nuevo_centavos: number }>;
    };
    expect(j.markup_defecto_bp).toBe(3_000);
    expect(j.paso_centavos).toBe(1_000);
    expect(j.incluidos).toBe(1);
    expect(j.omitidos).toBe(0);
    expect(j.lineas.find((l) => l.sku === "T2-SIN-FILA")?.nuevo_centavos).toBe(13_000);
    expect(store.priceSettings.size).toBe(0);
    expect(store.pricingAuditLog).toHaveLength(0);
  });

  it("previsualiza, exige confirmación e Idempotency-Key y mueve solo los markup_fijo", async () => {
    registrarUsuario("t2", "dueno-t2", "dueno");
    const tok = sesion("dueno-t2", "t2");
    const headers = { cookie: `__Host-sesion=${tok}` };

    await alta(headers, {
      sku: "T2-FIJO",
      nombre: "Producto fijo",
      precio_centavos: 12_000,
      costo_centavos: 10_000,
      modo_precio: "markup_fijo",
      markup_bp: 3_000,
    });
    await alta(headers, {
      sku: "T2-MANUAL",
      nombre: "Producto manual",
      precio_centavos: 9_000,
      costo_centavos: 5_000,
      modo_precio: "manual",
    });
    await alta(headers, {
      sku: "T2-CERO",
      nombre: "Producto costo cero",
      precio_centavos: 1_000,
      costo_centavos: 0,
      modo_precio: "markup_fijo",
      markup_bp: 3_000,
    });

    const ps = (await putSettings(
      ctx("http://x/api/prices/settings", {
        method: "PUT",
        headers,
        body: { markup_defecto_bp: 5_000, paso_centavos: 1_000, motivo: "subir margen" },
      }),
    )) as Response;
    expect(ps.status).toBe(200);

    const preview = (await getRecalc(
      ctx("http://x/api/prices/recalculate", { method: "GET", headers }),
    )) as Response;
    expect(preview.status).toBe(200);
    const pj = (await preview.json()) as {
      incluidos: number;
      omitidos: number;
      lineas: Array<{
        sku: string;
        modo: string;
        incluido: boolean;
        motivo: string | null;
        nuevo_centavos: number | null;
      }>;
    };
    expect(pj.incluidos).toBe(2);
    expect(pj.omitidos).toBe(1);
    expect(pj.lineas.find((l) => l.sku === "T2-FIJO")).toMatchObject({
      incluido: true,
      nuevo_centavos: 15_000,
    });
    expect(pj.lineas.find((l) => l.sku === "T2-CERO")).toMatchObject({
      incluido: true,
      nuevo_centavos: 0,
    });
    expect(pj.lineas.find((l) => l.sku === "T2-MANUAL")).toMatchObject({
      incluido: false,
      motivo: "manual",
      nuevo_centavos: null,
    });

    // Sin confirmación reforzada no aplica nada.
    const sinConfirmar = (await postRecalc(
      ctx("http://x/api/prices/recalculate", {
        method: "POST",
        headers: { ...headers, "Idempotency-Key": "t2-sin-confirmar" },
        body: { confirmado: false },
      }),
    )) as Response;
    expect(sinConfirmar.status).toBe(422);
    expect(store.prices.get("T2-FIJO")).toBe(12_000);

    // Sin Idempotency-Key tampoco.
    const sinKey = (await postRecalc(
      ctx("http://x/api/prices/recalculate", {
        method: "POST",
        headers,
        body: { confirmado: true },
      }),
    )) as Response;
    expect(sinKey.status).toBe(422);
    expect(store.prices.get("T2-FIJO")).toBe(12_000);

    const aplicar = (await postRecalc(
      ctx("http://x/api/prices/recalculate", {
        method: "POST",
        headers: { ...headers, "Idempotency-Key": "t2-mem-1" },
        body: { confirmado: true, motivo: "recalculo de margen" },
      }),
    )) as Response;
    expect(aplicar.status).toBe(201);
    const aj = (await aplicar.json()) as {
      ajuste_id: string;
      recalculados: number;
      omitidos: number;
    };
    expect(aj.recalculados).toBe(2);
    expect(aj.omitidos).toBe(1);

    expect(store.productos.get("T2-FIJO")?.precioCentavos).toBe(15_000);
    expect(store.prices.get("T2-FIJO")).toBe(15_000);
    expect(store.productos.get("T2-CERO")?.precioCentavos).toBe(0);
    expect(store.prices.get("T2-CERO")).toBe(0);
    expect(store.productos.get("T2-MANUAL")?.precioCentavos).toBe(9_000);
    expect(store.prices.get("T2-MANUAL")).toBe(9_000);
    expect(store.ajustes.has("t2-mem-1")).toBe(true);

    const auditoriaRecalculo = store.pricingAuditLog.filter((a) => a.ajusteId === aj.ajuste_id);
    expect(auditoriaRecalculo).toHaveLength(2);
    expect(auditoriaRecalculo.map((a) => a.actor)).toEqual(["dueno-t2", "dueno-t2"]);
    expect(auditoriaRecalculo.some((a) => a.antes.texto === "12000" && a.despues.texto === "15000")).toBe(true);
    expect(auditoriaRecalculo.every((a) => (a.motivo ?? "").includes("recalculo"))).toBe(true);

    // Reintento con la misma clave: 409 y no duplica la auditoría.
    const reintento = (await postRecalc(
      ctx("http://x/api/prices/recalculate", {
        method: "POST",
        headers: { ...headers, "Idempotency-Key": "t2-mem-1" },
        body: { confirmado: true, motivo: "recalculo de margen" },
      }),
    )) as Response;
    expect(reintento.status).toBe(409);
    expect(store.pricingAuditLog.filter((a) => a.ajusteId === aj.ajuste_id)).toHaveLength(2);
  });

  it("empleado recibe 403 y el dueño offline 403 sin mover precios", async () => {
    registrarUsuario("t2", "dueno-t2", "dueno");
    registrarUsuario("t2", "emp-t2", "empleado");
    const tokDueno = sesion("dueno-t2", "t2");
    const tokEmp = sesion("emp-t2", "t2");
    const hDueno = { cookie: `__Host-sesion=${tokDueno}` };
    const hEmp = { cookie: `__Host-sesion=${tokEmp}` };

    await alta(hDueno, {
      sku: "T2-PERM",
      nombre: "Permisos",
      precio_centavos: 12_000,
      costo_centavos: 10_000,
      modo_precio: "markup_fijo",
      markup_bp: 3_000,
    });

    expect(
      ((await getRecalc(ctx("http://x/api/prices/recalculate", { method: "GET", headers: hEmp }))) as Response)
        .status,
    ).toBe(403);
    expect(
      (
        (await postRecalc(
          ctx("http://x/api/prices/recalculate", {
            method: "POST",
            headers: { ...hEmp, "Idempotency-Key": "t2-emp" },
            body: { confirmado: true },
          }),
        )) as Response
      ).status,
    ).toBe(403);

    const offline = (await postRecalc(
      ctx("http://x/api/prices/recalculate", {
        method: "POST",
        headers: { ...hDueno, "Idempotency-Key": "t2-offline", "x-offline-grant": "grant-1" },
        body: { confirmado: true },
      }),
    )) as Response;
    expect(offline.status).toBe(403);
    expect(((await offline.json()) as { error: string }).error).toBe(
      "Necesitás conexión para cambiar la configuración",
    );
    expect(store.prices.get("T2-PERM")).toBe(12_000);
    expect(store.ajustes.size).toBe(0);
  });

  it("ante fallo de DB en modo single cae al respaldo en memoria y recalcula", async () => {
    registrarUsuario("t2-fallback", "dueno-fb", "dueno");
    const tok = sesion("dueno-fb", "t2-fallback");
    const headers = { cookie: `__Host-sesion=${tok}` };

    await alta(headers, {
      sku: "T2-FB-1",
      nombre: "Fallback DB",
      precio_centavos: 12_000,
      costo_centavos: 10_000,
      modo_precio: "markup_fijo",
      markup_bp: 3_000,
    });

    const urlPrevia = process.env.TENANT_DATABASE_URL;
    process.env.TENANT_DATABASE_URL = "postgres://postgres:postgres@127.0.0.1:1/inexistente";
    try {
      const res = (await postRecalc(
        ctx("http://x/api/prices/recalculate", {
          method: "POST",
          headers: { ...headers, "Idempotency-Key": "t2-fb-key" },
          body: { confirmado: true, motivo: "fallback db" },
        }),
      )) as Response;
      expect(res.status).toBe(201);
      const body = (await res.json()) as { ajuste_id: string; recalculados: number };
      expect(body.ajuste_id).toBe("aj-t2-fb-key");
      expect(body.recalculados).toBe(1);
      expect(store.prices.get("T2-FB-1")).toBe(13_000);
    } finally {
      if (urlPrevia === undefined) delete process.env.TENANT_DATABASE_URL;
      else process.env.TENANT_DATABASE_URL = urlPrevia;
    }
  });
});

describe("T2 #544 · navegación y pantalla", () => {
  it("el Dueño ve Configuración en Más y el Empleado no", () => {
    const entrada = ENTRADAS_MAS.find((e) => e.id === "configuracion");
    expect(entrada).toMatchObject({
      label: "Configuración",
      href: "/panel/productos?seccion=precios&sub=reglas",
      grupo: "ajustes",
      soloDueno: true,
    });
    expect(entrada?.indice).toBeUndefined();

    const idsDueno = gruposMasVisibles("dueno").flatMap((g) => g.entradas.map((e) => e.id));
    const idsEmpleado = gruposMasVisibles("empleado").flatMap((g) => g.entradas.map((e) => e.id));
    expect(idsDueno).toContain("configuracion");
    expect(idsEmpleado).not.toContain("configuracion");
  });

  it("la pantalla es solo Dueño y el atajo de /panel/precios no duplica el formulario", () => {
    const raiz = process.cwd();
    const pagina = readFileSync(join(raiz, "src/pages/panel/_secciones/ProductosPreciosReglas.astro"), "utf8");
    expect(pagina).toContain("resolverRolEfectivo");
    expect(pagina).toContain("Necesitás conexión para cambiar la configuración");
    expect(pagina).toContain('fetch("/api/prices/settings"');
    expect(pagina).toContain('fetch("/api/prices/recalculate"');
    expect(pagina).toContain("nombreRequerido: \"RECALCULAR\"");
    expect(pagina).toContain("if (markup) markup.disabled = offline;");
    expect(pagina).toContain("radiosPaso().forEach((r) => {\n      r.disabled = offline;\n    });");

    const precios = readFileSync(join(raiz, "src/pages/panel/_secciones/ProductosPrecios.astro"), "utf8");
    expect(precios).toContain('href="/panel/productos?seccion=precios&sub=reglas"');
    expect(precios).toContain("Configurar porcentaje y redondeo");
    expect(precios).toContain("rolParaNav");
    // El formulario de configuración no se duplica en /panel/precios.
    expect(precios).not.toContain('id="config-markup"');
  });
});

const hayPG = Boolean(process.env.PG_TEST_URL_A && process.env.PG_TEST_URL_B);
const sufijo = `${Date.now().toString(36)}-${Math.floor(Math.random() * 1e6)}`;

// Shared aísla por fila (tenant_id), no por base. Usamos tenants únicos para
// que el recálculo global no toque productos de otros tests en la misma DB.
function fijarShared() {
  process.env.TENANT_MODE = "shared";
  process.env.TENANT_DATABASE_URL = process.env.PG_TEST_URL_A ?? "";
  delete process.env["TENANT_DATABASE_URL_tenant-a"];
  delete process.env["TENANT_DATABASE_URL_tenant-b"];
}

describe.skipIf(!hayPG)("T2 #544 · Postgres (tx, aislamiento por tenant e idempotencia)", () => {
  const tenantA = randomUUID();
  const tenantB = randomUUID();
  const skuFijo = `T2-PG-FIJO-${sufijo}`.toUpperCase();
  const skuManual = `T2-PG-MANUAL-${sufijo}`.toUpperCase();
  const skuOtra = `T2-PG-OTRA-${sufijo}`.toUpperCase();
  const idemKey = `t2-pg-${sufijo}`;

  beforeAll(() => {
    fijarShared();
    resetStore();
  });

  afterAll(async () => {
    const db = getTenantDb(tenantA)!;
    const skusA = [skuFijo, skuManual];
    await db.delete(priceAdjustments).where(eq(priceAdjustments.idempotencyKey, idemKey));
    await db
      .delete(pricingAuditLog)
      .where(and(eq(pricingAuditLog.tenantId, tenantA), inArray(pricingAuditLog.sku, skusA)));
    await db
      .delete(costHistory)
      .where(and(eq(costHistory.tenantId, tenantA), inArray(costHistory.sku, skusA)));
    await db
      .delete(productMarkups)
      .where(and(eq(productMarkups.tenantId, tenantA), inArray(productMarkups.sku, skusA)));
    await db
      .delete(productCodes)
      .where(and(eq(productCodes.tenantId, tenantA), inArray(productCodes.sku, skusA)));
    await db
      .delete(products)
      .where(and(eq(products.tenantId, tenantA), inArray(products.sku, skusA)));
    await db
      .delete(costHistory)
      .where(and(eq(costHistory.tenantId, tenantB), eq(costHistory.sku, skuOtra)));
    await db
      .delete(productMarkups)
      .where(and(eq(productMarkups.tenantId, tenantB), eq(productMarkups.sku, skuOtra)));
    await db
      .delete(productCodes)
      .where(and(eq(productCodes.tenantId, tenantB), eq(productCodes.sku, skuOtra)));
    await db
      .delete(products)
      .where(and(eq(products.tenantId, tenantB), eq(products.sku, skuOtra)));
    await db.delete(priceSettings).where(inArray(priceSettings.tenantId, [tenantA, tenantB]));
    modoSingleSinDb();
    resetStore();
  });

  it("aplica en una tx solo a markup_fijo, aísla el otro tenant y responde 409 al reintento", async () => {
    registrarUsuario(tenantA, "dueno-pg-t2", "dueno");
    registrarUsuario(tenantB, "dueno-pg-t2-b", "dueno");
    const tok = sesion("dueno-pg-t2", tenantA);
    const tokB = sesion("dueno-pg-t2-b", tenantB);
    const headers = { cookie: `__Host-sesion=${tok}` };
    const headersB = { cookie: `__Host-sesion=${tokB}` };
    const db = getTenantDb(tenantA)!;
    await db.delete(priceSettings).where(inArray(priceSettings.tenantId, [tenantA, tenantB]));
    await db.delete(priceAdjustments).where(eq(priceAdjustments.idempotencyKey, idemKey));

    await conTenant(tenantA, async () => {
      await alta(headers, {
        sku: skuFijo,
        nombre: "Fijo PG",
        precio_centavos: 12_000,
        costo_centavos: 10_000,
        modo_precio: "markup_fijo",
        markup_bp: 3_000,
      });
      await alta(headers, {
        sku: skuManual,
        nombre: "Manual PG",
        precio_centavos: 9_000,
        costo_centavos: 5_000,
        modo_precio: "manual",
      });
    });
    // Mismo caso en el otro tenant: si el recálculo se filtrara mal, este markup_fijo cambiaría.
    await conTenant(tenantB, () =>
      alta(headersB, {
        sku: skuOtra,
        nombre: "Otra PG",
        precio_centavos: 7_000,
        costo_centavos: 5_000,
        modo_precio: "markup_fijo",
        markup_bp: 3_000,
      }),
    );

    const ps = (await conTenant(tenantA, () =>
      putSettings(
        ctx("http://x/api/prices/settings", {
          method: "PUT",
          headers,
          body: { markup_defecto_bp: 5_000, paso_centavos: 1_000 },
        }),
      ),
    )) as Response;
    expect(ps.status).toBe(200);

    const r = (await conTenant(tenantA, () =>
      postRecalc(
        ctx("http://x/api/prices/recalculate", {
          method: "POST",
          headers: { ...headers, "Idempotency-Key": idemKey },
          body: { confirmado: true, motivo: "recalculo pg" },
        }),
      ),
    )) as Response;
    expect(r.status).toBe(201);
    const { ajuste_id, recalculados, omitidos } = (await r.json()) as {
      ajuste_id: string;
      recalculados: number;
      omitidos: number;
    };
    expect(recalculados).toBe(1);
    expect(omitidos).toBe(1);

    const fijo = await db
      .select()
      .from(products)
      .where(and(eq(products.tenantId, tenantA), eq(products.sku, skuFijo)));
    const manual = await db
      .select()
      .from(products)
      .where(and(eq(products.tenantId, tenantA), eq(products.sku, skuManual)));
    expect(fijo[0]?.precioCentavos).toBe(15_000n);
    expect(manual[0]?.precioCentavos).toBe(9_000n);

    const ajustes = await db
      .select()
      .from(priceAdjustments)
      .where(eq(priceAdjustments.idempotencyKey, idemKey));
    expect(ajustes).toHaveLength(1);
    expect(ajustes[0]?.estado).toBe("aplicado");
    expect(ajustes[0]?.confirmado).toBe(true);

    const auditoria = await db
      .select()
      .from(pricingAuditLog)
      .where(eq(pricingAuditLog.ajusteId, ajuste_id));
    expect(auditoria).toHaveLength(1);
    expect(auditoria[0]?.actor).toBe("dueno-pg-t2");
    expect(auditoria[0]?.sku).toBe(skuFijo);
    expect(auditoria[0]?.antes).toEqual({ texto: "12000" });
    expect(auditoria[0]?.despues).toEqual({ texto: "15000" });

    // El otro tenant no cambió ni recibió ajustes.
    const otra = await db
      .select()
      .from(products)
      .where(and(eq(products.tenantId, tenantB), eq(products.sku, skuOtra)));
    expect(otra[0]?.precioCentavos).toBe(7_000n);
    expect(
      await db
        .select()
        .from(priceAdjustments)
        .where(and(eq(priceAdjustments.tenantId, tenantB), eq(priceAdjustments.idempotencyKey, idemKey))),
    ).toHaveLength(0);

    const retry = (await conTenant(tenantA, () =>
      postRecalc(
        ctx("http://x/api/prices/recalculate", {
          method: "POST",
          headers: { ...headers, "Idempotency-Key": idemKey },
          body: { confirmado: true, motivo: "recalculo pg" },
        }),
      ),
    )) as Response;
    expect(retry.status).toBe(409);
    expect(
      await db.select().from(priceAdjustments).where(eq(priceAdjustments.idempotencyKey, idemKey)),
    ).toHaveLength(1);
  });
});
