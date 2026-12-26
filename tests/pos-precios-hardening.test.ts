import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { ctx } from "./helpers/ctx.js";
import { reiniciarAltaCatalogo, sesionDe, tenantConMiembro } from "./helpers/alta-catalogo.js";
import { hitsCatalogoLocal, unirHits, type SnapshotBusqueda } from "../src/modules/sales/buscar_venta_ticket.js";
import { agregarProvisorio, esPorPesoLocal, type StorageCatalogo } from "../src/offline/catalogo-local.js";
import { PATCH as PATCH_PRODUCTS, POST as POST_PRODUCTS } from "../src/pages/api/products.js";
import { POST as POST_SALES } from "../src/pages/api/sales.js";
import { crearAlmacenProductMarkups } from "../src/lib/repos/_almacen.js";

function conSesion(
  url: string,
  plano: string,
  opts: { method?: string; body?: Record<string, unknown>; headers?: Record<string, string> } = {},
) {
  return ctx(url, {
    method: opts.method ?? "POST",
    ...(opts.body === undefined ? {} : { body: opts.body }),
    headers: { cookie: `__Host-sesion=${plano}`, ...(opts.headers ?? {}) },
  });
}

function ventaBody(lineas: Array<Record<string, unknown>>, seq: number): Record<string, unknown> {
  return {
    lineas,
    medio: "Efectivo",
    device_code: "POS-PR3",
    seq_local: seq,
    client_occurred_at: "2026-12-26T00:00:00-03:00",
  };
}

function storageMemoria(): StorageCatalogo {
  const mapa = new Map<string, string>();
  return {
    getItem: (k) => mapa.get(k) ?? null,
    setItem: (k, v) => {
      mapa.set(k, v);
    },
    removeItem: (k) => {
      mapa.delete(k);
    },
  };
}

describe("POS-PRECIOS-HARDENING", () => {
  beforeEach(() => {
    reiniciarAltaCatalogo();
    crearAlmacenProductMarkups().mapaVivo().clear();
  });

  it("propaga porPeso desde snapshot local, fichas remotas y agregarProvisorio sin alterar hits sin flag", () => {
    const snap: SnapshotBusqueda = {
      productos: {
        "QUESO-1": { stock: 3000, precioCentavos: 950000, porPeso: true },
        "AGUA-1": { stock: 5, precioCentavos: 50000 },
      },
      codigos: {},
    };
    expect(hitsCatalogoLocal(snap, "queso")[0]).toMatchObject({ sku: "QUESO-1", porPeso: true });
    expect("porPeso" in (hitsCatalogoLocal(snap, "agua")[0] ?? {})).toBe(false);
    const remotos = unirHits("jamon", [], [{ sku: "JAM-1", nombre: "Jamón cocido", precioCentavos: 1200000, por_peso: true }]);
    const pisado = unirHits("jamon", [{ sku: "JAM-1", nombre: "JAM-1", precioCentavos: 1200000, stock: 1, porPeso: false }], [{ sku: "JAM-1", nombre: "Jamón cocido", precioCentavos: 1200000, por_peso: true }]);
    expect(pisado[0]).toMatchObject({ sku: "JAM-1", porPeso: true });
    expect(remotos).toEqual([{ sku: "JAM-1", nombre: "Jamón cocido", precioCentavos: 1200000, stock: null, porPeso: true }]);
    const st = storageMemoria();
    const prov = agregarProvisorio(st, "t-pr3", "FIAMBRE-1", 1500000, true);
    expect(esPorPesoLocal(prov, "FIAMBRE-1")).toBe(true);
  });

  it("en venta.astro porPesoActual prioriza remoto y contempla Copy-on-Scan con pintarUnidad", () => {
    const html = readFileSync(join(process.cwd(), "src/pages/venta.astro"), "utf8");
    expect(html).toContain("const porPesoRemoto = new Map();");
    expect(html).toContain("if (clave && porPesoRemoto.has(clave)) return porPesoRemoto.get(clave) === true;");
    expect(html).toContain("pedirNombre && sugerenciaAltaActual?.por_peso === true");
    expect(html).toContain("if (typeof res.porPeso === \"boolean\") porPesoRemoto.set(");
    expect(html).toContain("if (typeof hit.porPeso === \"boolean\") porPesoRemoto.set(");
    expect(html).toContain("Boolean(linea.alta.por_peso || linea.por_peso)");
  });

  it("POST/PATCH /api/products restringen costo/modo_precio al dueño y validan markup_fijo con markup_bp", async () => {
    tenantConMiembro("t-pr3-p", "sub-dueno", "dueno");
    tenantConMiembro("t-pr3-p", "sub-emp", "empleado");
    const planoDueno = sesionDe("sub-dueno", "t-pr3-p");
    const planoEmp = sesionDe("sub-emp", "t-pr3-p");
    const postEmpCosto = (await POST_PRODUCTS(
      conSesion("http://x/api/products", planoEmp, { body: { sku: "MODO-EMP", nombre: "Yerba", precio_centavos: 450000, costo_centavos: 200000 } }),
    )) as Response;
    expect(postEmpCosto.status).toBe(403);
    const alta = (await POST_PRODUCTS(
      conSesion("http://x/api/products", planoDueno, { body: { sku: "MODO-1", nombre: "Yerba", precio_centavos: 450000 } }),
    )) as Response;
    expect(alta.status).toBe(201);
    const patchEmp = (await PATCH_PRODUCTS(
      conSesion("http://x/api/products?sku=MODO-1", planoEmp, { method: "PATCH", body: { modo_precio: "manual" } }),
    )) as Response;
    expect(patchEmp.status).toBe(403);
    const patchSinBp = (await PATCH_PRODUCTS(
      conSesion("http://x/api/products?sku=MODO-1", planoDueno, { method: "PATCH", body: { modo_precio: "markup_fijo" } }),
    )) as Response;
    expect(patchSinBp.status).toBe(422);
    const patchDueno = (await PATCH_PRODUCTS(
      conSesion("http://x/api/products?sku=MODO-1", planoDueno, { method: "PATCH", body: { modo_precio: "markup_fijo", markup_bp: 3500 } }),
    )) as Response;
    expect(patchDueno.status).toBe(200);
    const body = (await patchDueno.json()) as { modo_precio?: string };
    expect(body.modo_precio).toBe("markup_fijo");
    expect(crearAlmacenProductMarkups().obtener("MODO-1")).toMatchObject({ modo: "markup_fijo", markupBp: 3500 });
  });

  it("POST /api/sales rechaza 403 a sesión sin membership activa y permite cobrar a empleado activo", async () => {
    tenantConMiembro("t-pr3-s", "sub-emp-1", "empleado", []);
    const planoEmp = sesionDe("sub-emp-1", "t-pr3-s");
    const planoAjeno = sesionDe("sub-ajeno", "t-pr3-s");
    const rSinPermiso = (await POST_SALES(
      conSesion("http://x/api/sales", planoAjeno, {
        body: ventaBody([{ product_id: "SKU-X", qty: 1, precio_centavos: 1000 }], 1),
        headers: { "Idempotency-Key": "k-pr3-0" },
      }),
    )) as Response;
    expect(rSinPermiso.status).toBe(403);
    const rEmpOk = (await POST_SALES(
      conSesion("http://x/api/sales", planoEmp, {
        body: ventaBody([{ product_id: "ALTA-3", qty: 1, precio_centavos: 10000, alta: { nombre: "Nuevo OK" } }], 2),
        headers: { "Idempotency-Key": "k-pr3-3" },
      }),
    )) as Response;
    expect(rEmpOk.status).toBe(201);
  });
});
