import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ctx } from "./helpers/ctx.js";
import { conModoTenant, conTenant } from "../src/lib/tenant-mode.js";
import { crearProveedorCobro, olvidarPlanesEnMemoria } from "../src/lib/repos/planes.js";
import { resetStore, store } from "../src/lib/store.js";
import { crear_homo_fake } from "../src/modules/fiscal/homo-fake.js";
import { procesar_pendiente } from "../src/modules/fiscal/worker.js";
import { POST as POST_SALES } from "../src/pages/api/sales.js";
import { POST as POST_RETURNS } from "../src/pages/api/returns.js";

// shared sin URL compartida resuelve planes y datos en memoria.
const MODO = { multi: false, shared: true, tenantPorDefecto: "slice0" } as const;

function enComercio<T>(tenantId: string, fn: () => Promise<T>): Promise<T> {
  return conModoTenant(MODO, () => conTenant(tenantId, fn));
}

async function vender(tenantId: string, key: string, seq: number, over: Record<string, unknown> = {}) {
  return enComercio(tenantId, async () => {
    const res = await POST_SALES(
      ctx("http://localhost/api/sales", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Idempotency-Key": key },
        body: {
          lineas: [{ product_id: "demo-sku-1", qty: 1, precio_centavos: 266000 }],
          medio: "Efectivo",
          device_code: "MOST-01",
          seq_local: seq,
          client_occurred_at: new Date().toISOString(),
          offline: false,
          ...over,
        },
      }),
    );
    return { status: res.status, json: (await res.json()) as Record<string, unknown> };
  });
}

async function devolver(tenantId: string, key: string, saleId: string) {
  return enComercio(tenantId, async () => {
    const res = await POST_RETURNS(
      ctx("http://localhost/api/returns", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Idempotency-Key": key },
        body: {
          sale_id: saleId,
          monto_centavos: 266000,
          items: [{ product_id: "demo-sku-1", qty: 1 }],
          medio: "Efectivo",
          motivo: "cliente arrepentido",
          actor: "dueno",
          client_occurred_at: new Date().toISOString(),
        },
      }),
    );
    return { status: res.status, json: (await res.json()) as Record<string, unknown> };
  });
}

const docsDeVenta = (tenantId: string, saleId: string) =>
  conModoTenant(MODO, () =>
    conTenant(tenantId, () => [...store.fiscalDocs.values()].filter((d) => d.sale_id === saleId)),
  );

describe("P10-110: ventas y devoluciones según Plan Plus/Pro", () => {
  beforeEach(async () => {
    delete process.env.TENANT_DATABASE_URL;
    olvidarPlanesEnMemoria();
    resetStore();
    const cobro = crearProveedorCobro();
    await cobro.crearSuscripcion({ tenantId: "t-basico", planId: "basico" });
    await cobro.crearSuscripcion({ tenantId: "t-plus", planId: "plus" });
    await cobro.crearSuscripcion({ tenantId: "t-prueba-plus", planId: "plus", estadoCobro: "prueba" });
    await cobro.crearSuscripcion({ tenantId: "t-pro", planId: "pro" });
  });
  afterEach(() => olvidarPlanesEnMemoria());

  it.each(["t-plus", "t-pro"])("%s pago: la venta nueva encola su documento fiscal", async (tenantId) => {
    const v = await vender(tenantId, `k-${tenantId}-1`, 1);
    expect(v.status).toBe(201);
    expect(v.json["fiscal_estado"]).not.toBeNull();
    expect(docsDeVenta(tenantId, String(v.json["sale_id"])).length).toBe(1);
  });

  it.each(["t-basico", "t-prueba-plus", "t-sin-plan"])("%s: la venta se registra y no crea documento fiscal", async (tenantId) => {
    const v = await vender(tenantId, `k-${tenantId}-1`, 1);
    expect(v.status).toBe(201);
    expect(v.json["fiscal_estado"]).toBeNull();
    expect(docsDeVenta(tenantId, String(v.json["sale_id"]))).toEqual([]);
  });

  it("sin Plan Plus/Pro pago, los datos fiscales del payload no frenan la venta (ni 422 por CUIT)", async () => {
    const v = await vender("t-basico", "k-basico-cuit", 2, { fiscal_receptor_cuit: "123", fiscal_cond_iva_receptor: 1 });
    expect(v.status).toBe(201);
    expect(v.json["fiscal_estado"]).toBeNull();
  });

  it("devolución de una venta sin factura ARCA no emite Nota de Crédito", async () => {
    const v = await vender("t-basico", "k-basico-dev", 3);
    const d = await devolver("t-basico", "r-basico-1", String(v.json["sale_id"]));
    expect(d.status).toBe(201);
    expect(d.json["fiscal_estado"]).toBe("sin_factura");
    expect(d.json["nc_tipo"] ?? null).toBeNull();
  });

  it("devolución tras bajar de Pro conserva la Nota de Crédito de una venta ya facturada", async () => {
    const v = await vender("t-pro", "k-bajada-1", 4);
    const saleId = String(v.json["sale_id"]);
    await conModoTenant(MODO, () =>
      conTenant("t-pro", async () => {
        const [clave, doc] = [...store.fiscalDocs.entries()].find(([, d]) => d.sale_id === saleId)!;
        const r = await procesar_pendiente({ doc, lastNumber: 0, totalCentavos: 266000n, cuit: 20933331726, provider: crear_homo_fake() });
        store.fiscalDocs.set(clave, r.doc);
      }),
    );
    await crearProveedorCobro().crearSuscripcion({ tenantId: "t-pro", planId: "basico" });
    const d = await devolver("t-pro", "r-bajada-1", saleId);
    expect(d.status).toBe(201);
    expect(d.json["nc_tipo"]).not.toBeNull();
    expect(d.json["fiscal_estado"]).not.toBe("sin_factura");
  });
});
