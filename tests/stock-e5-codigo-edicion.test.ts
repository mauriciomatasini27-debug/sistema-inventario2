import { readFileSync } from "node:fs";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { eq, inArray } from "drizzle-orm";
import { ctx } from "./helpers/ctx.js";
import { conTenant } from "../src/lib/tenant-mode.js";
import { control, resetStore, store } from "../src/lib/store.js";
import { getTenantDb } from "../src/lib/db.js";
import { products, productCodes } from "../src/db/schema.js";
import { GET as getProducts, POST as postProducts, PATCH as patchProducts } from "../src/pages/api/products.js";
import { validarCodigoProducto } from "../src/lib/repos/codigo-producto.js";
import { guardarCodigoProducto } from "../src/modules/stock/alta-producto-panel.js";
import { crearSesion } from "../src/modules/auth/sesiones.js";

// STOCK-E5: edición de códigos de un producto existente vía PATCH
// /api/products. El alta ya cubre stock-s19; acá se cubre asignar (con
// normalización), duplicado con 409 y limpiar con cadena vacía.

function tenantConMiembro(tenantId: string, sub: string, rol: "dueno" | "empleado") {
  control.tenants.set(tenantId, {
    id: tenantId,
    nombreComercio: "Kiosco E5",
    slug: "kiosco-e5",
    estado: "activo",
    plan: "basico",
    moneda: "ARS",
    ownerGoogleSub: "dueno-e5",
    esDemo: false,
  });
  const mid = `m-${tenantId}-${sub}`;
  control.memberships.set(mid, { id: mid, tenantId, googleSub: sub, rol, permisos: [], estado: "activo" });
}

function sesionDe(sub: string, tenantId: string | null): string {
  const ahora = new Date();
  const c = crearSesion({ googleSub: sub, tenantId, ahora });
  control.sessions.set(c.registro.idHash, {
    idHash: c.registro.idHash,
    googleSub: sub,
    tenantId,
    expiraAt: c.registro.expiraAt,
    expiraAbsoluta: c.registro.expiraAbsoluta,
    lastSeenAt: ahora.toISOString(),
    reauthAt: ahora.toISOString(),
  });
  return c.idPlano;
}

function fijarMulti() {
  process.env.TENANT_MODE = "multi";
  process.env["TENANT_DATABASE_URL_tenant-a"] = process.env.PG_TEST_URL_A ?? "";
  process.env["TENANT_DATABASE_URL_tenant-b"] = process.env.PG_TEST_URL_B ?? "";
}

function post(url: string, body: unknown, plano?: string) {
  return ctx(url, {
    method: "POST",
    body: body as Record<string, unknown>,
    ...(plano ? { headers: { cookie: `__Host-sesion=${plano}` } } : {}),
  });
}

function patch(url: string, body: unknown, plano?: string) {
  return ctx(url, {
    method: "PATCH",
    body: body as Record<string, unknown>,
    ...(plano ? { headers: { cookie: `__Host-sesion=${plano}` } } : {}),
  });
}

const hayPG = Boolean(process.env.PG_TEST_URL_A && process.env.PG_TEST_URL_B);
const sufijo = `e5${Date.now().toString(36)}${Math.floor(Math.random() * 1e6)}`
  .replace(/[^a-z0-9]/g, "")
  .slice(0, 10);
const skuDe = (letra: string) => `E5${letra}${sufijo}`.toUpperCase().slice(0, 32);
const codDe = (letra: string) => `C5${letra}${sufijo}`.toUpperCase();

