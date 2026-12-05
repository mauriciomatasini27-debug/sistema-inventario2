import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { armarAltaProducto } from "../src/modules/stock/alta-producto-panel.js";
import { armarIngreso } from "../src/modules/stock/operaciones-panel.js";

describe("PRECIOS-01-T3 /panel/stock UI y armadores", () => {
  it("armarAltaProducto incluye costo_centavos, modo_precio y markup_bp cuando se usan", () => {
    const fijo = armarAltaProducto({
      nombre: "Fideos 500g",
      precioCentavos: 130_00,
      costoCentavos: 100_00,
      modoPrecio: "markup_fijo",
      markupBp: 3000,
      entropiaSku: "abc12345",
    });
    expect(fijo).toMatchObject({
      precio_centavos: 130_00,
      costo_centavos: 100_00,
      modo_precio: "markup_fijo",
      markup_bp: 3000,
    });

    const sinCosto = armarAltaProducto({
      nombre: "Sal 500g",
      precioCentavos: 50_00,
      costoCentavos: null,
      modoPrecio: "manual",
      entropiaSku: "def67890",
    });
    expect(sinCosto).not.toHaveProperty("costo_centavos");
    expect(sinCosto.modo_precio).toBe("manual");
  });

  it("armarIngreso incluye actualizar_precio y nuevo_precio_centavos cuando corresponde", () => {
    const ing = armarIngreso({
      sku: "YERBA-1",
      cantidad: 5,
      costoCentavos: 120_00,
      actualizarPrecio: true,
      nuevoPrecioCentavos: 160_00,
    });
    expect(ing.body).toMatchObject({
      sku: "YERBA-1",
      cantidad: 5,
      costo_centavos: 120_00,
      actualizar_precio: true,
      nuevo_precio_centavos: 160_00,
    });
  });

  it("/panel/stock integra calculadora en Agregar producto, sugerencia en Registrar ingreso y calculadora opcional en Completá el precio", () => {
    const stock = readFileSync("src/pages/panel/_secciones/ProductosCatalogo.astro", "utf8");
    expect(stock).toContain('id="alta-markup"');
    expect(stock).toContain('id="alta-chips-precio"');
    expect(stock).toContain("calcularDesdeCostoOMarkup");
    expect(stock).toContain("fijarPrecioManual");
    expect(stock).toContain('id="ingreso-precio-sugerido"');
    expect(stock).toContain('id="ingreso-actualizar-precio"');
    expect(stock).toContain("sugerirPrecioIngreso");
    expect(stock).toContain("/api/prices/settings");
  });
});
