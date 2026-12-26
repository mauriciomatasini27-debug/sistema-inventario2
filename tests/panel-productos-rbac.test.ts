import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ctx } from "./helpers/ctx.js";
import { control, resetStore } from "../src/lib/store.js";
import { crearSesion } from "../src/modules/auth/sesiones.js";
import { armarAltaProducto } from "../src/modules/stock/alta-producto-panel.js";
import { POST as postProducts, GET as getProducts } from "../src/pages/api/products.js";
import { POST as postLots } from "../src/pages/api/lots.js";
import { POST as postCounts, PATCH as patchCounts } from "../src/pages/api/counts.js";
import { POST as postConfirmar } from "../src/pages/api/counts/[id]/confirmar.js";
import { listarMovimientos, nivelStock } from "../src/lib/repos/stock.js";

const RAIZ = fileURLToPath(new URL("..", import.meta.url));
const leer = (p: string): string => readFileSync(join(RAIZ, p), "utf8");

const ENV_CLAVES = [
  "TENANT_MODE",
  "TENANT_DATABASE_URL",
  "TENANT_DATABASE_URL_tenant-a",
  "TENANT_DATABASE_URL_tenant-b",
] as const;
let envPrevio: Record<string, string | undefined> = {};

function guardarYLipiarEnv(): void {
  envPrevio = {};
  for (const k of ENV_CLAVES) {
    envPrevio[k] = process.env[k];
    delete process.env[k];
  }
}

function restaurarEnv(): void {
  for (const k of ENV_CLAVES) {
    const prev = envPrevio[k];
    if (prev === undefined) delete process.env[k];
    else process.env[k] = prev;
  }
}

function sesion(sub: string, tenantId: string): string {
  const ahora = new Date();
  const c = crearSesion({ googleSub: sub, tenantId, ahora });
  control.sessions.set(c.registro.idHash, {
    idHash: c.registro.idHash,
    googleSub: sub,
    tenantId,
    expiraAt: c.registro.expiraAt,
    expiraAbsoluta: c.registro.expiraAbsoluta,
    lastSeenAt: ahora.toISOString(),
  });
  return c.idPlano;
}

