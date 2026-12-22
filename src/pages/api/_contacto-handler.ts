import type { APIRoute } from "astro";
import type { z } from "zod";
import { crearRateLimiterIp } from "../../lib/contacto-landing.js";

export function escaparHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function crearHandlerPublicoJson<T extends { _gotcha: string }>(opts: {
  schema: z.ZodType<T>;
  mensajeRateLimit: string;
  mensajeValidacion: string;
  procesar: (data: T) => Promise<string>;
}): { handler: APIRoute; resetRateLimit: () => void } {
  const limiter = crearRateLimiterIp(5, 15 * 60 * 1000);
  const handler: APIRoute = async ({ request, clientAddress }) => {
    if (limiter.excede(request, clientAddress)) {
      return Response.json({ error: opts.mensajeRateLimit }, { status: 429 });
    }
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return Response.json({ error: "El cuerpo no es JSON válido." }, { status: 422 });
    }
    const parsed = opts.schema.safeParse(body);
    if (!parsed.success) {
      return Response.json(
        { error: parsed.error.issues[0]?.message ?? opts.mensajeValidacion },
        { status: 422 },
      );
    }
    if (parsed.data._gotcha.trim().length > 0) {
      return Response.json({ ok: true }, { status: 200 });
    }
    const id = await opts.procesar(parsed.data);
    return Response.json({ ok: true, id }, { status: 201 });
  };
  return { handler, resetRateLimit: () => limiter.reset() };
}
