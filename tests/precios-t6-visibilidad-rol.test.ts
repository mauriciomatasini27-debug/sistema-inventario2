import { createHash } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import { ctx } from "./helpers/ctx.js";
import { control, resetStore, store } from "../src/lib/store.js";
import { crearSesion } from "../src/modules/auth/sesiones.js";
import { POST as postProducts, GET as getProducts } from "../src/pages/api/products.js";
import { POST as previewImportar } from "../src/pages/api/stock/importar/preview.js";
import { POST as confirmarImportar } from "../src/pages/api/stock/importar/confirmar.js";
import { sembrarProductosRubro } from "../src/lib/repos/siembra-productos.js";
import {
  columnasCatalogo,
  etiquetaColumna,
  recargoTexto,
  type ColumnaCatalogo,
} from "../src/lib/catalogo-panel.js";
import { fichaProducto } from "../src/modules/pricing/precios.js";
import { ENTRADAS_MAS, gruposMasVisibles, indicePanel } from "../src/lib/panel-modulos.js";

const AHORA = new Date("2026-12-01T12:00:00.000Z");

function modoSingleSinDb(): void {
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
      nombreComercio: "Kiosco T6",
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

function sha256Texto(texto: string): string {
  return createHash("sha256").update(Buffer.from(texto, "utf8")).digest("hex");
}

function formCsv(texto: string): FormData {
  const fd = new FormData();
  fd.append("archivo", new Blob([texto], { type: "text/csv" }), "stock.csv");
  return fd;
}

type ConfirmJson = { filas_nuevas: number; filas_importadas: number };

describe("T6 #543 · columnas por rol", () => {
  it("el Dueño ve Costo, Recargo y Ganancia; el Empleado solo Código, Nombre y Precio", () => {
    const duenoPrecios = columnasCatalogo("precios", "dueno");
    const duenoStock = columnasCatalogo("stock", "dueno");
    const empleadoPrecios = columnasCatalogo("precios", "empleado");
    const empleadoStock = columnasCatalogo("stock", "empleado");
    const soloEmpleado: ColumnaCatalogo[] = ["sku", "nombre", "precio"];

    expect(duenoPrecios).toEqual(["sku", "nombre", "costo", "recargo", "precio", "ganancia"]);
    expect(duenoStock).toEqual([...duenoPrecios, "stock", "minimo"]);
    expect(empleadoPrecios).toEqual(soloEmpleado);
    expect(empleadoStock).toEqual(soloEmpleado);
    expect(empleadoPrecios).not.toContain("costo");
    expect(empleadoPrecios).not.toContain("recargo");
    expect(empleadoPrecios).not.toContain("ganancia");
    expect(empleadoStock).not.toContain("stock");
    expect(empleadoStock).not.toContain("minimo");
  });

  it("usa los encabezados acordados", () => {
    expect(etiquetaColumna("sku")).toBe("Código de producto");
    expect(etiquetaColumna("precio")).toBe("Precio de venta");
    expect(etiquetaColumna("recargo")).toBe("Recargo (%)");
    expect(etiquetaColumna("ganancia")).toBe("Ganancia ($)");
    expect(etiquetaColumna("costo")).toBe("Costo");
    expect(etiquetaColumna("stock")).toBe("Stock disponible");
    expect(etiquetaColumna("minimo")).toBe("Mínimo");
  });

  it("Recargo con costo 0 muestra «—» y Ganancia equivale al Precio", () => {
    expect(recargoTexto(null)).toBe("—");
    expect(recargoTexto(undefined)).toBe("—");
    expect(recargoTexto(3000)).toBe("30%");
    expect(recargoTexto(3333)).toBe("33,33%");

    const ficha = fichaProducto({ costoCentavos: 0n, precioCentavos: 12_345n });
    expect(ficha.markupBp).toBeNull();
    expect(ficha.gananciaCentavos).toBe(12_345n);
  });
});

describe("T6 #543 · /api/products?panel=1 expone la ficha por rol", () => {
  beforeEach(() => {
    modoSingleSinDb();
    resetStore();
  });

  it("el Dueño recibe costo, recargo y ganancia; el Empleado no los recibe", async () => {
    registrarUsuario("t6", "dueno-t6", "dueno");
    registrarUsuario("t6", "emp-t6", "empleado");
    const hDueno = { cookie: `__Host-sesion=${sesion("dueno-t6", "t6")}` };
    const hEmp = { cookie: `__Host-sesion=${sesion("emp-t6", "t6")}` };

    await postProducts(
      ctx("http://x/api/products", {
        method: "POST",
        headers: hDueno,
        body: { sku: "T6-ROL", nombre: "Prod Rol", precio_centavos: 4000, costo_centavos: 2500 },
      }),
    );
    await postProducts(
      ctx("http://x/api/products", {
        method: "POST",
        headers: hDueno,
        body: { sku: "T6-CERO", nombre: "Costo cero", precio_centavos: 1234 },
      }),
    );

    const dueno = (await getProducts(
      ctx("http://x/api/products?panel=1", { method: "GET", headers: hDueno }),
    )) as Response;
    const jDueno = (await dueno.json()) as {
      productos: Array<{
        sku: string;
        costo_referencia_centavos: number | null;
        recargo_bp: number | null;
        ganancia_centavos: number | null;
      }>;
    };
    const fila = jDueno.productos.find((p) => p.sku === "T6-ROL");
    expect(fila).toMatchObject({
      costo_referencia_centavos: 2500,
      recargo_bp: 6000,
      ganancia_centavos: 1500,
    });
    const cero = jDueno.productos.find((p) => p.sku === "T6-CERO");
    expect(cero).toMatchObject({
      costo_referencia_centavos: 0,
      recargo_bp: null,
      ganancia_centavos: 1234,
    });

    const emp = (await getProducts(
      ctx("http://x/api/products?panel=1", { method: "GET", headers: hEmp }),
    )) as Response;
    const jEmp = (await emp.json()) as {
      productos: Array<{
        sku: string;
        costo_referencia_centavos: number | null;
        recargo_bp: number | null;
        ganancia_centavos: number | null;
      }>;
    };
    const filaEmp = jEmp.productos.find((p) => p.sku === "T6-ROL");
    expect(filaEmp?.costo_referencia_centavos).toBeNull();
    expect(filaEmp?.recargo_bp).toBeNull();
    expect(filaEmp?.ganancia_centavos).toBeNull();
  });
});

describe("T6 #543 · importación sin default", () => {
  beforeEach(() => {
    modoSingleSinDb();
    resetStore();
  });

  it("CSV con precio y sin costo nace manual, con ese precio y sin markup del default", async () => {
    const csv = ["sku,nombre,precio,cantidad", "T6-IMP-1,Producto importado,25.50,2", ""].join("\n");
    const preview = (await previewImportar(
      ctx("http://x/api/stock/importar/preview", { method: "POST", form: formCsv(csv) }),
    )) as Response;
    expect(preview.status).toBe(200);
    const jPreview = (await preview.json()) as { archivo: { sha256: string } };

    const fd = formCsv(csv);
    fd.append("archivo_sha256", jPreview.archivo.sha256);
    const confirm = (await confirmarImportar(
      ctx("http://x/api/stock/importar/confirmar", {
        method: "POST",
        form: fd,
        headers: { "Idempotency-Key": `t6-imp-${sha256Texto(csv).slice(0, 8)}` },
      }),
    )) as Response;
    expect(confirm.status).toBe(201);
    expect(((await confirm.json()) as ConfirmJson).filas_nuevas).toBe(1);

    expect(store.productos.get("T6-IMP-1")?.precioCentavos).toBe(2550);
    expect(store.productMarkups.get("T6-IMP-1")).toMatchObject({
      modo: "manual",
      markupBp: null,
      precioManualCentavos: 2550n,
    });
    expect(store.costHistory.some((c) => c.sku === "T6-IMP-1")).toBe(false);
    expect(store.priceSettings.size).toBe(0);
  });

  it("la plantilla de importación no agrega una columna de costo", async () => {
    const { GET } = await import("../src/pages/api/stock/importar/plantilla.csv.js");
    const r = (await GET(ctx("http://x/api/stock/importar/plantilla.csv", { method: "GET" }))) as Response;
    const texto = await r.text();
    expect(texto).toContain("sku,nombre,precio,cantidad,sector");
    expect(texto).not.toContain("costo");
  });
});

describe("T6 #543 · plantilla por rubro sin default", () => {
  beforeEach(() => {
    modoSingleSinDb();
    resetStore();
  });

  it("los productos sembrados nacen con precio 0, modo manual y sin costo ni markup", async () => {
    const r = await sembrarProductosRubro("t6-plantilla", "kiosco", ["Villavicencio Agua Mineral Natural 500 ml"]);
    expect(r).toEqual({ ok: true, cantidad: 1 });

    const sku = "7790315000446";
    expect(store.productos.get(sku)?.precioCentavos).toBe(0);
    expect(store.prices.get(sku)).toBe(0);
    expect(store.productMarkups.get(sku)).toMatchObject({
      modo: "manual",
      markupBp: null,
      precioManualCentavos: 0n,
    });
    expect(store.costHistory.some((c) => c.sku === sku)).toBe(false);
    expect(store.priceSettings.size).toBe(0);
  });
});

describe("T6 #543 · /panel/productos?seccion=precios solo Dueño", () => {
  it("el Empleado no ve Precios en el índice ni en Más; el Dueño sí", () => {
    expect(indicePanel({}, "empleado").map((m) => m.id)).not.toContain("precios");
    expect(indicePanel({}, "dueno").map((m) => m.id)).toContain("precios");

    const entrada = ENTRADAS_MAS.find((e) => e.id === "precios");
    expect(entrada).toMatchObject({ href: "/panel/productos?seccion=precios", soloDueno: true });
    const idsEmpleado = gruposMasVisibles("empleado").flatMap((g) => g.entradas.map((e) => e.id));
    const idsDueno = gruposMasVisibles("dueno").flatMap((g) => g.entradas.map((e) => e.id));
    expect(idsEmpleado).not.toContain("precios");
    expect(idsDueno).toContain("precios");
  });

  it("precios.astro corta con 403 al Empleado y pasa el rol a la tabla", async () => {
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const pagina = readFileSync(join(process.cwd(), "src/pages/panel/_secciones/ProductosPrecios.astro"), "utf8");
    expect(pagina).toContain("resolverRolEfectivo");
    expect(pagina).toContain("rolParaNav");
    expect(readFileSync(join(process.cwd(), "src/pages/panel/productos.astro"), "utf8")).toContain('esDueno && pedida === "precios"');
    expect(pagina).toContain("rol={");
  });
});
