import { beforeEach, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { ctx } from "./helpers/ctx.js";
import { POST as POSTSales } from "../src/pages/api/sales.js";
import { GET as GETTickets } from "../src/pages/api/tickets.js";
import { control, costHistoryEnMemoria, pricingAuditLogEnMemoria, productMarkupsEnMemoria, resetStore, store } from "../src/lib/store.js";
import { COOKIE_SESION, crearSesion } from "../src/modules/auth/sesiones.js";
import { registrarCostoProducto } from "../src/lib/repos/precios.js";
import { armarCobroDesdeCarrito } from "../src/modules/sales/carrito_armar_cobro.js";

function ventaBody(seq: number, over: Record<string, unknown> = {}) {
  return {
    lineas: [{ product_id: "demo-sku-1", qty: 1, precio_centavos: 10_000 }],
    medio: "Efectivo",
    device_code: "caja-01",
    seq_local: seq,
    client_occurred_at: new Date().toISOString(),
    offline: false,
    ...over,
  };
}

async function postSales(over: Record<string, unknown> = {}, headers: Record<string, string> = {}) {
  const key = crypto.randomUUID();
  const res = (await POSTSales(
    ctx("http://localhost/api/sales", {
      method: "POST",
      headers: { "Content-Type": "application/json", "Idempotency-Key": key, ...headers },
      body: ventaBody(1, over),
    }),
  )) as Response;
  return { status: res.status, json: (await res.json()) as Record<string, unknown>, key };
}

describe("PRECIOS-01-T4 Seam 1: descuento por ticket en POST /api/sales (PRECIOS-S10)", () => {
  beforeEach(() => {
    delete process.env.TENANT_MODE;
    delete process.env.TENANT_DATABASE_URL;
    resetStore();
    store.stock.set("demo-sku-1", 10);
    store.stock.set("demo-sku-2", 10);
  });

  it("aplica descuento porcentual por ticket, baja el total y lo congela en desc_ticket_centavos de cada línea", async () => {
    const { status, json } = await postSales({
      lineas: [
        { product_id: "demo-sku-1", qty: 1, precio_centavos: 10_000 },
        { product_id: "demo-sku-2", qty: 2, precio_centavos: 5_000 },
      ],
      descuento_ticket: { tipo: "porcentaje", porcentaje_bp: 1000 }, // 10% sobre $200 = $20
    });
    expect(status).toBe(201);
    expect(json["total_centavos"]).toBe("18000");

    const t = (await GETTickets(ctx(`http://localhost/api/tickets?numero=${json["ticket_definitivo"]}`))) as Response;
    expect(t.status).toBe(200);
    const tj = (await t.json()) as { lineas: Array<Record<string, string>> };
    expect(tj.lineas).toEqual([
      {
        sku: "demo-sku-1",
        qty: 1,
        precio_centavos: "10000",
        bruto_centavos: "10000",
        desc_linea_centavos: "0",
        desc_ticket_centavos: "1000",
        neto_centavos: "9000",
      },
      {
        sku: "demo-sku-2",
        qty: 2,
        precio_centavos: "5000",
        bruto_centavos: "10000",
        desc_linea_centavos: "0",
        desc_ticket_centavos: "1000",
        neto_centavos: "9000",
      },
    ]);
  });

  it("aplica descuento por monto fijo en el ticket y lo prorratea entre líneas", async () => {
    const { status, json } = await postSales({
      lineas: [
        { product_id: "demo-sku-1", qty: 1, precio_centavos: 10_000 },
        { product_id: "demo-sku-2", qty: 1, precio_centavos: 10_000 },
      ],
      descuento_ticket: { tipo: "monto", monto_centavos: 3_001 },
    });
    expect(status).toBe(201);
    expect(json["total_centavos"]).toBe("16999");

    const t = (await GETTickets(ctx(`http://localhost/api/tickets?numero=${json["ticket_definitivo"]}`))) as Response;
    const tj = (await t.json()) as { lineas: Array<Record<string, string>> };
    const sumaDescTicket = tj.lineas.reduce((acc, l) => acc + Number(l["desc_ticket_centavos"]), 0);
    expect(sumaDescTicket).toBe(3001);
    expect(tj.lineas.every((l) => l["desc_linea_centavos"] === "0")).toBe(true);
  });

  it("rechaza con 422 descuentos que suben el precio o exceden 100% o el total", async () => {
    const negMonto = await postSales({ descuento_ticket: { tipo: "monto", monto_centavos: -500 } });
    expect(negMonto.status).toBe(422);

    const negPct = await postSales({ descuento_ticket: { tipo: "porcentaje", porcentaje_bp: -100 } });
    expect(negPct.status).toBe(422);

    const ceroPct = await postSales({ descuento_ticket: { tipo: "porcentaje", porcentaje_bp: 0 } });
    expect(ceroPct.status).toBe(422);

    const sobreCien = await postSales({ descuento_ticket: { tipo: "porcentaje", porcentaje_bp: 10_001 } });
    expect(sobreCien.status).toBe(422);

    const sobreTotal = await postSales({ descuento_ticket: { tipo: "monto", monto_centavos: 20_000 } });
    expect(sobreTotal.status).toBe(422);
  });
});

function cookieSesion(sub: string, rol: "dueno" | "empleado"): string {
  const ahora = new Date();
  const tenantId = "t-t4";
  if (!control.tenants.has(tenantId)) {
    control.tenants.set(tenantId, {
      id: tenantId,
      nombreComercio: "Kiosco T4",
      slug: "kiosco-t4",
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
  const c = crearSesion({ googleSub: sub, tenantId, ahora });
  control.sessions.set(c.registro.idHash, {
    idHash: c.registro.idHash,
    googleSub: sub,
    tenantId,
    expiraAt: c.registro.expiraAt,
    expiraAbsoluta: c.registro.expiraAbsoluta,
    lastSeenAt: ahora.toISOString(),
  });
  return `${COOKIE_SESION}=${c.idPlano}`;
}

describe("PRECIOS-01-T4 Seam 2: alta al vuelo con Costo + % y creadoPor = vendedor (PRECIOS-S11)", () => {
  beforeEach(() => {
    delete process.env.TENANT_MODE;
    delete process.env.TENANT_DATABASE_URL;
    resetStore();
    store.stock.set("demo-sku-1", 10);
  });

  it("empleado que cobra alta calculada con Costo + % persiste markup_fijo y cost_history con creadoPor = empleado", async () => {
    const cookie = cookieSesion("emp-cajero-t4", "empleado");
    const { status } = await postSales(
      {
        lineas: [
          {
            product_id: "ALTA-EMP-1",
            qty: 1,
            precio_centavos: 13_000,
            alta: { nombre: "Alfajor Nuevo", costo_centavos: 10_000, markup_bp: 3000 },
          },
        ],
      },
      { cookie },
    );
    expect(status).toBe(201);

    const historial = costHistoryEnMemoria();
    expect(historial).toHaveLength(1);
    expect(historial[0]?.sku).toBe("ALTA-EMP-1");
    expect(historial[0]?.costoCentavos).toBe(10_000n);
    expect(historial[0]?.creadoPor).toBe("emp-cajero-t4");

    expect(productMarkupsEnMemoria().get("ALTA-EMP-1")).toMatchObject({
      sku: "ALTA-EMP-1",
      modo: "markup_fijo",
      markupBp: 3000,
      precioManualCentavos: null,
    });
  });

  it("alta con Costo y precio tipeado directo persiste manual con creadoPor = dueño", async () => {
    const cookie = cookieSesion("dueno-t4", "dueno");
    const { status } = await postSales(
      {
        lineas: [
          {
            product_id: "ALTA-MANUAL-1",
            qty: 1,
            precio_centavos: 14_500,
            alta: { nombre: "Gaseosa Manual", costo_centavos: 10_000 },
          },
        ],
      },
      { cookie },
    );
    expect(status).toBe(201);

    const historial = costHistoryEnMemoria();
    expect(historial).toHaveLength(1);
    expect(historial[0]?.creadoPor).toBe("dueno-t4");
    expect(productMarkupsEnMemoria().get("ALTA-MANUAL-1")).toMatchObject({
      sku: "ALTA-MANUAL-1",
      modo: "manual",
      markupBp: null,
      precioManualCentavos: 14_500n,
    });
  });

  it("alta sin Costo solo escribe el producto sin cost_history ni product_markups, y revierte si la venta falla", async () => {
    const { status: okStatus } = await postSales({
      lineas: [
        {
          product_id: "ALTA-SIN-COSTO",
          qty: 1,
          precio_centavos: 5_000,
          alta: { nombre: "Caramelo" },
        },
      ],
    });
    expect(okStatus).toBe(201);
    expect(store.productos.has("ALTA-SIN-COSTO")).toBe(true);
    expect(costHistoryEnMemoria()).toHaveLength(0);
    expect(productMarkupsEnMemoria().has("ALTA-SIN-COSTO")).toBe(false);

    // Si la venta falla (descuento inválido), no queda producto ni precios
    const { status: failStatus } = await postSales({
      lineas: [
        {
          product_id: "ALTA-FALLIDA",
          qty: 1,
          precio_centavos: 5_000,
          alta: { nombre: "Fallido", costo_centavos: 3_000, markup_bp: 3000 },
        },
      ],
      descuento_ticket: { tipo: "monto", monto_centavos: 9_999 },
    });
    expect(failStatus).toBe(422);
    expect(store.productos.has("ALTA-FALLIDA")).toBe(false);
    expect(costHistoryEnMemoria()).toHaveLength(0);
    expect(productMarkupsEnMemoria().has("ALTA-FALLIDA")).toBe(false);
  });
});

describe("PRECIOS-01-T4 Seam 3: aviso suave bajo costo y sin pricing_audit_log (PRECIOS-S13)", () => {
  beforeEach(() => {
    delete process.env.TENANT_MODE;
    delete process.env.TENANT_DATABASE_URL;
    resetStore();
    store.stock.set("demo-sku-1", 10);
    store.stock.set("demo-sku-2", 10);
  });

  it("cobra igual con aviso lineas_bajo_costo cuando el precio final queda debajo del costo de referencia y no escribe pricing_audit_log", async () => {
    await registrarCostoProducto({
      sku: "demo-sku-1",
      costoCentavos: 10_000n,
      precioVigenteCentavos: 13_000n,
      motivo: "alta_producto",
      creadoPor: "dueno-1",
    });

    // Caso A: precio editado directo por debajo del costo ($80 < $100)
    const bajoDirecto = await postSales({
      lineas: [{ product_id: "demo-sku-1", qty: 1, precio_centavos: 8_000 }],
    });
    expect(bajoDirecto.status).toBe(201);
    expect(bajoDirecto.json["lineas_bajo_costo"]).toEqual(["demo-sku-1"]);
    expect(pricingAuditLogEnMemoria()).toHaveLength(0);

    // Caso B: precio $110 pero descuento 20% lo deja en $88 (< $100)
    const bajoPorDescuento = await postSales({
      lineas: [{ product_id: "demo-sku-1", qty: 1, precio_centavos: 11_000 }],
      descuento_ticket: { tipo: "porcentaje", porcentaje_bp: 2000 },
    });
    expect(bajoPorDescuento.status).toBe(201);
    expect(bajoPorDescuento.json["total_centavos"]).toBe("8800");
    expect(bajoPorDescuento.json["lineas_bajo_costo"]).toEqual(["demo-sku-1"]);
    expect(pricingAuditLogEnMemoria()).toHaveLength(0);

    // Caso C: sin costo de referencia o precio >= costo => lineas_bajo_costo vacío
    const normal = await postSales({
      lineas: [
        { product_id: "demo-sku-1", qty: 1, precio_centavos: 10_000 },
        { product_id: "demo-sku-2", qty: 1, precio_centavos: 5_000 },
      ],
    });
    expect(normal.status).toBe(201);
    expect(normal.json["lineas_bajo_costo"]).toEqual([]);
  });
});

describe("PRECIOS-01-T4 Seam 4: armarCobroDesdeCarrito y UI de /venta", () => {
  it("armarCobroDesdeCarrito aplica descuentoTicket y rechaza descuentos inválidos", () => {
    const ok = armarCobroDesdeCarrito({
      carrito: [{ product_id: "SKU-1", qty: 2, precio_centavos: 5_000 }],
      medio: "Efectivo",
      device_code: "CAJA1",
      seq_local: 1,
      offline: false,
      occurredAtIso: "2026-12-01T12:00:00.000Z",
      descuentoTicket: { tipo: "porcentaje", porcentajeBp: 1000 },
    });
    expect(ok.ok).toBe(true);
    if (ok.ok) {
      expect(ok.ticketBase.total).toBe("9000");
      expect(ok.payload.descuento_ticket).toEqual({ tipo: "porcentaje", porcentaje_bp: 1000 });
    }

    const invalido = armarCobroDesdeCarrito({
      carrito: [{ product_id: "SKU-1", qty: 1, precio_centavos: 5_000 }],
      medio: "Efectivo",
      device_code: "CAJA1",
      seq_local: 2,
      offline: false,
      occurredAtIso: "2026-12-01T12:00:00.000Z",
      descuentoTicket: { tipo: "monto", montoCentavos: 5_000n },
    });
    expect(invalido).toEqual({ ok: false, codigo: "descuento_invalido" });
  });

  it("/venta tiene barra de total + hoja de descuento por ticket, aviso bajo costo, y no tiene descuento por línea", () => {
    const ventaAstro = readFileSync(resolve(process.cwd(), "src/pages/venta.astro"), "utf8");
    expect(ventaAstro).toContain('id="abrir-descuento"');
    expect(ventaAstro).toContain('id="hoja-descuento"');
    expect(ventaAstro).toContain('id="aviso-bajo-costo"');
    expect(ventaAstro).toContain("lineas_bajo_costo");
    expect(ventaAstro).toContain("precioCalculadoAlta");
    expect(ventaAstro).not.toContain("descuento-linea");
    expect(ventaAstro).not.toContain("descuentos_linea");
  });
});
