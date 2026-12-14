import type { APIRoute } from "astro";
import { z } from "zod";
import { crearContactoLanding, notificarAdminLanding } from "../../lib/contacto-landing.js";
import type { EmailProvider } from "../../modules/email/proveedor.js";
import { crearHandlerPublicoJson } from "./_contacto-handler.js";

export const prerender = false;

const contactoSchema = z.object({
  nombre: z.string().trim().min(2, "Ingresá tu nombre.").max(120),
  email: z.string().trim().email("Ingresá un email válido.").max(320),
  mensaje: z.string().trim().min(5, "Contanos brevemente qué necesitás.").max(2000),
  _gotcha: z.string().optional().default(""),
});

function escaparHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

export interface DepsPostContacto {
  readonly emailProvider?: EmailProvider | null | undefined;
  readonly adminEmail?: string | null | undefined;
}

const resets: Array<() => void> = [];

export function resetRateLimitContacto(): void {
  for (const r of resets) r();
}

export function crearPostContacto(deps?: DepsPostContacto): APIRoute {
  const { handler, resetRateLimit } = crearHandlerPublicoJson({
    schema: contactoSchema,
    mensajeRateLimit: "Demasiadas consultas en poco tiempo. Esperá unos minutos o escribinos por WhatsApp.",
    mensajeValidacion: "Revisá los datos ingresados.",
    procesar: async (data) => {
      const creado = await crearContactoLanding({
        nombre: data.nombre,
        email: data.email,
        mensaje: data.mensaje,
      });
      await notificarAdminLanding({
        idempotencyKey: `contacto-${creado.id}`,
        asunto: `Consulta web de ${creado.nombre}`,
        texto: `Nombre: ${creado.nombre}\nEmail: ${creado.email}\n\n${creado.mensaje}`,
        html: `<p><strong>Nombre:</strong> ${escaparHtml(creado.nombre)}</p><p><strong>Email:</strong> ${escaparHtml(creado.email)}</p><p>${escaparHtml(creado.mensaje).replace(/\n/g, "<br/>")}</p>`,
        replyTo: creado.email,
        emailProvider: deps?.emailProvider,
        adminEmail: deps?.adminEmail,
      });
      return creado.id;
    },
  });
  resets.push(resetRateLimit);
  return handler;
}

export const POST: APIRoute = crearPostContacto();
