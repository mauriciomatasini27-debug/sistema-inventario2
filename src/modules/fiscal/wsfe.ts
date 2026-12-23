// WSAA loginCms + WSFEv1 por fetch + XML manual (Fase 0: fetch+XML, timeout 30 s).
// Sin dependencia soap. Envelopes puros y testeables; el transporte es fino.
import { constants } from "node:crypto";
import https from "node:https";
export const WSAA_URL: Record<"homo" | "prod", string> = {
  homo: "https://wsaahomo.afip.gov.ar/ws/services/LoginCms",
  prod: "https://wsaa.afip.gov.ar/ws/services/LoginCms",
};

export const WSFE_URL: Record<"homo" | "prod", string> = {
  homo: "https://wswhomo.afip.gov.ar/wsfev1/service.asmx",
  prod: "https://servicios1.afip.gov.ar/wsfev1/service.asmx",
};

const TIMEOUT_MS = 30_000;
const WSFE_NS = "http://ar.gov.afip.dif.FEV1/";
const WSAA_NS = "http://wsaa.view.sua.dvadac.desein.afip.gov";

const NATIVE_FETCH = globalThis.fetch;

const ARCA_HTTPS_AGENT = new https.Agent({
  ciphers: "DEFAULT@SECLEVEL=0",
  secureOptions: constants.SSL_OP_LEGACY_SERVER_CONNECT,
  keepAlive: false,
});

function escapar_xml(s: string): string {
  return s
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

function desescapar_xml(s: string): string {
  return s.replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&amp;", "&");
}

function post_xml_https(
  url: string,
  body: string,
  soapAction: string,
): Promise<{ ok: boolean; status: number; text: string }> {
  return new Promise((resolve, reject) => {
    const target = new URL(url);
    if (target.protocol !== "https:") {
      reject(new Error(`protocolo no soportado para ARCA: ${target.protocol}`));
      return;
    }
    let settled = false;
    const finish = (err: Error | null, value?: { ok: boolean; status: number; text: string }) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (err) reject(err);
      else if (value) resolve(value);
    };
    const req = https.request(
      {
        protocol: target.protocol,
        hostname: target.hostname,
        port: target.port || 443,
        path: `${target.pathname}${target.search}`,
        method: "POST",
        agent: ARCA_HTTPS_AGENT,
        headers: {
          "Content-Type": "text/xml; charset=utf-8",
          SOAPAction: `"${soapAction}"`,
          "Content-Length": Buffer.byteLength(body, "utf8"),
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk: Buffer | string) => {
          chunks.push(typeof chunk === "string" ? Buffer.from(chunk, "utf8") : chunk);
        });
        res.on("error", (err) => finish(err instanceof Error ? err : new Error(String(err))));
        res.on("end", () => {
          const status = res.statusCode ?? 0;
          finish(null, {
            ok: status >= 200 && status < 300,
            status,
            text: Buffer.concat(chunks).toString("utf8"),
          });
        });
        res.on("close", () => {
          if (!res.complete) finish(new Error("conexion cerrada antes de completar respuesta"));
        });
      },
    );
    const timer = setTimeout(() => {
      const err = new Error("timeout");
      req.destroy(err);
      finish(err);
    }, TIMEOUT_MS);
    req.on("error", (err) => finish(err instanceof Error ? err : new Error(String(err))));
    req.write(body);
    req.end();
  });
}

async function post_xml(url: string, body: string, soapAction: string): Promise<string> {
  let ok: boolean;
  let status: number;
  let text: string;
  const usaFetchMock =
    typeof globalThis.fetch === "function" &&
    (globalThis.fetch !== NATIVE_FETCH || "mock" in globalThis.fetch);
  if (usaFetchMock) {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "text/xml; charset=utf-8", SOAPAction: `"${soapAction}"` },
      body,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    ok = res.ok;
    status = res.status;
    text = await res.text();
  } else {
    const res = await post_xml_https(url, body, soapAction);
    ok = res.ok;
    status = res.status;
    text = res.text;
  }
  if (!ok) {
    const fault = /<faultstring>([^<]+)<\/faultstring>/i.exec(text)?.[1]?.trim();
    throw new Error(fault ? `http ${status}: ${fault}` : `http ${status}`);
  }
  return text;
}

export function login_cms_envelope(cmsBase64: string): string {
  return (
    `<?xml version="1.0" encoding="UTF-8"?>` +
    `<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/">` +
    `<soapenv:Body><loginCms xmlns="${WSAA_NS}"><in0>${cmsBase64}</in0></loginCms></soapenv:Body></soapenv:Envelope>`
  );
}

