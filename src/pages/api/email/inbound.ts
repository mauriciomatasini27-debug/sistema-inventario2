import type { APIRoute } from "astro";
import { leerVarEntorno } from "../../../lib/env.js";
import { verificar_firma_svix } from "../../../modules/email/entregabilidad.js";
import {
  contarJobsInboundUltimaHora,
  encolarJobInbound,
  LIMITE_CORREOS_POR_HORA,
  registrarAlertaRateLimitInbound,
  resolverRutaInbound,
  type RutaInbound,
} from "../../../lib/repos/email-inbound.js";
import { BaseNoDisponible } from "../../../lib/server-db.js";

export const prerender = false;

const TOPE_DESTINOS_REENVIO = 5;

export interface DepsWebhookInbound {
  readonly resolverRuta: (direccion: string) => Promise<RutaInbound | null>;
  readonly contarJobsUltimaHora: (routeId: string) => Promise<number>;
  readonly registrarAlertaRateLimit: (routeId: string) => Promise<void>;
  readonly encolarJob: (input: {
    readonly tenantId: string;
    readonly routeId: string;
    readonly providerEmailId: string;
    readonly messageId: string;
  }) => Promise<{ readonly id: string; readonly nuevo: boolean }>;
}

const depsReales: DepsWebhookInbound = {
  resolverRuta: (direccion) => resolverRutaInbound(direccion),
  contarJobsUltimaHora: (routeId) => contarJobsInboundUltimaHora(routeId),
  registrarAlertaRateLimit: (routeId) => registrarAlertaRateLimitInbound(routeId),
  encolarJob: (input) => encolarJobInbound(input),
};

export function normalizarMessageId(raw: unknown, fallbackEmailId: string): string {
  if (typeof raw === "string") {
    const limpio = raw.trim().replace(/^<+|>+$/g, "").toLowerCase();
    if (limpio) return limpio;
  }
  return `resend:${fallbackEmailId}`;
}

function listaStrings(valor: unknown): string[] {
  if (!Array.isArray(valor)) return [];
  return valor.filter((item): item is string => typeof item === "string" && item.trim().length > 0);
}

function extraerDestinosInbound(data: Record<string, unknown>, dominio: string): string[] {
  const dom = dominio.trim().toLowerCase();
  if (!dom) return [];
  const sufijo = `@${dom}`;
  const recibidos = listaStrings(data["received_for"]);
  const candidatos = recibidos.length > 0 ? recibidos : [...listaStrings(data["to"]), ...listaStrings(data["bcc"])];
  const unicos = new Set<string>();
  for (const raw of candidatos) {
    const limpio = raw.trim().toLowerCase();
    if (limpio.endsWith(sufijo)) unicos.add(limpio);
    if (unicos.size >= TOPE_DESTINOS_REENVIO) break;
  }
  return [...unicos];
}

export async function procesarPayloadInbound(
  body: unknown,
  dominio: string,
  deps: DepsWebhookInbound = depsReales,
): Promise<Response> {
  if (!body || typeof body !== "object") return Response.json({ error: "json_invalido" }, { status: 422 });

  const tipo = (body as { type?: unknown }).type;
  if (tipo !== "email.received") return Response.json({ ok: true, ignored: true });

  const data = (body as { data?: unknown }).data;
  if (!data || typeof data !== "object") return Response.json({ ok: true, ignored: true });
  const record = data as Record<string, unknown>;
  const providerEmailId = typeof record["email_id"] === "string" ? record["email_id"].trim() : "";
  if (!providerEmailId) return Response.json({ ok: true, ignored: true });

  const destinos = extraerDestinosInbound(record, dominio);
  if (destinos.length === 0) return Response.json({ ok: true, ignored: true });

  const messageId = normalizarMessageId(record["message_id"], providerEmailId);

  try {
    let enqueued = 0;
    for (const destino of destinos) {
      const ruta = await deps.resolverRuta(destino);
      if (!ruta) continue;
      const usados = await deps.contarJobsUltimaHora(ruta.routeId);
      // GGL-S13 [plataforma]: responder 200 ignored en rate-limit evita tormentas de reintentos Svix.
      if (usados >= LIMITE_CORREOS_POR_HORA) {
        await deps.registrarAlertaRateLimit(ruta.routeId);
        continue;
      }
      await deps.encolarJob({
        tenantId: ruta.tenantId,
        routeId: ruta.routeId,
        providerEmailId,
        messageId,
      });
      enqueued += 1;
    }
    if (enqueued === 0) return Response.json({ ok: true, ignored: true });
    return Response.json({ ok: true, enqueued }, { status: 202 });
  } catch (e) {
    if (e instanceof BaseNoDisponible) return Response.json({ error: "base_no_disponible" }, { status: 503 });
    throw e;
  }
}

export function crearHandlerInbound(deps: DepsWebhookInbound = depsReales): APIRoute {
  return async ({ request }) => {
    const secreto = leerVarEntorno("RESEND_INBOUND_WEBHOOK_SECRET");
    const dominio = leerVarEntorno("INBOUND_EMAIL_DOMAIN");
    if (!secreto || !dominio) return Response.json({ error: "sin_configuracion" }, { status: 503 });

    const rawBody = await request.text();
    const firmaValida = verificar_firma_svix({
      rawBody,
      secreto,
      svixId: request.headers.get("svix-id"),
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
    return procesarPayloadInbound(body, dominio, deps);
  };
}

export const POST = crearHandlerInbound();
