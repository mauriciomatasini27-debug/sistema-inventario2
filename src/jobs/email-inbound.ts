import { createHash } from "node:crypto";
import {
  detectarMimeComprobante,
  MAX_ADJUNTO_BYTES,
} from "../modules/integraciones/gmail-cliente.js";
import { extraerDeAdjunto } from "../modules/integraciones/gmail-sync.js";
import type { MotorOcr } from "../modules/ocr/motor.js";
import { borradorDeCuerpo } from "../modules/utilities/cuerpo-factura.js";
import type { ExtractadorPdfDigital } from "../modules/utilities/extraer-pdf-digital.js";
import {
  BORRADOR_MS,
  clasificar_capa1,
  RECUERDO_MS,
  registrar_log_ingesta,
  type CuentaCatalogo,
  type FiltroIngesta,
} from "../modules/utilities/ingesta_gmail.js";
import {
  existeAdjuntoSha256Reciente,
  guardarCodigoVerificacionGmail,
  marcarJobInboundError,
  marcarJobInboundHecho,
  type JobInbound,
} from "../lib/repos/email-inbound.js";
import {
  existeLogIngesta,
  guardarBorradorIngesta,
  leerCatalogoCuentas,
  leerFiltrosIngesta,
  registrarLogIngesta,
  type BorradorIngestaInput,
  type LogIngestaInput,
} from "../lib/repos/gmail-ingesta.js";

const MAX_ADJUNTOS_INSPECCION = 5;
const MIN_IMAGEN_NO_FIRMA_BYTES = 15 * 1024;
const REMITENTE_VERIFICACION_GMAIL = "forwarding-noreply@google.com";

export type ResultadoAuthEmail = "pass" | "fail" | "gray" | "processing_failed" | "unknown" | null;

export interface InboundAuthResultados {
  readonly spf: ResultadoAuthEmail;
  readonly dkim: ResultadoAuthEmail;
  readonly dmarc: ResultadoAuthEmail;
  readonly arc: ResultadoAuthEmail;
}

export interface InboundAdjuntoMeta {
  readonly id: string;
  readonly filename: string | null;
  readonly contentType: string | null;
  readonly contentDisposition: string | null;
  readonly contentId: string | null;
  readonly size: number;
}

export interface InboundMensajeDetalle {
  readonly providerEmailId: string;
  readonly messageId: string;
  readonly from: string;
  readonly subject: string;
  readonly textBody: string | null;
  readonly htmlBody: string | null;
  readonly auth: InboundAuthResultados;
  readonly attachments: ReadonlyArray<InboundAdjuntoMeta>;
}

export interface InboundEmailProvider {
  obtenerMensaje(providerEmailId: string): Promise<InboundMensajeDetalle>;
  descargarAdjunto(providerEmailId: string, attachmentId: string): Promise<Buffer>;
}

export interface PersistenciaInbound {
  existeLog(tenantId: string, messageId: string): Promise<boolean>;
  existeSha256Reciente(tenantId: string, sha256: string, ahora: Date): Promise<boolean>;
  leerCatalogoCuentas(tenantId: string): Promise<ReadonlyArray<CuentaCatalogo>>;
  leerFiltros(tenantId: string): Promise<ReadonlyArray<FiltroIngesta>>;
  guardarBorrador(input: BorradorIngestaInput): Promise<{ readonly id: string; readonly nuevo: boolean }>;
  registrarLog(input: LogIngestaInput): Promise<void>;
  guardarCodigoVerificacion(tenantId: string, codigo: string, ahora: Date): Promise<void>;
  marcarHecho(jobId: string): Promise<void>;
  marcarError(input: { readonly id: string; readonly error: string; readonly reintentarEnMs: number | null }): Promise<void>;
}

export interface DepsJobInbound {
  readonly provider?: InboundEmailProvider;
  readonly persistencia?: PersistenciaInbound;
  readonly motor?: MotorOcr | null;
  readonly extraerPdfTexto?: ExtractadorPdfDigital;
  readonly ahoraMs?: number;
  readonly env?: NodeJS.ProcessEnv;
}

export function pasaAutenticacionEmail(auth: InboundAuthResultados): boolean {
  return auth.dkim === "pass" || auth.spf === "pass" || auth.arc === "pass";
}

export function extraerCodigoVerificacionGmail(from: string, texto: string): string | null {
  const limpio = from.trim().toLowerCase();
  const esGoogle = limpio === REMITENTE_VERIFICACION_GMAIL || limpio.endsWith(`<${REMITENTE_VERIFICACION_GMAIL}>`);
  if (!esGoogle) return null;
  const match = /\b(\d{8,10})\b/.exec(texto);
  return match?.[1] ?? null;
}