export function parse_login_cms_response(xml: string): { token: string; sign: string } | null {
  const fuente = xml.includes("&lt;token&gt;") ? desescapar_xml(xml) : xml;
  const token = /<token>([^<]+)<\/token>/.exec(fuente)?.[1];
  const sign = /<sign>([^<]+)<\/sign>/.exec(fuente)?.[1];
  if (!token || !sign) return null;
  return { token, sign };
}

export async function login_cms(ambiente: "homo" | "prod", cmsBase64: string): Promise<{ token: string; sign: string }> {
  const xml = await post_xml(WSAA_URL[ambiente], login_cms_envelope(cmsBase64), "");
  const parsed = parse_login_cms_response(xml);
  if (!parsed) throw new Error("loginCms sin token/sign");
  return parsed;
}

export interface WsfeAuth {
  readonly token: string;
  readonly sign: string;
  readonly cuit: string;
}

function auth_xml(a: WsfeAuth): string {
  return `<Auth><Token>${a.token}</Token><Sign>${a.sign}</Sign><Cuit>${a.cuit}</Cuit></Auth>`;
}

export function dummy_envelope(): string {
  return (
    `<?xml version="1.0" encoding="UTF-8"?>` +
    `<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/">` +
    `<soapenv:Body><FEDummy xmlns="http://ar.gov.afip.dif.FEV1/"/></soapenv:Body></soapenv:Envelope>`
  );
}

export interface DummyStatus {
  readonly appserver: string;
  readonly dbserver: string;
  readonly authserver: string;
}

export function parse_dummy_response(xml: string): DummyStatus | null {
  const app = /<appserver>([^<]+)<\/appserver>/i.exec(xml)?.[1];
  const db = /<dbserver>([^<]+)<\/dbserver>/i.exec(xml)?.[1];
  const auth = /<authserver>([^<]+)<\/authserver>/i.exec(xml)?.[1];
  if (!app || !db || !auth) return null;
  return { appserver: app, dbserver: db, authserver: auth };
}

export function dummy_ok(s: DummyStatus): boolean {
  return s.appserver === "OK" && s.dbserver === "OK" && s.authserver === "OK";
}

export async function fe_dummy(ambiente: "homo" | "prod"): Promise<DummyStatus> {
  const xml = await post_xml(WSFE_URL[ambiente], dummy_envelope(), `${WSFE_NS}FEDummy`);
  const parsed = parse_dummy_response(xml);
  if (!parsed) throw new Error("FEDummy sin appserver/dbserver/authserver");
  return parsed;
}

export function ptos_venta_envelope(a: WsfeAuth): string {
  return (
    `<?xml version="1.0" encoding="UTF-8"?>` +
    `<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/">` +
    `<soapenv:Body><FEParamGetPtosVenta xmlns="http://ar.gov.afip.dif.FEV1/">` +
    `${auth_xml(a)}</FEParamGetPtosVenta></soapenv:Body></soapenv:Envelope>`
  );
}

export function parse_wsfe_error(xml: string): { code: string; msg: string } | null {
  const bloque = /<Errors\b[^>]*>([\s\S]*?)<\/Errors>/.exec(xml)?.[1];
  if (!bloque) return null;
  const err = /<Err\b[^>]*>([\s\S]*?)<\/Err>/.exec(bloque)?.[1] ?? bloque;
  const code = /<Code>\s*(\d+)\s*<\/Code>/.exec(err)?.[1];
  if (!code) return null;
  const msg = (/<Msg>([^<]*)<\/Msg>/.exec(err)?.[1] ?? "").trim();
  return { code, msg };
}

export function parse_ptos_venta_response(xml: string): number[] | null {
  const ids = [...xml.matchAll(/<Nro>([^<]+)<\/Nro>/g)].map((m) => Number(m[1]));
  if (ids.length === 0) return null;
  return ids.filter((n) => Number.isInteger(n));
}

export async function fe_param_get_ptos_venta(ambiente: "homo" | "prod", a: WsfeAuth): Promise<number[]> {
  const xml = await post_xml(WSFE_URL[ambiente], ptos_venta_envelope(a), `${WSFE_NS}FEParamGetPtosVenta`);
  const parsed = parse_ptos_venta_response(xml);
  if (!parsed) {
    const err = parse_wsfe_error(xml);
    if (err) {
      throw new Error("FEParamGetPtosVenta error " + err.code + (err.msg ? ": " + err.msg : ""));
    }
    throw new Error("FEParamGetPtosVenta sin Nro");
  }
  return parsed;
}

