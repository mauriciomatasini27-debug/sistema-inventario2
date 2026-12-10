import type { APIRoute } from "astro";
import { z } from "zod";
import { ESTADOS_CONSULTA_PRO } from "../../../db/schema-planes.js";
import { actualizarConsultaPro, listarConsultasPro } from "../../../lib/consultas-pro.js";
import { exigirAdminListo, exigirAdminMutante, leerJson } from "./_guard.js";

export const prerender = false;

export const GET: APIRoute = async ({ request }) => {
  const admin = await exigirAdminListo(request);
  if (admin instanceof Response) return admin;
  const consultas = await listarConsultasPro();
  return Response.json({ consultas });
};

const patchSchema = z.object({
  id: z.string().min(1),
  estado: z.enum(ESTADOS_CONSULTA_PRO).optional(),
  notas_admin: z.string().max(1000).nullable().optional(),
});

export const PATCH: APIRoute = async ({ request }) => {
  const admin = await exigirAdminMutante(request);
  if (admin instanceof Response) return admin;
  const body = await leerJson(request);
  if (body instanceof Response) return body;
  const parsed = patchSchema.safeParse(body);
  if (!parsed.success) return Response.json({ error: "Datos inválidos." }, { status: 422 });
  const actualizada = await actualizarConsultaPro(parsed.data.id, {
    ...(parsed.data.estado ? { estado: parsed.data.estado } : {}),
    ...(parsed.data.notas_admin !== undefined ? { notasAdmin: parsed.data.notas_admin } : {}),
  });
  if (!actualizada) return Response.json({ error: "Consulta no encontrada." }, { status: 404 });
  return Response.json({ consulta: actualizada });
};
