import type { APIRoute } from "astro";
import { syncHeartbeatSchema } from "../../../lib/validation.js";
import { control } from "../../../lib/store.js";
import { BaseNoDisponible } from "../../../lib/server-db.js";
import { leerBloqueoDispositivo, persistirDeviceSync } from "../../../lib/control-db.js";
import { deviceTieneGrantRevocado, guardarLatido, leerLatidoPrevioDuro } from "../../../lib/repos/sync.js";
import { tenantActual } from "../../../lib/tenant.js";
import { enCuarentena, horasSinSync, nivelAviso } from "../../../offline/avisos.js";

export const prerender = false;

// estado del indicador + aviso por antigüedad (24h/60h/72h cuarentena).
// sin base propaga BaseNoDisponible y responde 503.
export const POST: APIRoute = async ({ request }) => {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "json invalido" }, { status: 422 });
  }
  const parsed = syncHeartbeatSchema.safeParse(body);
  if (!parsed.success) return Response.json({ error: parsed.error.flatten() }, { status: 422 });

  const ahora = new Date().toISOString();
  const previo = await leerLatidoPrevioDuro(parsed.data.device_code);
  const horasPrevio = previo ? horasSinSync(previo.ultimaVistaEn, new Date(ahora)) : 0;
  const nivelPrevio = nivelAviso(horasPrevio);
  try {
    await guardarLatido({
      deviceCode: parsed.data.device_code,
      ultimaVistaEn: ahora,
      pendientes: parsed.data.pendientes,
      ultimaOpHlc: parsed.data.ultima_op_hlc ?? null,
    });
  } catch (e) {
    if (e instanceof BaseNoDisponible) return Response.json({ error: "base_no_disponible" }, { status: 503 });
    throw e;
  }
  void persistirDeviceSync({
    deviceCode: parsed.data.device_code,
    ultimaVistaEn: ahora,
    pendientes: parsed.data.pendientes,
    ultimaOpHlc: parsed.data.ultima_op_hlc ?? null,
  });

  const pendientes = parsed.data.pendientes;
  const cuarentena = enCuarentena(horasPrevio);
  const estado = cuarentena ? "rojo" : pendientes === 0 ? "verde" : "ambar";
  const aviso =
    nivelPrevio === null
      ? null
      : { nivel: nivelPrevio, horas: Math.round(horasPrevio * 10) / 10, cuarentena };
  // PWA-S5 wipe: device bloqueado o con grant revocado => el cliente debe borrar local.
  const tid = tenantActual();
  let wipe = false;
  try {
    wipe = await deviceTieneGrantRevocado(parsed.data.device_code, tid);
  } catch (e) {
    if (e instanceof BaseNoDisponible) return Response.json({ error: "base_no_disponible" }, { status: 503 });
    throw e;
  }
  const revocado =
    (control.deviceLocks.get(parsed.data.device_code)?.bloqueado ?? false) ||
    (await leerBloqueoDispositivo(parsed.data.device_code, tid));
  return Response.json(
    {
      device_code: parsed.data.device_code,
      ultima_vista_en: ahora,
      pendientes,
      estado,
      aviso,
      wipe: wipe || revocado,
    },
    { status: 200 },
  );
};