export interface CondicionIvaReceptorParam {
  readonly id: number;
  readonly desc: string;
  readonly clases: string;
}

export function condicion_iva_receptor_envelope(a: WsfeAuth, claseCmp?: string): string {
  const clase = claseCmp !== undefined ? `<ClaseCmp>${claseCmp}</ClaseCmp>` : "";
  return (
    `<?xml version="1.0" encoding="UTF-8"?>` +
    `<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/">` +
    `<soapenv:Body><FEParamGetCondicionIvaReceptor xmlns="http://ar.gov.afip.dif.FEV1/">` +
    `${auth_xml(a)}${clase}</FEParamGetCondicionIvaReceptor></soapenv:Body></soapenv:Envelope>`
  );
}

export function parse_condicion_iva_receptor_response(xml: string): CondicionIvaReceptorParam[] | null {
  const items = [
    ...xml.matchAll(
      /<CondicionIvaReceptor>\s*<Id>([^<]+)<\/Id>\s*<Desc>([^<]+)<\/Desc>\s*<Cmp_Clase>([^<]+)<\/Cmp_Clase>\s*<\/CondicionIvaReceptor>/g,
    ),
  ].map((m) => ({ id: Number(m[1]), desc: m[2] ?? "", clases: m[3] ?? "" }));
  if (items.length === 0) return null;
  return items.filter((c) => Number.isInteger(c.id) && c.desc.length > 0);
}

export async function fe_param_get_condicion_iva_receptor(
  ambiente: "homo" | "prod",
  a: WsfeAuth,
  claseCmp?: string,
): Promise<CondicionIvaReceptorParam[]> {
  const xml = await post_xml(
    WSFE_URL[ambiente],
    condicion_iva_receptor_envelope(a, claseCmp),
    `${WSFE_NS}FEParamGetCondicionIvaReceptor`,
  );
  const parsed = parse_condicion_iva_receptor_response(xml);
  if (!parsed) throw new Error("FEParamGetCondicionIvaReceptor sin CondicionIvaReceptor");
  return parsed;
}

export interface DepsProbarDelegacion {
  readonly fe_dummy?: typeof fe_dummy;
  readonly fe_param_get_ptos_venta?: typeof fe_param_get_ptos_venta;
  readonly fe_ultimo?: typeof fe_ultimo;
}

// Prueba técnica delegación (FE-S5): FEDummy + PtosVenta + Ultimo con Auth.Cuit=comercio.
// 601 = falta delegación, nunca "Error 601".
export async function probar_delegacion(
  ambiente: "homo" | "prod",
  a: WsfeAuth,
  ptoVta: number,
  cbteTipo: number,
  deps: DepsProbarDelegacion = {},
): Promise<{ ok: boolean; motivo: string }> {
  const dummyFn = deps.fe_dummy ?? fe_dummy;
  const ptosFn = deps.fe_param_get_ptos_venta ?? fe_param_get_ptos_venta;
  const ultimoFn = deps.fe_ultimo ?? fe_ultimo;
  try {
    const d = await dummyFn(ambiente);
    if (!dummy_ok(d)) return { ok: false, motivo: "FEDummy caído" };
    try {
      await ptosFn(ambiente, a);
    } catch (e) {
      const m = e instanceof Error ? e.message : String(e);
      const sinPtosHomo =
        ambiente === "homo" &&
        (m.includes("FEParamGetPtosVenta error 602") || m.includes("FEParamGetPtosVenta sin Nro"));
      if (!sinPtosHomo) throw e;
    }
    await ultimoFn(ambiente, a, ptoVta, cbteTipo);
    return { ok: true, motivo: "delegación activa" };
  } catch (e) {
    const m = e instanceof Error ? e.message : String(e);
    if (/\b601\b/.test(m)) return { ok: false, motivo: "Falta confirmar delegación" };
    if (/\b11002\b/.test(m)) {
      return { ok: false, motivo: "El Punto de Venta no está habilitado para Web Service en ARCA." };
    }
    return { ok: false, motivo: m };
  }
}

export function ultimo_envelope(a: WsfeAuth, ptoVta: number, cbteTipo: number): string {
  return (
    `<?xml version="1.0" encoding="UTF-8"?>` +
    `<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/">` +
    `<soapenv:Body><FECompUltimoAutorizado xmlns="http://ar.gov.afip.dif.FEV1/">` +
    `${auth_xml(a)}<PtoVta>${ptoVta}</PtoVta><CbteTipo>${cbteTipo}</CbteTipo>` +
    `</FECompUltimoAutorizado></soapenv:Body></soapenv:Envelope>`
  );
}