describe("STOCK-E5 PATCH codigo en modo memoria", () => {
  beforeEach(() => {
    delete process.env.TENANT_MODE;
    delete process.env.TENANT_DATABASE_URL;
    delete process.env["TENANT_DATABASE_URL_tenant-a"];
    delete process.env["TENANT_DATABASE_URL_tenant-b"];
    resetStore();
  });

  it("asigna el codigo normalizado al almacén", async () => {
    const sku = skuDe("M1");
    const cod = codDe("m1");
    const c = (await postProducts(post("http://x/api/products", { sku, nombre: "Memoria E5", precio_centavos: 100 }))) as Response;
    expect(c.status).toBe(201);
    const p = (await patchProducts(patch(`http://x/api/products?sku=${sku}`, { codigo: cod.toLowerCase() }))) as Response;
    expect(p.status).toBe(200);
    expect(store.codigos.get(cod)).toBe(sku);
  });

  it("codigo tomado por otro producto da 409", async () => {
    const skuA = skuDe("M2");
    const skuB = skuDe("M3");
    const cod = codDe("m2");
    const a = (await postProducts(
      post("http://x/api/products", { sku: skuA, nombre: "Tiene codigo", precio_centavos: 100, codigo: cod }),
    )) as Response;
    expect(a.status).toBe(201);
    const b = (await postProducts(post("http://x/api/products", { sku: skuB, nombre: "Quiere codigo", precio_centavos: 100 }))) as Response;
    expect(b.status).toBe(201);
    const p = (await patchProducts(patch(`http://x/api/products?sku=${skuB}`, { codigo: cod }))) as Response;
    expect(p.status).toBe(409);
    const j = (await p.json()) as { error: string };
    expect(j.error).toBe("codigo duplicado");
    expect(store.codigos.get(cod)).toBe(skuA);
  });

  it("reasignar el mismo codigo al mismo producto no es duplicado", async () => {
    const sku = skuDe("M4");
    const cod = codDe("m4");
    const c = (await postProducts(
      post("http://x/api/products", { sku, nombre: "Propio", precio_centavos: 100, codigo: cod }),
    )) as Response;
    expect(c.status).toBe(201);
    const p = (await patchProducts(patch(`http://x/api/products?sku=${sku}`, { codigo: cod }))) as Response;
    expect(p.status).toBe(200);
  });

  it("al limpiar el codigo, buscar por el codigo viejo ya no devuelve el producto", async () => {
    const sku = skuDe("M5");
    const cod = codDe("m5");
    const alta = (await postProducts(
      post("http://x/api/products", { sku, nombre: "Limpia", precio_centavos: 100, codigo: cod }),
    )) as Response;
    expect(alta.status).toBe(201);

    const antes = (await getProducts(ctx(`http://x/api/products?codigo=${cod}`))) as Response;
    const jsonAntes = (await antes.json()) as { productos: unknown[] };
    expect(jsonAntes.productos).toHaveLength(1);

    const p = (await patchProducts(patch(`http://x/api/products?sku=${sku}`, { codigo: "" }))) as Response;
    expect(p.status).toBe(200);

    const despues = (await getProducts(ctx(`http://x/api/products?codigo=${cod}`))) as Response;
    const jsonDespues = (await despues.json()) as { productos: unknown[] };
    expect(jsonDespues.productos).toEqual([]);
  });
});

describe.skipIf(!hayPG)("STOCK-E5 multi PG: PATCH edita product_codes", () => {
  let plano = "";

  beforeEach(() => {
    resetStore();
    fijarMulti();
    tenantConMiembro("tenant-a", "dueno-e5", "dueno");
    plano = sesionDe("dueno-e5", "tenant-a");
  });

  afterAll(async () => {
    fijarMulti();
    const skus = [skuDe("P1"), skuDe("P2"), skuDe("P3"), skuDe("P4")];
    await conTenant("tenant-a", async () => {
      const db = getTenantDb();
      await db.delete(productCodes).where(inArray(productCodes.sku, skus));
      await db.delete(products).where(inArray(products.sku, skus));
    });
    delete process.env.TENANT_MODE;
    delete process.env["TENANT_DATABASE_URL_tenant-a"];
    delete process.env["TENANT_DATABASE_URL_tenant-b"];
  });

  async function crear(sku: string, extra: Record<string, unknown> = {}) {
    const c = (await conTenant("tenant-a", () =>
      postProducts(post("http://x/api/products", { sku, nombre: `Prod ${sku}`, precio_centavos: 100, ...extra }, plano)),
    )) as Response;
    expect(c.status).toBe(201);
  }

  async function patchear(sku: string, body: Record<string, unknown>) {
    return (await conTenant("tenant-a", () =>
      patchProducts(patch(`http://x/api/products?sku=${sku}`, body, plano)),
    )) as Response;
  }

  async function codigosDe(sku: string) {
    return conTenant("tenant-a", async () =>
      getTenantDb().select({ codigo: productCodes.codigo }).from(productCodes).where(eq(productCodes.sku, sku)),
    );
  }

  it("asigna un codigo nuevo a un producto existente", async () => {
    const sku = skuDe("P1");
    const cod = codDe("p1");
    await crear(sku);
    const p = await patchear(sku, { codigo: cod.toLowerCase() });
    expect(p.status).toBe(200);
    expect(await codigosDe(sku)).toEqual([{ codigo: cod }]);
  });

  it("codigo ya usado por otro producto da 409 y no escribe", async () => {
    const skuA = skuDe("P2");
    const skuB = skuDe("P3");
    const cod = codDe("p2");
    await crear(skuA, { codigo: cod });
    await crear(skuB);
    const previosB = await codigosDe(skuB);
    const p = await patchear(skuB, { codigo: cod });
    expect(p.status).toBe(409);
    const j = (await p.json()) as { error: string };
    expect(j.error).toBe("codigo duplicado");
    expect(await codigosDe(skuA)).toEqual([{ codigo: cod }]);
    expect(await codigosDe(skuB)).toEqual(previosB);
  });

  it("cadena vacia limpia el codigo", async () => {
    const sku = skuDe("P4");
    const cod = codDe("p4");
    await crear(sku, { codigo: cod });
    expect(await codigosDe(sku)).toEqual([{ codigo: cod }]);
    const p = await patchear(sku, { codigo: "" });
    expect(p.status).toBe(200);
    expect(await codigosDe(sku)).toEqual([]);
  });
});

