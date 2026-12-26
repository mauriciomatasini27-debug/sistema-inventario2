import { beforeEach, describe, expect, it } from "vitest";
import { ctx } from "./helpers/ctx.js";
import { resetStore } from "../src/lib/store.js";
import { accion_para, texto_castellano } from "../src/modules/fiscal/bandeja.js";
import { mapaTicketsPorVenta, parsearComprobanteBusqueda } from "../src/lib/repos/tickets.js";
import { POST as postSales } from "../src/pages/api/sales.js";
import { GET as getTickets } from "../src/pages/api/tickets.js";
import { GET as getHistory } from "../src/pages/api/fiscal/history.js";

function modoSingleSinDb() {
  delete process.env.TENANT_MODE;
  delete process.env.TENANT_DATABASE_URL;
}

describe("UX-FISCAL-DEVOLUCIONES-POS", () => {
  beforeEach(() => {
    modoSingleSinDb();
    resetStore();
  });

  it("mapea error ARCA 10069 a mensaje claro y acción completar", () => {
    expect(texto_castellano("10069")).toContain("propio CUIT");
    expect(accion_para("10069")).toBe("completar");
  });

  it("parsea comprobantes ptoVta-cbteNro y rechaza formatos inválidos", () => {
    expect(parsearComprobanteBusqueda("00004-00000001")).toEqual({ ptoVta: "4", cbteNro: 1 });
    expect(parsearComprobanteBusqueda("4-25")).toEqual({ ptoVta: "4", cbteNro: 25 });
    expect(parsearComprobanteBusqueda("00004-0")).toBeNull();
    expect(parsearComprobanteBusqueda("T-000001")).toBeNull();
    expect(parsearComprobanteBusqueda("86521249910061")).toBeNull();
  });

  it("GET /api/tickets?recientes=1 devuelve últimas ventas en memoria y mapaTicketsPorVenta tolera IDs no-UUID", async () => {
    const rVenta = await postSales(
      ctx("http://x/api/sales", {
        method: "POST",
        headers: { "Idempotency-Key": `ux-v3-${Date.now()}` },
        body: {
          lineas: [{ product_id: "demo-sku-1", qty: 1, precio_centavos: 12000 }],
          medio: "Efectivo",
          device_code: "caja-01",
          seq_local: 1,
          client_occurred_at: new Date().toISOString(),
          offline: false,
        },
      }),
    );
    expect(rVenta.status).toBe(201);
    const venta = (await rVenta.json()) as { sale_id: string; ticket_definitivo: string };

    const rRecientes = await getTickets(ctx("http://x/api/tickets?recientes=1&limite=5"));
    expect(rRecientes.status).toBe(200);
    const cuerpo = (await rRecientes.json()) as { tickets: Array<{ sale_id: string; ticket_definitivo: string | null }> };
    expect(cuerpo.tickets.some((t) => t.sale_id === venta.sale_id)).toBe(true);

    const mapa = await mapaTicketsPorVenta([venta.sale_id, "venta-no-uuid", null]);
    expect(mapa.get(venta.sale_id)).toBe(venta.ticket_definitivo);
    expect(mapa.has("venta-no-uuid")).toBe(false);
  });

  it("GET /api/fiscal/history devuelve docs válidos", async () => {
    const r = await getHistory(ctx("http://x/api/fiscal/history"));
    expect(r.status).toBe(200);
    const cuerpo = (await r.json()) as { docs: unknown[] };
    expect(Array.isArray(cuerpo.docs)).toBe(true);
  });
});
