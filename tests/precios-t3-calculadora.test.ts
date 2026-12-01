import { describe, expect, it } from "vitest";
import {
  calcularDesdeCostoOMarkup,
  fijarPrecioManual,
  sugerirPrecioIngreso,
} from "../src/modules/pricing/precios.js";

describe("PRECIOS-01-T3 calculadora bidireccional y sugerencia de ingreso", () => {
  it("editar Costo o Porcentaje recalcula Precio redondeado arriba y deja modo markup_fijo", () => {
    const res = calcularDesdeCostoOMarkup({
      costoCentavos: 100_00n, // $100
      markupBp: 3000, // 30%
      pasoCentavos: 1_000n, // $10
    });

    expect(res).toEqual({
      modo: "markup_fijo",
      precioCentavos: 130_00n, // $130
      markupBp: 3000,
      precioManualCentavos: null,
      gananciaCentavos: 30_00n,
      recargoBp: 3000,
    });

    // Con redondeo arriba al paso de $10: $103 * 1.30 = $133.90 -> $140
    const redondeado = calcularDesdeCostoOMarkup({
      costoCentavos: 103_00n,
      markupBp: 3000,
      pasoCentavos: 1_000n,
    });
    expect(redondeado.precioCentavos).toBe(140_00n);
    expect(redondeado.gananciaCentavos).toBe(37_00n);
  });

  it("pisar el Precio a mano pasa a modo manual con markupBp = null y sin recálculo", () => {
    const res = fijarPrecioManual({
      costoCentavos: 100_00n,
      precioCentavos: 155_00n,
    });

    expect(res).toEqual({
      modo: "manual",
      precioCentavos: 155_00n,
      markupBp: null,
      precioManualCentavos: 155_00n,
      gananciaCentavos: 55_00n,
      recargoBp: 5500,
    });
  });

  it("costo $0 en modo manual o markup_fijo deja recargoBp = null", () => {
    const res = fijarPrecioManual({
      costoCentavos: 0n,
      precioCentavos: 50_00n,
    });
    expect(res.recargoBp).toBeNull();
    expect(res.gananciaCentavos).toBe(50_00n);
  });

  it("sugerencia al registrar ingreso usa markup del producto o default y tilda check solo en markup_fijo", () => {
    const fijo = sugerirPrecioIngreso({
      costoLoteCentavos: 200_00n,
      modoProducto: "markup_fijo",
      markupProductoBp: 4000,
      markupDefectoBp: 3000,
      pasoCentavos: 1_000n,
    });
    expect(fijo).toEqual({
      precioSugeridoCentavos: 280_00n,
      markupAplicadoBp: 4000,
      checkActualizarTildado: true,
    });

    const manual = sugerirPrecioIngreso({
      costoLoteCentavos: 200_00n,
      modoProducto: "manual",
      markupProductoBp: null,
      markupDefectoBp: 3000,
      pasoCentavos: 1_000n,
    });
    expect(manual).toEqual({
      precioSugeridoCentavos: 260_00n,
      markupAplicadoBp: 3000,
      checkActualizarTildado: false,
    });
  });
});
