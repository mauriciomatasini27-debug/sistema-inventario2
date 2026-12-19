import { readFileSync } from "node:fs";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { ctx } from "./helpers/ctx.js";
import { reiniciarAltaCatalogo, sesionDe, tenantConMiembro } from "./helpers/alta-catalogo.js";
import { conTenant } from "../src/lib/tenant-mode.js";
import { resetStore } from "../src/lib/store.js";
import { getTenantDb } from "../src/lib/db.js";
import { products, productCodes } from "../src/db/schema.js";
import { eq } from "drizzle-orm";
import { POST as postProducts } from "../src/pages/api/products.js";
import { nivelStock } from "../src/lib/repos/stock.js";
import { crearAlmacenProductos } from "../src/lib/repos/_almacen.js";
import {
  armarAltaProducto,
  generarSkuInterno,
  mensajeErrorAlta,
  accionSiCodigoDuplicado,
} from "../src/modules/stock/alta-producto-panel.js";

const hayPG = Boolean(process.env.PG_TEST_URL_A && process.env.PG_TEST_URL_B);

describe("STOCK-S19 alta producto panel", () => {
  it("genera SKU interno único sin código", () => {
    const a = generarSkuInterno("entropia-aaa");
    const b = generarSkuInterno("entropia-bbb");
    expect(a).toMatch(/^INT-[A-Z0-9]{8,12}$/);
    expect(a).not.toBe(b);
    const cuerpo = armarAltaProducto({
      nombre: "Yerba",
      precioCentavos: 0,
      entropiaSku: "test-entropia-1",
    });
    expect(cuerpo.sku).toMatch(/^INT-/);
    expect(cuerpo.nombre).toBe("Yerba");
    expect(cuerpo.codigo).toBeUndefined();
  });

  it("usa el código como SKU cuando hay barras", () => {
    const cuerpo = armarAltaProducto({
      nombre: "Gaseosa",
      codigo: "7790123456789",
      precioCentavos: 500,
      entropiaSku: "x",
    });
    expect(cuerpo.sku).toBe("7790123456789");
    expect(cuerpo.codigo).toBe("7790123456789");
  });

  it("mensajes de error en castellano y acción por duplicado", () => {
    expect(mensajeErrorAlta(403, "")).toContain("permiso");
    expect(mensajeErrorAlta(409, "codigo duplicado")).toContain("comercio");
    const abrir = accionSiCodigoDuplicado(409, "codigo duplicado", [{ sku: "SKU-1" }]);
    expect(abrir).toEqual({ tipo: "abrir", sku: "SKU-1", mensaje: expect.any(String) });
  });

  it("spec 433 T1: el panel ofrece Agregar producto sin exigir crear_productos", () => {
    const src = readFileSync("src/pages/panel/_secciones/ProductosCatalogo.astro", "utf8");
    const finFrontmatter = src.indexOf("---", 3) + 3;
    const plantilla = src.slice(finFrontmatter);
    const idxCard = plantilla.indexOf('id="alta-producto-card"');
    expect(idxCard).toBeGreaterThan(-1);
    // La acción y el formulario son incondicionales: si vuelve el gate de
    // permiso sobre el alta, este test se pone rojo.
    expect(plantilla.slice(0, idxCard)).toContain('<option value="agregar">Agregar producto</option>');
    expect(plantilla.slice(0, idxCard)).not.toContain("puedeCrear");
    // El código desconocido (Alta al vuelo) conserva su propio seam.
    expect(plantilla).toContain("Crear producto con este código");
  });

  it("spec 433 US 4: el catálogo sugerido se carga sin gate de crear_productos (rojo si vuelve el gate)", () => {
    const src = readFileSync("src/pages/panel/_secciones/ProductosCatalogo.astro", "utf8");
    expect(src).toContain('id="catalogo-sugerido"');
    expect(src).not.toContain("data-puede-crear");
    expect(src).not.toContain("dataset.puedeCrear");
    const inicio = src.indexOf("const cargarCatalogoSugerido");
    const fin = src.indexOf("const sembrarCatalogoSugerido");
    expect(inicio).toBeGreaterThan(-1);
    expect(fin).toBeGreaterThan(inicio);
    const cargar = src.slice(inicio, fin);
    expect(cargar).toContain('fetch("/api/stock/plantilla")');
    expect(cargar).not.toMatch(/puedeCrear|crear_productos|dataset\./);
  });
});

