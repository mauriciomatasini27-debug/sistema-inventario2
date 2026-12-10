import type { APIRoute } from "astro";
import { z } from "zod";
import { crearConsultaPro } from "../../lib/consultas-pro.js";

export const prerender = false;

const MAX_CONSULTAS_POR_VENTANA = 5;
const VENTANA_MS = 15 * 60 * 1000;
const enviosPorIp = new Map<string, number[]>();

export function resetRateLimitConsultasPro(): void {
  enviosPorIp.clear();
}

function ipDe(request: Request, clientAddress: string | undefined): string {
  const reenviada = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  if (reenviada) return reenviada;
  return clientAddress ?? "anon";
}

function excedeRateLimit(ip: string, ahoraMs: number): boolean {
  const recientes = (enviosPorIp.get(ip) ?? []).filter((t) => ahoraMs - t < VENTANA_MS);
  if (recientes.length >= MAX_CONSULTAS_POR_VENTANA) {
    enviosPorIp.set(ip, recientes);
    return true;
  }
  recientes.push(ahoraMs);
  enviosPorIp.set(ip, recientes);
  return false;
}

const consultaProSchema = z
  .object({
    nombre: z.string().trim().min(2, "Ingresá tu nombre.").max(120),
    comercio: z.string().trim().min(2, "Ingresá el nombre de tu comercio.").max(120),
    telefono: z.string().trim().max(60).optional().default(""),
    email: z.string().trim().max(320).optional().default(""),
    mensaje: z.string().trim().min(5, "Contanos brevemente qué necesitás.").max(2000),
  })
  .refine((d) => Boolean(d.telefono || d.email), {
    message: "Dejanos al menos un teléfono o un email para contactarte.",
    path: ["telefono"],
  });

export const POST: APIRoute = async ({ request, clientAddress }) => {
  const ip = ipDe(request, clientAddress);
  if (excedeRateLimit(ip, Date.now())) {
    return Response.json(
      { error: "Demasiadas consultas en poco tiempo. Esperá unos minutos o escribinos por WhatsApp." },
      { status: 429 },
    );
  }
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "El cuerpo no es JSON válido." }, { status: 422 });
  }
  const parsed = consultaProSchema.safeParse(body);
  if (!parsed.success) {
    return Response.json(
      { error: parsed.error.issues[0]?.message ?? "Revisá los datos ingresados." },
      { status: 422 },
    );
  }
  const creada = await crearConsultaPro({
    nombre: parsed.data.nombre,
    comercio: parsed.data.comercio,
    telefono: parsed.data.telefono || null,
    email: parsed.data.email || null,
    mensaje: parsed.data.mensaje,
  });
  return Response.json({ ok: true, id: creada.id }, { status: 201 });
};
