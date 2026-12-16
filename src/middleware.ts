import { defineMiddleware } from "astro:middleware";
import { control } from "./lib/store.js";
import { membershipActiva, resolverSesion } from "./lib/control.js";
import { rehidratarMembresias } from "./lib/rehidratar-membresia.js";
import { rehidratarSesion } from "./lib/rehidratar-sesion.js";
import { rehidratarUsuario } from "./lib/rehidratar-usuario.js";
import {
  esRutaRegularizacion,
  esRutaWebOperativa,
  esSingle,
  gateJob,
  gateTenantDatos,
  respuestaPruebaVencida,
  respuestaPruebaVencidaWeb,
  tenantDeRequest,
} from "./lib/tenant-context.js";
import { conTenant } from "./lib/tenant-mode.js";
import { BaseNoDisponible } from "./lib/server-db.js";
import { leerSuscripcionActiva } from "./lib/repos/planes.js";
import { esPruebaVencida } from "./modules/planes/prueba.js";
import type { EstadoCobroSuscripcion, OrigenSuscripcion } from "./db/schema-planes.js";

async function correrConTenant(tenantId: string, fn: () => Promise<Response>): Promise<Response> {
  try {
    return await conTenant(tenantId, fn);
  } catch (e) {
    if (e instanceof BaseNoDisponible) {
      return Response.json({ error: "base_no_disponible" }, { status: 503 });
    }
    throw e;
  }
}

function conNoStore(resp: Response): Response {
  if ((resp.headers.get("cache-control") ?? "").toLowerCase().includes("no-store")) {
    return resp;
  }
  const headers = new Headers(resp.headers);
  headers.set("Cache-Control", "no-store");
  return new Response(resp.body, {
    status: resp.status,
    statusText: resp.statusText,
    headers,
  });
}

async function evaluarPruebaEnTenant(
  tenantId: string,
  construirRespuesta: (
    estadoCobro: EstadoCobroSuscripcion | null | undefined,
    origen: OrigenSuscripcion | null | undefined,
  ) => Response | null,
  next: () => Promise<Response>,
): Promise<Response> {
  const tenant = control.tenants.get(tenantId);
  if (!tenant || !esPruebaVencida({ esDemo: tenant.esDemo, trialHasta: tenant.trialHasta, estadoCobro: null })) {
    return next();
  }
  return correrConTenant(tenantId, async () => {
    // PRD-PLAN-01 [tenant]: en arranque en frío la suscripción viene de la base del tenant.
    const activa = await leerSuscripcionActiva(tenantId);
    const resp = construirRespuesta(activa?.estadoCobro ?? null, activa?.origen ?? null);
    return resp ?? next();
  });
}

