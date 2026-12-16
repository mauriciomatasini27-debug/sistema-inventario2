import { control } from "./store.js";
import { leerVarEntorno } from "./env.js";
import { esDueno, jsonError, membershipActiva, resolverSesion, type ContextoAuth } from "./control.js";
import { esModoAisladoPorTenant, esModoMulti, esModoShared, tenantPorDefecto } from "./tenant.js";
import { crearAlmacenSuscripciones } from "./repos/_almacen.js";
import { esPruebaVencida } from "../modules/planes/prueba.js";
import {
  normalizarOrigen,
  type EstadoCobroSuscripcion,
  type OrigenSuscripcion,
} from "../db/schema-planes.js";

export { esModoAisladoPorTenant, esModoMulti, esModoShared, tenantPorDefecto };

export type TenantResuelto = { ok: true; tenantId: string } | { ok: false; respuesta: Response };

export type JobResuelto =
  | { ok: true; tenantId: string }
  | { ok: true; tenantIds: string[] }
  | { ok: false; respuesta: Response };

export type DuenoResuelto =
  | { ok: true; ctx: ContextoAuth; tenantId: string }
  | { ok: false; respuesta: Response };

// Rutas "solo Dueño": sesión válida + tenant del servidor + membership dueño activa.
export function exigirDuenoDeRequest(request: Request): DuenoResuelto {
  const ctx = resolverSesion(request);
  if (!ctx) return { ok: false, respuesta: jsonError("Iniciá sesión con Google para continuar.", 403) };
  const t = tenantDeRequest(request);
  if (!t.ok) return { ok: false, respuesta: t.respuesta };
  if (!esDueno(t.tenantId, ctx.googleSub)) {
    return { ok: false, respuesta: jsonError("Solo el dueño del comercio puede hacer esto.", 403) };
  }
  return { ok: true, ctx, tenantId: t.tenantId };
}

// Por qué registro central: el middleware corta 403 antes de tocar memoria o
// base; toda ruta con acceso a base debe caer bajo un prefijo (PRD-ISO-02).
export const PREFIJOS_DATOS = [
  "/api/sales",
  "/api/cash",
  "/api/credit",
  "/api/purchase-orders",
  "/api/supplier-invoices",
  "/api/suppliers",
  "/api/prices",
  "/api/sync",
  "/api/tickets",
  "/api/products",
  "/api/lots",
  "/api/locations",
  "/api/returns",
  "/api/fiscal",
  "/api/whatsapp/consult",
  "/api/email/close-summary",
  "/api/email/forwarding",
  "/api/payment-orders",
  "/api/payees",
  "/api/counts",
  "/api/stock",
  "/api/service-accounts",
  "/api/utility-bills",
  "/api/email-drafts",
  "/api/ocr",
  // para que los repos de planes usen la base del comercio (ADR-0051).
  "/api/plan",
  // DASH-S12: el índice de /panel lee las features del plan del tenant.
  "/api/panel",
  // IA-S4: lee plan y escribe ai_usage en la base del tenant.
  "/api/asistente",
  // P10-19: snapshots y promos escriben en la base del tenant.
  "/api/analytics",
  // ADR-0102: las rutas de integraciones escriben en la base del comercio.
  "/api/integrations",
  // Disparo manual del watch de Gmail: solo Dueño, tenant de la sesión.
  "/api/gmail/watch",
  // DASH-S6: historial de alertas lee notification_events del comercio.
  "/api/alertas",
  // DASH-S2: historial del bot lee bot_turnos del comercio de la sesión.
  "/api/whatsapp/historial",
  // ADR-0104 [tenant]: Originales en R2 y registro por comercio.
  "/api/media",
];

export function esRutaDatos(path: string): boolean {
  return PREFIJOS_DATOS.some((p) => path === p || path.startsWith(`${p}/`));
}

// NAV-S2 [tenant]: las server islands no pasan por el middleware de páginas;
// validan sesión + membership antes de devolver datos del comercio.
export function puedeVerTenantDeRequest(request: Request, tenantId: string): boolean {
  if (esSingle()) return true;
  const ctx = resolverSesion(request);
  return Boolean(ctx && membershipActiva(tenantId, ctx.googleSub));
}

