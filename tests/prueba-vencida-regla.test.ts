import { describe, expect, it } from "vitest";
import { esPruebaVencida, evaluarPrueba } from "../src/modules/planes/prueba.js";
import type { FechaAR } from "../src/lib/fecha-ar.js";

describe("Regla única de Prueba vencida", () => {
  it("día 14 en fecha AR sigue en prueba y día 15 pasa a Prueba vencida (corte seco sin gracia)", () => {
    // Alta: 2026-10-01T15:00:00Z -> trialHasta: 2026-10-15T15:00:00.000Z (fecha AR 2026-10-15)
    const trialHasta = "2026-10-15T15:00:00.000Z";

    expect(
      evaluarPrueba({
        esDemo: false,
        trialHasta,
        estadoCobro: null,
        hoy: "2026-10-15" as FechaAR,
      }),
    ).toEqual({
      en_prueba: true,
      dias_restantes: 0,
      prueba_vencida: false,
      hasta: "2026-10-15",
    });
    expect(esPruebaVencida({ esDemo: false, trialHasta, estadoCobro: null, hoy: "2026-10-15" as FechaAR })).toBe(
      false,
    );

    expect(
      evaluarPrueba({
        esDemo: false,
        trialHasta,
        estadoCobro: null,
        hoy: "2026-10-16" as FechaAR,
      }),
    ).toEqual({
      en_prueba: false,
      dias_restantes: 0,
      prueba_vencida: true,
      hasta: "2026-10-15",
    });
    expect(esPruebaVencida({ esDemo: false, trialHasta, estadoCobro: null, hoy: "2026-10-16" as FechaAR })).toBe(
      true,
    );
  });

  it("respeta el cambio de día en hora AR (UTC-3) y no en UTC", () => {
    // 2026-10-16T02:30:00Z son las 23:30 del 2026-10-15 en Buenos Aires -> todavía día 14
    const antesMedianocheAR = new Date("2026-10-16T02:30:00.000Z");
    // 2026-10-16T03:00:00Z son las 00:00 del 2026-10-16 en Buenos Aires -> ya es día 15
    const medianocheAR = new Date("2026-10-16T03:00:00.000Z");
    const trialHasta = "2026-10-15T15:00:00.000Z";

    expect(esPruebaVencida({ esDemo: false, trialHasta, estadoCobro: null, ahora: antesMedianocheAR })).toBe(false);
    expect(esPruebaVencida({ esDemo: false, trialHasta, estadoCobro: null, ahora: medianocheAR })).toBe(true);
  });

  it("comercios esDemo nunca se marcan en Prueba vencida aunque trialHasta esté vencido", () => {
    expect(
      evaluarPrueba({
        esDemo: true,
        trialHasta: "2020-01-01T00:00:00.000Z",
        estadoCobro: null,
        hoy: "2026-10-18" as FechaAR,
      }),
    ).toEqual({
      en_prueba: false,
      dias_restantes: 0,
      prueba_vencida: false,
      hasta: null,
    });
    expect(
      esPruebaVencida({
        esDemo: true,
        trialHasta: "2020-01-01T00:00:00.000Z",
        estadoCobro: "pendiente",
        hoy: "2026-10-18" as FechaAR,
      }),
    ).toBe(false);
  });

  it("solo activa y gracia evitan Prueba vencida; pendiente, prueba, mora y cancelada no la evitan", () => {
    const trialVencido = "2026-10-10T15:00:00.000Z";
    const hoy = "2026-10-18" as FechaAR;

    expect(esPruebaVencida({ esDemo: false, trialHasta: trialVencido, estadoCobro: "activa", hoy })).toBe(false);
    expect(esPruebaVencida({ esDemo: false, trialHasta: trialVencido, estadoCobro: "gracia", hoy })).toBe(false);

    expect(esPruebaVencida({ esDemo: false, trialHasta: trialVencido, estadoCobro: "pendiente", hoy })).toBe(true);
    expect(esPruebaVencida({ esDemo: false, trialHasta: trialVencido, estadoCobro: "prueba", hoy })).toBe(true);
    expect(esPruebaVencida({ esDemo: false, trialHasta: trialVencido, estadoCobro: "mora", hoy })).toBe(true);
    expect(esPruebaVencida({ esDemo: false, trialHasta: trialVencido, estadoCobro: "cancelada", hoy })).toBe(true);
  });
});
