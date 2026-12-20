import { beforeEach, describe, expect, it } from "vitest";
import { ctx } from "./helpers/ctx.js";
import { resetStore, costHistoryEnMemoria } from "../src/lib/store.js";
import { altaProducto } from "../src/lib/repos/catalogo.js";
import { altaProveedor, crearOrdenRepo, cerrarOrdenRepo } from "../src/lib/repos/proveedores.js";
import { confirmarBorradorRepo, confirmarBorradorOcrRepo, ingerirBorradorRepo } from "../src/lib/repos/facturas-proveedor.js";
import { leerCostosReferenciaPorSkus } from "../src/lib/repos/precios.js";
import { POST as postDraft } from "../src/pages/api/supplier-invoices/drafts.js";

const AHORA = "2026-10-15T12:00:00.000Z";
const CUIT = "20-12345678-6";

describe("PR 2: facturas de proveedor y órdenes de compra alimentan cost_history", () => {
  beforeEach(() => {
    delete process.env.TENANT_MODE;
    delete process.env.TENANT_DATABASE_URL;
    resetStore();
  });

  it("confirma factura con items via API, consolida SKU duplicado por promedio ponderado, ignora SKU inexistente y no duplica al cerrar OC vinculada", async () => {
    await altaProducto({ sku: "YERBA-1K", nombre: "Yerba 1kg", precioCentavos: 450_000, sector: "almacen", controlaVencimiento: false });
    await altaProveedor({ cuit: CUIT, nombre: "Distribuidora Norte", ahoraIso: AHORA });
    await crearOrdenRepo({
      key: "oc-vinc-1",
      supplierCuit: CUIT,
      lineas: [{ sku: "YERBA-1K", qty: 10, costoCentavos: 300_000n }],
      creadoPor: "dueno",
      ahoraIso: AHORA,
    });

    const ing = (await postDraft(
      ctx("http://x/api/supplier-invoices/drafts", {
        method: "POST",
        headers: { "Idempotency-Key": "fac-pr2-1" },
        body: {
          origen: "wa",
          bytes_ref: "img://fac1.jpg",
          es_comprobante: true,
          cuit_texto: CUIT,
          nombre_proveedor: "Distribuidora Norte",
          fecha_texto: "15/10/2026",
          total_texto: "30000.00",
          items: [
            { sku: "yerba-1k", cantidad: 4, subtotal_centavos: 1_000_000 },
            { sku: "YERBA-1K", cantidad: 6, subtotal_centavos: 1_800_000 },
            { sku: "FLETE-NO-EXISTE", cantidad: 1, subtotal_centavos: 200_000 },
          ],
        },
      }),
    )) as Response;
    expect(ing.status).toBe(201);
    const ingJson = (await ing.json()) as { draft_id: string };

    const conf = await confirmarBorradorRepo({
      draftId: ingJson.draft_id,
      quien: "dueno",
      ahoraIso: AHORA,
    });
    expect(conf.status).toBe(201);
    expect(conf.body.vinculo).toEqual({ order_id: "oc-oc-vinc-1" });

    const historial = costHistoryEnMemoria().filter((h) => h.sku === "YERBA-1K");
    expect(historial).toHaveLength(1);
    // Promedio ponderado: (4*250_000 + 6*300_000) / 10 = 280_000
    expect(historial[0]?.costoCentavos).toBe(280_000n);
    expect(historial[0]?.precioVigenteCentavos).toBe(450_000n);
    expect(costHistoryEnMemoria().some((h) => h.sku === "FLETE-NO-EXISTE")).toBe(false);

    const costos = await leerCostosReferenciaPorSkus(["YERBA-1K"]);
    expect(costos.get("YERBA-1K")).toBe(280_000n);
  });

  it("confirmarBorradorOcrRepo registra costo en cost_history", async () => {
    await altaProducto({ sku: "AZUCAR-1K", nombre: "Azúcar 1kg", precioCentavos: 180_000, sector: "almacen", controlaVencimiento: false });
    const ing = await ingerirBorradorRepo({
      key: "fac-ocr-1",
      origen: "gmail",
      bytesRef: "pdf://fac2.pdf",
      esComprobante: true,
      cuitTexto: CUIT,
      nombreProveedor: "Ingenio",
      fechaTexto: "15/10/2026",
      totalTexto: "5000.00",
      items: [{ sku: "AZUCAR-1K", cantidad: 5, subtotalCentavos: 500_000n }],
      fotoPendiente: false,
      ahoraIso: AHORA,
    });
    expect(ing.status).toBe(201);
    const draftId = String(ing.body.draft_id);

    const conf = await confirmarBorradorOcrRepo({ draftId, quien: "dueno", ahoraIso: AHORA });
    expect(conf.status).toBe(201);

    const costos = await leerCostosReferenciaPorSkus(["AZUCAR-1K"]);
    expect(costos.get("AZUCAR-1K")).toBe(100_000n);
  });

  it("cerrarOrdenRepo registra costos en cost_history y rechaza segundo cierre sin duplicar", async () => {
    await altaProducto({ sku: "ACEITE-900", nombre: "Aceite 900ml", precioCentavos: 320_000, sector: "almacen", controlaVencimiento: false });
    await altaProveedor({ cuit: CUIT, nombre: "Aceitera", ahoraIso: AHORA });
    const oc = await crearOrdenRepo({
      key: "oc-directa-1",
      supplierCuit: CUIT,
      lineas: [{ sku: "ACEITE-900", qty: 12, costoCentavos: 210_000n }],
      creadoPor: "dueno",
      ahoraIso: AHORA,
    });
    expect(oc.ok).toBe(true);
    if (!oc.ok) return;

    const c1 = await cerrarOrdenRepo({ orderId: oc.orderId, quien: "dueno", ahoraIso: AHORA });
    expect(c1.ok).toBe(true);

    const c2 = await cerrarOrdenRepo({ orderId: oc.orderId, quien: "dueno", ahoraIso: AHORA });
    expect(c2.ok).toBe(false);

    const historial = costHistoryEnMemoria().filter((h) => h.sku === "ACEITE-900");
    expect(historial).toHaveLength(1);
    expect(historial[0]?.costoCentavos).toBe(210_000n);
    expect(historial[0]?.motivo).toBe(`oc ${oc.orderId}`);
  });
});
