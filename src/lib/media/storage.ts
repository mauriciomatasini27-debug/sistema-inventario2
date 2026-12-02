import { createHash, createHmac } from "node:crypto";
import { esModoAisladoPorTenant } from "../tenant-mode.js";

export class StorageNoConfiguradoError extends Error {
  constructor(mensaje = "storage_no_configurado") {
    super(mensaje);
    this.name = "StorageNoConfiguradoError";
  }
}

export type MediaContentType = "image/jpeg" | "image/webp" | "application/pdf";

export interface PresignedUrlResult {
  readonly url: string;
  readonly expiraEn: string;
  readonly method: "PUT" | "GET";
  readonly headers?: Readonly<Record<string, string>>;
}

export interface ObjectStorage {
  presignPut(params: {
    objectKey: string;
    contentType: MediaContentType;
    bytes: number;
    ttlSegundos?: number | undefined;
  }): Promise<PresignedUrlResult>;
  presignGet(params: {
    objectKey: string;
    ttlSegundos?: number | undefined;
  }): Promise<PresignedUrlResult>;
  putObject(params: {
    objectKey: string;
    contentType: MediaContentType;
    body: Uint8Array;
  }): Promise<void>;
  getObject(params: {
    objectKey: string;
  }): Promise<{ body: Uint8Array; contentType: string } | null>;
}

const EXTENSION_POR_MIME: Record<MediaContentType, string> = {
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "application/pdf": "pdf",
};

const SHA256_RE = /^[0-9a-f]{64}$/i;
const TENANT_SEGMENTO_RE = /^[a-zA-Z0-9._-]+$/;

export function construirClaveOriginal(params: {
  tenantId: string;
  sha256: string;
  contentType: MediaContentType;
}): string {
  const tenant = params.tenantId.trim();
  if (!tenant || !TENANT_SEGMENTO_RE.test(tenant) || tenant.includes("..")) {
    throw new Error("tenant_id invalido para clave de objeto");
  }
  if (!SHA256_RE.test(params.sha256)) {
    throw new Error("sha256 invalido");
  }
  const ext = EXTENSION_POR_MIME[params.contentType];
  return `facturas/${tenant}/${params.sha256.toLowerCase()}.${ext}`;
}

export const TTL_URL_FIRMADA_DEFECTO_SEG = 900;
export const TTL_URL_FIRMADA_MAX_SEG = 900;

function normalizarTtl(ttlSegundos?: number): number {
  if (ttlSegundos === undefined) return TTL_URL_FIRMADA_DEFECTO_SEG;
  if (!Number.isInteger(ttlSegundos) || ttlSegundos < 1 || ttlSegundos > TTL_URL_FIRMADA_MAX_SEG) {
    throw new Error(`ttlSegundos invalido (1..${TTL_URL_FIRMADA_MAX_SEG})`);
  }
  return ttlSegundos;
}

export class FakeObjectStorage implements ObjectStorage {
  private readonly objetos = new Map<string, { body: Uint8Array; contentType: string }>();
  private readonly baseUrl: string;
  private readonly ahora: () => Date;

  constructor(opts?: { baseUrl?: string; ahora?: () => Date }) {
    this.baseUrl = (opts?.baseUrl ?? "https://fake-r2.local").replace(/\/+$/, "");
    this.ahora = opts?.ahora ?? (() => new Date());
  }

  async presignPut(params: {
    objectKey: string;
    contentType: MediaContentType;
    bytes: number;
    ttlSegundos?: number;
  }): Promise<PresignedUrlResult> {
    const ttl = normalizarTtl(params.ttlSegundos);
    const expiraEn = new Date(this.ahora().getTime() + ttl * 1000).toISOString();
    const url = `${this.baseUrl}/${encodeURI(params.objectKey)}?op=put&ttl=${ttl}&exp=${encodeURIComponent(expiraEn)}`;
    return {
      url,
      expiraEn,
      method: "PUT",
      headers: {
        "Content-Type": params.contentType,
        "Content-Length": String(params.bytes),
      },
    };
  }

  async presignGet(params: {
    objectKey: string;
    ttlSegundos?: number;
  }): Promise<PresignedUrlResult> {
    const ttl = normalizarTtl(params.ttlSegundos);
    const expiraEn = new Date(this.ahora().getTime() + ttl * 1000).toISOString();
    const url = `${this.baseUrl}/${encodeURI(params.objectKey)}?op=get&ttl=${ttl}&exp=${encodeURIComponent(expiraEn)}`;
    return { url, expiraEn, method: "GET" };
  }

  async putObject(params: {
    objectKey: string;
    contentType: MediaContentType;
    body: Uint8Array;
  }): Promise<void> {
    this.objetos.set(params.objectKey, {
      body: new Uint8Array(params.body),
      contentType: params.contentType,
    });
  }

