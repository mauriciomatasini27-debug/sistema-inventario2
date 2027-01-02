import type { APIRoute } from "astro";
import { leerVarEntorno } from "../../../lib/env.js";
import { procesarWebhookEmail } from "../../../lib/repos/email-webhooks.js";
import { BaseNoDisponible } from "../../../lib/server-db.js";
import { verificar_firma_svix, type WebhookEvento } from "../../../modules/email/entregabilidad.js";
import { procesarPayloadInbound, type DepsWebhookInbound } from "./inbound.js";

export const prerender = false;

const EVENTOS: Readonly<Record<string, WebhookEvento>> = {
  "email.delivered": "entregado",
  "email.delivery_delayed": "demorado",
  "email.complained": "queja",
};

function campoDe(body: unknown, clave: string): unknown {
  if (!body || typeof body !== "object") return undefined;
  const data = (body as { data?: unknown }).data;
  if (!data || typeof data !== "object") return undefined;
  return (data as Record<string, unknown>)[clave];
}

function textoDe(body: unknown, clave: string): string | null {
  const valor = campoDe(body, clave);
  return typeof valor === "string" && valor.length > 0 ? valor : null;
}

// NE13-SUPRESION [plataforma]: Resend distingue Permanent/Temporary; un tipo raro no se adivina.
function eventoDe(body: unknown): WebhookEvento | null {
  const tipo = typeof (body as { type?: unknown } | null)?.type === "string" ? (body as { type: string }).type : null;
  if (tipo === "email.bounced") {
    const bounce = campoDe(body, "bounce");
    const clase = bounce && typeof bounce === "object" ? (bounce as Record<string, unknown>).type : undefined;
    if (clase === "Permanent") return "duro";
    if (clase === "Temporary" || clase === "Transient") return "blando";
    return null;
  }
  return tipo ? (EVENTOS[tipo] ?? null) : null;
}

// NE13-WEBHOOK [plataforma]: la firma cubre el body crudo; parsearlo antes invalida el HMAC.
export function crearHandlerWebhookEmail(depsInbound?: DepsWebhookInbound): APIRoute {
  return async ({ request }) => {
    const secreto = leerVarEntorno("RESEND_WEBHOOK_SECRET");
    if (!secreto) return Response.json({ error: "sin_configuracion" }, { status: 503 });

    const rawBody = await request.text();
    const svixId = request.headers.get("svix-id");
    const firmaValida = verificar_firma_svix({
      rawBody,
      secreto,
      svixId,
      svixTimestamp: request.headers.get("svix-timestamp"),
      svixSignature: request.headers.get("svix-signature"),
      ahoraMs: Date.now(),
    });
    if (!firmaValida) return Response.json({ error: "firma_invalida" }, { status: 401 });

    let body: unknown;
    try {
      body = JSON.parse(rawBody);
    } catch {
      return Response.json({ error: "json_invalido" }, { status: 422 });
    }

    // P10-140 [plataforma]: en plan Free de Resend (1 webhook) /api/email/webhook también despacha email.received.
    if (body && typeof body === "object" && (body as { type?: unknown }).type === "email.received") {
      const dominio = leerVarEntorno("INBOUND_EMAIL_DOMAIN");
      if (!dominio) return Response.json({ ok: true, ignored: true });
      return procesarPayloadInbound(body, dominio, depsInbound);
    }

    const evento = eventoDe(body);
    if (!evento) return Response.json({ ok: true, ignored: true });

    const emailId = textoDe(body, "email_id");
    if (!emailId || !svixId) return Response.json({ ok: true, ignored: true });

    try {
      const resultado = await procesarWebhookEmail({ emailId, evento, providerEventId: svixId });
      if (resultado.tipo === "ignorado") return Response.json({ ok: true, ignored: true });
      return Response.json({ ok: true });
    } catch (e) {
      if (e instanceof BaseNoDisponible) return Response.json({ error: "base_no_disponible" }, { status: 503 });
      throw e;
    }
  };
}

export const POST = crearHandlerWebhookEmail();
