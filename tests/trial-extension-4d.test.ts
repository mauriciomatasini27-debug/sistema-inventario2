import { describe, expect, it } from "vitest";
import {
  DIAS_EXTENSION_TRIAL,
  evaluarExtensionTrial,
  HITO_PRODUCTOS_EXTENSION,
} from "../src/modules/planes/trial-extension.js";
import { construirAvisoPrueba } from "../src/modules/planes/prueba-ciclo.js";
import { fechaAR } from "../src/lib/fecha-ar.js";

describe("PR 2: Extensión condicional +4 días al activar el comercio", () => {
  const ahoraMs = Date.parse("2026-12-25T15:00:00.000Z");
  const trialHasta = "2026-12-31T15:00:00.000Z";

  it("otorga +4 días exactos cuando cumple WhatsApp verificado + 5 productos", () => {
    const res = evaluarExtensionTrial({
      esDemo: false,
      estadoCobro: "prueba",
      trialHasta,
      trialExtendidoEn: null,
      whatsappVerificado: true,
      productos: HITO_PRODUCTOS_EXTENSION,
      proveedores: 0,
      ahoraMs,
    });
    expect(res).toEqual({
      elegible: true,
      nuevoTrialHastaIso: "2027-01-04T15:00:00.000Z",
      hitosCumplidos: 2,
      hitosRequeridos: 2,
    });
    expect(DIAS_EXTENSION_TRIAL).toBe(4);
  });

  it("exige WhatsApp verificado (bloquea abuso con 5 productos + 1 proveedor sin WhatsApp)", () => {
    const res = evaluarExtensionTrial({
      esDemo: false,
      estadoCobro: "prueba",
      trialHasta,
      trialExtendidoEn: null,
      whatsappVerificado: false,
      productos: 10,
      proveedores: 2,
      ahoraMs,
    });
    expect(res).toEqual({
      elegible: false,
      motivo: "falta_whatsapp",
      hitosCumplidos: 2,
      hitosRequeridos: 2,
    });
  });

  it("no otorga extensión si solo tiene WhatsApp verificado sin catálogo ni proveedor", () => {
    const res = evaluarExtensionTrial({
      esDemo: false,
      estadoCobro: "prueba",
      trialHasta,
      trialExtendidoEn: null,
      whatsappVerificado: true,
      productos: 2,
      proveedores: 0,
      ahoraMs,
    });
    expect(res).toEqual({
      elegible: false,
      motivo: "hitos_insuficientes",
      hitosCumplidos: 1,
      hitosRequeridos: 2,
    });
  });

  it("excluye suscripciones con preapproval de Mercado Pago para evitar desincronización de cobro", () => {
    expect(
      evaluarExtensionTrial({
        esDemo: false,
        estadoCobro: "prueba",
        origenSuscripcion: "mercadopago",
        tienePreapprovalMp: true,
        trialHasta,
        trialExtendidoEn: null,
        whatsappVerificado: true,
        productos: 10,
        proveedores: 1,
        ahoraMs,
      }),
    ).toMatchObject({ elegible: false, motivo: "con_preapproval_mp" });
  });

  it("alinea el vencimiento por fecha calendario AR (sigue elegible la noche AR del último día)", () => {
    // 2026-12-31T22:00:00-03:00 === 2027-01-01T01:00:00.000Z (mismo día 31/12 en Argentina)
    const nocheUltimoDiaAr = Date.parse("2027-01-01T01:00:00.000Z");
    const res = evaluarExtensionTrial({
      esDemo: false,
      estadoCobro: "prueba",
      trialHasta: "2026-12-31T14:00:00.000Z",
      trialExtendidoEn: null,
      whatsappVerificado: true,
      productos: 5,
      proveedores: 0,
      ahoraMs: nocheUltimoDiaAr,
    });
    expect(res.elegible).toBe(true);
  });

  it("es idempotente: nunca extiende dos veces si trialExtendidoEn ya está seteado", () => {
    const res = evaluarExtensionTrial({
      esDemo: false,
      estadoCobro: "prueba",
      trialHasta,
      trialExtendidoEn: "2026-12-24T12:00:00.000Z",
      whatsappVerificado: true,
      productos: 10,
      proveedores: 2,
      ahoraMs,
    });
    expect(res.elegible).toBe(false);
    if (!res.elegible) expect(res.motivo).toBe("ya_extendido");
  });

  it("no extiende demos, cuentas pagas ni pruebas ya vencidas en fecha AR", () => {
    expect(
      evaluarExtensionTrial({
        esDemo: true,
        estadoCobro: "prueba",
        trialHasta,
        trialExtendidoEn: null,
        whatsappVerificado: true,
        productos: 10,
        proveedores: 1,
        ahoraMs,
      }),
    ).toMatchObject({ elegible: false, motivo: "demo" });

    expect(
      evaluarExtensionTrial({
        esDemo: false,
        estadoCobro: "activa",
        trialHasta,
        trialExtendidoEn: null,
        whatsappVerificado: true,
        productos: 10,
        proveedores: 1,
        ahoraMs,
      }),
    ).toMatchObject({ elegible: false, motivo: "no_prueba" });

    expect(
      evaluarExtensionTrial({
        esDemo: false,
        estadoCobro: "prueba",
        trialHasta: "2026-12-24T15:00:00.000Z",
        trialExtendidoEn: null,
        whatsappVerificado: true,
        productos: 10,
        proveedores: 1,
        ahoraMs,
      }),
    ).toMatchObject({ elegible: false, motivo: "vencida" });
  });

  it("deduplica el email d_menos_3 sin depender de trialHasta para no reenviar al extender", () => {
    const aviso1 = construirAvisoPrueba({
      tenantId: "t-1",
      nombreComercio: "Kiosco Sol",
      hito: "d_menos_3",
      trialHasta: fechaAR(Date.parse("2026-12-31T15:00:00.000Z")),
    });
    const aviso2 = construirAvisoPrueba({
      tenantId: "t-1",
      nombreComercio: "Kiosco Sol",
      hito: "d_menos_3",
      trialHasta: fechaAR(Date.parse("2027-01-04T15:00:00.000Z")),
    });
    expect(aviso1.key).toBe(aviso2.key);
  });
});