function registrarUsuario(tenantId: string, sub: string, rol: "dueno" | "empleado"): void {
  if (!control.tenants.has(tenantId)) {
    control.tenants.set(tenantId, {
      id: tenantId,
      nombreComercio: "Kiosco RBAC",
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

describe("PANEL-KPI-02 · RBAC en confirmar-conteo y /api/products", () => {
  beforeEach(() => {
    guardarYLipiarEnv();
    resetStore();
  });

  afterEach(() => {
    resetStore();
    restaurarEnv();
  });

  it("empleado autenticado no puede forjar rol dueno en PATCH /api/counts ni POST /api/counts/[id]/confirmar", async () => {
    registrarUsuario("t-rbac", "emp-1", "empleado");
    const hEmp = { cookie: `__Host-sesion=${sesion("emp-1", "t-rbac")}` };
    const lot = (await postLots(ctx("http://x/api/lots", { body: { sku: "RBAC-C1", cantidad: 10 } }))) as Response;
    expect(lot.status).toBe(201);
    const crear = (await postCounts(
      ctx("http://x/api/counts", {
        body: { contado_por: "emp-1", lineas: [{ sku: "RBAC-C1", fisico: 6 }] },
        headers: { ...hEmp, "Idempotency-Key": "rbac-k1" },
      }),
    )) as Response;
    expect(crear.status).toBe(201);
    const { id } = (await crear.json()) as { id: string };

    const confPatch = (await patchCounts(
      ctx(`http://x/api/counts?id=${id}`, {
        method: "PATCH",
        headers: hEmp,
        body: { rol: "dueno", confirmado_por: "emp-1", motivo: "forjado" },
      }),
    )) as Response;
    expect(confPatch.status).toBe(200);
    expect(confPatch.headers.get("Cache-Control")).toBe("no-store");
    expect(await confPatch.json()).toEqual({ id, estado: "listo_revisar" });

    const confAlias = (await postConfirmar(
      ctx(`http://x/api/counts/${id}/confirmar`, {
        method: "POST",
        headers: hEmp,
        params: { id },
        body: { rol: "dueno", confirmado_por: "emp-1", motivo: "forjado" },
      }),
    )) as Response;
    expect(confAlias.status).toBe(200);
    expect(await confAlias.json()).toEqual({ id, estado: "listo_revisar" });
    expect(nivelStock("RBAC-C1")).toBe(10);
    const ajustes = (await listarMovimientos()).filter((m) => m.sku === "RBAC-C1" && m.tipo === "AJUSTE_CONTEO");
    expect(ajustes).toHaveLength(0);
  });

  it("dueno autenticado confirma conteo y aplica AJUSTE_CONTEO", async () => {
    registrarUsuario("t-rbac", "due-1", "dueno");
    const hDueno = { cookie: `__Host-sesion=${sesion("due-1", "t-rbac")}` };
    const lot = (await postLots(ctx("http://x/api/lots", { body: { sku: "RBAC-C2", cantidad: 10 } }))) as Response;
    expect(lot.status).toBe(201);
    const crear = (await postCounts(
      ctx("http://x/api/counts", {
        body: { contado_por: "due-1", lineas: [{ sku: "RBAC-C2", fisico: 7 }] },
        headers: { ...hDueno, "Idempotency-Key": "rbac-k2" },
      }),
    )) as Response;
    expect(crear.status).toBe(201);
    const { id } = (await crear.json()) as { id: string };

    const conf = (await patchCounts(
      ctx(`http://x/api/counts?id=${id}`, {
        method: "PATCH",
        headers: hDueno,
        body: { rol: "dueno", confirmado_por: "due-1", motivo: "faltante" },
      }),
    )) as Response;
    expect(conf.status).toBe(200);
    expect(await conf.json()).toEqual({ id, estado: "confirmado", motivo: "faltante" });
    expect(nivelStock("RBAC-C2")).toBe(7);
  });

  it("usuario sin_permiso recibe 403 incluso sin id o por alias confirmar", async () => {
    registrarUsuario("t-rbac", "due-1", "dueno");
    const hSinPermiso = { cookie: `__Host-sesion=${sesion("intruso", "t-rbac")}` };
    const sinId = (await patchCounts(
      ctx("http://x/api/counts", {
        method: "PATCH",
        headers: hSinPermiso,
        body: { rol: "dueno", confirmado_por: "intruso", motivo: "forjado" },
      }),
    )) as Response;
    expect(sinId.status).toBe(403);

    const lot = (await postLots(ctx("http://x/api/lots", { body: { sku: "RBAC-C3", cantidad: 10 } }))) as Response;
    expect(lot.status).toBe(201);
    const crear = (await postCounts(
      ctx("http://x/api/counts", {
        body: { contado_por: "emp", lineas: [{ sku: "RBAC-C3", fisico: 5 }] },
        headers: { "Idempotency-Key": "rbac-k3" },
      }),
    )) as Response;
    expect(crear.status).toBe(201);
    const { id } = (await crear.json()) as { id: string };

    const conf = (await postConfirmar(
      ctx(`http://x/api/counts/${id}/confirmar`, {
        method: "POST",
        headers: hSinPermiso,
        params: { id },
        body: { rol: "dueno", confirmado_por: "intruso", motivo: "forjado" },
      }),
    )) as Response;
    expect(conf.status).toBe(403);
    expect(nivelStock("RBAC-C3")).toBe(10);
  });

  it("GET /api/products?panel=1 expone costo a dueno y lo oculta a empleado y sin_permiso", async () => {
    registrarUsuario("t-rbac", "due-1", "dueno");
    registrarUsuario("t-rbac", "emp-1", "empleado");
    const hDueno = { cookie: `__Host-sesion=${sesion("due-1", "t-rbac")}` };
    const hEmp = { cookie: `__Host-sesion=${sesion("emp-1", "t-rbac")}` };
    const hSinPermiso = { cookie: `__Host-sesion=${sesion("intruso", "t-rbac")}` };
    const alta = (await postProducts(
      ctx("http://x/api/products", {
        method: "POST",
        headers: hDueno,
        body: { sku: "RBAC-P1", nombre: "Prod Secreto", precio_centavos: 5000, costo_centavos: 3000 },
      }),
    )) as Response;
    expect(alta.status).toBe(201);

    type Fila = {
      sku: string;
      costo_referencia_centavos: number | null;
      recargo_bp: number | null;
      ganancia_centavos: number | null;
    };
    const consultar = async (headers: Record<string, string>) => {
      const r = (await getProducts(ctx("http://x/api/products?panel=1", { method: "GET", headers }))) as Response;
      expect(r.status).toBe(200);
      const j = (await r.json()) as { productos: Fila[] };
      const fila = j.productos.find((p) => p.sku === "RBAC-P1");
      expect(fila).toBeDefined();
      return fila!;
    };

    const filaDueno = await consultar(hDueno);
    expect(filaDueno.costo_referencia_centavos).toBe(3000);

    for (const headers of [hEmp, hSinPermiso]) {
      const fila = await consultar(headers);
      expect(fila.costo_referencia_centavos).toBeNull();
      expect(fila.recargo_bp).toBeNull();
      expect(fila.ganancia_centavos).toBeNull();
    }
  });

  it("empleado puede dar de alta producto sin costo ni modo_precio y recibe 403 si envia modo_precio", async () => {
    registrarUsuario("t-rbac", "emp-1", "empleado");
    const hEmp = { cookie: `__Host-sesion=${sesion("emp-1", "t-rbac")}` };
    const cuerpoOk = armarAltaProducto({
      nombre: "Gaseosa Emp",
      precioCentavos: 2500,
      entropiaSku: "emp-ok-123456",
    });
    const ok = (await postProducts(
      ctx("http://x/api/products", { method: "POST", headers: hEmp, body: cuerpoOk }),
    )) as Response;
    expect(ok.status).toBe(201);

    const cuerpoConModo = armarAltaProducto({
      nombre: "Gaseosa Bloqueada",
      precioCentavos: 2500,
      entropiaSku: "emp-no-123456",
      modoPrecio: "manual",
    });
    const denegado = (await postProducts(
      ctx("http://x/api/products", { method: "POST", headers: hEmp, body: cuerpoConModo }),
    )) as Response;
    expect(denegado.status).toBe(403);
  });
});

describe("PANEL-KPI-02 · gates SSR esDueno y limpieza pagehide en /panel/productos", () => {
  it("ProductosCatalogo usa rolParaNav, gatea campos de costo/motivo y limpia en pagehide", () => {
    const catalogo = leer("src/pages/panel/_secciones/ProductosCatalogo.astro");
    expect(catalogo).toContain("rolParaNav(rolEfectivo)");
    expect(catalogo).toMatch(/if\s*\(rolActual\(\)\s*!==\s*["']dueno["']\)\s*return;/);
    expect(catalogo).toMatch(/\{esDueno\s*&&\s*\([\s\S]*?id="alta-costo"/);
    expect(catalogo).toMatch(/\{esDueno\s*&&\s*\([\s\S]*?id="ingreso-costo"/);
    expect(catalogo).toMatch(/\{esDueno\s*&&\s*\([\s\S]*?id="conteo-motivo-wrap"/);
    expect(catalogo).toMatch(/addEventListener\(["']pagehide["'][\s\S]*?hojaPrecio\?\.destruir\(\)[\s\S]*?hojaStockInicial\?\.destruir\(\)/);
  });

  it("productos.astro gatea Historial de alertas por esDueno y limpia hoja-productos-acciones en pagehide", () => {
    const pagina = leer("src/pages/panel/productos.astro");
    expect(pagina).toMatch(/esDueno\s*&&\s*subAlertas\s*===\s*["']historial["']/);
    expect(pagina).toMatch(/esDueno\s*&&\s*<a[^>]*sub=historial[^>]*>Historial de alertas<\/a>/);
    expect(pagina).toMatch(/addEventListener\(["']pagehide["'][\s\S]*?hoja\.destruir\(\)/);
  });
});
