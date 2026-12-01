import { beforeEach, describe, expect, it } from "vitest";
import { POST as crearProducto } from "../src/pages/api/products.js";
import { GET as listarProductos } from "../src/pages/api/products.js";
import { POST as ingresarStock } from "../src/pages/api/stock/ingreso.js";
import { GET as listarCostos } from "../src/pages/api/prices/costs.js";
import {
  crearListaPricingAuditLog,
} from "../src/lib/repos/_almacen.js";
import { resetStore } from "../src/lib/store.js";

function ctx(url: string, body?: unknown, method = "POST"): any {
  const request = new Request(url, {
    method,
    headers: { "content-type": "application/json" },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  return { request, url: new URL(url) };
}

describe("PRECIOS-01-T3 POST /api/stock/ingreso", () => {
  beforeEach(() => {
    resetStore();
  });

  it("registra lote + cost_history y, si actualizar_precio=true, actualiza precio y pricing_audit_log", async () => {
    const alta = await crearProducto(
      ctx("http://localhost/api/products", {
        sku: "ING-FIJO",
        nombre: "Yerba 500g",
        precio_centavos: 130_00,
        costo_centavos: 100_00,
        modo_precio: "markup_fijo",
        markup_bp: 3000,
      }),
    );
    expect(alta.status).toBe(201);

    const ing = await ingresarStock(
      ctx("http://localhost/api/stock/ingreso", {
        sku: "ING-FIJO",
        cantidad: 10,
        costo_centavos: 120_00,
        actualizar_precio: true,
        nuevo_precio_centavos: 160_00,
      }),
    );
    expect(ing.status).toBe(201);

    const costosRes = await listarCostos(ctx("http://localhost/api/prices/costs?sku=ING-FIJO", undefined, "GET"));
    const costosJson = await costosRes.json();
    expect(costosJson.historial.length).toBe(2);
    expect(costosJson.costo_referencia_centavos).toBe(120_00);

    const prodsRes = await listarProductos(ctx("http://localhost/api/products?q=ING-FIJO", undefined, "GET"));
    const prodsJson = await prodsRes.json();
    expect(prodsJson.productos[0].precioCentavos).toBe(160_00);

    const audit = crearListaPricingAuditLog().listar();
    expect(audit.some((a) => a.sku === "ING-FIJO" && a.despues.texto === "16000")).toBe(true);
  });

  it("si actualizar_precio es false u omitido, registra lote + cost_history sin pisar el precio vigente", async () => {
    await crearProducto(
      ctx("http://localhost/api/products", {
        sku: "ING-MANUAL",
        nombre: "Azucar 1kg",
        precio_centavos: 150_00,
        costo_centavos: 100_00,
        modo_precio: "manual",
      }),
    );

    const ing = await ingresarStock(
      ctx("http://localhost/api/stock/ingreso", {
        sku: "ING-MANUAL",
        cantidad: 5,
        costo_centavos: 120_00,
        actualizar_precio: false,
      }),
    );
    expect(ing.status).toBe(201);

    const prodsRes = await listarProductos(ctx("http://localhost/api/products?q=ING-MANUAL", undefined, "GET"));
    const prodsJson = await prodsRes.json();
    expect(prodsJson.productos[0].precioCentavos).toBe(150_00);

    const costosRes = await listarCostos(ctx("http://localhost/api/prices/costs?sku=ING-MANUAL", undefined, "GET"));
    const costosJson = await costosRes.json();
    expect(costosJson.historial.length).toBe(2);
    expect(costosJson.costo_referencia_centavos).toBe(120_00);
  });
});
