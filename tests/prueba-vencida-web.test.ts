import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { control, resetStore } from "../src/lib/store.js";
import { MENSAJE_PRUEBA_VENCIDA_EMPLEADO } from "../src/lib/tenant-context.js";
import { cookieSesion, crearSesion } from "../src/modules/auth/sesiones.js";
import { fechaAR, sumarDiasAR } from "../src/lib/fecha-ar.js";
import { crearAlmacenSuscripciones } from "../src/lib/repos/_almacen.js";
import * as planesRepo from "../src/lib/repos/planes.js";
import { BaseNoDisponible } from "../src/lib/server-db.js";
import type { EstadoCobroSuscripcion } from "../src/db/schema-planes.js";
import { ctx } from "./helpers/ctx.js";

vi.mock("astro:middleware", () => ({
  defineMiddleware: <T>(fn: T) => fn,
}));

const { onRequest } = await import("../src/middleware.js");

const TENANT_A = "tenant-pv-web-a";
const TENANT_B = "tenant-pv-web-b";
const SUB_DUENO = "pv-web-dueno-a";
const SUB_EMP = "pv-web-emp-a";
const SUB_DUENO_B = "pv-web-dueno-b";

function crearCookie(googleSub: string, tenantId: string, rol: "dueno" | "empleado"): string {
  control.memberships.set(`m-${tenantId}-${googleSub}`, {
    id: `m-${tenantId}-${googleSub}`,
    tenantId,
    googleSub,
    rol,
    permisos: [],
    estado: "activo",
  });
  const ahora = new Date();
  const ses = crearSesion({ googleSub, tenantId, ahora });
  control.sessions.set(ses.registro.idHash, {
    idHash: ses.registro.idHash,
    googleSub,
    tenantId,
    expiraAt: ses.registro.expiraAt,
    expiraAbsoluta: ses.registro.expiraAbsoluta,
    lastSeenAt: ahora.toISOString(),
    reauthAt: ahora.toISOString(),
  });
  return cookieSesion(ses.idPlano, ses.registro.expiraAt, ahora);
}

function sembrarSuscripcion(id: string, tenantId: string, estadoCobro: EstadoCobroSuscripcion): void {
  crearAlmacenSuscripciones().guardar(id, {
    id,
    tenantId,
    planId: "basico",
    estado: "activa",
    desde: new Date(),
    hasta: null,
    planProgramado: null,
    proveedor: "mercadopago",
    proveedorRef: `mp-${id}`,
    estadoCobro,
    proximoCobro: null,
    fechaPrimerRechazo: null,
  });
}

