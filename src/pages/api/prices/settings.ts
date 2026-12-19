import type { APIRoute } from "astro";
import { z } from "zod";
import { exigirOnlineParaSensible } from "../../../lib/offline-gate.js";
import { guardarPriceSettings, leerPriceSettings } from "../../../lib/repos/precios.js";
import { BaseNoDisponible } from "../../../lib/server-db.js";
import { MARKUP_MAX_BP, MARKUP_MIN_BP, TASA_BP_MAX } from "../../../modules/pricing/precios.js";
import { exigirDueno } from "./_auth.js";

export const prerender = false;

const MENSAJE_SOLO_DUENO = "solo el dueño puede configurar precios";

const putSettingsSchema = z.object({
  markup_defecto_bp: z.number().int().min(MARKUP_MIN_BP).max(MARKUP_MAX_BP).optional(),
  paso_centavos: z.number().int().positive().optional(),
  direccion: z.literal("arriba").optional(),
  tope_suba_bp: z.number().int().min(1).max(30_000).optional(),
  tope_baja_bp: z.number().int().min(1).max(9_000).optional(),
  impuestos_bp: z.number().int().min(0).max(TASA_BP_MAX).optional(),
  comisiones_bp: z.number().int().min(0).max(TASA_BP_MAX).optional(),
  motivo: z.string().min(1).max(200).optional(),
});

export const GET: APIRoute = async ({ request }) => {
  const auth = exigirDueno(request, MENSAJE_SOLO_DUENO);
  if (!auth.ok) return auth.res;
  try {
    const r = await leerPriceSettings();
    return Response.json({
      markup_defecto_bp: r.settings.markupDefectoBp,
      paso_centavos: Number(r.settings.pasoCentavos),
      direccion: r.settings.direccion,
      tope_suba_bp: r.settings.topeSubaBp,
      tope_baja_bp: r.settings.topeBajaBp,
      impuestos_bp: r.settings.impuestosBp,
      comisiones_bp: r.settings.comisionesBp,
      existe_fila: r.existeFila,
      fuente: r.fuente,
    });
  } catch (e) {
    if (e instanceof BaseNoDisponible) return Response.json({ error: "base_no_disponible" }, { status: 503 });
    throw e;
  }
};

export const PUT: APIRoute = async ({ request }) => {
  const auth = exigirDueno(request, MENSAJE_SOLO_DUENO);
  if (!auth.ok) return auth.res;
  const online = exigirOnlineParaSensible(request, "topes") === null;
  if (!online) {
    return Response.json(
      { error: "Necesitás conexión para cambiar la configuración" },
      { status: 403 },
    );
  }
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "json invalido" }, { status: 422 });
  }
  const parsed = putSettingsSchema.safeParse(body);
  if (!parsed.success) return Response.json({ error: parsed.error.flatten() }, { status: 422 });
  const b = parsed.data;
  try {
    const r = await guardarPriceSettings({
      rol: "dueno",
      online,
      parche: {
        ...(b.markup_defecto_bp !== undefined ? { markupDefectoBp: b.markup_defecto_bp } : {}),
        ...(b.paso_centavos !== undefined ? { pasoCentavos: BigInt(b.paso_centavos) } : {}),
        ...(b.direccion !== undefined ? { direccion: b.direccion } : {}),
        ...(b.tope_suba_bp !== undefined ? { topeSubaBp: b.tope_suba_bp } : {}),
        ...(b.tope_baja_bp !== undefined ? { topeBajaBp: b.tope_baja_bp } : {}),
        ...(b.impuestos_bp !== undefined ? { impuestosBp: b.impuestos_bp } : {}),
        ...(b.comisiones_bp !== undefined ? { comisionesBp: b.comisiones_bp } : {}),
      },
      quien: auth.quien,
      ahoraIso: new Date().toISOString(),
      ...(b.motivo !== undefined ? { motivo: b.motivo } : {}),
    });
    if (!r.ok) return Response.json({ error: r.error }, { status: r.status });
    return Response.json({
      markup_defecto_bp: r.settings.markupDefectoBp,
      paso_centavos: Number(r.settings.pasoCentavos),
      direccion: r.settings.direccion,
      tope_suba_bp: r.settings.topeSubaBp,
      tope_baja_bp: r.settings.topeBajaBp,
      impuestos_bp: r.settings.impuestosBp,
      comisiones_bp: r.settings.comisionesBp,
      fuente: r.fuente,
    });
  } catch (e) {
    if (e instanceof BaseNoDisponible) return Response.json({ error: "base_no_disponible" }, { status: 503 });
    throw e;
  }
};