  async getObject(params: {
    objectKey: string;
  }): Promise<{ body: Uint8Array; contentType: string } | null> {
    const found = this.objetos.get(params.objectKey);
    if (!found) return null;
    return { body: new Uint8Array(found.body), contentType: found.contentType };
  }

  has(objectKey: string): boolean {
    return this.objetos.has(objectKey);
  }

  clear(): void {
    this.objetos.clear();
  }
}

export interface R2Config {
  readonly endpoint: string;
  readonly bucket: string;
  readonly accessKeyId: string;
  readonly secretAccessKey: string;
  readonly region?: string;
  readonly ahora?: () => Date;
  readonly fetchImpl?: typeof fetch;
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

function formatearFechaSigV4(d: Date): { fechaCorta: string; fechaIso: string } {
  const yyyy = String(d.getUTCFullYear()).padStart(4, "0");
  const mm = pad2(d.getUTCMonth() + 1);
  const dd = pad2(d.getUTCDate());
  const hh = pad2(d.getUTCHours());
  const mi = pad2(d.getUTCMinutes());
  const ss = pad2(d.getUTCSeconds());
  const fechaCorta = `${yyyy}${mm}${dd}`;
  return { fechaCorta, fechaIso: `${fechaCorta}T${hh}${mi}${ss}Z` };
}

function codificarSegmentoRfc3986(valor: string): string {
  return encodeURIComponent(valor).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
}

function codificarRuta(ruta: string): string {
  return ruta
    .split("/")
    .map((seg) => codificarSegmentoRfc3986(seg))
    .join("/");
}

function hmacSha256(clave: string | Buffer, dato: string): Buffer {
  return createHmac("sha256", clave).update(dato, "utf8").digest();
}

function sha256Hex(dato: string | Uint8Array): string {
  return createHash("sha256").update(dato).digest("hex");
}

function derivarClaveSigV4(secretAccessKey: string, fechaCorta: string, region: string): Buffer {
  const kDate = hmacSha256(`AWS4${secretAccessKey}`, fechaCorta);
  const kRegion = hmacSha256(kDate, region);
  const kService = hmacSha256(kRegion, "s3");
  return hmacSha256(kService, "aws4_request");
}

export class R2ObjectStorage implements ObjectStorage {
  private readonly endpointUrl: URL;
  private readonly bucket: string;
  private readonly accessKeyId: string;
  private readonly secretAccessKey: string;
  private readonly region: string;
  private readonly ahora: () => Date;
  private readonly fetchImpl: typeof fetch;

  constructor(config: R2Config) {
    this.endpointUrl = new URL(config.endpoint);
    this.bucket = config.bucket.replace(/^\/+|\/+$/g, "");
    this.accessKeyId = config.accessKeyId;
    this.secretAccessKey = config.secretAccessKey;
    this.region = config.region ?? "auto";
    this.ahora = config.ahora ?? (() => new Date());
    this.fetchImpl = config.fetchImpl ?? globalThis.fetch;
  }

  private rutaObjeto(objectKey: string): string {
    const limpia = objectKey.replace(/^\/+/, "");
    return `/${codificarRuta(`${this.bucket}/${limpia}`)}`;
  }

  private firmarQueryUrl(params: {
    method: "PUT" | "GET";
    objectKey: string;
    ttlSegundos?: number | undefined;
    contentType?: MediaContentType | undefined;
    bytes?: number | undefined;
  }): PresignedUrlResult {
    const ttl = normalizarTtl(params.ttlSegundos);
    const instante = this.ahora();
    const { fechaCorta, fechaIso } = formatearFechaSigV4(instante);
    const scope = `${fechaCorta}/${this.region}/s3/aws4_request`;
    const canonicalUri = this.rutaObjeto(params.objectKey);
    const host = this.endpointUrl.host;

    const headerEntries: Array<[string, string]> = [["host", host]];
    if (params.method === "PUT" && params.contentType && params.bytes !== undefined) {
      headerEntries.push(["content-length", String(params.bytes)]);
      headerEntries.push(["content-type", params.contentType]);
    }
    headerEntries.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    const signedHeaders = headerEntries.map(([k]) => k).join(";");
    const canonicalHeaders = `${headerEntries.map(([k, v]) => `${k}:${v}`).join("\n")}\n`;

    const queryPairs: Array<[string, string]> = [
      ["X-Amz-Algorithm", "AWS4-HMAC-SHA256"],
      ["X-Amz-Credential", `${this.accessKeyId}/${scope}`],
      ["X-Amz-Date", fechaIso],
      ["X-Amz-Expires", String(ttl)],
      ["X-Amz-SignedHeaders", signedHeaders],
    ];
    queryPairs.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    const canonicalQuery = queryPairs
      .map(([k, v]) => `${codificarSegmentoRfc3986(k)}=${codificarSegmentoRfc3986(v)}`)
      .join("&");

    const canonicalRequest = [
      params.method,
      canonicalUri,
      canonicalQuery,
      canonicalHeaders,
      signedHeaders,
      "UNSIGNED-PAYLOAD",
    ].join("\n");

    const stringToSign = [
      "AWS4-HMAC-SHA256",
      fechaIso,
      scope,
      sha256Hex(canonicalRequest),
    ].join("\n");

    const signingKey = derivarClaveSigV4(this.secretAccessKey, fechaCorta, this.region);
    const signature = createHmac("sha256", signingKey).update(stringToSign, "utf8").digest("hex");

    const url = `${this.endpointUrl.origin}${canonicalUri}?${canonicalQuery}&X-Amz-Signature=${signature}`;
    const expiraEn = new Date(instante.getTime() + ttl * 1000).toISOString();
    return params.contentType && params.bytes !== undefined
      ? {
          url,
          expiraEn,
          method: params.method,
          headers: {
            "Content-Type": params.contentType,
            "Content-Length": String(params.bytes),
          },
        }
      : { url, expiraEn, method: params.method };
  }

