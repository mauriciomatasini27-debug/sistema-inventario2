import {
  actualizarEventoOutboxConversion,
  listarConversionesOutboxListas,
} from "../../lib/repos/conversiones-outbox.js";
import type { DestinoConversion, EventoOutboxConversion } from "./outbox-conversiones.js";

const TIMEOUT_OUTBOX_MS = 5000;
const LOTE_DEFECTO = 50;
export const MAX_INTENTOS_OUTBOX = 5;
export const BACKOFF_BASE_OUTBOX_MS = 60_000;
const BACKOFF_TOPE_OUTBOX_MS = 3_600_000;

export type FetchOutboxHttp = (
  url: string,
  init: { method: string; headers: Record<string, string>; body: string; signal?: AbortSignal },
) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

export interface ResumenDespachoOutbox {
  readonly ok: boolean;
  readonly error?: "sin_credenciales";
  readonly procesados: number;
  readonly enviados: number;
  readonly reintentos: number;
  readonly errores: number;
}

export function calcularBackoffOutboxMs(intentosFallidos: number): number {
  const exponente = Math.max(0, intentosFallidos - 1);
  return Math.min(BACKOFF_TOPE_OUTBOX_MS, BACKOFF_BASE_OUTBOX_MS * Math.pow(2, exponente));
}

export function redactarErrorOutbox(mensaje: string, secretos: readonly string[]): string {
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

async function enviarEventoHttp(opts: {
  readonly etiquetaLog: string;
  readonly url: string;
  readonly headers: Record<string, string>;
  readonly body: Record<string, unknown>;
  readonly fetchFn: FetchOutboxHttp;
  readonly timeoutMs: number;
}): Promise<{ readonly ok: true } | { readonly ok: false; readonly detalle: string }> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), opts.timeoutMs);
  try {
    const res = await opts.fetchFn(opts.url, {
      method: "POST",
      headers: opts.headers,
      body: JSON.stringify(opts.body),
      signal: ctrl.signal,
    });
    if (res.ok) return { ok: true };
    const cuerpo = await res.json().catch((err: unknown) => {
      console.warn(`[${opts.etiquetaLog}] respuesta error sin JSON`, { status: res.status, err });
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

export async function despacharEventoOutboxHttp(opts: {
  readonly evento: EventoOutboxConversion;
  readonly etiquetaLog: string;
  readonly secretos: readonly string[];
  readonly solicitud: {
    readonly url: string;
    readonly headers: Record<string, string>;
    readonly body: Record<string, unknown>;
  };
  readonly fetchFn?: FetchOutboxHttp;
  readonly ahoraMs?: number;
}): Promise<{
  readonly estado: "enviado" | "pendiente" | "error";
  readonly intentos: number;
  readonly ultimoError: string | null;
}> {
  const ahoraMs = opts.ahoraMs ?? Date.now();
  const ahoraIso = new Date(ahoraMs).toISOString();
  const fetchFn = opts.fetchFn ?? (fetch as unknown as FetchOutboxHttp);

  const resultado = await enviarEventoHttp({
    etiquetaLog: opts.etiquetaLog,
    ...opts.solicitud,
    fetchFn,
    timeoutMs: TIMEOUT_OUTBOX_MS,
  });
  const nuevosIntentos = opts.evento.intentos + 1;
  let estado: "enviado" | "pendiente" | "error";
  let proximoReintentoEn: string | null = null;
  let ultimoError: string | null = null;

  if (resultado.ok) {
    estado = "enviado";
  } else {
    ultimoError = redactarErrorOutbox(resultado.detalle, opts.secretos);
    if (nuevosIntentos >= MAX_INTENTOS_OUTBOX) {
      estado = "error";
    } else {
      estado = "pendiente";
      proximoReintentoEn = new Date(ahoraMs + calcularBackoffOutboxMs(nuevosIntentos)).toISOString();
    }
  }

  await actualizarEventoOutboxConversion({
    claveIdempotencia: opts.evento.claveIdempotencia,
    estado,
    intentos: nuevosIntentos,
    proximoReintentoEn,
    ultimoError,
    actualizadoEn: ahoraIso,
  });

  return { estado, intentos: nuevosIntentos, ultimoError };
}

export async function despacharLoteOutboxHttp(opts: {
  readonly destino: DestinoConversion;
  readonly etiquetaLog: string;
  readonly secretos: readonly string[];
  readonly construirSolicitud: (evento: EventoOutboxConversion) => {
    readonly url: string;
    readonly headers: Record<string, string>;
    readonly body: Record<string, unknown>;
  };
}): Promise<ResumenDespachoOutbox> {
  const ahoraMs = Date.now();
  const fetchFn = fetch as unknown as FetchOutboxHttp;

  const pendientes = await listarConversionesOutboxListas({
    destino: opts.destino,
    ahoraMs,
    limite: LOTE_DEFECTO,
  });

  let enviados = 0;
  let reintentos = 0;
  let errores = 0;

  for (const evento of pendientes) {
    const res = await despacharEventoOutboxHttp({
      evento,
      etiquetaLog: opts.etiquetaLog,
      secretos: opts.secretos,
      solicitud: opts.construirSolicitud(evento),
      fetchFn,
      ahoraMs,
    });
    if (res.estado === "enviado") enviados++;
    else if (res.estado === "error") errores++;
    else reintentos++;
  }

  return {
    ok: true,
    procesados: pendientes.length,
    enviados,
    reintentos,
    errores,
  };
}