describe("STOCK-S19 POST /api/products permiso y aislamiento", () => {
  beforeEach(() => {
    reiniciarAltaCatalogo();
  });

  it("spec 433 T1: empleado con permisos por defecto crea Alta de catálogo activa", async () => {
    tenantConMiembro("t-s19", "emp-s19", "empleado", ["registrar_devoluciones"]);
    const plano = sesionDe("emp-s19", "t-s19");
    const r = (await postProducts(
      ctx("http://x/api/products", {
        headers: { cookie: `__Host-sesion=${plano}` },
        // Cuerpo con rol y permisos forjados: la decisión debe venir de la sesión.
        body: {
          sku: "S19-EMP",
          nombre: "Alta del empleado",
          precio_centavos: 1250,
          codigo: "S19-E1",
          rol: "dueno",
          permisos: ["crear_productos"],
        },
      }),
    )) as Response;
    expect(r.status).toBe(201);
    const j = (await r.json()) as { sku: string; nombre: string; precioCentavos: number; estado: string; origen?: string };
    expect(j).toMatchObject({ sku: "S19-EMP", nombre: "Alta del empleado", precioCentavos: 1250, estado: "activo" });
    expect(j.origen).not.toBe("alta_al_vender");
    expect(nivelStock("S19-EMP")).toBe(0);
  });

  it("spec 433 T1: sesión sin membership en el comercio sigue rechazada", async () => {
    tenantConMiembro("t-s19", "dueno-s19", "dueno");
    const plano = sesionDe("visitante-s19", "t-s19");
    const r = (await postProducts(
      ctx("http://x/api/products", {
        headers: { cookie: `__Host-sesion=${plano}` },
        body: { sku: "S19-FUERA", nombre: "Fuera", precio_centavos: 100 },
      }),
    )) as Response;
    expect(r.status).toBe(403);
    expect(nivelStock("S19-FUERA")).toBe(0);
  });

  it("spec 433 T1: nombres inválidos siguen rechazándose sin dejar fila", async () => {
    tenantConMiembro("t-s19-val", "emp-val", "empleado", ["registrar_devoluciones"]);
    const plano = sesionDe("emp-val", "t-s19-val");
    const casos = [
      ["S19-V1", ""],
      ["S19-V2", "   "],
      ["S19-V3", "x".repeat(201)],
    ] as const;
    for (const [sku, nombre] of casos) {
      const r = (await postProducts(
        ctx("http://x/api/products", {
          headers: { cookie: `__Host-sesion=${plano}` },
          body: { sku, nombre, precio_centavos: 100 },
        }),
      )) as Response;
      expect(r.status, `${sku} / ${JSON.stringify(nombre)}`).toBe(422);
      expect(crearAlmacenProductos().contiene(sku), sku).toBe(false);
    }
  });

  it("spec 433 US 27: el mensaje de validación de nombre no cambia con el gate retirado", async () => {
    tenantConMiembro("t-s19-msg", "emp-msg", "empleado", ["registrar_devoluciones"]);
    const plano = sesionDe("emp-msg", "t-s19-msg");
    const requerido = "Too small: expected string to have >=1 characters";
    const largo = "Too big: expected string to have <=200 characters";
    const casos = [
      ["S19-MSG1", "", requerido],
      ["S19-MSG2", "   ", requerido],
      ["S19-MSG3", "x".repeat(201), largo],
    ] as const;
    for (const [sku, nombre, esperado] of casos) {
      const r = (await postProducts(
        ctx("http://x/api/products", {
          headers: { cookie: `__Host-sesion=${plano}` },
          body: { sku, nombre, precio_centavos: 100 },
        }),
      )) as Response;
      expect(r.status, sku).toBe(422);
      const j = (await r.json()) as { error: { fieldErrors: { nombre?: string[] } } };
      expect(j.error.fieldErrors.nombre, sku).toEqual([esperado]);
      expect(crearAlmacenProductos().contiene(sku), sku).toBe(false);
    }
  });

  it("alta sin código en memoria y duplicado en el mismo comercio", async () => {
    const sku = generarSkuInterno("mem-1");
    const ok = (await postProducts(
      ctx("http://x/api/products", {
        body: { sku, nombre: "Primero", precio_centavos: 0, codigo: "COD-S19-A" },
      }),
    )) as Response;
    expect(ok.status).toBe(201);
    const dup = (await postProducts(
      ctx("http://x/api/products", {
        body: { sku: "OTRO-SKU", nombre: "Dup", precio_centavos: 0, codigo: "COD-S19-A" },
      }),
    )) as Response;
    expect(dup.status).toBe(409);
    const j = (await dup.json()) as { error: string };
    expect(j.error).toBe("codigo duplicado");
  });
});