describe("STOCK-E5 validación EAN-8 / EAN-13", () => {
  it("acepta EAN-13 y EAN-8 con dígito verificador válido", () => {
    expect(validarCodigoProducto("7790040123458")).toEqual({ ok: true, codigo: "7790040123458" });
    expect(validarCodigoProducto("4006381333931")).toEqual({ ok: true, codigo: "4006381333931" });
    expect(validarCodigoProducto("73513537")).toEqual({ ok: true, codigo: "73513537" });
  });

  it("rechaza numéricos de 8 o 13 dígitos con dígito verificador inválido", () => {
    expect(validarCodigoProducto("7790040123459")).toEqual({
      ok: false,
      error: "El código EAN-13 tiene un dígito verificador inválido.",
    });
    expect(validarCodigoProducto("73513538")).toEqual({
      ok: false,
      error: "El código EAN-8 tiene un dígito verificador inválido.",
    });
  });

  it("deja pasar códigos internos alfanuméricos, otros largos numéricos y cadena vacía", () => {
    expect(validarCodigoProducto("medialuna-1")).toEqual({ ok: true, codigo: "MEDIALUNA-1" });
    expect(validarCodigoProducto("1234")).toEqual({ ok: true, codigo: "1234" });
    expect(validarCodigoProducto("012345678905")).toEqual({ ok: true, codigo: "012345678905" });
    expect(validarCodigoProducto("   ")).toEqual({ ok: true, codigo: null });
    expect(validarCodigoProducto(undefined)).toEqual({ ok: true, codigo: null });
  });
});