const METODOS_ESCRITURA: ReadonlySet<string> = new Set(["POST", "PUT", "PATCH", "DELETE"]);

// SUSP-GATE-1 (blocker 5 de la auditoría de venta): la suspensión por mora
// solo se miraba en /api/tenants/:id, así que un comercio suspendido seguía
// vendiendo, moviendo stock o caja por el plano de datos. Acá se corta la
// escritura; GET/HEAD siguen para que el dueño vea sus datos. Pago y
// suscripción quedan exentos: el webhook de MP y el regularizar del admin no
// pasan por este gate (no son prefijos de datos) y /api/plan sí, pero el
// suspendido lo necesita para pagar.
const PREFIJOS_REGULARIZACION = ["/api/billing", "/api/plan"];

export function esRutaRegularizacion(path: string): boolean {
  return PREFIJOS_REGULARIZACION.some((p) => path === p || path.startsWith(`${p}/`));
}

export interface OpcionesGateTenantDatos {
  readonly diferirPruebaVencida?: boolean;
}

function esEmpleadoEnTenant(request: Request, tenantId: string): boolean {
  const ctx = resolverSesion(request);
  return Boolean(ctx && membershipActiva(tenantId, ctx.googleSub)?.rol === "empleado");
}

function suscripcionActivaEnMemoria(tenantId: string): {
  readonly estadoCobro: EstadoCobroSuscripcion | null;
  readonly origen: OrigenSuscripcion | null;
} {
  for (const s of crearAlmacenSuscripciones().comoMapaSoloLectura().values()) {
    if (s.tenantId === tenantId && s.estado === "activa") {
      return {
        estadoCobro: s.estadoCobro ?? "activa",
        origen: s.proveedor ? normalizarOrigen(s.proveedor) : null,
      };
    }
  }
  return { estadoCobro: null, origen: null };
}

export const RUTA_PUERTA_PAGO = "/panel/ajustes?seccion=plan";

export function esRutaWebOperativa(path: string): boolean {
  return path === "/panel" || path.startsWith("/panel/") || path === "/venta" || path.startsWith("/venta/");
}

export function esPuertaPagoWeb(url: URL): boolean {
  return url.pathname === "/panel/ajustes" && url.searchParams.get("seccion") === "plan";
}

function estaEnPruebaVencida(
  tenantId: string,
  estadoCobro: EstadoCobroSuscripcion | null | undefined,
  origen?: OrigenSuscripcion | null | undefined,
): boolean {
  const tenant = control.tenants.get(tenantId);
  if (!tenant) return false;
  return esPruebaVencida({
    esDemo: tenant.esDemo,
    trialHasta: tenant.trialHasta,
    estadoCobro,
    origen,
  });
}

// PRD-PLAN-01 [tenant]: en Prueba vencida se bloquean lecturas, escrituras y sync antes de tocar la base.
export function respuestaPruebaVencida(
  request: Request,
  tenantId: string,
  estadoCobro: EstadoCobroSuscripcion | null | undefined,
  origen?: OrigenSuscripcion | null | undefined,
): Response | null {
  if (!estaEnPruebaVencida(tenantId, estadoCobro, origen)) return null;
  // PRD-PLAN-01 [rol]: al Empleado se le devuelve un mensaje neutro sin mención a cobros.
  const mensaje = esEmpleadoEnTenant(request, tenantId)
    ? MENSAJE_PRUEBA_VENCIDA_EMPLEADO
    : MENSAJE_PRUEBA_VENCIDA_DUENO;
  return jsonError(mensaje, 403);
}