// GGL-S13 [plataforma]: prioriza PDF y descarta imágenes inline/chicas de firma para que un logo no tape la factura.
export function ordenarAdjuntosCandidatos(
  adjuntos: ReadonlyArray<InboundAdjuntoMeta>,
): ReadonlyArray<InboundAdjuntoMeta> {
  const elegibles = adjuntos
    .slice(0, MAX_ADJUNTOS_INSPECCION)
    .filter((a) => {
      if (a.size <= 0 || a.size > MAX_ADJUNTO_BYTES) return false;
      const mime = (a.contentType ?? "").toLowerCase();
      if (mime === "application/pdf") return true;
      const esInline = (a.contentDisposition ?? "").toLowerCase() === "inline" || Boolean(a.contentId);
      if (esInline || a.size < MIN_IMAGEN_NO_FIRMA_BYTES) return false;
      return true;
    });
  return [
    ...elegibles.filter((a) => (a.contentType ?? "").toLowerCase() === "application/pdf"),
    ...elegibles.filter((a) => (a.contentType ?? "").toLowerCase() !== "application/pdf"),
  ];
}

function esErrorTransitorioProveedor(err: unknown): boolean {
  if (typeof err === "object" && err !== null && "status" in err) {
    const status = Number((err as { status: unknown }).status);
    return status === 429 || status >= 500;
  }
  return err instanceof TypeError;
}

const RESEND_API_BASE = "https://api.resend.com";

export function crearProveedorResendInbound(
  apiKey: string,
  fetchImpl: typeof fetch = fetch,
): InboundEmailProvider {
  const headers = { Authorization: `Bearer ${apiKey}` };
  return {
    async obtenerMensaje(providerEmailId) {
      const resp = await fetchImpl(`${RESEND_API_BASE}/emails/receiving/${encodeURIComponent(providerEmailId)}`, { headers });
      if (!resp.ok) throw Object.assign(new Error(`Resend receiving ${resp.status}`), { status: resp.status });
      const data = (await resp.json()) as Record<string, unknown>;
      const auth = (data["authentication_results"] ?? data["auth"] ?? {}) as Record<string, unknown>;
      const toAuth = (v: unknown): ResultadoAuthEmail =>
        v === "pass" || v === "fail" || v === "gray" || v === "processing_failed" || v === "unknown" ? v : null;
      const rawAtts = Array.isArray(data["attachments"]) ? data["attachments"] : [];
      return {
        providerEmailId,
        messageId: typeof data["message_id"] === "string" ? data["message_id"] : providerEmailId,
        from: typeof data["from"] === "string" ? data["from"] : "",
        subject: typeof data["subject"] === "string" ? data["subject"] : "",
        textBody: typeof data["text"] === "string" ? data["text"] : null,
        htmlBody: typeof data["html"] === "string" ? data["html"] : null,
        auth: {
          spf: toAuth(auth["spf"]),
          dkim: toAuth(auth["dkim"]),
          dmarc: toAuth(auth["dmarc"]),
          arc: toAuth(auth["arc"]),
        },
        attachments: rawAtts.map((a) => {
          const rec = a as Record<string, unknown>;
          return {
            id: String(rec["id"] ?? ""),
            filename: typeof rec["filename"] === "string" ? rec["filename"] : null,
            contentType: typeof rec["content_type"] === "string" ? rec["content_type"] : null,
            contentDisposition: typeof rec["content_disposition"] === "string" ? rec["content_disposition"] : null,
            contentId: typeof rec["content_id"] === "string" ? rec["content_id"] : null,
            size: typeof rec["size"] === "number" ? rec["size"] : 0,
          };
        }),
      };
    },
    async descargarAdjunto(providerEmailId, attachmentId) {
      const resp = await fetchImpl(
        `${RESEND_API_BASE}/emails/receiving/${encodeURIComponent(providerEmailId)}/attachments/${encodeURIComponent(attachmentId)}`,
        { headers },
      );
      if (!resp.ok) throw Object.assign(new Error(`Resend attachment ${resp.status}`), { status: resp.status });
      const json = (await resp.json()) as { download_url?: unknown; content?: unknown };
      if (typeof json.content === "string") return Buffer.from(json.content, "base64");
      if (typeof json.download_url === "string") {
        const dl = await fetchImpl(json.download_url);
        if (!dl.ok) throw Object.assign(new Error(`Resend download ${dl.status}`), { status: dl.status });
        return Buffer.from(await dl.arrayBuffer());
      }
      throw new Error("Respuesta de adjunto sin contenido");
    },
  };
}

