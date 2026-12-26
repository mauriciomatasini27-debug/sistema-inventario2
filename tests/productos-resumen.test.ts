import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { control, resetStore, store } from "../src/lib/store.js";
import { conTenant } from "../src/lib/tenant-mode.js";
import { crearSesion } from "../src/modules/auth/sesiones.js";
import { guardarPrecioPendiente, listarPendientesPrecio } from "../src/lib/repos/precio-pendiente.js";
import { leerResumenProductos } from "../src/lib/repos/productos-resumen.js";
import {
  crearFuncionesProductos,
  estadosKpiErrorProductos,
  mapearResumenAEstadosKpi,
} from "../src/lib/panel/productos-grilla.js";
import { GET as getResumenProductos } from "../src/pages/api/products/resumen.js";
import { ctx } from "./helpers/ctx.js";

const AHORA = new Date("2026-12-26T15:00:00.000Z");

function modoSingleSinDb() {
  delete process.env.TENANT_MODE;
  delete process.env.TENANT_DATABASE_URL;
  delete process.env["TENANT_DATABASE_URL_tenant-a"];
  delete process.env["TENANT_DATABASE_URL_tenant-b"];
}

function agregarProductoMemoria(
  sku: string,
  opts: {
    precio?: number;
    origen?: "plantilla_rubro" | "alta_al_vender" | null;
    archivado?: boolean;
    minStock?: number | null;
    stock?: number;
  } = {},
) {
  store.productos.set(sku, {
    sku,
    nombre: `Producto ${sku}`,
    precioCentavos: opts.precio ?? 1000,
    origen: opts.origen ?? null,
    sector: "general",
    locationId: null,
    archivado: opts.archivado ?? false,
    controlaVencimiento: false,
    estado: "activo",
    minStock: opts.minStock ?? null,
    reorderQty: null,
  });
  if (opts.origen === "alta_al_vender") store.altasAlVender.add(sku);
  if (opts.stock !== undefined) store.stock.set(sku, opts.stock);
}

function sesionConRol(rol: "dueno" | "empleado", sub: string): string {
  control.tenants.set("t-res", {
    id: "t-res",
    nombreComercio: "Kiosco",
    slug: "kiosco",
    estado: "activo",
    plan: "base",
    moneda: "ARS",
    ownerGoogleSub: "g-dueno",
    esDemo: false,
  });
  control.memberships.set(`m-${sub}`, {
    id: `m-${sub}`,
    tenantId: "t-res",
    googleSub: sub,
    rol,
    permisos: [],
    estado: "activo",
  });
  const creada = crearSesion({ googleSub: sub, tenantId: "t-res", ahora: AHORA });
  control.sessions.set(creada.registro.idHash, {
    idHash: creada.registro.idHash,
    googleSub: sub,
    tenantId: "t-res",
    expiraAt: creada.registro.expiraAt,
    expiraAbsoluta: creada.registro.expiraAbsoluta,
    lastSeenAt: AHORA.toISOString(),
  });
  return creada.idPlano;
}

