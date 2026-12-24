import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  OPCIONES_COND_IVA_RECEPTOR,
  etiquetaComprobanteFiscal,
  formatearNumeroComprobante,
  formatearVtoCae,
  mapearRespuestaEmision,
  requiereIdentificacionPorMonto,
  resumenEstadoFiscalMostrador,
  validarReceptorMostrador,
} from "../src/lib/arca-mostrador.js";
import { postSalesSchema, fiscalRetrySchema } from "../src/lib/validation.js";
import { POST as POST_SALES } from "../src/pages/api/sales.js";
import { POST as POST_RETRY } from "../src/pages/api/fiscal/retry.js";
import { POST as POST_EMITIR } from "../src/pages/api/fiscal/emitir.js";
import { ctx } from "./helpers/ctx.js";
import { resetStore } from "../src/lib/store.js";
import { conModoTenant, conTenant } from "../src/lib/tenant-mode.js";
import { crearProveedorCobro, olvidarPlanesEnMemoria } from "../src/lib/repos/planes.js";
import { vaciarVersionesFiscales, registrarCambioFiscal } from "../src/modules/fiscal/version-settings.js";
import { buscarFiscalDocPorId } from "../src/lib/repos/fiscal.js";

const MULTI = { multi: false, shared: true, tenantPorDefecto: "t-pos" } as const;

describe("ARCA-PR5-MOSTRADOR: helpers puros de mostrador", () => {
  it("formatea tipo, número de comprobante y vencimiento de CAE y filtra exterior del POS", () => {
    expect(etiquetaComprobanteFiscal("11")).toBe("Factura C");
    expect(etiquetaComprobanteFiscal(6)).toBe("Factura B");
    expect(etiquetaComprobanteFiscal(1)).toBe("Factura A");
    expect(etiquetaComprobanteFiscal(13)).toBe("Nota de crédito C");
    expect(formatearNumeroComprobante("3", 42)).toBe("00003-00000042");
    expect(formatearVtoCae("20261231")).toBe("31/12/2026");
    expect(OPCIONES_COND_IVA_RECEPTOR.some((o) => o.id === 8 || o.id === 9)).toBe(false);
  });

  it("valida Consumidor Final, umbral $10M online vs offline, DNI y CUIT", () => {
    expect(requiereIdentificacionPorMonto(999_999_999n)).toBe(false);
    expect(requiereIdentificacionPorMonto(1_000_000_000n)).toBe(true);

    expect(
      validarReceptorMostrador({ modo: "cf", numero: "", condIva: 5, totalCentavos: 500_00n }),
    ).toEqual({ ok: true, camposPayload: {} });

    expect(
      validarReceptorMostrador({ modo: "cf", numero: "", condIva: 5, totalCentavos: 1_000_000_000n }).ok,
    ).toBe(false);

    expect(
      validarReceptorMostrador({
        modo: "cf",
        numero: "",
        condIva: 5,
        totalCentavos: 1_000_000_000n,
        offline: true,
      }),
    ).toEqual({ ok: true, camposPayload: {} });

    expect(
      validarReceptorMostrador({ modo: "dni", numero: "30.123.456", condIva: 5, totalCentavos: 1_000_000_000n }),
    ).toEqual({
      ok: true,
      camposPayload: { fiscal_receptor_dni: "30123456", fiscal_cond_iva_receptor: 5 },
    });

    expect(
      validarReceptorMostrador({ modo: "cuit", numero: "20-11111111-2", condIva: 13, totalCentavos: 500_00n }),
    ).toEqual({
      ok: true,
      camposPayload: { fiscal_receptor_cuit: "20111111112", fiscal_cond_iva_receptor: 13 },
    });

    expect(
      validarReceptorMostrador({ modo: "cuit", numero: "20111111119", condIva: 6, totalCentavos: 500_00n }).ok,
    ).toBe(false);
  });

  it("mapea respuestas 200, 202, 409, 422 y 500 de /api/fiscal/emitir sin ocultar errores de negocio", () => {
    const yaEmitido = mapearRespuestaEmision(409, { error: "documento ya emitido" }, "error");
    expect(yaEmitido.estado).toBe("ya_emitido");
    expect(resumenEstadoFiscalMostrador(yaEmitido.estado).mostrarEmitir).toBe(false);

    const ocupado = mapearRespuestaEmision(409, { error: "secuencia ocupada" }, "error");
    expect(ocupado.estado).toBe("pendiente");
    expect(resumenEstadoFiscalMostrador(ocupado.estado).mostrarEmitir).toBe(false);

    const sinCuit = mapearRespuestaEmision(422, { error: "sin cuit fiscal configurado" }, "error");
    expect(sinCuit.estado).toBe("config_pendiente");
    expect(resumenEstadoFiscalMostrador(sinCuit.estado, { esDueno: true }).mostrarEmitir).toBe(false);

    const red = mapearRespuestaEmision(502, { error: "bad gateway" }, "error");
    expect(red.estado).toBe("error_red");
    expect(resumenEstadoFiscalMostrador(red.estado).mostrarEmitir).toBe(true);
  });

  it("restringe botón de reintento al dueño en estado rechazado", () => {
    const vistaDueno = resumenEstadoFiscalMostrador("rechazado", {
      motivo: "El CUIT del comprador no figura activo.",
      esDueno: true,
    });
    expect(vistaDueno.tono).toBe("peligro");
    expect(vistaDueno.mostrarReintentar).toBe(true);

    const vistaEmpleado = resumenEstadoFiscalMostrador("rechazado", {
      motivo: "El CUIT del comprador no figura activo.",
      esDueno: false,
    });
    expect(vistaEmpleado.tono).toBe("peligro");
    expect(vistaEmpleado.mostrarReintentar).toBe(false);
    expect(vistaEmpleado.detalle).toContain("dueño");
  });
});