describe("PRD-PLAN-01: puerta de pago web y pantalla pausada en Prueba vencida", () => {
  let cookieDueno = "";
  let cookieEmpleado = "";
  let cookieDuenoB = "";

  beforeEach(() => {
    resetStore();
    process.env.TENANT_MODE = "shared";
    const ayer = sumarDiasAR(fechaAR(), -1);
    const manana = sumarDiasAR(fechaAR(), 1);
    control.tenants.set(TENANT_A, {
      id: TENANT_A,
      nombreComercio: "Kiosco Vencido",
      slug: "kiosco-vencido",
      estado: "activo",
      plan: "basico",
      moneda: "ARS",
      ownerGoogleSub: SUB_DUENO,
      esDemo: false,
      trialHasta: `${ayer}T15:00:00.000Z`,
    });
    control.tenants.set(TENANT_B, {
      id: TENANT_B,
      nombreComercio: "Kiosco Vigente",
      slug: "kiosco-vigente",
      estado: "activo",
      plan: "basico",
      moneda: "ARS",
      ownerGoogleSub: SUB_DUENO_B,
      esDemo: false,
      trialHasta: `${manana}T15:00:00.000Z`,
    });
    cookieDueno = crearCookie(SUB_DUENO, TENANT_A, "dueno");
    cookieEmpleado = crearCookie(SUB_EMP, TENANT_A, "empleado");
    cookieDuenoB = crearCookie(SUB_DUENO_B, TENANT_B, "dueno");
  });

  afterEach(() => {
    vi.restoreAllMocks();
    delete process.env.TENANT_MODE;
    resetStore();
  });

  it("redirige al Dueño en Prueba vencida a /panel/ajustes?seccion=plan desde pantallas operativas y evita bucles en Ajustes -> Plan", async () => {
    const nextOk = vi.fn(async () => new Response("ok", { status: 200 }));

    for (const ruta of [
      "/panel",
      "/venta",
      "/panel/productos",
      "/panel/caja",
      "/panel/fiado",
      "/panel/reportes",
      "/panel/ajustes",
      "/panel/ajustes?seccion=usuarios",
      "/panel/ajustes?seccion=arca",
    ]) {
      const res = (await onRequest(
        ctx(`http://x${ruta}`, { method: "GET", headers: { cookie: cookieDueno } }),
        nextOk,
      )) as Response;
      expect(res.status, `ruta ${ruta}`).toBe(302);
      expect(res.headers.get("Location"), `Location para ${ruta}`).toBe("/panel/ajustes?seccion=plan");
      expect(res.headers.get("Cache-Control")).toBe("no-store");
    }
    expect(nextOk).not.toHaveBeenCalled();

    // En /panel/ajustes?seccion=plan (y retornos de MP con query extra) no hay bucle de redirección
    for (const rutaPlan of [
      "/panel/ajustes?seccion=plan",
      "/panel/ajustes?seccion=plan&preapproval_id=mp-123&status=authorized",
    ]) {
      const resPlan = (await onRequest(
        ctx(`http://x${rutaPlan}`, { method: "GET", headers: { cookie: cookieDueno } }),
        nextOk,
      )) as Response;
      expect(resPlan.status).toBe(200);
    }
    expect(nextOk).toHaveBeenCalledTimes(2);
  });

  it("bloquea al Empleado en Prueba vencida con una vista neutra sin mención a cobros ni acceso a /panel, /venta ni /panel/ajustes", async () => {
    const nextOk = vi.fn(async () => new Response("ok", { status: 200 }));

    for (const ruta of [
      "/panel",
      "/venta",
      "/panel/productos",
      "/panel/ajustes",
      "/panel/ajustes?seccion=plan",
    ]) {
      const res = (await onRequest(
        ctx(`http://x${ruta}`, { method: "GET", headers: { cookie: cookieEmpleado } }),
        nextOk,
      )) as Response;
      expect(res.status, `ruta ${ruta}`).toBe(403);
      expect(res.headers.get("Content-Type")).toContain("text/html");
      expect(res.headers.get("Cache-Control")).toBe("no-store");
      const html = await res.text();
      expect(html).toContain(MENSAJE_PRUEBA_VENCIDA_EMPLEADO);
      expect(html).toContain("El acceso a este comercio está pausado. Consultá con el Dueño.");
      const lower = html.toLowerCase();
      expect(lower).not.toContain("pago");
      expect(lower).not.toContain("cobro");
      expect(lower).not.toContain("mercado");
      expect(lower).not.toContain("suscrib");
      expect(lower).not.toContain("/panel/ajustes");
    }
    expect(nextOk).not.toHaveBeenCalled();
  });

  it("mantiene el bloqueo con suscripción pendiente y desbloquea a Dueño y Empleado al activar suscripción o extender trialHasta", async () => {
    const nextOk = vi.fn(async () => new Response("ok", { status: 200 }));

    sembrarSuscripcion("sub-pend", TENANT_A, "pendiente");
    const resPendDueno = (await onRequest(
      ctx("http://x/panel", { method: "GET", headers: { cookie: cookieDueno } }),
      nextOk,
    )) as Response;
    expect(resPendDueno.status).toBe(302);
    expect(resPendDueno.headers.get("Location")).toBe("/panel/ajustes?seccion=plan");

    const resPendEmp = (await onRequest(
      ctx("http://x/venta", { method: "GET", headers: { cookie: cookieEmpleado } }),
      nextOk,
    )) as Response;
    expect(resPendEmp.status).toBe(403);
    expect(nextOk).not.toHaveBeenCalled();

    // Activar suscripción (estadoCobro = activa) desbloquea a ambos
    sembrarSuscripcion("sub-pend", TENANT_A, "activa");
    for (const [cookie, ruta] of [
      [cookieDueno, "/panel"],
      [cookieDueno, "/venta"],
      [cookieEmpleado, "/panel"],
      [cookieEmpleado, "/venta"],
    ] as const) {
      const res = (await onRequest(
        ctx(`http://x${ruta}`, { method: "GET", headers: { cookie } }),
        nextOk,
      )) as Response;
      expect(res.status, `${ruta} con suscripción activa`).toBe(200);
    }
    expect(nextOk).toHaveBeenCalledTimes(4);

    // Sin suscripción activa pero con trialHasta extendido también desbloquea
    resetStore();
    process.env.TENANT_MODE = "shared";
    const manana = sumarDiasAR(fechaAR(), 1);
    control.tenants.set(TENANT_A, {
      id: TENANT_A,
      nombreComercio: "Kiosco Extendido",
      slug: "kiosco-extendido",
      estado: "activo",
      plan: "basico",
      moneda: "ARS",
      ownerGoogleSub: SUB_DUENO,
      esDemo: false,
      trialHasta: `${manana}T15:00:00.000Z`,
    });
    const cookieDuenoExt = crearCookie(SUB_DUENO, TENANT_A, "dueno");
    const cookieEmpExt = crearCookie(SUB_EMP, TENANT_A, "empleado");
    expect(
      ((await onRequest(ctx("http://x/panel/productos", { headers: { cookie: cookieDuenoExt } }), nextOk)) as Response)
        .status,
    ).toBe(200);
    expect(
      ((await onRequest(ctx("http://x/venta", { headers: { cookie: cookieEmpExt } }), nextOk)) as Response).status,
    ).toBe(200);
  });

  it("respeta aislamiento de tenant, rutas no operativas y devuelve 503 ante BaseNoDisponible", async () => {
    const nextOk = vi.fn(async () => new Response("ok", { status: 200 }));

    // Otro comercio con prueba vigente no se ve afectado
    const resB = (await onRequest(
      ctx("http://x/panel", { method: "GET", headers: { cookie: cookieDuenoB } }),
      nextOk,
    )) as Response;
    expect(resB.status).toBe(200);

    // Rutas públicas o de auth/logout pasan sin bloqueo de prueba vencida
    for (const [ruta, method, headers] of [
      ["/", "GET", { cookie: cookieDueno }],
      ["/api/auth/logout", "POST", { cookie: cookieDueno }],
    ] as const) {
      const resPub = (await onRequest(
        ctx(`http://x${ruta}`, { method, headers }),
        nextOk,
      )) as Response;
      expect(resPub.status, `ruta ${ruta}`).toBe(200);
    }

    // Request sin sesión a /panel redirige a login (nunca a puerta de pago ni 200)
    const resSinSesion = (await onRequest(
      ctx("http://x/panel", { method: "GET" }),
      nextOk,
    )) as Response;
    expect(resSinSesion.status).toBe(302);
    expect(resSinSesion.headers.get("Location")).toBe("/api/auth/login?next=%2Fpanel");

    // Fallo de base al leer suscripción en arranque en frío devuelve 503
    vi.spyOn(planesRepo, "leerSuscripcionActiva").mockRejectedValueOnce(new BaseNoDisponible("db_caida"));
    const res503 = (await onRequest(
      ctx("http://x/panel", { method: "GET", headers: { cookie: cookieDueno } }),
      nextOk,
    )) as Response;
    expect(res503.status).toBe(503);
    expect(await res503.json()).toEqual({ error: "base_no_disponible" });
  });
});
