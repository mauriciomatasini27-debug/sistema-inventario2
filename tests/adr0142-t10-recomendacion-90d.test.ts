import { describe, expect, it } from "vitest";
import { recomendarPrecio } from "../src/modules/pricing/recomendacion.js";

describe("ADR-0142 T10 (#690): motor determinista de recomendación sobre 90 días", () => {
  it("incidencia proporcional: producto de $100 vs $10.000 mantienen misma relación de carga y precio bruto proporcional", () => {
    // Ventas 90d = $10.000 (1.000.000c), gastos fijos = $1.500 (150.000c) => cargaFijaBp = 1500 (15%).
    // impuestos = 500bp (5%), comisiones = 0bp, margenNetoObjetivo = 2000bp (20%).
    // cargaTotalBp = 4000 => denominador = 6000 (60%).
    const comunes = {
      ventasNetasCentavos: 1_000_000n,
      gastosFijosCentavos: 150_000n,
      impuestosBp: 500,
      comisionesBp: 0,
      margenNetoObjetivoBp: 2_000,
      pasoCentavos: 1_000n,
      diasHistoriaLimpia: 90,
      incluyePreDespliegue: false,
    } as const;

    const p100 = recomendarPrecio({ ...comunes, costoCentavos: 10_000n });
    const p10k = recomendarPrecio({ ...comunes, costoCentavos: 1_000_000n });

    expect(p100.estado).toBe("ok");
    expect(p10k.estado).toBe("ok");
    expect(p100.cargaFijaBp).toBe(1_500);
    expect(p100.cargaTotalBp).toBe(4_000);
    expect(p100.denominadorBp).toBe(6_000);
    expect(p100.conRetiro).toBe(false);
    expect(p100.confianza).toBe("alta");
    expect(p100.advertencias).toEqual([]);

    // 10_000 * 10_000 / 6_000 = 16_666.66... => mitad-arriba = 16_667n => redondeo arriba $10 = 17_000n.
    expect(p100.precioBrutoCentavos).toBe(16_667n);
    expect(p100.precioSugeridoCentavos).toBe(17_000n);

    // 1_000_000 * 10_000 / 6_000 = 1_666_666.66... => mitad-arriba = 1_666_667n => redondeo arriba $10 = 1_667_000n.
    expect(p10k.precioBrutoCentavos).toBe(1_666_667n);
    expect(p10k.precioSugeridoCentavos).toBe(1_667_000n);
  });

  it("guardrail datos_insuficientes cuando ventasNetasCentavos <= 0n", () => {
    const r = recomendarPrecio({
      costoCentavos: 10_000n,
      ventasNetasCentavos: 0n,
      gastosFijosCentavos: 100_000n,
      margenNetoObjetivoBp: 2_000,
    });
    expect(r.estado).toBe("datos_insuficientes");
    expect(r.precioBrutoCentavos).toBeNull();
    expect(r.precioSugeridoCentavos).toBeNull();
    expect(r.cargaFijaBp).toBeNull();
    expect(r.confianza).toBe("baja");
    expect(r.advertencias.length).toBeGreaterThan(0);
  });

  it("guardrail carga_excedida cuando cargaTotalBp >= 6000 sin calcular precio explosivo", () => {
    // cargaFija = 3500 (35%) + imp 500 + com 500 + margen 1500 = 6000 => carga_excedida.
    const r = recomendarPrecio({
      costoCentavos: 10_000n,
      ventasNetasCentavos: 1_000_000n,
      gastosFijosCentavos: 350_000n,
      impuestosBp: 500,
      comisionesBp: 500,
      margenNetoObjetivoBp: 1_500,
    });
    expect(r.estado).toBe("carga_excedida");
    expect(r.cargaFijaBp).toBe(3_500);
    expect(r.cargaTotalBp).toBe(6_000);
    expect(r.precioBrutoCentavos).toBeNull();
    expect(r.precioSugeridoCentavos).toBeNull();
    expect(r.advertencias.some((a) => a.includes("60%"))).toBe(true);
  });

  it("incluirRetiro es false por defecto y suma retiroDuenoCentavos solo cuando es true", () => {
    const base = {
      costoCentavos: 10_000n,
      ventasNetasCentavos: 1_000_000n,
      gastosFijosCentavos: 100_000n,
      retiroDuenoCentavos: 100_000n,
      margenNetoObjetivoBp: 2_000,
    } as const;

    const defecto = recomendarPrecio(base);
    expect(defecto.conRetiro).toBe(false);
    expect(defecto.cargaFijaBp).toBe(1_000);

    const conRetiro = recomendarPrecio({ ...base, incluirRetiro: true });
    expect(conRetiro.conRetiro).toBe(true);
    expect(conRetiro.cargaFijaBp).toBe(2_000);
    expect(conRetiro.precioSugeridoCentavos!).toBeGreaterThan(defecto.precioSugeridoCentavos!);
  });

  it("calcula confianza alta, media y baja + advertencias según historia limpia, pre-despliegue y gastosFijos=0", () => {
    const base = {
      costoCentavos: 10_000n,
      ventasNetasCentavos: 1_000_000n,
      gastosFijosCentavos: 100_000n,
      margenNetoObjetivoBp: 2_000,
    } as const;

    const alta = recomendarPrecio({ ...base, diasHistoriaLimpia: 90, incluyePreDespliegue: false });
    expect(alta.confianza).toBe("alta");
    expect(alta.advertencias).toEqual([]);

    const mediaPorDias = recomendarPrecio({ ...base, diasHistoriaLimpia: 45, incluyePreDespliegue: false });
    expect(mediaPorDias.confianza).toBe("media");
    expect(mediaPorDias.advertencias.some((a) => a.includes("90 días"))).toBe(true);

    const mediaPorPre = recomendarPrecio({ ...base, diasHistoriaLimpia: 90, incluyePreDespliegue: true });
    expect(mediaPorPre.confianza).toBe("media");
    expect(mediaPorPre.advertencias.some((a) => a.includes("previos"))).toBe(true);

    const bajaPorDias = recomendarPrecio({ ...base, diasHistoriaLimpia: 12, incluyePreDespliegue: false });
    expect(bajaPorDias.confianza).toBe("baja");
    expect(bajaPorDias.advertencias.some((a) => a.includes("30 días"))).toBe(true);

    const bajaSinGastos = recomendarPrecio({ ...base, gastosFijosCentavos: 0n, diasHistoriaLimpia: 90 });
    expect(bajaSinGastos.estado).toBe("ok");
    expect(bajaSinGastos.cargaFijaBp).toBe(0);
    expect(bajaSinGastos.confianza).toBe("baja");
    expect(bajaSinGastos.advertencias.some((a) => a.includes("Sin gastos fijos"))).toBe(true);
  });
});