export function parse_ultimo_response(xml: string): number | null {
  const m = /<CbteNro>(\d+)<\/CbteNro>/.exec(xml);
  return m ? Number(m[1]) : null;
}

export async function fe_ultimo(ambiente: "homo" | "prod", a: WsfeAuth, ptoVta: number, cbteTipo: number): Promise<number> {
  const xml = await post_xml(WSFE_URL[ambiente], ultimo_envelope(a, ptoVta, cbteTipo), `${WSFE_NS}FECompUltimoAutorizado`);
  const n = parse_ultimo_response(xml);
  if (n === null) {
    const err = parse_wsfe_error(xml);
    if (err) {
      throw new Error("FECompUltimoAutorizado error " + err.code + (err.msg ? ": " + err.msg : ""));
    }
    throw new Error("FECompUltimoAutorizado sin CbteNro");
  }
  return n;
}

export interface AlicIvaDet {
  readonly id: number;
  readonly baseImp: string;
  readonly importe: string;
}

export interface CbteAsocDet {
  readonly tipo: number;
  readonly ptoVta: number;
  readonly nro: number;
  readonly cuit?: string | undefined;
  readonly cbteFch?: string | undefined;
}

export interface SolicitarDet {
  readonly concepto: number;
  readonly docTipo: number;
  readonly docNro: string;
  readonly cbteDesde: number;
  readonly cbteHasta: number;
  readonly cbteFch: string;
  readonly impTotal: string;
  readonly impTotConc?: string | undefined;
  readonly impNeto: string;
  readonly impIVA?: string | undefined;
  readonly impOpEx?: string | undefined;
  readonly impTrib?: string | undefined;
  readonly monId: string;
  readonly monCotiz: number;
  readonly condIvaReceptorId: number;
  readonly alicIva?: ReadonlyArray<AlicIvaDet> | undefined;
  readonly cbtesAsoc?: ReadonlyArray<CbteAsocDet> | undefined;
}

function alic_iva_xml(alic: ReadonlyArray<AlicIvaDet>): string {
  if (alic.length === 0) return "";
  const items = alic
    .map((a) => `<AlicIva><Id>${a.id}</Id><BaseImp>${a.baseImp}</BaseImp><Importe>${a.importe}</Importe></AlicIva>`)
    .join("");
  return `<Iva>${items}</Iva>`;
}

function cbtes_asoc_xml(asoc: ReadonlyArray<CbteAsocDet>): string {
  if (asoc.length === 0) return "";
  const items = asoc
    .map(
      (c) =>
        `<CbteAsoc><Tipo>${c.tipo}</Tipo><PtoVta>${c.ptoVta}</PtoVta><Nro>${c.nro}</Nro>` +
        `${c.cuit ? `<Cuit>${escapar_xml(c.cuit)}</Cuit>` : ""}` +
        `${c.cbteFch ? `<CbteFch>${escapar_xml(c.cbteFch)}</CbteFch>` : ""}</CbteAsoc>`,
    )
    .join("");
  return `<CbtesAsoc>${items}</CbtesAsoc>`;
}

export function solicitar_envelope(a: WsfeAuth, _cuit: string, ptoVta: number, cbteTipo: number, det: SolicitarDet): string {
  const asocBlock = det.cbtesAsoc !== undefined && det.cbtesAsoc.length > 0 ? cbtes_asoc_xml(det.cbtesAsoc) : "";
  const ivaBlock = det.alicIva !== undefined && det.alicIva.length > 0 ? alic_iva_xml(det.alicIva) : "";
  return (
    `<?xml version="1.0" encoding="UTF-8"?>` +
    `<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/">` +
    `<soapenv:Body><FECAESolicitar xmlns="http://ar.gov.afip.dif.FEV1/">` +
    `${auth_xml(a)}<FeCAEReq><FeCabReq>` +
    `<CantReg>1</CantReg><PtoVta>${ptoVta}</PtoVta><CbteTipo>${cbteTipo}</CbteTipo>` +
    `</FeCabReq><FeDetReq><FECAEDetRequest>` +
    `<Concepto>${det.concepto}</Concepto><DocTipo>${det.docTipo}</DocTipo><DocNro>${det.docNro}</DocNro>` +
    `<CbteDesde>${det.cbteDesde}</CbteDesde><CbteHasta>${det.cbteHasta}</CbteHasta><CbteFch>${det.cbteFch}</CbteFch>` +
    `<ImpTotal>${det.impTotal}</ImpTotal><ImpTotConc>${det.impTotConc ?? "0.00"}</ImpTotConc><ImpNeto>${det.impNeto}</ImpNeto>` +
    `<ImpOpEx>${det.impOpEx ?? "0.00"}</ImpOpEx><ImpTrib>${det.impTrib ?? "0.00"}</ImpTrib><ImpIVA>${det.impIVA ?? "0.00"}</ImpIVA>` +
    `<MonId>${escapar_xml(det.monId)}</MonId><MonCotiz>${det.monCotiz}</MonCotiz>` +
    `<CondicionIVAReceptorId>${det.condIvaReceptorId}</CondicionIVAReceptorId>` +
    `${asocBlock}${ivaBlock}` +
    `</FECAEDetRequest></FeDetReq></FeCAEReq>` +
    `</FECAESolicitar></soapenv:Body></soapenv:Envelope>`
  );
}

