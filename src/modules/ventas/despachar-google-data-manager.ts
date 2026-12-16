import { leerVarEntorno } from "../../lib/env.js";
import {
  despacharLoteOutboxHttp,
  type ResumenDespachoOutbox,
} from "./despachar-outbox-http.js";
import type { EventoOutboxConversion, TipoEventoConversion } from "./outbox-conversiones.js";

const ENDPOINT_GOOGLE_DATA_MANAGER = "https://datamanager.googleapis.com/v1/events:ingest";

export interface CredencialesGoogleDataManager {
  readonly accessToken: string;
  readonly customerId: string;
  readonly conversionActionStartTrial: string;
  readonly conversionActionPurchase: string;
}

const ACCION_POR_EVENTO: Record<
  TipoEventoConversion,
  (cred: CredencialesGoogleDataManager) => string
> = {
  StartTrial: (cred) => cred.conversionActionStartTrial,
  Subscribe_Purchase: (cred) => cred.conversionActionPurchase,
};

export function credencialesGoogleDataManagerDesdeEnv(
  env: NodeJS.ProcessEnv = process.env,
): CredencialesGoogleDataManager | null {
  const accessToken = leerVarEntorno("GOOGLE_DATA_MANAGER_ACCESS_TOKEN", env).trim();
  const customerId = leerVarEntorno("GOOGLE_ADS_CUSTOMER_ID", env).trim();
  const conversionActionStartTrial = leerVarEntorno("GOOGLE_ADS_CONVERSION_ACTION_START_TRIAL", env).trim();
  const conversionActionPurchase = leerVarEntorno("GOOGLE_ADS_CONVERSION_ACTION_PURCHASE", env).trim();
  if (!accessToken || !customerId || !conversionActionStartTrial || !conversionActionPurchase) {
    return null;
  }
  return {
    accessToken,
    customerId,
    conversionActionStartTrial,
    conversionActionPurchase,
  };
}

export function construirPayloadGoogleDataManager(
  evento: EventoOutboxConversion,
  cred: CredencialesGoogleDataManager,
): Record<string, unknown> {
  const { payload } = evento;
  const parsedTimeMs = Date.parse(payload.eventTimeIso);
  const eventTimestamp = Number.isFinite(parsedTimeMs)
    ? new Date(parsedTimeMs).toISOString()
    : new Date().toISOString();

  const userIdentifiers: Array<Record<string, string>> = [];
  if (payload.emailSha256) userIdentifiers.push({ emailAddress: payload.emailSha256 });
  if (payload.telefonoSha256) userIdentifiers.push({ phoneNumber: payload.telefonoSha256 });

  const eventEntry: Record<string, unknown> = {
    eventTimestamp,
    transactionId: payload.eventId,
  };

  if (payload.gclid) {
    eventEntry.adIdentifiers = { gclid: payload.gclid };
  }

  if (userIdentifiers.length > 0) {
    eventEntry.userData = { userIdentifiers };
  }

  if (payload.montoArs !== null && Number.isFinite(payload.montoArs)) {
    eventEntry.conversionValue = payload.montoArs;
    eventEntry.currency = payload.moneda;
  }

  return {
    destinations: [
      {
        operatingAccount: {
          accountType: "GOOGLE_ADS",
          accountId: cred.customerId,
        },
        productDestinationId: ACCION_POR_EVENTO[evento.tipoEvento](cred),
      },
    ],
    events: [eventEntry],
    consent: {
      adUserData: "CONSENT_GRANTED",
      adPersonalization: "CONSENT_GRANTED",
    },
    encoding: "HEX",
  };
}

export function construirSolicitudGoogleDataManager(
  evento: EventoOutboxConversion,
  cred: CredencialesGoogleDataManager,
): {
  readonly url: string;
  readonly headers: Record<string, string>;
  readonly body: Record<string, unknown>;
} {
  return {
    url: ENDPOINT_GOOGLE_DATA_MANAGER,
    headers: {
      Authorization: `Bearer ${cred.accessToken}`,
      "Content-Type": "application/json",
    },
    body: construirPayloadGoogleDataManager(evento, cred),
  };
}

export async function despacharConversionesGoogleDataManager(): Promise<ResumenDespachoOutbox> {
  const cred = credencialesGoogleDataManagerDesdeEnv();
  if (!cred) {
    return { ok: false, error: "sin_credenciales", procesados: 0, enviados: 0, reintentos: 0, errores: 0 };
  }

  return despacharLoteOutboxHttp({
    destino: "google_data_manager",
    etiquetaLog: "google-data-manager",
    secretos: [cred.accessToken],
    construirSolicitud: (evento) => construirSolicitudGoogleDataManager(evento, cred),
  });
}
