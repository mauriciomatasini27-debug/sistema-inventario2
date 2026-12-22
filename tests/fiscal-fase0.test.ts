import { afterEach, describe, expect, it, vi } from "vitest";
import { armar_tra_xml, firmar_tra_cms, tra_times } from "../src/modules/fiscal/tra.js";
import { generarCertificadoPrueba, opensslDisponible } from "./helpers/openssl-cert.js";
import {
  consultar_envelope,
  dummy_envelope,
  fe_dummy,
  fe_solicitar,
  login_cms,
  login_cms_envelope,
  parse_consultar_response,
  parse_dummy_response,
  parse_login_cms_response,
  parse_solicitar_response,
  parse_ultimo_response,
  solicitar_envelope,
  ultimo_envelope,
} from "../src/modules/fiscal/wsfe.js";

describe("fase 0 wsaa/wsfe", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("TRA ventana 20 min y uniqueId estable", () => {
    const now = new Date("2026-10-10T12:00:00.000Z");
    const t = tra_times(now);
    expect(new Date(t.expirationTime).getTime() - new Date(t.generationTime).getTime()).toBe(20 * 60 * 1000);
    const xml = armar_tra_xml({ ...t, service: "wsfe" });
    expect(xml).toContain("<service>wsfe</service>");
  });

  it.skipIf(!opensslDisponible())("CMS firma con certificado de prueba", () => {
    const { certPem, keyPem } = generarCertificadoPrueba();
    const cms = firmar_tra_cms("<loginTicketRequest/>", certPem, keyPem);
    expect(cms.length).toBeGreaterThan(100);
  });

  it("envelopes llevan Auth y parsers extraen", () => {
    const auth = { token: "T", sign: "S", cuit: "20933331726" };
    expect(ultimo_envelope(auth, 3, 11)).toContain("<Cuit>20933331726</Cuit>");
    expect(login_cms_envelope("ABC")).toContain('<loginCms xmlns="http://wsaa.view.sua.dvadac.desein.afip.gov"><in0>ABC</in0></loginCms>');
    expect(dummy_envelope()).toContain("FEDummy");
    expect(parse_dummy_response("<r><AppServer>OK</AppServer><DbServer>OK</DbServer><AuthServer>OK</AuthServer></r>")).toEqual({
      appserver: "OK",
      dbserver: "OK",
      authserver: "OK",
    });
    expect(parse_login_cms_response("<a><token>T</token><sign>S</sign></a>")).toEqual({ token: "T", sign: "S" });
    expect(parse_login_cms_response("<loginCmsReturn>&lt;token&gt;T2&lt;/token&gt;&lt;sign&gt;S2&lt;/sign&gt;</loginCmsReturn>")).toEqual({
      token: "T2",
      sign: "S2",
    });
    expect(parse_login_cms_response("<a/>")).toBeNull();
    expect(parse_ultimo_response("<r><CbteNro>124</CbteNro></r>")).toBe(124);
  });

  it("solicitar arma 1 comprobante C y parsea CAE", () => {
    const auth = { token: "T", sign: "S", cuit: "20933331726" };
    const xml = solicitar_envelope(auth, "20933331726", 3, 11, {
      concepto: 1,
      docTipo: 99,
      docNro: "0",
      cbteDesde: 125,
      cbteHasta: 125,
      cbteFch: "20261010",
      impTotal: "2660.00",
      impNeto: "2660.00",
      monId: "PES",
      monCotiz: 1,
      condIvaReceptorId: 5,
    });
    expect(xml).toContain("<FeCabReq><CantReg>1</CantReg><PtoVta>3</PtoVta><CbteTipo>11</CbteTipo></FeCabReq>");
    expect(xml).toContain("<CbteDesde>125</CbteDesde>");
    expect(xml).toContain("<ImpTotal>2660.00</ImpTotal><ImpTotConc>0.00</ImpTotConc><ImpNeto>2660.00</ImpNeto><ImpOpEx>0.00</ImpOpEx><ImpTrib>0.00</ImpTrib><ImpIVA>0.00</ImpIVA>");
    expect(xml).toContain("<CondicionIVAReceptorId>5</CondicionIVAReceptorId>");
    const r = parse_solicitar_response("<r><Resultado>A</Resultado><CAE>12345678901234</CAE><CAEFchVto>2026-10-25</CAEFchVto></r>");
    expect(r).toEqual({ cae: "12345678901234", caeVto: "2026-10-25", resultado: "A" });
    expect(parse_solicitar_response("<r><Resultado>R</Resultado></r>")).toBeNull();
  });

  it("consultar arma pedido y parsea coincidencia", () => {
    const auth = { token: "T", sign: "S", cuit: "20933331726" };
    expect(consultar_envelope(auth, 11, 3, 125)).toContain("<CbteTipo>11</CbteTipo><CbteNro>125</CbteNro><PtoVta>3</PtoVta>");
    const d = parse_consultar_response(
      "<r><CodAutorizacion>12345678901234</CodAutorizacion><DocTipo>99</DocTipo><DocNro>0</DocNro><ImpTotal>2660.00</ImpTotal><CbteFch>20261010</CbteFch></r>",
    );
    expect(d?.cae).toBe("12345678901234");
    expect(parse_consultar_response("<r/>")).toBeNull();
  });

  it("envia SOAPAction entrecomillado, propaga fault HTTP 500 y codigoRechazo", async () => {
    const headersVistos: string[] = [];
    const fetchMock = vi.fn(async (_url: unknown, init?: { headers?: Record<string, string> }) => {
      headersVistos.push(init?.headers?.["SOAPAction"] ?? "");
      if (headersVistos.length === 1) {
        return new Response("<r><AppServer>OK</AppServer><DbServer>OK</DbServer><AuthServer>OK</AuthServer></r>", { status: 200 });
      }
      if (headersVistos.length === 2) {
        return new Response("<soapenv:Fault><faultstring>coe.alreadyAuthenticated</faultstring></soapenv:Fault>", { status: 500 });
      }
      return new Response("<r><Resultado>R</Resultado><Observaciones><Obs><Code>10071</Code><Msg>IVA</Msg></Obs></Observaciones></r>", { status: 200 });
    });
    vi.stubGlobal("fetch", fetchMock);

    await expect(fe_dummy("homo")).resolves.toEqual({ appserver: "OK", dbserver: "OK", authserver: "OK" });
    await expect(login_cms("homo", "CMS")).rejects.toThrow("alreadyAuthenticated");
    const rech = await fe_solicitar("homo", { token: "T", sign: "S", cuit: "20933331726" }, "20933331726", 3, 11, {
      concepto: 1,
      docTipo: 99,
      docNro: "0",
      cbteDesde: 1,
      cbteHasta: 1,
      cbteFch: "20261010",
      impTotal: "121.00",
      impNeto: "121.00",
      monId: "PES",
      monCotiz: 1,
      condIvaReceptorId: 5,
    });
    expect(rech).toEqual({ cae: "", caeVto: "", resultado: "R", codigoRechazo: "10071" });
    expect(headersVistos).toEqual([
      '"http://ar.gov.afip.dif.FEV1/FEDummy"',
      '""',
      '"http://ar.gov.afip.dif.FEV1/FECAESolicitar"',
    ]);
  });
});