function htmlPruebaVencidaEmpleado(): string {
  return `<!doctype html>
<html lang="es">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
    <meta name="robots" content="noindex, nofollow" />
    <title>Acceso pausado</title>
    <style>
      :root { color-scheme: light dark; }
      body {
        margin: 0;
        min-height: 100dvh;
        display: grid;
        place-items: center;
        padding: 20px;
        font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
        background: Canvas;
        color: CanvasText;
        box-sizing: border-box;
      }
      .pausa-card {
        width: 100%;
        max-width: 440px;
        padding: 24px;
        border: 1px solid color-mix(in srgb, CanvasText 16%, transparent);
        border-radius: 16px;
        display: grid;
        gap: 12px;
      }
      .pausa-card h1 { margin: 0; font-size: 22px; font-weight: 600; }
      .pausa-card p { margin: 0; font-size: 15px; line-height: 1.5; opacity: 0.85; }
      .pausa-acciones { display: flex; flex-wrap: wrap; gap: 10px; margin-top: 8px; }
      .pausa-btn {
        min-height: 44px;
        padding: 10px 18px;
        border-radius: 999px;
        border: 1px solid color-mix(in srgb, CanvasText 24%, transparent);
        background: transparent;
        color: inherit;
        font: inherit;
        font-size: 14px;
        font-weight: 600;
        text-decoration: none;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        cursor: pointer;
      }
    </style>
  </head>
  <body>
    <main class="pausa-card" role="status">
      <h1>Acceso pausado</h1>
      <p>${MENSAJE_PRUEBA_VENCIDA_EMPLEADO}</p>
      <div class="pausa-acciones">
        <a class="pausa-btn" href="/panel">Volver a intentar</a>
        <button type="button" class="pausa-btn" id="pausa-cerrar-sesion">Cerrar sesión</button>
      </div>
    </main>
    <script>
      document.getElementById("pausa-cerrar-sesion")?.addEventListener("click", async () => {
        try {
          await fetch("/api/auth/logout", { method: "POST", credentials: "same-origin" });
        } finally {
          window.location.href = "/";
        }
      });
    </script>
  </body>
</html>`;
}

// PRD-PLAN-01 [rol]: en Prueba vencida el Dueño va a la puerta de pago y evita bucles en ?seccion=plan.
export function respuestaPruebaVencidaWeb(
  request: Request,
  url: URL,
  tenantId: string,
  estadoCobro: EstadoCobroSuscripcion | null | undefined,
  origen?: OrigenSuscripcion | null | undefined,
): Response | null {
  if (!estaEnPruebaVencida(tenantId, estadoCobro, origen)) return null;
  // PRD-PLAN-01 [rol]: el Empleado recibe vista neutra sin acceso a /panel/ajustes ni mención a cobros.
  if (esEmpleadoEnTenant(request, tenantId)) {
    return new Response(htmlPruebaVencidaEmpleado(), {
      status: 403,
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
      },
    });
  }
  if (esPuertaPagoWeb(url)) return null;
  return new Response(null, {
    status: 302,
    headers: { Location: RUTA_PUERTA_PAGO, "Cache-Control": "no-store" },
  });
}

// Por qué null fuera de datos: el middleware conserva su comportamiento para
// el resto de rutas; en single resuelve como hoy (tenant por defecto).
// CP-S7: suspendido queda en solo lectura. Lee igual (conserva datos), pero
// cualquier escritura del plano de datos corta 403 antes de tocar la base.
export function gateTenantDatos(
  request: Request,
  path: string,
  opciones?: OpcionesGateTenantDatos,
): TenantResuelto | null {
  if (!esRutaDatos(path)) return null;
  const t = tenantDeRequest(request);
  if (!t.ok) return t;
  if (esRutaRegularizacion(path)) return t;
  if (!opciones?.diferirPruebaVencida) {
    const subMem = suscripcionActivaEnMemoria(t.tenantId);
    const respPrueba = respuestaPruebaVencida(request, t.tenantId, subMem.estadoCobro, subMem.origen);
    if (respPrueba) return { ok: false, respuesta: respPrueba };
  }
  if (!METODOS_ESCRITURA.has(request.method)) return t;
  const tenant = control.tenants.get(t.tenantId);
  if (tenant?.estado === "suspendido") {
    const esEmpleadoActual = esEmpleadoEnTenant(request, t.tenantId);
    // P10-109 [rol]: el Empleado nunca ve avisos de falta de pago ni cobro.
    const mensaje =
      tenant.suspensionTipo === "mora" && !esEmpleadoActual ? MENSAJE_SUSPENDIDO : MENSAJE_SUSPENDIDO_NEUTRO;
    return { ok: false, respuesta: jsonError(mensaje, 403) };
  }
  return t;
}