const persistenciaDb: PersistenciaInbound = {
  existeLog: (tenantId, messageId) => existeLogIngesta(tenantId, messageId),
  existeSha256Reciente: (tenantId, sha256, ahora) => existeAdjuntoSha256Reciente({ tenantId, sha256, ahora }),
  leerCatalogoCuentas: (tenantId) => leerCatalogoCuentas(tenantId),
  leerFiltros: (tenantId) => leerFiltrosIngesta(tenantId),
  guardarBorrador: (input) => guardarBorradorIngesta(input),
  registrarLog: (input) => registrarLogIngesta(input),
  guardarCodigoVerificacion: (tenantId, codigo, ahora) => guardarCodigoVerificacionGmail({ tenantId, codigo, ahora }),
  marcarHecho: (jobId) => marcarJobInboundHecho(jobId),
  marcarError: (input) => marcarJobInboundError(input),
};

async function seleccionarAdjuntoValido(
  provider: InboundEmailProvider,
  mensaje: InboundMensajeDetalle,
): Promise<{
  readonly id: string;
  readonly mime: string;
  readonly bytes: Buffer;
  readonly ignorados: number;
} | null> {
  const candidatos = ordenarAdjuntosCandidatos(mensaje.attachments);
  for (let i = 0; i < candidatos.length; i += 1) {
    const meta = candidatos[i]!;
    const bytes = await provider.descargarAdjunto(mensaje.providerEmailId, meta.id);
    if (bytes.length > MAX_ADJUNTO_BYTES) continue;
    const mime = detectarMimeComprobante(bytes);
    if (mime === null) continue;
    return { id: meta.id, mime, bytes, ignorados: candidatos.length - 1 - i };
  }
  return null;
}

async function finalizarIgnorado(
  persistencia: PersistenciaInbound,
  job: JobInbound,
  from: string,
  motivo: string,
): Promise<"hecho"> {
  await persistencia.registrarLog({
    tenantId: job.tenantId,
    ...registrar_log_ingesta({ messageId: job.messageId, from, decision: "ignorar", motivo }),
  });
  await persistencia.marcarHecho(job.id);
  return "hecho";
}

async function persistirBorrador(input: {
  readonly persistencia: PersistenciaInbound;
  readonly job: JobInbound;
  readonly from: string;
  readonly motivo: string;
  readonly filtroId: string | null;
  readonly borrador: BorradorIngestaInput;
}): Promise<"hecho"> {
  await input.persistencia.guardarBorrador(input.borrador);
  await input.persistencia.registrarLog({
    tenantId: input.job.tenantId,
    ...registrar_log_ingesta({
      messageId: input.job.messageId,
      from: input.from,
      decision: "para_procesar",
      motivo: input.motivo,
      ...(input.filtroId !== null ? { filtroId: input.filtroId } : {}),
      ...(input.borrador.accountId !== null ? { accountId: input.borrador.accountId } : {}),
    }),
  });
  await input.persistencia.marcarHecho(input.job.id);
  return "hecho";
}

function sugerirCuenta(
  mensaje: InboundMensajeDetalle,
  filtros: ReadonlyArray<FiltroIngesta>,
  cuentas: ReadonlyArray<CuentaCatalogo>,
  cuerpo: string | null,
): { readonly accountId: string | null; readonly filtroId: string | null } {
  const clas = clasificar_capa1(
    {
      from: mensaje.from,
      subject: mensaje.subject,
      ...(cuerpo !== null ? { cuerpo } : {}),
    },
    filtros,
    cuentas,
  );
  return { accountId: clas.accountId, filtroId: clas.filtroId };
}

