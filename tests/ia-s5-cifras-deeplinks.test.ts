import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ctx } from "./helpers/ctx.js";
import { control, resetStore, store } from "../src/lib/store.js";
import { crearSesion } from "../src/modules/auth/sesiones.js";
import { crearProveedorCobro, olvidarPlanesEnMemoria } from "../src/lib/repos/planes.js";
import { olvidarUsoIAMemoria } from "../src/lib/repos/ia-uso.js";
import type { LlamadaHerramientaLLM, MensajeLLM } from "../src/modules/ia/proveedor.js";

const mocks = vi.hoisted(() => {
  const estado = {
    proximaLlamada: null as LlamadaHerramientaLLM | null,
  };
  const proveedor = {
    proveedor: "groq",
    modelo: "llama-3.3-70b-versatile",
    completar: async (mensajes: readonly MensajeLLM[]) => {
      if (!mensajes.some((m) => m.rol === "herramienta") && estado.proximaLlamada) {
        return {
          texto: "",
          tokensEntrada: 5,
          tokensSalida: 3,
          llamadasHerramientas: [estado.proximaLlamada],
        };
      }
      return { texto: "Respuesta generada.", tokensEntrada: 4, tokensSalida: 2 };
    },
  };
  return { estado, crearProveedor: vi.fn(() => proveedor) };
});

vi.mock("../src/modules/ia/proveedor.js", async (importOriginal) => {
  const real = await importOriginal<typeof import("../src/modules/ia/proveedor.js")>();
  return { ...real, crear_proveedor_llm_desde_env: mocks.crearProveedor };
});

const { POST } = await import("../src/pages/api/asistente.js");

const AHORA = new Date("2026-10-17T12:00:00.000Z");

function sesionDueno(): string {
  const c = crearSesion({ googleSub: "g-1", tenantId: "t-1", ahora: AHORA });
  control.sessions.set(c.registro.idHash, {
    idHash: c.registro.idHash,
    googleSub: "g-1",
    tenantId: "t-1",
    expiraAt: c.registro.expiraAt,
    expiraAbsoluta: c.registro.expiraAbsoluta,
    lastSeenAt: AHORA.toISOString(),
  });
  return c.idPlano;
}

async function sembrarComercio(): Promise<void> {
  control.tenants.set("t-1", {
    id: "t-1",
    nombreComercio: "Kiosco",
    slug: "kiosco",
    estado: "activo",
    plan: "plus",
    moneda: "ARS",
    ownerGoogleSub: "g-1",
    esDemo: false,
  });
  control.memberships.set("m-1", {
    id: "m-1",
    tenantId: "t-1",
    googleSub: "g-1",
    rol: "dueno",
    permisos: [],
    estado: "activo",
  });
  await crearProveedorCobro().crearSuscripcion({ tenantId: "t-1", planId: "plus" });
}

function sembrarProducto(sku: string, nombre: string, precioCentavos: number, stock: number): void {
  store.productos.set(sku, {
    sku,
    nombre,
    precioCentavos,
    sector: "general",
    locationId: null,
    archivado: false,
    controlaVencimiento: false,
    estado: "activo",
    minStock: null,
    reorderQty: null,
  });
  store.prices.set(sku, precioCentavos);
  store.stock.set(sku, stock);
}

function sembrarLote(id: string, sku: string, costoCentavos: string, venceEl: string | null = null): void {
  store.lotes.set(id, {
    id,
    sku,
    cantidad: 10,
    cantidadRestante: 10,
    costoCentavos,
    venceEl,
  });
}

async function preguntar(sid: string, pregunta: string, llamada: LlamadaHerramientaLLM) {
  mocks.estado.proximaLlamada = llamada;
  const res = await POST(
    ctx("http://x/api/asistente", {
      headers: { cookie: `__Host-sesion=${sid}` },
      body: { pregunta },
    }),
  );
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}

beforeEach(async () => {
  vi.useFakeTimers({ now: AHORA, toFake: ["Date"] });
  delete process.env.TENANT_MODE;
  delete process.env.TENANT_DATABASE_URL;
  resetStore();
  olvidarPlanesEnMemoria();
  olvidarUsoIAMemoria();
  await sembrarComercio();
  mocks.estado.proximaLlamada = null;
});

afterEach(() => {
  vi.useRealTimers();
});