// Valida sesión + membership activa por request contra control (AU7.3).
// Solo cubre rutas Auth/tenants/invitations: las de Slice-0 (sales, cash, sync)
// siguen sin auth para no cambiar su comportamiento. Sin caché de autorización.
export const onRequest = defineMiddleware(async ({ request, url }, next) => {
  const path = url.pathname;

  // Por qué los jobs van por header y no por sesión: actúan como "Sistema" con
  // permisos mínimos, sin heredar los de ningún usuario (AU4.8).
  // PERS2-S3: en multi el job corre dentro del tenant explícito.
  const trabajo = gateJob(request);
  if (trabajo) {
    if (!trabajo.ok) return trabajo.respuesta;
    // SEC4-S3: el fan-out envuelve por tenant en la ruta; acá se deja pasar.
    if ("tenantIds" in trabajo) return next();
    return correrConTenant(trabajo.tenantId, () => next());
  }

  // P1-23: primero la sesión desde la base (cookie → hash → fila), después
  // membresías. Sin esto un login en otra instancia de Vercel queda huérfano.
  await rehidratarSesion(request);
  // Sesión creada en este proceso con el comercio todavía vacío (el login
  // anterior no lo cargó). Hay que traerlo antes de que la ruta decida el 403.
  const sesion = resolverSesion(request);
  if (sesion) {
    if (
      !sesion.tenantId ||
      !control.tenants.has(sesion.tenantId) ||
      !membershipActiva(sesion.tenantId, sesion.googleSub)
    ) {
      await rehidratarMembresias(sesion.googleSub);
    }
    if (!control.users.has(sesion.googleSub)) {
      await rehidratarUsuario(sesion.googleSub);
    }
  }

  // Por qué el gate corre por request: fija el tenant una vez para todo el
  // plano de datos y corta 403 antes de tocar memoria o base (ADR-0051).
  const gate = gateTenantDatos(request, path, { diferirPruebaVencida: true });
  if (gate) {
    if (!gate.ok) return gate.respuesta;
    // PERS2-S2: en multi la base no disponible del tenant no cae a memoria;
    // el error central llega acá y la ruta responde 503 base_no_disponible.
    return correrConTenant(gate.tenantId, async () => {
      if (!esRutaRegularizacion(path)) {
        const tenant = control.tenants.get(gate.tenantId);
        if (tenant && esPruebaVencida({ esDemo: tenant.esDemo, trialHasta: tenant.trialHasta, estadoCobro: null })) {
          const activa = await leerSuscripcionActiva(gate.tenantId);
          const respPrueba = respuestaPruebaVencida(
            request,
            gate.tenantId,
            activa?.estadoCobro ?? null,
            activa?.origen ?? null,
          );
          if (respPrueba) return respPrueba;
        }
      }
      return next();
    });
  }

  const esWebProtegida = esRutaWebOperativa(path) || path === "/alta/estado";
  if (esWebProtegida) {
    if (!esSingle() && !sesion) {
      const destinoNext = path.startsWith("/alta") ? "/alta" : "/panel";
      return new Response(null, {
        status: 302,
        headers: {
          Location: `/api/auth/login?next=${encodeURIComponent(destinoNext)}`,
          "Cache-Control": "no-store",
        },
      });
    }
    if (esRutaWebOperativa(path)) {
      const tenantWeb = tenantDeRequest(request);
      if (tenantWeb.ok) {
        return conNoStore(
          await evaluarPruebaEnTenant(
            tenantWeb.tenantId,
            (estadoCobro, origen) =>
              respuestaPruebaVencidaWeb(request, url, tenantWeb.tenantId, estadoCobro, origen),
            next,
          ),
        );
      }
    }
    return conNoStore(await next());
  }

  const protegida =
    path.startsWith("/api/tenants") ||
    path.startsWith("/api/invitations") ||
    path.startsWith("/api/admin") ||
    path.startsWith("/api/devices") ||
    path.startsWith("/api/auth/sesiones");
  if (!protegida) return next();

  const ctx = resolverSesion(request);
  if (!ctx) {
    return Response.json({ error: "Iniciá sesión con Google para continuar." }, { status: 403 });
  }

  const m = url.pathname.match(/^\/api\/tenants\/([^/]+)(?:\/|$)/);
  if (m?.[1]) {
    const tenantId = decodeURIComponent(m[1]);
    const tenant = control.tenants.get(tenantId);
    // E5: no revelar si el tenant existe.
    if (!tenant || !membershipActiva(tenantId, ctx.googleSub)) {
      control.events.push({ tenantId, tipo: "acceso_denegado", actor: ctx.googleSub });
      return Response.json({ error: "No tenés permiso para ver este comercio." }, { status: 403 });
    }
    // Suspendido por mora: bloquea escritura salvo regularizar (AU4.7).
    if (
      tenant.estado === "suspendido" &&
      request.method !== "GET" &&
      !path.includes("regularizar")
    ) {
      return Response.json(
        { error: "El comercio está suspendido. Regularizá la suscripción para seguir operando." },
        { status: 403 },
      );
    }
    // P10-91: cuenta cerrada por el dueño o por mora: sin acceso.
    if (tenant.estado === "baja") {
      return Response.json({ error: "La cuenta de este comercio está cerrada." }, { status: 403 });
    }
    if (tenant.estado !== "activo" && tenant.estado !== "suspendido") {
      return Response.json(
        { error: "Estamos preparando tu comercio, te avisamos en cuanto esté listo." },
        { status: 403 },
      );
    }
  }

  return next();
});
