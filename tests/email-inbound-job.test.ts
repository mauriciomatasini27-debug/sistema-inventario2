import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  ejecutarJobInbound,
  type InboundEmailProvider,
  type InboundMensajeDetalle,
  type PersistenciaInbound,
} from "../src/jobs/email-inbound.js";
import type { JobInbound } from "../src/lib/repos/email-inbound.js";
import type { BorradorIngestaInput, LogIngestaInput } from "../src/lib/repos/gmail-ingesta.js";

const PDF_FAKE = Buffer.from("%PDF-1.4\nFactura Edenor Total $ 18.450,00 Vencimiento 20/12/2026\n%%EOF");
const PNG_LOGO_CHICO = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.alloc(512, 1),
]);

function crearDepsMemoria(overrides?: {
  mensaje?: Partial<InboundMensajeDetalle>;
  adjuntos?: Record<string, Buffer>;
  sha256Existentes?: string[];
  cuentas?: Array<{ accountId: string; servicio: string; proveedor: string; emails: string[] }>;
}) {
  const borradores: BorradorIngestaInput[] = [];
  const logs: LogIngestaInput[] = [];
  const codigosGmail: string[] = [];
  const estados: string[] = [];
  const shaVistos = new Set(overrides?.sha256Existentes ?? []);

  const mensaje: InboundMensajeDetalle = {
    providerEmailId: "em-1",
    messageId: "msg-1@edenor.com.ar",
    from: "dueno@gmail.com",
    subject: "Fwd: Factura Edenor",
    textBody: null,
    htmlBody: null,
    auth: { spf: "pass", dkim: "pass", dmarc: "pass", arc: null },
    attachments: [{ id: "att-pdf", filename: "factura.pdf", contentType: "application/pdf", contentDisposition: "attachment", contentId: null, size: PDF_FAKE.length }],
    ...overrides?.mensaje,
  };

  const adjuntosMap = overrides?.adjuntos ?? { "att-pdf": PDF_FAKE };

  const provider: InboundEmailProvider = {
    obtenerMensaje: async () => mensaje,
    descargarAdjunto: async (_emailId, attachmentId) => {
      const bytes = adjuntosMap[attachmentId];
      if (!bytes) throw new Error(`Adjunto faltante: ${attachmentId}`);
      return bytes;
    },
  };

  const persistencia: PersistenciaInbound = {
    existeLog: async (tenantId, messageId) => logs.some((l) => l.tenantId === tenantId && l.messageId === messageId),
    existeSha256Reciente: async (_tenantId, sha256) => shaVistos.has(sha256),
    leerCatalogoCuentas: async () => overrides?.cuentas ?? [],
    leerFiltros: async () => [],
    guardarBorrador: async (b) => {
      borradores.push(b);
      if (b.attachmentSha256) shaVistos.add(b.attachmentSha256);
      return { id: `draft-${borradores.length}`, nuevo: true };
    },
    registrarLog: async (l) => {
      logs.push(l);
    },
    guardarCodigoVerificacion: async (_tenantId, codigo) => {
      codigosGmail.push(codigo);
    },
    marcarHecho: async () => {
      estados.push("hecho");
    },
    marcarError: async ({ reintentarEnMs }) => {
      estados.push(reintentarEnMs !== null ? "reintentar" : "error");
    },
  };

  const job: JobInbound = {
    id: "job-1",
    tenantId: "tenant-1",
    routeId: "route-1",
    providerEmailId: "em-1",
    messageId: "msg-1@edenor.com.ar",
    intentos: 1,
  };

  return { job, provider, persistencia, borradores, logs, codigosGmail, estados };
}

