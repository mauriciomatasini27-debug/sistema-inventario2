import type { APIRoute } from "astro";
import { leerVarEntorno } from "../../../lib/env.js";
import {
  consumirCodigoVerificacionGmail,
  leerCodigoVerificacionGmailVigente,
  leerEstadoRutaInbound,
  rotarDireccionReenvio,
} from "../../../lib/repos/email-inbound.js";
import { BaseNoDisponible } from "../../../lib/server-db.js";
import { exigirDuenoDeRequest } from "../../../lib/tenant-context.js";

export const prerender = false;

export interface DepsForwardingPanel {
  readonly leerEstado: (tenantId: string) => Promise<{
    readonly activa: boolean;
    readonly alertaRateLimitAt: Date | null;
  }>;
  readonly leerCodigoVigente: (tenantId: string) => Promise<{
    readonly id: string;
    readonly codigo: string;
    readonly expiraAt: Date;
  } | null>;
  readonly rotarDireccion: (input: {
    readonly tenantId: string;
    readonly dominio: string;
  }) => Promise<{ readonly direccion: string; readonly routeId: string }>;
  readonly consumirCodigo?: (tenantId: string, id: string) => Promise<boolean>;
}

const depsReales: DepsForwardingPanel = {
  leerEstado: (tenantId) => leerEstadoRutaInbound(tenantId),
  leerCodigoVigente: (tenantId) => leerCodigoVerificacionGmailVigente(tenantId),
  rotarDireccion: (input) => rotarDireccionReenvio(input),
  consumirCodigo: (tenantId, id) => consumirCodigoVerificacionGmail(tenantId, id),
};

export function crearHandlerForwarding(deps: DepsForwardingPanel = depsReales): {
  readonly GET: APIRoute;
  readonly POST: APIRoute;
  readonly PATCH: APIRoute;
} {
  const GET: APIRoute = async ({ request }) => {
    const dueno = exigirDuenoDeRequest(request);
    if (!dueno.ok) return dueno.respuesta;
    try {
      const [estado, codigo] = await Promise.all([
        deps.leerEstado(dueno.tenantId),
        deps.leerCodigoVigente(dueno.tenantId),
      ]);
      return Response.json({
        activa: estado.activa,
        alerta_rate_limit_at: estado.alertaRateLimitAt ? estado.alertaRateLimitAt.toISOString() : null,
        codigo_verificacion: codigo
          ? { id: codigo.id, codigo: codigo.codigo, expira_at: codigo.expiraAt.toISOString() }
          : null,
      });
    } catch (e) {
      if (e instanceof BaseNoDisponible) return Response.json({ error: "base_no_disponible" }, { status: 503 });
      throw e;
    }
  };

  const POST: APIRoute = async ({ request }) => {
    const dueno = exigirDuenoDeRequest(request);
    if (!dueno.ok) return dueno.respuesta;

    const dominio = leerVarEntorno("INBOUND_EMAIL_DOMAIN");
    const pepper = leerVarEntorno("EMAIL_INBOUND_PEPPER");
    if (!dominio || !pepper) return Response.json({ error: "sin_configuracion" }, { status: 503 });

    try {
      const { direccion } = await deps.rotarDireccion({ tenantId: dueno.tenantId, dominio });
      return Response.json({ ok: true, activa: true, direccion }, { status: 201 });
    } catch (e) {
      if (e instanceof BaseNoDisponible) return Response.json({ error: "base_no_disponible" }, { status: 503 });
      throw e;
    }
  };

  const PATCH: APIRoute = async ({ request }) => {
    const dueno = exigirDuenoDeRequest(request);
    if (!dueno.ok) return dueno.respuesta;

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return Response.json({ error: "json_invalido" }, { status: 422 });
    }
    const id = typeof (body as { codigo_id?: unknown } | null)?.codigo_id === "string"
      ? (body as { codigo_id: string }).codigo_id.trim()
      : "";
    if (!id) return Response.json({ error: "codigo_id_requerido" }, { status: 422 });

    try {
      const ok = await (deps.consumirCodigo ?? consumirCodigoVerificacionGmail)(dueno.tenantId, id);
      return Response.json({ ok });
    } catch (e) {
      if (e instanceof BaseNoDisponible) return Response.json({ error: "base_no_disponible" }, { status: 503 });
      throw e;
    }
  };

  return { GET, POST, PATCH };
}

const handlers = crearHandlerForwarding();
export const GET = handlers.GET;
export const POST = handlers.POST;
export const PATCH = handlers.PATCH;
