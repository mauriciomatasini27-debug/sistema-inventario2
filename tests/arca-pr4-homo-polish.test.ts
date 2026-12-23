import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ctx } from "./helpers/ctx.js";
import { conModoTenant, conTenant } from "../src/lib/tenant-mode.js";
import { crearProveedorCobro, olvidarPlanesEnMemoria } from "../src/lib/repos/planes.js";
import { parse_wsfe_error, probar_delegacion } from "../src/modules/fiscal/wsfe.js";
import { POST as POSTProveedorCompleto } from "../src/pages/api/fiscal/delegacion/proveedor-completo.js";

const AUTH = { token: "tok", sign: "sig", cuit: "23361191609" };
const DUMMY_OK = async () => ({ appserver: "OK", dbserver: "OK", authserver: "OK" });
const MULTI = { multi: false, shared: true, tenantPorDefecto: "slice0" } as const;

describe("ARCA-PR4-HOMO-POLISH: parse_wsfe_error", () => {
  it("extrae código y mensaje desde Errors de SOAP WSFEv1", () => {
    const xml =
      "<FEParamGetPtosVentaResult><Errors><Err><Code>601</Code>" +
      "<Msg>CUIT representada no incluida en token</Msg></Err></Errors></FEParamGetPtosVentaResult>";
    expect(parse_wsfe_error(xml)).toEqual({
      code: "601",
      msg: "CUIT representada no incluida en token",
    });
  });

  it("maneja Msg vacío y devuelve null si no hay Code", () => {
    expect(parse_wsfe_error("<Errors><Err><Code>602</Code><Msg>  </Msg></Err></Errors>")).toEqual({
      code: "602",
      msg: "",
    });
    expect(parse_wsfe_error("<FEParamGetPtosVentaResult />")).toBeNull();
  });

  it("ignora Events y no mezcla Code/Msg con bloques fuera de Errors", () => {
    const soloEvents =
      "<FEParamGetPtosVentaResult><Events><Evt><Code>39</Code><Msg>Aviso</Msg></Evt></Events></FEParamGetPtosVentaResult>";
    expect(parse_wsfe_error(soloEvents)).toBeNull();
    const mixto =
      "<Events><Evt><Code>39</Code><Msg>Aviso</Msg></Evt></Events>" +
      "<Errors><Err><Code>602</Code><Msg>Sin Resultados</Msg></Err></Errors>";
    expect(parse_wsfe_error(mixto)).toEqual({ code: "602", msg: "Sin Resultados" });
  });
});

describe("ARCA-PR4-HOMO-POLISH: probar_delegacion", () => {
  it("en homo tolera error 602 de PtosVenta si FECompUltimoAutorizado responde", async () => {
    const r = await probar_delegacion("homo", AUTH, 1, 11, {
      fe_dummy: DUMMY_OK,
      fe_param_get_ptos_venta: async () => {
        throw new Error("FEParamGetPtosVenta error 602: Sin Resultados");
      },
      fe_ultimo: async () => 0,
    });
    expect(r).toEqual({ ok: true, motivo: "delegación activa" });
  });

  it("en homo tolera FEParamGetPtosVenta sin Nro si FECompUltimoAutorizado responde", async () => {
    const r = await probar_delegacion("homo", AUTH, 1, 11, {
      fe_dummy: DUMMY_OK,
      fe_param_get_ptos_venta: async () => {
        throw new Error("FEParamGetPtosVenta sin Nro");
      },
      fe_ultimo: async () => 0,
    });
    expect(r).toEqual({ ok: true, motivo: "delegación activa" });
  });

  it("en prod rechaza error 602 de PtosVenta", async () => {
    const r = await probar_delegacion("prod", AUTH, 1, 11, {
      fe_dummy: DUMMY_OK,
      fe_param_get_ptos_venta: async () => {
        throw new Error("FEParamGetPtosVenta error 602: Sin Resultados");
      },
      fe_ultimo: async () => 0,
    });
    expect(r).toEqual({ ok: false, motivo: "FEParamGetPtosVenta error 602: Sin Resultados" });
  });

  it("en homo devuelve Falta confirmar delegación ante error 601 en PtosVenta", async () => {
    const r = await probar_delegacion("homo", AUTH, 1, 11, {
      fe_dummy: DUMMY_OK,
      fe_param_get_ptos_venta: async () => {
        throw new Error("FEParamGetPtosVenta error 601: CUIT representada no incluida en token");
      },
      fe_ultimo: async () => 0,
    });
    expect(r).toEqual({ ok: false, motivo: "Falta confirmar delegación" });
  });

  it("traduce error 11002 de Punto de Venta no habilitado para Web Service", async () => {
    const r = await probar_delegacion("homo", AUTH, 3, 11, {
      fe_dummy: DUMMY_OK,
      fe_param_get_ptos_venta: async () => [1],
      fe_ultimo: async () => {
        throw new Error("FECompUltimoAutorizado error 11002: El punto de venta no se encuentra habilitado");
      },
    });
    expect(r).toEqual({
      ok: false,
      motivo: "El Punto de Venta no está habilitado para Web Service en ARCA.",
    });
  });

  it("no confunde código 1601 con 601 ni tolera PtosVenta sin Nro en prod", async () => {
    const r1601 = await probar_delegacion("homo", AUTH, 1, 11, {
      fe_dummy: DUMMY_OK,
      fe_param_get_ptos_venta: async () => [1],
      fe_ultimo: async () => {
        throw new Error("FECompUltimoAutorizado error 1601: Cotización inválida");
      },
    });
    expect(r1601.ok).toBe(false);
    expect(r1601.motivo).not.toBe("Falta confirmar delegación");

    const rProd = await probar_delegacion("prod", AUTH, 1, 11, {
      fe_dummy: DUMMY_OK,
      fe_param_get_ptos_venta: async () => {
        throw new Error("FEParamGetPtosVenta sin Nro");
      },
      fe_ultimo: async () => 0,
    });
    expect(rProd).toEqual({ ok: false, motivo: "FEParamGetPtosVenta sin Nro" });
  });
});

describe("ARCA-PR4-HOMO-POLISH: proveedor-completo", () => {
  beforeEach(() => {
    delete process.env.TENANT_DATABASE_URL;
    olvidarPlanesEnMemoria();
  });
  afterEach(() => olvidarPlanesEnMemoria());

  it("rechaza CUIT con dígito verificador inválido con 422", async () => {
    const res = await POSTProveedorCompleto(
      ctx("/api/fiscal/delegacion/proveedor-completo", {
        method: "POST",
        body: { tenant_id: "t-single", cuit: "20111111119" },
      }),
    );
    expect(res.status).toBe(422);
    expect(await res.json()).toEqual({ error: "CUIT inválido" });
  });

  it("en modo aislado exige sesión de dueño aunque el tenant tenga Plan Plus activo", async () => {
    const cobro = crearProveedorCobro();
    await cobro.crearSuscripcion({ tenantId: "t-plus", planId: "plus" });
    const res = await conModoTenant(MULTI, () =>
      conTenant("t-plus", async () =>
        POSTProveedorCompleto(
          ctx("/api/fiscal/delegacion/proveedor-completo", {
            method: "POST",
            body: { tenant_id: "t-plus", cuit: "23361191609" },
          }),
        ),
      ),
    );
    expect(res.status).toBe(403);
  });
});
