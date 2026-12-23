import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { crear_arca_provider, limpiar_metricas_y_auditoria_arca, limpiar_ta_cache } from "../src/modules/fiscal/arca-provider.js";
import { accion_para, texto_castellano } from "../src/modules/fiscal/bandeja.js";
import {
  armar_pedido_b,
  armar_pedido_con_receptor,
  armar_qr_payload,
  DOC_TIPO_DNI,
  MARCA_PRUEBA,
  resolver_receptor,
  validar_dni,
  type PedidoC,
} from "../src/modules/fiscal/fiscal.js";
import { limpiar_en_vuelo } from "../src/modules/fiscal/lock.js";
import { conciliarSerieDiaria, procesar_pendiente } from "../src/modules/fiscal/worker.js";
import { fe_solicitar, solicitar_envelope } from "../src/modules/fiscal/wsfe.js";
import type { StoredFiscalDoc } from "../src/lib/store.js";

const CFG_PROD = {
  ambiente: "prod" as const,
  cuitProveedor: "30711111119",
  certPem: "CERT",
  keyPem: "KEY",
};

const TA_VALIDO = {
  leer: async () => ({ token: "T", sign: "S", expiraEn: Date.now() + 6 * 60 * 60 * 1000 }),
  guardar: async () => {},
};

function docBase(over: Partial<StoredFiscalDoc> = {}): StoredFiscalDoc {
  return {
    id: "h1",
    idempotency_key: "sale:h1:11",
    sale_id: "h1",
    cbte_tipo: "11",
    pto_vta: "3",
    cbte_nro: null,
    cbte_fch: "20261222",
    doc_tipo: "99",
    doc_nro: "0",
    cond_iva_receptor: "5",
    estado: "pendiente",
    cae: null,
    cae_vto: null,
    qr_payload: null,
    ...over,
  };
}

