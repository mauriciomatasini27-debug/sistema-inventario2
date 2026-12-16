import { leerVarEntorno } from "../../lib/env.js";
import {
  actualizarEventoOutboxConversion,
  listarConversionesOutboxListas,
} from "../../lib/repos/conversiones-outbox.js";
import type { EventoOutboxConversion, TipoEventoConversion } from "./outbox-conversiones.js";

const API_VERSION_META_DEFECTO = "v21.0";
const TIMEOUT_META_CAPI_MS = 5000;
const LOTE_DEFECTO = 50;
export const MAX_INTENTOS_META_CAPI = 5;
export const BACKOFF_BASE_MS = 60_000;
const BACKOFF_TOPE_MS = 3_600_000;

const EVENT_NAME_META: Record<TipoEventoConversion, "StartTrial" | "Purchase"> = {
  StartTrial: "StartTrial",
  Subscribe_Purchase: "Purchase",
};

export interface CredencialesMetaCapi {
  readonly pixelId: string;
  readonly accessToken: string;
  readonly apiVersion: string;
}

export type FetchMetaCapi = (
  url: string,
  init: { method: string; headers: Record<string, string>; body: string; signal?: AbortSignal },
) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

export interface ResumenDespachoMetaCapi {
  readonly ok: boolean;
  readonly error?: "sin_credenciales";
  readonly procesados: number;
  readonly enviados: number;
  readonly reintentos: number;
  readonly errores: number;
}

export function credencialesMetaCapiDesdeEnv(
  env: NodeJS.ProcessEnv = process.env,
): CredencialesMetaCapi | null {
  const pixelId = leerVarEntorno("META_PIXEL_ID", env).trim();
  const accessToken = leerVarEntorno("META_CAPI_ACCESS_TOKEN", env).trim();
  if (!pixelId || !accessToken) return null;
  const apiVersion = leerVarEntorno("META_GRAPH_API_VERSION", env).trim() || API_VERSION_META_DEFECTO;
  return { pixelId, accessToken, apiVersion };
}

export function calcularBackoffMetaCapiMs(intentosFallidos: number): number {
  const exponente = Math.max(0, intentosFallidos - 1);
  return Math.min(BACKOFF_TOPE_MS, BACKOFF_BASE_MS * Math.pow(2, exponente));
}

export function redactarErrorMetaCapi(mensaje: string, secretos: readonly string[]): string {
  let limpio = mensaje
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, "Bearer [REDACTED]")
    .replace(/access_token=[^&\s]+/gi, "access_token=[REDACTED]");
  for (const secreto of secretos) {
    if (secreto && secreto.length >= 6) {
      limpio = limpio.split(secreto).join("[REDACTED]");
    }
  }
  return limpio.slice(0, 500);
}

export function construirPayloadMetaCapi(evento: EventoOutboxConversion): {
  readonly data: readonly [Record<string, unknown>];
} {
  const { payload } = evento;
  const parsedTimeMs = Date.parse(payload.eventTimeIso);
  const eventTime = Math.floor((Number.isFinite(parsedTimeMs) ? parsedTimeMs : Date.now()) / 1000);

  const userData: Record<string, unknown> = {};
  if (payload.emailSha256) userData.em = [payload.emailSha256];
  if (payload.telefonoSha256) userData.ph = [payload.telefonoSha256];
  if (payload.ctwaClid) userData.ctwa_clid = payload.ctwaClid;

  const entry: Record<string, unknown> = {
    event_name: EVENT_NAME_META[evento.tipoEvento],
    event_time: eventTime,
    event_id: payload.eventId,
    action_source: payload.ctwaClid ? "business_messaging" : "website",
    user_data: userData,
  };

  if (payload.ctwaClid) {
    entry.messaging_channel = "whatsapp";
  }

  if (payload.montoArs !== null && Number.isFinite(payload.montoArs)) {
    entry.custom_data = {
      currency: payload.moneda,
      value: payload.montoArs,
    };
  }

  return { data: [entry] };
}

async function enviarEventoMetaCapi(opts: {
  readonly cred: CredencialesMetaCapi;
  readonly evento: EventoOutboxConversion;
  readonly fetchFn: FetchMetaCapi;
  readonly timeoutMs: number;
}): Promise<{ readonly ok: true } | { readonly ok: false; readonly detalle: string }> {
  const url = `https://graph.facebook.com/${opts.cred.apiVersion}/${opts.cred.pixelId}/events`;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), opts.timeoutMs);
  try {
    const res = await opts.fetchFn(url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${opts.cred.accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(construirPayloadMetaCapi(opts.evento)),
      signal: ctrl.signal,
    });
    if (res.ok) return { ok: true };
    const cuerpo = await res.json().catch((err: unknown) => {
      console.warn("[meta-capi] respuesta error sin JSON", { status: res.status, err });
      return null;
    });
    const msg =
      cuerpo && typeof cuerpo === "object" && "error" in cuerpo
        ? JSON.stringify((cuerpo as { error: unknown }).error)
        : `HTTP ${res.status}`;
    return { ok: false, detalle: `HTTP ${res.status}: ${msg}` };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return { ok: false, detalle: `red: ${msg}` };
  } finally {
    clearTimeout(timer);
  }
}

export async function despacharConversionesMetaCapi(): Promise<ResumenDespachoMetaCapi> {
  const cred = credencialesMetaCapiDesdeEnv();
  if (!cred) {
    return { ok: false, error: "sin_credenciales", procesados: 0, enviados: 0, reintentos: 0, errores: 0 };
  }

  const ahoraMs = Date.now();
  const ahoraIso = new Date(ahoraMs).toISOString();
  const fetchFn = fetch as unknown as FetchMetaCapi;

  const pendientes = listarConversionesOutboxListas({
    destino: "meta_capi",
    ahoraMs,
    limite: LOTE_DEFECTO,
  });

  let enviados = 0;
  let reintentos = 0;
  let errores = 0;

  for (const evento of pendientes) {
    const resultado = await enviarEventoMetaCapi({ cred, evento, fetchFn, timeoutMs: TIMEOUT_META_CAPI_MS });
    const nuevosIntentos = evento.intentos + 1;
    let estado: "enviado" | "pendiente" | "error";
    let proximoReintentoEn: string | null = null;
    let ultimoError: string | null = null;

    if (resultado.ok) {
      estado = "enviado";
      enviados++;
    } else {
      ultimoError = redactarErrorMetaCapi(resultado.detalle, [cred.accessToken]);
      if (nuevosIntentos >= MAX_INTENTOS_META_CAPI) {
        estado = "error";
        errores++;
      } else {
        estado = "pendiente";
        proximoReintentoEn = new Date(ahoraMs + calcularBackoffMetaCapiMs(nuevosIntentos)).toISOString();
        reintentos++;
      }
    }

    actualizarEventoOutboxConversion({
      claveIdempotencia: evento.claveIdempotencia,
      estado,
      intentos: nuevosIntentos,
      proximoReintentoEn,
      ultimoError,
      actualizadoEn: ahoraIso,
    });
  }

  return {
    ok: true,
    procesados: pendientes.length,
    enviados,
    reintentos,
    errores,
  };
}