describe("job de ingesta por reenvío (GGL-S13)", () => {
  it("falla cerrado si SPF, DKIM y ARC no pasan", async () => {
    const { job, provider, persistencia, borradores, logs, estados } = crearDepsMemoria({
      mensaje: { auth: { spf: "fail", dkim: "fail", dmarc: "fail", arc: null } },
    });
    const res = await ejecutarJobInbound(job, { provider, persistencia, ahoraMs: Date.now() });
    expect(res).toBe("hecho");
    expect(borradores).toHaveLength(0);
    expect(logs[0]?.decision).toBe("ignorar");
    expect(logs[0]?.motivo).toBe("auth_email_fallida");
    expect(estados).toEqual(["hecho"]);
  });

  it("extrae código numérico de forwarding-noreply@google.com sin crear borrador", async () => {
    const { job, provider, persistencia, borradores, codigosGmail } = crearDepsMemoria({
      mensaje: {
        from: "forwarding-noreply@google.com",
        subject: "Confirmación de reenvío de Gmail",
        textBody: "Código de confirmación: 48291034. Hacé clic en el enlace para confirmar.",
        attachments: [],
        auth: { spf: "pass", dkim: "pass", dmarc: "pass", arc: null },
      },
    });
    const res = await ejecutarJobInbound(job, { provider, persistencia, ahoraMs: Date.now() });
    expect(res).toBe("hecho");
    expect(borradores).toHaveLength(0);
    expect(codigosGmail).toEqual(["48291034"]);
  });

  it("prioriza application/pdf sobre logos inline de firma y crea borrador canal reenvio", async () => {
    const { job, provider, persistencia, borradores } = crearDepsMemoria({
      mensaje: {
        attachments: [
          { id: "att-logo", filename: "logo.png", contentType: "image/png", contentDisposition: "inline", contentId: "cid-1", size: PNG_LOGO_CHICO.length },
          { id: "att-pdf", filename: "factura.pdf", contentType: "application/pdf", contentDisposition: "attachment", contentId: null, size: PDF_FAKE.length },
        ],
      },
      adjuntos: { "att-logo": PNG_LOGO_CHICO, "att-pdf": PDF_FAKE },
    });
    const res = await ejecutarJobInbound(job, {
      provider,
      persistencia,
      ahoraMs: Date.now(),
      extraerPdfTexto: async () => "Edenor SA Total a pagar $ 18.450,00 Vencimiento 20/12/2026",
    });
    expect(res).toBe("hecho");
    expect(borradores).toHaveLength(1);
    expect(borradores[0]?.canal).toBe("reenvio");
    expect(borradores[0]?.connectionId).toBeNull();
    expect(borradores[0]?.montoCentavos).toBe(1845000n);
    expect(borradores[0]?.attachmentSha256).toBe(createHash("sha256").update(PDF_FAKE).digest("hex"));
  });

  it("deduplica inter-canal por attachment_sha256 dentro de 90 días", async () => {
    const sha = createHash("sha256").update(PDF_FAKE).digest("hex");
    const { job, provider, persistencia, borradores, logs } = crearDepsMemoria({
      sha256Existentes: [sha],
    });
    const res = await ejecutarJobInbound(job, {
      provider,
      persistencia,
      ahoraMs: Date.now(),
      extraerPdfTexto: async () => "Total $ 18.450,00 Vencimiento 20/12/2026",
    });
    expect(res).toBe("hecho");
    expect(borradores).toHaveLength(0);
    expect(logs[0]?.motivo).toBe("duplicado_sha256");
  });

  it("descarta correo sin adjunto y sin datos de factura en el cuerpo (newsletter)", async () => {
    const { job, provider, persistencia, borradores, logs } = crearDepsMemoria({
      mensaje: {
        from: "promo@tienda.com",
        textBody: "Aprovechá nuestras ofertas de fin de año en todo el sitio.",
        attachments: [],
      },
    });
    const res = await ejecutarJobInbound(job, { provider, persistencia, ahoraMs: Date.now() });
    expect(res).toBe("hecho");
    expect(borradores).toHaveLength(0);
    expect(logs[0]?.decision).toBe("ignorar");
  });

  it("registra en el log cuántos adjuntos válidos se ignoraron cuando hay más de uno", async () => {
    const { job, provider, persistencia, logs } = crearDepsMemoria({
      mensaje: {
        attachments: [
          { id: "att-1", filename: "f1.pdf", contentType: "application/pdf", contentDisposition: "attachment", contentId: null, size: PDF_FAKE.length },
          { id: "att-2", filename: "f2.pdf", contentType: "application/pdf", contentDisposition: "attachment", contentId: null, size: PDF_FAKE.length },
        ],
      },
      adjuntos: { "att-1": PDF_FAKE, "att-2": PDF_FAKE },
    });
    const res = await ejecutarJobInbound(job, {
      provider,
      persistencia,
      ahoraMs: Date.now(),
      extraerPdfTexto: async () => "Total $ 18.450,00 Vencimiento 20/12/2026",
    });
    expect(res).toBe("hecho");
    expect(logs[0]?.motivo).toContain("1 adjuntos válidos ignorados");
  });

  it("reintenta cuando el proveedor responde 503 transitorio", async () => {
    const { job, persistencia, estados } = crearDepsMemoria();
    const provider503: InboundEmailProvider = {
      obtenerMensaje: async () => {
        throw Object.assign(new Error("Resend 503"), { status: 503 });
      },
      descargarAdjunto: async () => Buffer.alloc(0),
    };
    const res = await ejecutarJobInbound(job, { provider: provider503, persistencia, ahoraMs: Date.now() });
    expect(res).toBe("reintentar");
    expect(estados).toEqual(["reintentar"]);
  });
});
