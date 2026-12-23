import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PLANES_ARS, PLANES_EJEMPLO, planDe } from "../src/modules/planes/catalogo.js";
import {
  crearProveedorCobro,
  olvidarPlanesEnMemoria,
  planIncluye,
  registrarEstadoCobroMp,
  solicitarPreaprobacionPlan,
} from "../src/lib/repos/planes.js";

function singleSinDb() {
  delete process.env.TENANT_MODE;
  delete process.env.TENANT_DATABASE_URL;
}

describe("P10-110: feature facturacion_arca en catálogo y planIncluye", () => {
  beforeEach(() => {
    singleSinDb();
    olvidarPlanesEnMemoria();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("Plan Plus y Plan Pro incluyen facturacion_arca en PLANES_ARS y PLANES_EJEMPLO", () => {
    for (const catalogo of [PLANES_ARS, PLANES_EJEMPLO]) {
      expect(planDe(catalogo, "basico").features.facturacion_arca).toBe(false);
      expect(planDe(catalogo, "plus").features.facturacion_arca).toBe(true);
      expect(planDe(catalogo, "pro").features.facturacion_arca).toBe(true);
    }
  });

  it("planIncluye('facturacion_arca') habilita en Plus y Pro pagos; bloquea sin suscripción, básico, prueba, pendiente, mora y cancelada", async () => {
    const cobro = crearProveedorCobro();

    expect(await planIncluye("t-sin-plan", "facturacion_arca")).toEqual({
      incluida: false,
      cupo: null,
      planId: null,
    });

    await cobro.crearSuscripcion({ tenantId: "t-basico", planId: "basico" });
    expect(await planIncluye("t-basico", "facturacion_arca")).toEqual({
      incluida: false,
      cupo: null,
      planId: "basico",
    });

    await cobro.crearSuscripcion({ tenantId: "t-plus", planId: "plus" });
    expect(await planIncluye("t-plus", "facturacion_arca")).toEqual({
      incluida: true,
      cupo: null,
      planId: "plus",
    });

    await cobro.crearSuscripcion({ tenantId: "t-prueba-plus", planId: "plus", estadoCobro: "prueba" });
    expect(await planIncluye("t-prueba-plus", "facturacion_arca")).toEqual({
      incluida: false,
      cupo: null,
      planId: "plus",
    });

    await cobro.crearSuscripcion({ tenantId: "t-pendiente-plus", planId: "plus", estadoCobro: "pendiente" });
    expect(await planIncluye("t-pendiente-plus", "facturacion_arca")).toEqual({
      incluida: false,
      cupo: null,
      planId: "plus",
    });

    await cobro.crearSuscripcion({ tenantId: "t-mora-plus", planId: "plus", estadoCobro: "mora" });
    expect(await planIncluye("t-mora-plus", "facturacion_arca")).toEqual({
      incluida: false,
      cupo: null,
      planId: "plus",
    });

    await cobro.crearSuscripcion({ tenantId: "t-cancelada-plus", planId: "plus", estadoCobro: "cancelada" });
    expect(await planIncluye("t-cancelada-plus", "facturacion_arca")).toEqual({
      incluida: false,
      cupo: null,
      planId: "plus",
    });

    await cobro.crearSuscripcion({ tenantId: "t-gracia-plus", planId: "plus", estadoCobro: "gracia" });
    expect(await planIncluye("t-gracia-plus", "facturacion_arca")).toEqual({
      incluida: true,
      cupo: null,
      planId: "plus",
    });

    await cobro.crearSuscripcion({ tenantId: "t-prueba", planId: "pro", estadoCobro: "prueba" });
    expect(await planIncluye("t-prueba", "facturacion_arca")).toEqual({
      incluida: false,
      cupo: null,
      planId: "pro",
    });

    const pro = await cobro.crearSuscripcion({ tenantId: "t-pro", planId: "pro" });
    expect(await planIncluye("t-pro", "facturacion_arca")).toEqual({
      incluida: true,
      cupo: null,
      planId: "pro",
    });

    await cobro.cancelar(pro.id);
    expect(await planIncluye("t-pro", "facturacion_arca")).toEqual({
      incluida: false,
      cupo: null,
      planId: null,
    });

    await cobro.crearSuscripcion({ tenantId: "t-cancelada-cobro", planId: "pro", estadoCobro: "cancelada" });
    expect(await planIncluye("t-cancelada-cobro", "facturacion_arca")).toEqual({
      incluida: false,
      cupo: null,
      planId: "pro",
    });

    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-10-01T12:00:00.000Z"));
    await cobro.crearSuscripcion({ tenantId: "t-mora", planId: "pro" });
    const pre = await solicitarPreaprobacionPlan({ tenantId: "t-mora", planId: "pro" });
    expect(pre.ok).toBe(true);
    if (!pre.ok) return;
    registrarEstadoCobroMp({
      preapprovalId: pre.preapprovalId,
      estado: "gracia",
      occurredAt: "2026-10-01T12:00:00.000Z",
    });
    vi.setSystemTime(new Date("2026-10-16T12:00:00.000Z"));
    expect(await planIncluye("t-mora", "facturacion_arca")).toEqual({
      incluida: false,
      cupo: null,
      planId: "pro",
    });
  });
});

describe("P10-110: Facturación ARCA en Más → Ajustes es solo del Dueño", () => {
  it("el Empleado no ve la entrada fiscal y el Dueño sí", async () => {
    const { gruposMasVisibles } = await import("../src/lib/panel-modulos.js");
    const ids = (rol: "dueno" | "empleado") =>
      gruposMasVisibles(rol).flatMap((g) => g.entradas.map((e) => e.id));
    expect(ids("dueno")).toContain("fiscal");
    expect(ids("empleado")).not.toContain("fiscal");
  });
});