describe("PANEL-KPI-01: grilla KPI y resumen de /panel/productos", () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: AHORA, toFake: ["Date"] });
    modoSingleSinDb();
    resetStore();
  });

  afterEach(() => {
    modoSingleSinDb();
    resetStore();
    vi.useRealTimers();
  });

  it("define las 4 tarjetas KPI con gates RBAC, acción de botón y modales large", () => {
    const funciones = crearFuncionesProductos();
    expect(funciones).toHaveLength(4);
    expect(funciones.map((f) => f.id)).toEqual([
      "precios-pendientes",
      "stock-inicial",
      "alertas-stock",
      "ingreso-rapido",
    ]);
    expect(funciones[0]?.soloDueno).toBe(true);
    expect(funciones[0]?.accionModalDetent).toBe("large");
    expect(funciones[1]?.soloDueno).toBe(true);
    expect(funciones[1]?.accionModalDetent).toBe("large");
    expect(funciones[2]?.href).toBe("/panel/productos?seccion=alertas");
    expect(funciones[3]?.esAccion).toBe(true);
  });

  it("mapea resumen a estados KPI ocultando pendientes al empleado o cuando son 0", () => {
    const conPendientes = mapearResumenAEstadosKpi(
      {
        total_productos: 20,
        precios_pendientes: 4,
        stock_inicial_pendiente: 2,
        alertas_stock_bajo: 1,
      },
      true,
    );
    expect(conPendientes[0]).toMatchObject({ id: "precios-pendientes", valor: "4 sin $", tono: "aviso", oculto: false });
    expect(conPendientes[1]).toMatchObject({ id: "stock-inicial", valor: "2 sin stock", tono: "pendiente", oculto: false });
    expect(conPendientes[2]).toMatchObject({ id: "alertas-stock", valor: "1 crítica", tono: "peligro", oculto: false });
    expect(conPendientes[3]).toMatchObject({ id: "ingreso-rapido", valor: "Cargar", tono: "ok", oculto: false });

    const empleado = mapearResumenAEstadosKpi(
      {
        total_productos: 0,
        precios_pendientes: 9,
        stock_inicial_pendiente: 5,
        alertas_stock_bajo: 0,
      },
      false,
    );
    expect(empleado[0]?.oculto).toBe(true);
    expect(empleado[1]?.oculto).toBe(true);
    expect(empleado[2]).toMatchObject({ valor: "Al día", tono: "neutro", oculto: false });
    expect(empleado[3]).toMatchObject({ valor: "Empezar", tono: "ok", oculto: false });

    const errorEmp = estadosKpiErrorProductos(false);
    expect(errorEmp.map((e) => e.id)).toEqual(["alertas-stock", "ingreso-rapido"]);
    expect(errorEmp[0]?.error).toBe(true);
  });

  it("calcula el resumen en memoria excluyendo archivados, movimientos ALTA y borde stock === minStock", async () => {
    agregarProductoMemoria("P-OK", { precio: 1500, minStock: 5, stock: 5 });
    agregarProductoMemoria("P-ALERTA", { precio: 1500, minStock: 5, stock: 2 });
    agregarProductoMemoria("P-PRECIO", { precio: 0, origen: "plantilla_rubro", minStock: null, stock: 0 });
    agregarProductoMemoria("P-ALTA-PEND", { precio: 0, origen: "alta_al_vender", minStock: 3, stock: 0 });
    agregarProductoMemoria("P-ALTA-LISTO", { precio: 800, origen: "alta_al_vender", minStock: null, stock: 4 });
    agregarProductoMemoria("P-ARCH", { precio: 0, origen: "plantilla_rubro", archivado: true, minStock: 5, stock: 0 });
    store.stockMoves.push(
      { idemKey: "stock-inicial:P-ALTA-LISTO", sku: "P-ALTA-LISTO", loteId: "l-1", delta: 4, tipo: "ALTA", motivo: "stock inicial" },
      { idemKey: "venta:P-ALTA-PEND", sku: "P-ALTA-PEND", loteId: "l-2", delta: -1, tipo: "VENTA", motivo: "venta" },
    );

    const { resumen, fuente } = await leerResumenProductos();
    expect(fuente).toBe("memoria");
    expect(resumen).toEqual({
      totalProductos: 5,
      preciosPendientes: 2,
      stockInicialPendiente: 1,
      alertasStockBajo: 2,
    });

    const pendientes = await listarPendientesPrecio({ limite: 10, ahora: AHORA });
    expect(pendientes.total).toBe(2);
    expect(pendientes.items.map((i) => i.sku)).not.toContain("P-ARCH");

    const guardadoArchivado = await guardarPrecioPendiente("P-ARCH", 500, "g-dueno");
    expect(guardadoArchivado).toEqual({ ok: false, codigo: "NO_PENDIENTE" });
  });

  it("GET /api/products/resumen oculta pendientes al empleado y devuelve 503 sin base en modo multi", async () => {
    agregarProductoMemoria("P-1", { precio: 0, origen: "alta_al_vender", minStock: 4, stock: 1 });
    const cookieDueno = sesionConRol("dueno", "g-dueno");
    const cookieEmpleado = sesionConRol("empleado", "g-emp");

    const rDueno = (await getResumenProductos(
      ctx("http://x/api/products/resumen", { headers: { cookie: `__Host-sesion=${cookieDueno}` } }),
    )) as Response;
    expect(rDueno.status).toBe(200);
    expect(rDueno.headers.get("Cache-Control")).toBe("no-store");
    expect(await rDueno.json()).toMatchObject({
      total_productos: 1,
      precios_pendientes: 1,
      stock_inicial_pendiente: 1,
      alertas_stock_bajo: 1,
    });

    const rEmp = (await getResumenProductos(
      ctx("http://x/api/products/resumen", { headers: { cookie: `__Host-sesion=${cookieEmpleado}` } }),
    )) as Response;
    expect(rEmp.status).toBe(200);
    expect(await rEmp.json()).toMatchObject({
      total_productos: 1,
      precios_pendientes: 0,
      stock_inicial_pendiente: 0,
      alertas_stock_bajo: 1,
    });

    process.env.TENANT_MODE = "multi";
    const r503 = (await conTenant("tenant-a", () =>
      getResumenProductos(ctx("http://x/api/products/resumen")),
    )) as Response;
    expect(r503.status).toBe(503);
    expect(r503.headers.get("Cache-Control")).toBe("no-store");
    expect(await r503.json()).toEqual({ error: "base_no_disponible" });
  });
});
