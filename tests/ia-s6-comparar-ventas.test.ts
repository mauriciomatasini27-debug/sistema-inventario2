import { describe, expect, it } from "vitest";
import { compararPeriodosVentas, resolverPeriodosComparativa } from "../src/modules/ia/lecturas.js";
import { cifrasDeHerramienta } from "../src/modules/ia/cifras.js";
import { reporteDeHerramienta } from "../src/modules/ia/reportes.js";

describe("IA-S6 comparar_ventas (dominio puro)", () => {
  it("resuelve mes_vs_anterior por defecto en hora AR", () => {
    const ahora = new Date("2026-10-17T15:00:00.000Z");
    const rangos = resolverPeriodosComparativa(ahora, {});
    expect(rangos).toEqual({
      periodoA: {
        desde: "2026-10-01",
        hasta: "2026-10-17",
        etiqueta: "2026-10-01 al 2026-10-17",
      },
      periodoB: {
        desde: "2026-09-01",
        hasta: "2026-09-30",
        etiqueta: "2026-09-01 al 2026-09-30",
      },
    });
  });

  it("resuelve semana_vs_anterior y hoy_vs_ayer en hora AR", () => {
    // 2026-10-17 es sábado en Buenos Aires (17/10 00:30 AR = 03:30 UTC).
    const ahora = new Date("2026-10-17T03:30:00.000Z");
    expect(resolverPeriodosComparativa(ahora, { preset: "semana_vs_anterior" })).toEqual({
      periodoA: {
        desde: "2026-10-12",
        hasta: "2026-10-17",
        etiqueta: "2026-10-12 al 2026-10-17",
      },
      periodoB: {
        desde: "2026-10-05",
        hasta: "2026-10-11",
        etiqueta: "2026-10-05 al 2026-10-11",
      },
    });
    expect(resolverPeriodosComparativa(ahora, { preset: "hoy_vs_ayer" })).toEqual({
      periodoA: {
        desde: "2026-10-17",
        hasta: "2026-10-17",
        etiqueta: "2026-10-17",
      },
      periodoB: {
        desde: "2026-10-16",
        hasta: "2026-10-16",
        etiqueta: "2026-10-16",
      },
    });
  });

  it("calcula ventas netas, diferencia absoluta, variación porcentual y tendencia", () => {
    const resultado = compararPeriodosVentas({
      ventas: [
        { totalCentavos: 20000n, ocurridoEn: new Date("2026-10-10T15:00:00.000Z") },
        { totalCentavos: 10000n, ocurridoEn: new Date("2026-10-12T15:00:00.000Z") },
        { totalCentavos: 25000n, ocurridoEn: new Date("2026-09-10T15:00:00.000Z") },
      ],
      devoluciones: [
        { montoCentavos: 5000n, ocurridoEn: new Date("2026-10-11T15:00:00.000Z") },
        { montoCentavos: 5000n, ocurridoEn: new Date("2026-09-11T15:00:00.000Z") },
      ],
      periodoA: { desde: "2026-10-01", hasta: "2026-10-17", etiqueta: "Octubre" },
      periodoB: { desde: "2026-09-01", hasta: "2026-09-30", etiqueta: "Septiembre" },
    });

    expect(resultado).toEqual({
      periodoA: {
        desde: "2026-10-01",
        hasta: "2026-10-17",
        etiqueta: "Octubre",
        totalCentavos: "25000",
        tickets: 2,
      },
      periodoB: {
        desde: "2026-09-01",
        hasta: "2026-09-30",
        etiqueta: "Septiembre",
        totalCentavos: "20000",
        tickets: 1,
      },
      diferenciaCentavos: "5000",
      variacionPorcentaje: 25,
      tendencia: "subio",
    });
  });

  it("maneja período base en cero y ambos períodos en cero sin dividir por cero", () => {
    const conBaseCero = compararPeriodosVentas({
      ventas: [{ totalCentavos: 15000n, ocurridoEn: new Date("2026-10-10T15:00:00.000Z") }],
      devoluciones: [],
      periodoA: { desde: "2026-10-01", hasta: "2026-10-17", etiqueta: "Octubre" },
      periodoB: { desde: "2026-09-01", hasta: "2026-09-30", etiqueta: "Septiembre" },
    });
    expect(conBaseCero.variacionPorcentaje).toBeNull();
    expect(conBaseCero.tendencia).toBe("subio");

    const ambosCero = compararPeriodosVentas({
      ventas: [],
      devoluciones: [],
      periodoA: { desde: "2026-10-01", hasta: "2026-10-17", etiqueta: "Octubre" },
      periodoB: { desde: "2026-09-01", hasta: "2026-09-30", etiqueta: "Septiembre" },
    });
    expect(ambosCero.diferenciaCentavos).toBe("0");
    expect(ambosCero.variacionPorcentaje).toBe(0);
    expect(ambosCero.tendencia).toBe("igual");
  });

  it("formatea cifras estructuradas en ARS y deep-link a /panel/reportes", () => {
    const cifras = cifrasDeHerramienta("comparar_ventas", {
      periodoA: { etiqueta: "Octubre", totalCentavos: "25000", tickets: 2 },
      periodoB: { etiqueta: "Septiembre", totalCentavos: "20000", tickets: 1 },
      diferenciaCentavos: "5000",
      variacionPorcentaje: 25,
      tendencia: "subio",
    });
    expect(cifras).toEqual([
      { etiqueta: "Octubre", valor: "$ 250,00" },
      { etiqueta: "Septiembre", valor: "$ 200,00" },
      { etiqueta: "Diferencia", valor: "+$ 50,00" },
      { etiqueta: "Variación", valor: "+25%" },
    ]);
    expect(reporteDeHerramienta("comparar_ventas")).toEqual({
      href: "/panel/reportes",
      etiqueta: "reportes",
    });
  });
});