export function parse_solicitar_response(xml: string): { cae: string; caeVto: string; resultado: string } | null {
  const cae = /<CAE>([^<]+)<\/CAE>/.exec(xml)?.[1];
  const caeVto = /<CAEFchVto>([^<]+)<\/CAEFchVto>/.exec(xml)?.[1];
  const resultado = /<Resultado>([^<]+)<\/Resultado>/.exec(xml)?.[1];
  if (!cae || !caeVto || !resultado) return null;
  return { cae, caeVto, resultado };
}

export async function fe_solicitar(
  ambiente: "homo" | "prod",
  a: WsfeAuth,
  cuit: string,
  ptoVta: number,
  cbteTipo: number,
  det: SolicitarDet,
): Promise<{ cae: string; caeVto: string; resultado: string; codigoRechazo?: string }> {
  const xml = await post_xml(WSFE_URL[ambiente], solicitar_envelope(a, cuit, ptoVta, cbteTipo, det), `${WSFE_NS}FECAESolicitar`);
  const parsed = parse_solicitar_response(xml);
  if (parsed) return parsed;
  const resultado = /<Resultado>([^<]+)<\/Resultado>/.exec(xml)?.[1];
  const codigoRechazo = /<Code>(\d+)<\/Code>/.exec(xml)?.[1];
  if ((resultado && resultado !== "A") || codigoRechazo) {
    return { cae: "", caeVto: "", resultado: resultado ?? "R", ...(codigoRechazo ? { codigoRechazo } : {}) };
  }
  throw new Error("FECAESolicitar sin CAE");
}

export function consultar_envelope(a: WsfeAuth, cbteTipo: number, ptoVta: number, nro: number): string {
  return (
    `<?xml version="1.0" encoding="UTF-8"?>` +
    `<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/">` +
    `<soapenv:Body><FECompConsultar xmlns="http://ar.gov.afip.dif.FEV1/">` +
    `${auth_xml(a)}<FeCompConsReq>` +
    `<CbteTipo>${cbteTipo}</CbteTipo><CbteNro>${nro}</CbteNro><PtoVta>${ptoVta}</PtoVta>` +
    `</FeCompConsReq></FECompConsultar></soapenv:Body></soapenv:Envelope>`
  );
}

export interface ConsultaDoc {
  readonly cae: string;
  readonly docTipo: number;
  readonly docNro: string;
  readonly impTotal: string;
  readonly cbteFch: string;
}

export function parse_consultar_response(xml: string): ConsultaDoc | null {
  const cae = /<CodAutorizacion>([^<]+)<\/CodAutorizacion>/.exec(xml)?.[1];
  if (!cae) return null;
  const docTipo = Number(/<DocTipo>([^<]+)<\/DocTipo>/.exec(xml)?.[1] ?? "");
  const docNro = /<DocNro>([^<]+)<\/DocNro>/.exec(xml)?.[1] ?? "";
  const impTotal = /<ImpTotal>([^<]+)<\/ImpTotal>/.exec(xml)?.[1] ?? "";
  const cbteFch = /<CbteFch>([^<]+)<\/CbteFch>/.exec(xml)?.[1] ?? "";
  if (!Number.isInteger(docTipo) || !docNro || !impTotal || !cbteFch) return null;
  return { cae, docTipo, docNro, impTotal, cbteFch };
}

export async function fe_consultar(
  ambiente: "homo" | "prod",
  a: WsfeAuth,
  cbteTipo: number,
  ptoVta: number,
  nro: number,
): Promise<ConsultaDoc | null> {
  const xml = await post_xml(WSFE_URL[ambiente], consultar_envelope(a, cbteTipo, ptoVta, nro), `${WSFE_NS}FECompConsultar`);
  return parse_consultar_response(xml);
}