describe("IA-S5 · Cifras estructuradas y deep-links en POST /api/asistente", () => {
  it("top_productos devuelve cifras con unidades y monto en ARS y deep-link a /panel/reportes", async () => {
    sembrarProducto("A-1", "Yerba Playadito", 150000, 10);
    store.ticketLineas.push({ sale_id: "s-1", product_id: "A-1", qty: 3, precio_centavos: "150000" });
    store.ticketDescuentos.push({
      sale_id: "s-1",
      linea_idx: 0,
      sku: "A-1",
      bruto_centavos: "450000",
      desc_linea_centavos: "0",
      desc_ticket_centavos: "0",
      neto_centavos: "450000",
    });

    const sid = sesionDueno();
    const { status, body } = await preguntar(sid, "¿Qué vendí más?", {
      id: "call-top",
      nombre: "top_productos",
      argumentos: {},
    });

    expect(status).toBe(200);
    expect(body["herramienta"]).toBe("top_productos");
    expect(body["cifras"]).toEqual([
      { etiqueta: "Yerba Playadito", valor: "3 u. · $ 4.500,00" },
    ]);
    expect(body["reporte"]).toEqual({ href: "/panel/reportes", etiqueta: "reportes" });
  });

  it("margen_producto (producto específico) devuelve precio, costo y margen en ARS y deep-link a precios", async () => {
    sembrarProducto("A-1", "Yerba Playadito", 150000, 10);
    sembrarLote("l-1", "A-1", "100000");

    const sid = sesionDueno();
    const { status, body } = await preguntar(sid, "¿Cuál es el margen de Yerba Playadito?", {
      id: "call-margen-1",
      nombre: "margen_producto",
      argumentos: { producto: "Yerba Playadito" },
    });

    expect(status).toBe(200);
    expect(body["herramienta"]).toBe("margen_producto");
    expect(body["cifras"]).toEqual([
      { etiqueta: "Precio", valor: "$ 1.500,00" },
      { etiqueta: "Costo", valor: "$ 1.000,00" },
      { etiqueta: "Margen", valor: "$ 500,00 (33,33%)" },
    ]);
    expect(body["reporte"]).toEqual({
      href: "/panel/productos?seccion=precios",
      etiqueta: "precios",
    });
  });

  it("margen_producto (lista) devuelve productos con menor margen en ARS y porcentaje", async () => {
    sembrarProducto("A-1", "Yerba Playadito", 150000, 10);
    sembrarLote("l-1", "A-1", "100000");

    const sid = sesionDueno();
    const { status, body } = await preguntar(sid, "¿Qué productos tienen menor margen?", {
      id: "call-margen-lista",
      nombre: "margen_producto",
      argumentos: {},
    });

    expect(status).toBe(200);
    expect(body["herramienta"]).toBe("margen_producto");
    expect(body["cifras"]).toEqual([
      { etiqueta: "Yerba Playadito", valor: "$ 500,00 (33,33%)" },
    ]);
    expect(body["reporte"]).toEqual({
      href: "/panel/productos?seccion=precios",
      etiqueta: "precios",
    });
  });

  it("rotacion_lenta devuelve cifras con stock y unidades vendidas y deep-link a /panel/reportes", async () => {
    sembrarProducto("C-3", "Aceite Oliva", 250000, 12);

    const sid = sesionDueno();
    const { status, body } = await preguntar(sid, "¿Qué productos tienen rotación lenta?", {
      id: "call-rot",
      nombre: "rotacion_lenta",
      argumentos: {},
    });

    expect(status).toBe(200);
    expect(body["herramienta"]).toBe("rotacion_lenta");
    expect(body["cifras"]).toEqual([
      { etiqueta: "Aceite Oliva", valor: "12 u. stock · 0 vend." },
      { etiqueta: "demo-sku-1", valor: "10 u. stock · 0 vend." },
    ]);
    expect(body["reporte"]).toEqual({ href: "/panel/reportes", etiqueta: "reportes" });
  });

  it("ventas_periodo devuelve ventas del período y tickets en ARS y deep-link a /panel#kpi-strip", async () => {
    store.movements.push({
      id: "mov-v1",
      tipo: "egreso",
      metodo: "Efectivo",
      monto_centavos: "250000",
      origen: "venta",
      sale_id: "s-1",
      idempotency_key: "mv-1",
      ocurrido_en: "2026-10-10T14:00:00.000Z",
    });

    const sid = sesionDueno();
    const { status, body } = await preguntar(sid, "¿Cuánto vendí del 2026-10-01 al 2026-10-15?", {
      id: "call-ventas",
      nombre: "ventas_periodo",
      argumentos: { desde: "2026-10-01", hasta: "2026-10-15" },
    });

    expect(status).toBe(200);
    expect(body["herramienta"]).toBe("ventas_periodo");
    expect(body["cifras"]).toEqual([
      { etiqueta: "Ventas del período", valor: "$ 2.500,00" },
      { etiqueta: "Tickets", valor: "1" },
    ]);
    expect(body["reporte"]).toEqual({
      href: "/panel#kpi-strip",
      etiqueta: "resumen del panel",
    });
  });

  it("por_vencer devuelve días restantes y deep-link a /panel/productos", async () => {
    sembrarLote("l-vence", "demo-sku-1", "1000", "2026-10-20");

    const sid = sesionDueno();
    const { status, body } = await preguntar(sid, "¿Qué productos están por vencer?", {
      id: "call-vence",
      nombre: "por_vencer",
      argumentos: {},
    });

    expect(status).toBe(200);
    expect(body["herramienta"]).toBe("por_vencer");
    expect(body["cifras"]).toEqual([{ etiqueta: "demo-sku-1", valor: "3 días" }]);
    expect(body["reporte"]).toEqual({ href: "/panel/productos", etiqueta: "stock y lotes" });
  });

  it("deudores devuelve saldo en ARS y deep-link a /panel/fiado", async () => {
    store.creditMovs.push({
      customer_id: "María Gómez",
      debe: "75000",
      haber: "0",
      key: "k-1",
      fecha_ms: new Date("2026-10-10T12:00:00.000Z").getTime(),
    });

    const sid = sesionDueno();
    const { status, body } = await preguntar(sid, "¿Quién me debe?", {
      id: "call-deudores",
      nombre: "deudores",
      argumentos: {},
    });

    expect(status).toBe(200);
    expect(body["herramienta"]).toBe("deudores");
    expect(body["cifras"]).toEqual([{ etiqueta: "María Gómez", valor: "$ 750,00" }]);
    expect(body["reporte"]).toEqual({ href: "/panel/fiado", etiqueta: "fiado" });
  });

  it("stock_bajo devuelve unidades en stock y deep-link a /panel/productos", async () => {
    store.stock.set("demo-sku-1", 4);

    const sid = sesionDueno();
    const { status, body } = await preguntar(sid, "¿Qué productos tienen stock bajo?", {
      id: "call-stock",
      nombre: "stock_bajo",
      argumentos: {},
    });

    expect(status).toBe(200);
    expect(body["herramienta"]).toBe("stock_bajo");
    expect(body["cifras"]).toEqual([{ etiqueta: "Alfajor Jorgito", valor: "4" }]);
    expect(body["reporte"]).toEqual({ href: "/panel/productos", etiqueta: "stock" });
  });

  it("caja_dia devuelve total en ARS por medio y deep-link a /panel/caja", async () => {
    store.movements.push({
      id: "mov-1",
      tipo: "ingreso",
      metodo: "Efectivo",
      monto_centavos: "123456",
      origen: "venta",
      idempotency_key: "m-1",
    });

    const sid = sesionDueno();
    const { status, body } = await preguntar(sid, "¿Cómo está la caja hoy?", {
      id: "call-caja",
      nombre: "caja_dia",
      argumentos: {},
    });

    expect(status).toBe(200);
    expect(body["herramienta"]).toBe("caja_dia");
    expect(body["cifras"]).toEqual([
      { etiqueta: "Total en caja", valor: "$ 1.234,56" },
      { etiqueta: "Efectivo", valor: "$ 1.234,56" },
      { etiqueta: "Debito", valor: "$ 0,00" },
      { etiqueta: "Mercado Pago", valor: "$ 0,00" },
      { etiqueta: "QR", valor: "$ 0,00" },
      { etiqueta: "Transferencia", valor: "$ 0,00" },
    ]);
    expect(body["reporte"]).toEqual({ href: "/panel/caja", etiqueta: "caja" });
  });

  it("degrada limpiamente con cifras vacías y deep-link válido cuando no hay resultados", async () => {
    store.stock.clear();
    const sid = sesionDueno();

    const sinVencer = await preguntar(sid, "¿Qué vence?", {
      id: "call-empty-1",
      nombre: "por_vencer",
      argumentos: {},
    });
    expect(sinVencer.status).toBe(200);
    expect(sinVencer.body["cifras"]).toEqual([]);
    expect(sinVencer.body["reporte"]).toEqual({ href: "/panel/productos", etiqueta: "stock y lotes" });

    const sinDeudores = await preguntar(sid, "¿Quién me debe?", {
      id: "call-empty-2",
      nombre: "deudores",
      argumentos: {},
    });
    expect(sinDeudores.status).toBe(200);
    expect(sinDeudores.body["cifras"]).toEqual([]);
    expect(sinDeudores.body["reporte"]).toEqual({ href: "/panel/fiado", etiqueta: "fiado" });

    const sinTop = await preguntar(sid, "¿Qué se vendió más?", {
      id: "call-empty-3",
      nombre: "top_productos",
      argumentos: {},
    });
    expect(sinTop.status).toBe(200);
    expect(sinTop.body["cifras"]).toEqual([]);
    expect(sinTop.body["reporte"]).toEqual({ href: "/panel/reportes", etiqueta: "reportes" });

    const sinMargen = await preguntar(sid, "¿Margen de Inexistente?", {
      id: "call-empty-4",
      nombre: "margen_producto",
      argumentos: { producto: "Inexistente" },
    });
    expect(sinMargen.status).toBe(200);
    expect(sinMargen.body["cifras"]).toEqual([]);
    expect(sinMargen.body["reporte"]).toEqual({
      href: "/panel/productos?seccion=precios",
      etiqueta: "precios",
    });

    const sinRotacion = await preguntar(sid, "¿Qué no rota?", {
      id: "call-empty-5",
      nombre: "rotacion_lenta",
      argumentos: {},
    });
    expect(sinRotacion.status).toBe(200);
    expect(sinRotacion.body["cifras"]).toEqual([]);
    expect(sinRotacion.body["reporte"]).toEqual({ href: "/panel/reportes", etiqueta: "reportes" });
  });
});
