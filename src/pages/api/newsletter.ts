import type { APIRoute } from "astro";
import { z } from "zod";
import { crearSuscripcionNewsletter, notificarAdminLanding } from "../../lib/contacto-landing.js";
import type { EmailProvider } from "../../modules/email/proveedor.js";
import { crearHandlerPublicoJson, escaparHtml } from "./_contacto-handler.js";

export const prerender = false;

const newsletterSchema = z.object({
  email: z.string().trim().email("Ingresá un email válido.").max(320),
  _gotcha: z.string().optional().default(""),
});

export interface DepsPostNewsletter {
  readonly emailProvider?: EmailProvider | null | undefined;
  readonly adminEmail?: string | null | undefined;
}

const resets: Array<() => void> = [];

export function resetRateLimitNewsletter(): void {
  for (const r of resets) r();
}

export function crearPostNewsletter(deps?: DepsPostNewsletter): APIRoute {
  const { handler, resetRateLimit } = crearHandlerPublicoJson({
    schema: newsletterSchema,
    mensajeRateLimit: "Demasiados intentos en poco tiempo. Esperá unos minutos.",
    mensajeValidacion: "Ingresá un email válido.",
    procesar: async (data) => {
      const sub = await crearSuscripcionNewsletter(data.email);
      await notificarAdminLanding({
        idempotencyKey: `newsletter-${sub.id}`,
        asunto: "Nueva suscripción a la newsletter",
        texto: `Se suscribió a la newsletter: ${sub.email}`,
        html: `<p>Se suscribió a la newsletter: <strong>${escaparHtml(sub.email)}</strong></p>`,
        emailProvider: deps?.emailProvider,
        adminEmail: deps?.adminEmail,
      });
      return sub.id;
    },
  });
  resets.push(resetRateLimit);
  return handler;
}

export const POST: APIRoute = crearPostNewsletter();