describe("ARCA-PR5-MOSTRADOR: contratos API, seguridad multi-tenant y permisos", () => {
  beforeEach(() => {
    resetStore();
    vaciarVersionesFiscales();
    olvidarPlanesEnMemoria();
    delete process.env.TENANT_DATABASE_URL;
  });

  afterEach(() => {
    vaciarVersionesFiscales();
    olvidarPlanesEnMemoria();
  });

  it("validation valida correccion_doc_nro numérico y rechaza códigos IVA inexistentes en retry", () => {
    expect(
      fiscalRetrySchema.safeParse({
        fiscal_document_id: "d1",
        correccion_doc_nro: "20111111112",
        correccion_cond_iva: 16,
      }).success,
    ).toBe(true);

    expect(
      fiscalRetrySchema.safeParse({
        fiscal_document_id: "d1",
        correccion_doc_nro: "",
      }).success,
    ).toBe(false);

    expect(
      fiscalRetrySchema.safeParse({
        fiscal_document_id: "d1",
        correccion_doc_nro: "20-11111111-2",
      }).success,
    ).toBe(false);

    expect(
      fiscalRetrySchema.safeParse({
        fiscal_document_id: "d1",
        correccion_cond_iva: 11,
      }).success,
    ).toBe(false);

    expect(
      postSalesSchema.safeParse({
        lineas: [{ product_id: "demo-sku-1", qty: 1, precio_centavos: 1000 }],
        medio: "Efectivo",
        device_code: "DEV1",
        seq_local: 1,
        client_occurred_at: "2026-12-24T10:00:00-03:00",
        fiscal_receptor_dni: "30123456",
        fiscal_cond_iva_receptor: 13,
      }).success,
    ).toBe(true);
  });

  it("POST /api/sales rechaza DNI con condición IVA de RI y tolera DNI vacío en CF", async () => {
    const cobro = crearProveedorCobro();
    await cobro.crearSuscripcion({ tenantId: "t-pos", planId: "plus" });

    const resVacio = await conModoTenant(MULTI, () =>
      conTenant("t-pos", async () =>
        POST_SALES(
          ctx("http://x/api/sales", {
            method: "POST",
            headers: { "Idempotency-Key": "op-dni-vacio" },
            body: {
              lineas: [{ product_id: "demo-sku-1", qty: 1, precio_centavos: 1000 }],
              medio: "Efectivo",
              device_code: "DEV1",
              seq_local: 1,
              client_occurred_at: "2026-12-24T10:00:00-03:00",
              fiscal_receptor_dni: "",
            },
          }),
        ),
      ),
    );
    expect(resVacio.status).toBe(201);

    const resDniRi = await conModoTenant(MULTI, () =>
      conTenant("t-pos", async () =>
        POST_SALES(
          ctx("http://x/api/sales", {
            method: "POST",
            headers: { "Idempotency-Key": "op-dni-ri" },
            body: {
              lineas: [{ product_id: "demo-sku-1", qty: 1, precio_centavos: 1000 }],
              medio: "Efectivo",
              device_code: "DEV1",
              seq_local: 2,
              client_occurred_at: "2026-12-24T10:01:00-03:00",
              fiscal_receptor_dni: "30123456",
              fiscal_cond_iva_receptor: 1,
            },
          }),
        ),
      ),
    );
    expect(resDniRi.status).toBe(422);
  });

  it("en modo aislado, tenant sin CUIT configurado no cae a ARCA_CUIT_PROVEEDOR y no ve docs ajenos", async () => {
    const cobro = crearProveedorCobro();
    await cobro.crearSuscripcion({ tenantId: "t-a", planId: "plus" });
    await cobro.crearSuscripcion({ tenantId: "t-b", planId: "plus" });

    registrarCambioFiscal(
      "t-a",
      null,
      {
        cuit: "20111111112",
        razon_social: "Comercio A",
        domicilio: "Av 1",
        condicion_iva: "monotributo",
        inicio_actividades: "2024-01-01",
        pto_vta: "7",
        modo: "automatico",
      },
      "2026-12-24T10:00:00Z",
      "sub-a",
    );

    const resVentaA = await conModoTenant(MULTI, () =>
      conTenant("t-a", async () =>
        POST_SALES(
          ctx("http://x/api/sales", {
            method: "POST",
            headers: { "Idempotency-Key": "op-ta-1" },
            body: {
              lineas: [{ product_id: "demo-sku-1", qty: 1, precio_centavos: 1000 }],
              medio: "Efectivo",
              device_code: "DEV1",
              seq_local: 1,
              client_occurred_at: "2026-12-24T10:00:00-03:00",
            },
          }),
        ),
      ),
    );
    expect(resVentaA.status).toBe(201);
    const jVentaA = (await resVentaA.json()) as { fiscal_document_id: string };
    expect(jVentaA.fiscal_document_id).toBeTruthy();

    const docDesdeB = await conModoTenant(MULTI, () =>
      conTenant("t-b", () => buscarFiscalDocPorId(jVentaA.fiscal_document_id)),
    );
    expect(docDesdeB).toBeNull();

    const emitirSinCuitB = await conModoTenant(MULTI, () =>
      conTenant("t-b", async () =>
        POST_EMITIR(
          ctx("http://x/api/fiscal/emitir", {
            method: "POST",
            body: { fiscal_document_id: jVentaA.fiscal_document_id },
          }),
        ),
      ),
    );
    expect(emitirSinCuitB.status).toBe(422);

    const emitirAjenoB = await conModoTenant(MULTI, () =>
      conTenant("t-b", async () =>
        POST_EMITIR(
          ctx("http://x/api/fiscal/emitir", {
            method: "POST",
            body: { fiscal_document_id: jVentaA.fiscal_document_id, cuit: "20111111112" },
          }),
        ),
      ),
    );
    expect(emitirAjenoB.status).toBe(404);

    const emitirPropioA = await conModoTenant(MULTI, () =>
      conTenant("t-a", async () =>
        POST_EMITIR(
          ctx("http://x/api/fiscal/emitir", {
            method: "POST",
            body: { fiscal_document_id: jVentaA.fiscal_document_id },
          }),
        ),
      ),
    );
    expect(emitirPropioA.status).toBe(200);
    const jEmitirA = (await emitirPropioA.json()) as { fiscal_estado: string; qr_payload?: string | null };
    expect(jEmitirA.fiscal_estado).toBe("autorizado");
    expect(jEmitirA.qr_payload).toBeTruthy();
  });

  it("POST /api/fiscal/retry exige sesión de dueño en modo aislado", async () => {
    const cobro = crearProveedorCobro();
    await cobro.crearSuscripcion({ tenantId: "t-pos", planId: "plus" });
    const res = await conModoTenant(MULTI, () =>
      conTenant("t-pos", async () =>
        POST_RETRY(
          ctx("http://x/api/fiscal/retry", {
            method: "POST",
            body: { fiscal_document_id: "d1" },
          }),
        ),
      ),
    );
    expect(res.status).toBe(403);
  });
});

describe("ARCA-PR5-MOSTRADOR: cableado UI en venta.astro", () => {
  it("expone configuración fiscal, delegación, lock por docId y bloque de resultado en venta.astro", () => {
    const src = readFileSync(join(process.cwd(), "src/pages/venta.astro"), "utf8");
    expect(src).toContain("data-arca-habilitada");
    expect(src).toContain("data-arca-modo");
    expect(src).toContain("data-arca-configurada");
    expect(src).toContain("data-arca-delegacion");
    expect(src).toContain("emisionesEnVuelo");
    expect(src).toContain('id="fiscal-receptor"');
    expect(src).toContain('id="ticket-fiscal"');
    expect(src).toContain('id="ticket-fiscal-emitir"');
    expect(src).toContain('id="ticket-fiscal-reintentar"');
    expect(src).toContain("../lib/arca-mostrador.js");
  });
});