  async presignPut(params: {
    objectKey: string;
    contentType: MediaContentType;
    bytes: number;
    ttlSegundos?: number;
  }): Promise<PresignedUrlResult> {
    return this.firmarQueryUrl({
      method: "PUT",
      objectKey: params.objectKey,
      ttlSegundos: params.ttlSegundos,
      contentType: params.contentType,
      bytes: params.bytes,
    });
  }

  async presignGet(params: {
    objectKey: string;
    ttlSegundos?: number;
  }): Promise<PresignedUrlResult> {
    return this.firmarQueryUrl({
      method: "GET",
      objectKey: params.objectKey,
      ttlSegundos: params.ttlSegundos,
    });
  }

  async putObject(params: {
    objectKey: string;
    contentType: MediaContentType;
    body: Uint8Array;
  }): Promise<void> {
    const signed = await this.presignPut({
      objectKey: params.objectKey,
      contentType: params.contentType,
      bytes: params.body.byteLength,
      ttlSegundos: 300,
    });
    const res = await this.fetchImpl(signed.url, {
      method: "PUT",
      headers: { "Content-Type": params.contentType },
      body: Buffer.from(params.body),
    });
    if (!res.ok) {
      throw new Error(`R2 PUT fallo con HTTP ${res.status}`);
    }
  }

  async getObject(params: {
    objectKey: string;
  }): Promise<{ body: Uint8Array; contentType: string } | null> {
    const signed = await this.presignGet({
      objectKey: params.objectKey,
      ttlSegundos: 300,
    });
    const res = await this.fetchImpl(signed.url, { method: "GET" });
    if (res.status === 404) return null;
    if (!res.ok) {
      throw new Error(`R2 GET fallo con HTTP ${res.status}`);
    }
    const buf = new Uint8Array(await res.arrayBuffer());
    return {
      body: buf,
      contentType: res.headers.get("content-type") ?? "application/octet-stream",
    };
  }
}

let storageOverrideTests: ObjectStorage | null = null;
const storageFallbackLocal = new FakeObjectStorage({ baseUrl: "/api/media/subir" });

export function setObjectStorageParaTests(storage: ObjectStorage | null): void {
  storageOverrideTests = storage;
}

export function leerConfigR2(env: NodeJS.ProcessEnv = process.env): R2Config | null {
  const endpoint = env.MEDIA_R2_ENDPOINT?.trim();
  const bucket = env.MEDIA_R2_BUCKET?.trim();
  const accessKeyId = env.MEDIA_R2_ACCESS_KEY_ID?.trim();
  const secretAccessKey = env.MEDIA_R2_SECRET_ACCESS_KEY?.trim();
  if (!endpoint || !bucket || !accessKeyId || !secretAccessKey) return null;
  return {
    endpoint,
    bucket,
    accessKeyId,
    secretAccessKey,
    region: env.MEDIA_R2_REGION?.trim() || "auto",
  };
}

export function obtenerObjectStorage(env: NodeJS.ProcessEnv = process.env): ObjectStorage {
  if (storageOverrideTests) return storageOverrideTests;
  const cfg = leerConfigR2(env);
  if (cfg) return new R2ObjectStorage(cfg);
  if (esModoAisladoPorTenant()) {
    throw new StorageNoConfiguradoError();
  }
  return storageFallbackLocal;
}
