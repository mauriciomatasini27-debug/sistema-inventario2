import { leerVarEntorno } from "../../lib/env.js";
import {
  despacharLoteOutboxHttp,
  type ResumenDespachoOutbox,
} from "./despachar-outbox-http.js";
import type { EventoOutboxConversion, TipoEventoConversion } from "./outbox-conversiones.js";

const API_VERSION_META_DEFECTO = "v21.0";

const EVENT_NAME_META: Record<TipoEventoConversion, "StartTrial" | "Purchase"> = {
  StartTrial: "StartTrial",
  Subscribe_Purchase: "Purchase",
};

export interface CredencialesMetaCapi {
  readonly pixelId: string;
  readonly accessToken: string;
  readonly apiVersion: string;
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

export function construirSolicitudMetaCapi(
  evento: EventoOutboxConversion,
  cred: CredencialesMetaCapi,
): {
  readonly url: string;
  readonly headers: Record<string, string>;
  readonly body: Record<string, unknown>;
} {
  return {
    url: `https://graph.facebook.com/${cred.apiVersion}/${cred.pixelId}/events`,
    headers: {
      Authorization: `Bearer ${cred.accessToken}`,
      "Content-Type": "application/json",
    },
    body: construirPayloadMetaCapi(evento),
  };
}

export async function despacharConversionesMetaCapi(): Promise<ResumenDespachoOutbox> {
  const cred = credencialesMetaCapiDesdeEnv();
  if (!cred) {
    return { ok: false, error: "sin_credenciales", procesados: 0, enviados: 0, reintentos: 0, errores: 0 };
  }

  return despacharLoteOutboxHttp({
    destino: "meta_capi",
    etiquetaLog: "meta-capi",
    secretos: [cred.accessToken],
    construirSolicitud: (evento) => construirSolicitudMetaCapi(evento, cred),
  });
}