describe.skipIf(!hayPG)("STOCK-S19 multi PG: aislamiento entre comercios", () => {
  const sufijo = `${Date.now().toString(36)}`.toUpperCase();
  const skuCompartido = `S19-${sufijo}`.slice(0, 20);
  const codigoCompartido = `C19-${sufijo}`.slice(0, 20);
  const skuVence = `S19V-${sufijo}`.slice(0, 20);

  beforeEach(() => {
    resetStore();
    process.env.TENANT_MODE = "multi";
    process.env["TENANT_DATABASE_URL_tenant-a"] = process.env.PG_TEST_URL_A ?? "";
    process.env["TENANT_DATABASE_URL_tenant-b"] = process.env.PG_TEST_URL_B ?? "";
  });

  afterAll(async () => {
    await conTenant("tenant-a", async () => {
      const db = getTenantDb();
      await db.delete(productCodes).where(eq(productCodes.codigo, codigoCompartido));
      await db.delete(productCodes).where(eq(productCodes.sku, skuCompartido));
      await db.delete(productCodes).where(eq(productCodes.sku, skuVence));
      await db.delete(products).where(eq(products.sku, skuCompartido));
      await db.delete(products).where(eq(products.sku, skuVence));
    });
    delete process.env.TENANT_MODE;
  });

  it("AUD-FIX-S4: controla_vencimiento del alta se persiste en products", async () => {
    const r = (await conTenant("tenant-a", () =>
      postProducts(
        ctx("http://x/api/products", {
          body: { sku: skuVence, nombre: "Vence", precio_centavos: 100, controla_vencimiento: true },
        }),
      ),
    )) as Response;
    expect(r.status).toBe(201);
    const filas = await conTenant("tenant-a", async () => {
      const db = getTenantDb();
      return db.select({ controla: products.controlaVencimiento }).from(products).where(eq(products.sku, skuVence));
    });
    expect(filas[0]?.controla).toBe(true);
  });

  it("mismo SKU en tenant B no filtra datos de tenant A", async () => {
    await conTenant("tenant-a", () =>
      postProducts(
        ctx("http://x/api/products", {
          body: { sku: skuCompartido, nombre: "Solo A", precio_centavos: 100, codigo: codigoCompartido },
        }),
      ),
    );
    const rB = (await conTenant("tenant-b", () =>
      postProducts(
        ctx("http://x/api/products", {
          body: { sku: skuCompartido, nombre: "Intento B", precio_centavos: 200 },
        }),
      ),
    )) as Response;
    expect([201, 409]).toContain(rB.status);
    if (rB.status === 409) {
      const j = (await rB.json()) as { error: string; nombre?: string };
      expect(j.error).toBe("sku duplicado");
      expect(j.nombre).toBeUndefined();
    }
    const listaB = await conTenant("tenant-b", async () => {
      const db = getTenantDb();
      return db.select({ nombre: products.nombre }).from(products).where(eq(products.sku, skuCompartido));
    });
    expect(listaB.every((f) => f.nombre !== "Solo A")).toBe(true);
  });
});