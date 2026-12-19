import { describe, expect, it } from "vitest";
import { fichaProducto } from "../src/modules/pricing/precios.js";

describe("ADR-0142 T9 (#689): carga sobre precio unificada y margen neto en fichaProducto()", () => {
  it("con tasas en 0 por defecto, cargaBp coincide con margenBp y margenNetoBp === margenBp", () => {
    const f = fichaProducto({ costoCentavos: 10_000n, precioCentavos: 20_000n });
    expect(f.impuestosBp).toBe(0);
    expect(f.comisionesBp).toBe(0);
    expect(f.gananciaCentavos).toBe(10_000n);
    expect(f.margenBp).toBe(5_000);
    expect(f.cargaBp).toBe(5_000);
    expect(f.cargaOk).toBe(true);
    expect(f.margenNetoBp).toBe(5_000);
    expect(f.gananciaNetaCentavos).toBe(10_000n);
    expect(f.alertaMargenNeto).toBe(false);
  });

  it("no suma doblemente impuestos y comisiones en cargaBp y calcula margenNetoBp y gananciaNetaCentavos mitad-arriba", () => {
    // Precio $200 (20.000), costo $100 (10.000) => margen bruto 50% (5000bp), cargaBp = 5000 (< 6000 => cargaOk true).
    // Impuestos 15% (1500bp) + comisiones 10% (1000bp) => margen neto 25% (2500bp), ganancia neta $50 (5.000).
    const f = fichaProducto({
      costoCentavos: 10_000n,
      precioCentavos: 20_000n,
      impuestosBp: 1_500,
      comisionesBp: 1_000,
    });
    expect(f.cargaBp).toBe(5_000);
    expect(f.cargaOk).toBe(true);
    expect(f.impuestosBp).toBe(1_500);
    expect(f.comisionesBp).toBe(1_000);
    expect(f.margenNetoBp).toBe(2_500);
    expect(f.gananciaNetaCentavos).toBe(5_000n);
    expect(f.alertaMargenNeto).toBe(false);

    // Verifica redondeo mitad-arriba en gananciaNetaCentavos:
    // precio = 101n, tasas = 500bp (5%) => 101 * 500 = 50500 => (50500 + 5000)/10000 = 5n deduccion.
    // precio = 110n, tasas = 500bp (5%) => 110 * 500 = 55000 => (55000 + 5000)/10000 = 6n deduccion (mitad-arriba).
    const fMitad = fichaProducto({
      costoCentavos: 50n,
      precioCentavos: 110n,
      impuestosBp: 500,
      comisionesBp: 0,
    });
    expect(fMitad.gananciaCentavos).toBe(60n);
    expect(fMitad.gananciaNetaCentavos).toBe(54n);
  });

  it("cargaOk es false cuando margenBp >= 6000", () => {
    // costo 4000, precio 10000 => margenBp = 6000 => cargaOk false.
    const borde = fichaProducto({ costoCentavos: 4_000n, precioCentavos: 10_000n });
    expect(borde.cargaBp).toBe(6_000);
    expect(borde.cargaOk).toBe(false);

    const debajo = fichaProducto({ costoCentavos: 4_001n, precioCentavos: 10_000n });
    expect(debajo.cargaBp).toBe(5_999);
    expect(debajo.cargaOk).toBe(true);
  });

  it("activa alertaMargenNeto cuando margenNetoBp es 0 o negativo", () => {
    // margen bruto 10% (1000bp), impuestos 6% + comisiones 4% => margen neto 0 => alerta true.
    const cero = fichaProducto({
      costoCentavos: 9_000n,
      precioCentavos: 10_000n,
      impuestosBp: 600,
      comisionesBp: 400,
    });
    expect(cero.margenNetoBp).toBe(0);
    expect(cero.gananciaNetaCentavos).toBe(0n);
    expect(cero.alertaMargenNeto).toBe(true);

    // margen bruto 10% (1000bp), impuestos 8% + comisiones 5% => margen neto -3% (-300bp) => alerta true.
    const neg = fichaProducto({
      costoCentavos: 9_000n,
      precioCentavos: 10_000n,
      impuestosBp: 800,
      comisionesBp: 500,
    });
    expect(neg.margenNetoBp).toBe(-300);
    expect(neg.gananciaNetaCentavos).toBe(-300n);
    expect(neg.alertaMargenNeto).toBe(true);
  });

  it("maneja precio = 0 y precio = null sin dividir por cero ni disparar alertaMargenNeto", () => {
    for (const precioCentavos of [0n, null] as const) {
      const f = fichaProducto({
        costoCentavos: 5_000n,
        precioCentavos,
        impuestosBp: 500,
        comisionesBp: 300,
      });
      expect(f.margenBp).toBeNull();
      expect(f.cargaBp).toBeNull();
      expect(f.cargaOk).toBe(true);
      expect(f.margenNetoBp).toBeNull();
      expect(f.gananciaCentavos).toBe(-5_000n);
      expect(f.gananciaNetaCentavos).toBe(-5_000n);
      expect(f.alertaMargenNeto).toBe(false);
    }
  });
});