export async function ejecutarJobInbound(
  job: JobInbound,
  deps?: DepsJobInbound,
): Promise<"hecho" | "reintentar" | "error"> {
  const env = deps?.env ?? process.env;
  const persistencia = deps?.persistencia ?? persistenciaDb;
  const provider =
    deps?.provider ??
    (() => {
      const apiKey = env["RESEND_API_KEY"] ?? "";
      if (!apiKey) throw new Error("Falta RESEND_API_KEY");
      return crearProveedorResendInbound(apiKey);
    })();
  const ahoraMs = deps?.ahoraMs ?? Date.now();
  const ahora = new Date(ahoraMs);

  try {
    if (await persistencia.existeLog(job.tenantId, job.messageId)) {
      await persistencia.marcarHecho(job.id);
      return "hecho";
    }

    const mensaje = await provider.obtenerMensaje(job.providerEmailId);

    if (!pasaAutenticacionEmail(mensaje.auth)) {
      return finalizarIgnorado(persistencia, job, mensaje.from, "auth_email_fallida");
    }

    const cuerpoCrudo = mensaje.textBody ?? mensaje.htmlBody ?? "";
    const codigoVerificacion = extraerCodigoVerificacionGmail(mensaje.from, `${mensaje.subject}\n${cuerpoCrudo}`);
    if (codigoVerificacion !== null) {
      await persistencia.guardarCodigoVerificacion(job.tenantId, codigoVerificacion, ahora);
      return finalizarIgnorado(persistencia, job, mensaje.from, "codigo_verificacion_gmail");
    }

    const [cuentas, filtros, adjunto] = await Promise.all([
      persistencia.leerCatalogoCuentas(job.tenantId),
      persistencia.leerFiltros(job.tenantId),
      seleccionarAdjuntoValido(provider, mensaje),
    ]);

    const sugerencia = sugerirCuenta(mensaje, filtros, cuentas, cuerpoCrudo || null);
    const venceEn = new Date(ahoraMs + BORRADOR_MS);
    const recordatorioEn = new Date(ahoraMs + RECUERDO_MS);

    if (adjunto === null) {
      const deCuerpo = cuerpoCrudo ? borradorDeCuerpo(cuerpoCrudo) : null;
      if (deCuerpo === null) {
        return finalizarIgnorado(persistencia, job, mensaje.from, "sin adjunto ni datos de factura en el cuerpo");
      }
      return persistirBorrador({
        persistencia,
        job,
        from: mensaje.from,
        motivo: "reenvio: factura en el cuerpo; confianza baja; pide revisión",
        filtroId: sugerencia.filtroId,
        borrador: {
          tenantId: job.tenantId,
          connectionId: null,
          canal: "reenvio",
          attachmentSha256: null,
          messageId: job.messageId,
          gmailAttachmentId: null,
          accountId: sugerencia.accountId,
          periodo: deCuerpo.vencimientoIso === null ? null : deCuerpo.vencimientoIso.slice(0, 7),
          vencimiento: deCuerpo.vencimientoIso,
          montoCentavos: deCuerpo.montoCentavos,
          origen: deCuerpo.origen,
          confianzaMonto: deCuerpo.confianzaMonto,
          confianzaVencimiento: deCuerpo.confianzaVencimiento,
          venceEn,
          recordatorioEn,
          pideRevision: true,
          comprobanteCuerpo: deCuerpo.comprobante,
        },
      });
    }

    const sha256 = createHash("sha256").update(adjunto.bytes).digest("hex");
    if (await persistencia.existeSha256Reciente(job.tenantId, sha256, ahora)) {
      return finalizarIgnorado(persistencia, job, mensaje.from, "duplicado_sha256");
    }

    const extraccion = await extraerDeAdjunto({
      mime: adjunto.mime,
      bytes: adjunto.bytes,
      cuerpo: cuerpoCrudo || null,
      motor: deps?.motor ?? null,
      ...(deps?.extraerPdfTexto ? { extraerPdfTexto: deps.extraerPdfTexto } : {}),
    });

    const sufijoIgnorados = adjunto.ignorados > 0 ? `; ${adjunto.ignorados} adjuntos válidos ignorados` : "";
    return persistirBorrador({
      persistencia,
      job,
      from: mensaje.from,
      motivo: `reenvio: adjunto ${adjunto.mime}${sufijoIgnorados}`,
      filtroId: sugerencia.filtroId,
      borrador: {
        tenantId: job.tenantId,
        connectionId: null,
        canal: "reenvio",
        attachmentSha256: sha256,
        messageId: job.messageId,
        gmailAttachmentId: adjunto.id,
        accountId: sugerencia.accountId,
        periodo: extraccion.vencimientoIso === null ? null : extraccion.vencimientoIso.slice(0, 7),
        vencimiento: extraccion.vencimientoIso,
        montoCentavos: extraccion.montoCentavos,
        origen: extraccion.origen,
        confianzaMonto: extraccion.confianzaMonto,
        confianzaVencimiento: extraccion.confianzaVencimiento,
        venceEn,
        recordatorioEn,
      },
    });
  } catch (e) {
    const transitorio = esErrorTransitorioProveedor(e) && job.intentos < 5;
    await persistencia.marcarError({
      id: job.id,
      error: e instanceof Error ? e.message : "error_inbound",
      reintentarEnMs: transitorio ? Math.min(30 * 60_000, 30_000 * 2 ** (job.intentos - 1)) : null,
    });
    return transitorio ? "reintentar" : "error";
  }
}