beforeEach(() => {
  limpiar_ta_cache();
  limpiar_metricas_y_auditoria_arca();
  limpiar_en_vuelo();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("ARCA-PR1-HARDENING", () => {
  it("FECompConsultar usa authCuit del comercio delegado y no cuitProveedor", async () => {
    const cuitsConsultados: string[] = [];
    const provider = crear_arca_provider(CFG_PROD, {
      ta: TA_VALIDO,
      fe_consultar: async (_amb, auth) => {
        cuitsConsultados.push(auth.cuit);
        return {
          cae: "12345678901234",
          docTipo: 99,
          docNro: "0",
          impTotal: "100.00",
          cbteFch: "20261222",
        };
      },
    });

    const res = await provider.consultar(
      11,
      3,
      5,
      { docTipo: 99, docNro: "0", impTotalCentavos: 10000n, cbteFch: "20261222" },
      "20933331726",
    );
    expect(res.existe).toBe(true);
    expect(res.coincide).toBe(true);
    expect(cuitsConsultados).toEqual(["20933331726"]);
  });

  it("conciliarSerieDiaria reenvía cuit del comercio a provider.consultar", async () => {
    const cuitsConsultados: string[] = [];
    const provider = crear_arca_provider(CFG_PROD, {
      ta: TA_VALIDO,
      fe_ultimo: async () => 12,
      fe_consultar: async (_amb, auth) => {
        cuitsConsultados.push(auth.cuit);
        return {
          cae: "12345678901234",
          docTipo: 99,
          docNro: "0",
          impTotal: "100.00",
          cbteFch: "20261222",
        };
      },
    });
    await conciliarSerieDiaria({
      provider,
      cuit: "20933331726",
      ptoVta: 3,
      cbteTipo: 11,
      ultimoLocal: 11,
      esperadoPorNro: new Map(),
    });
    expect(cuitsConsultados).toEqual(["20933331726"]);
  });

  it("solicitar_envelope serializa CondicionIVAReceptorId -> CbtesAsoc -> Iva en orden XSD", () => {
    const xml = solicitar_envelope({ token: "T", sign: "S", cuit: "20933331726" }, "20933331726", 3, 8, {
      concepto: 1,
      docTipo: 99,
      docNro: "0",
      cbteDesde: 2,
      cbteHasta: 2,
      cbteFch: "20261222",
      impTotal: "605.00",
      impNeto: "500.00",
      impIVA: "105.00",
      monId: "PES",
      monCotiz: 1,
      condIvaReceptorId: 5,
      cbtesAsoc: [{ tipo: 6, ptoVta: 3, nro: 124 }],
      alicIva: [{ id: 5, baseImp: "500.00", importe: "105.00" }],
    });
    const idxCond = xml.indexOf("<CondicionIVAReceptorId>5</CondicionIVAReceptorId>");
    const idxAsoc = xml.indexOf("<CbtesAsoc><CbteAsoc><Tipo>6</Tipo><PtoVta>3</PtoVta><Nro>124</Nro></CbteAsoc></CbtesAsoc>");
    const idxIva = xml.indexOf("<Iva>");
    expect(idxCond).toBeGreaterThan(-1);
    expect(idxAsoc).toBeGreaterThan(idxCond);
    expect(idxIva).toBeGreaterThan(idxAsoc);
  });

  it("fe_solicitar propaga codigoRechazo desde Errors SOAP aun sin tag Resultado", async () => {
    vi.stubGlobal(
      "fetch",
      async () =>
        new Response(
          `<soap:Envelope><soap:Body><FECAESolicitarResponse><FECAESolicitarResult><Errors><Err><Code>10246</Code><Msg>CondicionIVAReceptorId obligatorio</Msg></Err></Errors></FECAESolicitarResult></FECAESolicitarResponse></soap:Body></soap:Envelope>`,
          { status: 200 },
        ),
    );
    const r = await fe_solicitar("homo", { token: "T", sign: "S", cuit: "20933331726" }, "20933331726", 3, 11, {
      concepto: 1,
      docTipo: 99,
      docNro: "0",
      cbteDesde: 1,
      cbteHasta: 1,
      cbteFch: "20261222",
      impTotal: "100.00",
      impNeto: "100.00",
      monId: "PES",
      monCotiz: 1,
      condIvaReceptorId: 5,
    });
    expect(r.resultado).toBe("R");
    expect(r.codigoRechazo).toBe("10246");
  });

  it("propaga codigoRechazo 10016 y 10246 desde arca-provider hasta worker", async () => {
    let llamadas = 0;
    const provider10016 = crear_arca_provider(CFG_PROD, {
      ta: TA_VALIDO,
      fe_ultimo: async () => 10,
      fe_solicitar: async () => {
        llamadas += 1;
        return { cae: "", caeVto: "", resultado: "R", codigoRechazo: "10016" };
      },
    });
    const r1 = await procesar_pendiente({
      doc: docBase(),
      lastNumber: 10,
      totalCentavos: 10000n,
      cuit: 20933331726,
      provider: provider10016,
    });
    expect(llamadas).toBe(2);
    expect(r1.doc.ultimo_error_codigo).toBe("10016");

    const provider10246 = crear_arca_provider(CFG_PROD, {
      ta: TA_VALIDO,
      fe_ultimo: async () => 10,
      fe_solicitar: async () => ({ cae: "", caeVto: "", resultado: "R", codigoRechazo: "10246" }),
    });
    const r2 = await procesar_pendiente({
      doc: docBase({ id: "h2", idempotency_key: "sale:h2:11" }),
      lastNumber: 10,
      totalCentavos: 10000n,
      cuit: 20933331726,
      provider: provider10246,
    });
    expect(r2.doc.estado).toBe("rechazado");
    expect(r2.doc.ultimo_error_codigo).toBe("10246");
    expect(texto_castellano("10246")).toContain("IVA");
    expect(accion_para("10246")).toBe("completar");
    expect(accion_para("10005")).toBe("esperar");
  });

  it("en ambiente prod limpia MARCA_PRUEBA previa y genera QR con receptor real y codAut numérico", async () => {
    const provider = crear_arca_provider(CFG_PROD, {
      ta: TA_VALIDO,
      fe_ultimo: async () => 5,
      fe_solicitar: async () => ({ cae: "76543210987654", caeVto: "20270101", resultado: "A" }),
    });
    const r = await procesar_pendiente({
      doc: docBase({
        id: "h3",
        idempotency_key: "sale:h3:11",
        doc_tipo: "80",
        doc_nro: "20933331726",
        cond_iva_receptor: "6",
        marca: MARCA_PRUEBA,
      }),
      lastNumber: 5,
      totalCentavos: 15000n,
      cuit: 20933331726,
      provider,
    });
    expect(r.doc.estado).toBe("autorizado");
    expect(r.doc.marca).toBeUndefined();
    const payload = JSON.parse(Buffer.from(r.doc.qr_payload!.split("?p=")[1]!, "base64").toString("utf-8")) as Record<string, unknown>;
    expect(payload["tipoDocRec"]).toBe(80);
    expect(payload["nroDocRec"]).toBe(20933331726);
    expect(payload["codAut"]).toBe(76543210987654);

    const qrVacio = armar_qr_payload({
      fecha: "2026-12-22",
      cuit: 20933331726,
      ptoVta: 3,
      nroCmp: 1,
      importeCentavos: 1000n,
      cae: "   ",
      docTipo: DOC_TIPO_DNI,
      docNro: "30123456",
    });
    const payloadVacio = JSON.parse(Buffer.from(qrVacio.split("?p=")[1]!, "base64").toString("utf-8")) as Record<string, unknown>;
    expect(payloadVacio["tipoDocRec"]).toBe(96);
    expect(payloadVacio["nroDocRec"]).toBe(30123456);
    expect(payloadVacio["codAut"]).toBe("   ");
    expect(MARCA_PRUEBA).toBe("PRUEBA - SIN VALIDEZ FISCAL");
  });

  it("soporta DNI 96 en resolver_receptor, armar_pedido_con_receptor y armar_pedido_b", () => {
    expect(validar_dni("30.123.456")).toBe(true);
    expect(validar_dni("0")).toBe(false);
    expect(resolver_receptor({ totalCentavos: 1_000_000_000n, offline: false, dni: "30.123.456" })).toEqual({
      ok: true,
      docTipo: 96,
      docNro: "30123456",
      condIvaReceptor: 5,
    });
    const pedC: PedidoC | null = armar_pedido_con_receptor({
      saleId: "s1",
      totalCentavos: 1_000_000_000n,
      ptoVta: 3,
      cbteNro: 1,
      cbteFch: "20261222",
      cbteTipo: 11,
      docTipo: 96,
      docNro: "30123456",
      condIvaReceptor: 5,
    });
    expect(pedC?.docTipo).toBe(96);
    expect(pedC?.docNro).toBe(30123456n);
    const pedB = armar_pedido_b({
      totalCentavos: 12100n,
      ptoVta: 3,
      cbteNro: 1,
      cbteFch: "20261222",
      docTipo: 96,
      docNro: "30123456",
      condIvaReceptor: 5,
      impNetoCentavos: 10000n,
      impIvaCentavos: 2100n,
      alicId: 5,
    });
    expect(pedB?.docTipo).toBe(96);
    expect(pedB?.docNro).toBe(30123456n);
  });
});