describe("STOCK-E5 /api/products validación EAN y codigo en ?panel=1", () => {
  beforeEach(() => {
    delete process.env.TENANT_MODE;
    delete process.env.TENANT_DATABASE_URL;
    resetStore();
  });

  it("POST /api/products rechaza EAN-13 y EAN-8 con dígito verificador inválido (422)", async () => {
    const res13 = await postProducts(
      post("http://local/api/products", { sku: "EAN-BAD-13", nombre: "Galletitas", precio_centavos: 1000, codigo: "7790040123459" }),
    );
    expect(res13.status).toBe(422);

    const res8 = await postProducts(
      post("http://local/api/products", { sku: "EAN-BAD-8", nombre: "Chicle", precio_centavos: 200, codigo: "73513538" }),
    );
    expect(res8.status).toBe(422);
  });

  it("PATCH /api/products rechaza EAN inválido (422) sin pisar el código anterior", async () => {
    await postProducts(
      post("http://local/api/products", { sku: "EAN-OK", nombre: "Yerba", precio_centavos: 3500, codigo: "7790040123458" }),
    );
    const res = await patchProducts(
      patch("http://local/api/products?sku=EAN-OK", { codigo: "7790040123459" }),
    );
    expect(res.status).toBe(422);

    const busqueda = await getProducts(ctx("http://local/api/products?codigo=7790040123458"));
    const body = (await busqueda.json()) as { productos: { sku: string }[] };
    expect(body.productos.map((p) => p.sku)).toEqual(["EAN-OK"]);
  });

  it("GET /api/products?panel=1 expone codigo por producto y null cuando se limpia", async () => {
    await postProducts(
      post("http://local/api/products", { sku: "P-CON-COD", nombre: "Con código", precio_centavos: 1000, codigo: "7790040123458" }),
    );
    await postProducts(
      post("http://local/api/products", { sku: "P-SIN-COD", nombre: "Sin código", precio_centavos: 1000 }),
    );

    const res1 = await getProducts(ctx("http://local/api/products?panel=1"));
    const j1 = (await res1.json()) as { productos: Array<{ sku: string; codigo?: string | null }> };
    const porSku1 = new Map(j1.productos.map((p) => [p.sku, p.codigo]));
    expect(porSku1.get("P-CON-COD")).toBe("7790040123458");
    expect(porSku1.get("P-SIN-COD")).toBe("1001");

    await patchProducts(patch("http://local/api/products?sku=P-CON-COD", { codigo: "" }));
    const res2 = await getProducts(ctx("http://local/api/products?panel=1"));
    const j2 = (await res2.json()) as { productos: Array<{ sku: string; codigo?: string | null }> };
    const porSku2 = new Map(j2.productos.map((p) => [p.sku, p.codigo]));
    expect(porSku2.get("P-CON-COD")).toBeNull();
  });
});

describe("STOCK-E5 edición y baja inline en panel", () => {
  it("valida EAN antes de enviar y normaliza al guardar o limpiar", async () => {
    let llamadas = 0;
    const falloEan = await guardarCodigoProducto({
      sku: "SKU-1",
      valor: "7790040123459",
      enviar: async () => {
        llamadas += 1;
        return { status: 200, body: {} };
      },
    });
    expect(falloEan).toEqual({ ok: false, error: "El código EAN-13 tiene un dígito verificador inválido." });
    expect(llamadas).toBe(0);

    let enviado = "";
    const okGuardar = await guardarCodigoProducto({
      sku: "SKU-1",
      valor: "  med-1 ",
      enviar: async (_sku, codigo) => {
        enviado = codigo;
        return { status: 200, body: {} };
      },
    });
    expect(enviado).toBe("MED-1");
    expect(okGuardar).toEqual({ ok: true, codigo: "MED-1" });

    const okLimpiar = await guardarCodigoProducto({
      sku: "SKU-1",
      valor: "   ",
      enviar: async (_sku, codigo) => {
        enviado = codigo;
        return { status: 200, body: {} };
      },
    });
    expect(enviado).toBe("");
    expect(okLimpiar).toEqual({ ok: true, codigo: null });
  });

  it("mapea 409 y 422 a mensajes claros para mantener el input abierto", async () => {
    const dup = await guardarCodigoProducto({
      sku: "SKU-1",
      valor: "7790040123458",
      enviar: async () => ({ status: 409, body: { error: "codigo duplicado" } }),
    });
    expect(dup).toEqual({ ok: false, error: "Ese código ya está cargado en otro producto de este comercio." });

    const invalido = await guardarCodigoProducto({
      sku: "SKU-1",
      valor: "INT-1",
      enviar: async () => ({ status: 422, body: { error: "El código EAN-8 tiene un dígito verificador inválido." } }),
    });
    expect(invalido).toEqual({ ok: false, error: "El código EAN-8 tiene un dígito verificador inválido." });
  });

  it("TablaCatalogo y /panel/stock cablean edición/baja inline sin romper el contrato sin fetch", () => {
    const tabla = readFileSync("src/components/panel/TablaCatalogo.tsx", "utf8");
    const stock = readFileSync("src/pages/panel/_secciones/ProductosCatalogo.astro", "utf8");
    expect(tabla).not.toMatch(/\bfetch\s*\(/);
    expect(tabla).not.toContain("/api/products");
    expect(tabla).toContain("Sin código");
    expect(tabla).toContain("Quitar código");
    expect(stock).toContain("registrarEditorCodigo");
    expect(stock).toContain("guardarCodigoProducto");
  });
});