export const MENSAJE_PRUEBA_VENCIDA_DUENO =
  "Tu prueba gratis de 14 días venció. Suscribite para seguir usando el comercio.";

export const MENSAJE_PRUEBA_VENCIDA_EMPLEADO =
  "El acceso a este comercio está pausado. Consultá con el Dueño.";

// Abuso o tipo desconocido (proceso reiniciado): texto neutro, sin "falta de pago".
export const MENSAJE_SUSPENDIDO_NEUTRO =
  "Tu cuenta está suspendida. Podés ver tus datos, pero no cargar ni modificar nada. Escribinos para más información.";

export const MENSAJE_SUSPENDIDO =
  "Tu cuenta está suspendida por falta de pago. Podés ver tus datos, pero no cargar ni modificar nada hasta regularizar.";

// Por qué el job no usa sesión: actúa como Sistema con secreto compartido;
// en multi con comercio explícito corre solo ese si está activo o suspendido
// (PERS2-S3); sin comercio y bajo /api/jobs/* devuelve todos los elegibles
// para el fan-out (SEC4-S1, enmienda PERS2-S3).
// Single-tenant: un solo comercio, sin sesión ni fan-out. También decide si
// un job puede correr sin X-Job-Secret (CAJA-S3 review M1).
export function esSingle(): boolean {
  // ADR-0116: shared no es single. Si no, tenantDeRequest fija slice0.
  return !esModoAisladoPorTenant();
}

// WA-AVISOS-1: incluirCerrados: los jobs de avisos de cuenta también corren para comercios
// en "baja" (cierre y aviso previo al borrado, P10-90/P10-91).
export function gateJob(request: Request, incluirCerrados = false): JobResuelto | null {
  const habilitado = (estado: string) => estado === "activo" || estado === "suspendido" || (incluirCerrados && estado === "baja");
  const secreto = leerVarEntorno("JOBS_SECRET");
  if (!secreto || request.headers.get("X-Job-Secret") !== secreto) return null;
  if (esSingle()) return { ok: true, tenantId: tenantPorDefecto() };
  const pedido = request.headers.get("X-Tenant-Id");
  if (!pedido) {
    if (!new URL(request.url).pathname.startsWith("/api/jobs/")) {
      return { ok: false, respuesta: jsonError("No tenés permiso para ver este comercio.", 403) };
    }
    const ids = [...control.tenants.values()]
      .filter((t) => habilitado(t.estado))
      .map((t) => t.id)
      .sort();
    return { ok: true, tenantIds: ids };
  }
  const tenant = control.tenants.get(pedido);
  if (!tenant || !habilitado(tenant.estado)) {
    return { ok: false, respuesta: jsonError("No tenés permiso para ver este comercio.", 403) };
  }
  return { ok: true, tenantId: pedido };
}

// Por qué el servidor resuelve el tenant: el cliente solo elige entre sus
// memberships con X-Tenant-Id (ADR-0050). En single no hay sesión y vale hoy.
export function tenantDeRequest(request: Request): TenantResuelto {
  if (esSingle()) return { ok: true, tenantId: tenantPorDefecto() };
  const ctx = resolverSesion(request);
  const pedido = request.headers.get("X-Tenant-Id") ?? ctx?.sesion.tenantId ?? null;
  // Por qué E5 en ambos casos: no revelar si el tenant existe.
  if (!ctx || !pedido) return { ok: false, respuesta: jsonError("No tenés permiso para ver este comercio.", 403) };
  const tenant = control.tenants.get(pedido);
  if (!tenant || !membershipActiva(pedido, ctx.googleSub)) {
    control.events.push({ tenantId: pedido, tipo: "acceso_denegado", actor: ctx.googleSub });
    return { ok: false, respuesta: jsonError("No tenés permiso para ver este comercio.", 403) };
  }
  return { ok: true, tenantId: pedido };
}
