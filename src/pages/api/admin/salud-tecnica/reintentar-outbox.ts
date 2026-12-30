import type { APIRoute } from "astro";
import { z } from "zod";
import { leerEventoOutboxConversionAdmin } from "../../../../lib/admin-db.js";
import { BaseNoDisponible } from "../../../../lib/server-db.js";
import {
  construirSolicitudGoogleDataManager,
  credencialesGoogleDataManagerDesdeEnv,
} from "../../../../modules/ventas/despachar-google-data-manager.js";
import {
  construirSolicitudMetaCapi,
  credencialesMetaCapiDesdeEnv,
} from "../../../../modules/ventas/despachar-meta-capi.js";
import {
  despacharEventoOutboxHttp,
  type FetchOutboxHttp,
} from "../../../../modules/ventas/despachar-outbox-http.js";
import type { DestinoConversion, EventoOutboxConversion } from "../../../../modules/ventas/outbox-conversiones.js";
import { auditar, exigirAdminMutante, leerJson } from "../_guard.js";

export const prerender = false;

export interface DepsReintentarOutbox {
  readonly fetchFn?: FetchOutboxHttp;
}

type PreparadorSolicitud = (evento: EventoOutboxConversion) => {
  readonly etiquetaLog: string;
  readonly secretos: readonly string[];
  readonly solicitud: {
    readonly url: string;
    readonly headers: Record<string, string>;
    readonly body: Record<string, unknown>;
  };
} | null;

const PREPARADORES_POR_DESTINO: Record<DestinoConversion, PreparadorSolicitud> = {
  meta_capi: (evento) => {
    const cred = credencialesMetaCapiDesdeEnv();
    if (!cred) return null;
    return {
      etiquetaLog: "meta-capi",
      secretos: [cred.accessToken],
      solicitud: construirSolicitudMetaCapi(evento, cred),
    };
  },
  google_data_manager: (evento) => {
    const cred = credencialesGoogleDataManagerDesdeEnv();
    if (!cred) return null;
    return {
      etiquetaLog: "google-data-manager",
      secretos: [cred.accessToken],
      solicitud: construirSolicitudGoogleDataManager(evento, cred),
    };
  },
};

export function crearPostReintentarOutbox(deps?: DepsReintentarOutbox): APIRoute {
  return async ({ request }) => {
    const admin = await exigirAdminMutante(request);
    if (admin instanceof Response) return admin;

    const body = await leerJson(request);
    if (body instanceof Response) return body;

    const parsed = z.object({ evento_id: z.string().trim().min(1) }).safeParse(body);
    if (!parsed.success) {
      return Response.json({ error: "Datos inválidos." }, { status: 422 });
    }

    let evento: EventoOutboxConversion | null;
    try {
      evento = await leerEventoOutboxConversionAdmin(parsed.data.evento_id);
    } catch (e) {
      if (e instanceof BaseNoDisponible) {
        return Response.json({ error: "Base no disponible." }, { status: 503 });
      }
      throw e;
    }
    if (!evento) {
      return Response.json({ error: "Evento de outbox no encontrado." }, { status: 404 });
    }
    if (evento.estado === "enviado") {
      return Response.json({ error: "El evento ya fue enviado." }, { status: 409 });
    }

    const preparado = PREPARADORES_POR_DESTINO[evento.destino](evento);
    if (!preparado) {
      auditar(
        {
          kind: "outbox_reintentado",
          eventoId: evento.id,
          destino: evento.destino,
          resultado: "sin_credenciales",
          tenantId: evento.payload.tenantId,
        },
        admin.googleSub,
        "panel",
      );
      return Response.json(
        { error: "Faltan credenciales para despachar el evento.", motivo: "sin_credenciales" },
        { status: 503 },
      );
    }

    let resultado: Awaited<ReturnType<typeof despacharEventoOutboxHttp>>;
    try {
      resultado = await despacharEventoOutboxHttp({
        evento,
        etiquetaLog: preparado.etiquetaLog,
        secretos: preparado.secretos,
        solicitud: preparado.solicitud,
        ...(deps?.fetchFn ? { fetchFn: deps.fetchFn } : {}),
      });
    } catch (e) {
      if (e instanceof BaseNoDisponible) {
        return Response.json({ error: "Base no disponible." }, { status: 503 });
      }
      throw e;
    }

    auditar(
      {
        kind: "outbox_reintentado",
        eventoId: evento.id,
        destino: evento.destino,
        resultado: resultado.estado,
        tenantId: evento.payload.tenantId,
      },
      admin.googleSub,
      "panel",
    );

    if (resultado.estado !== "enviado") {
      return Response.json(
        {
          ok: false,
          evento_id: evento.id,
          estado: resultado.estado,
          intentos: resultado.intentos,
          error: resultado.ultimoError ?? "Falló el reintento del evento.",
        },
        { status: 502 },
      );
    }

    return Response.json({
      ok: true,
      evento_id: evento.id,
      destino: evento.destino,
      estado: resultado.estado,
      intentos: resultado.intentos,
    });
  };
}

export const POST: APIRoute = crearPostReintentarOutbox();
