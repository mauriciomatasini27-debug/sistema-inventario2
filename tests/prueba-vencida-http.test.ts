import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { control, resetStore } from "../src/lib/store.js";
import {
  gateTenantDatos,
  MENSAJE_PRUEBA_VENCIDA_DUENO,
  MENSAJE_PRUEBA_VENCIDA_EMPLEADO,
} from "../src/lib/tenant-context.js";
import { cookieSesion, crearSesion } from "../src/modules/auth/sesiones.js";
import { fechaAR, sumarDiasAR } from "../src/lib/fecha-ar.js";
import { crearAlmacenSuscripciones } from "../src/lib/repos/_almacen.js";
import * as planesRepo from "../src/lib/repos/planes.js";
import { BaseNoDisponible } from "../src/lib/server-db.js";
import { sincronizarColaVenta, type ItemCola } from "../src/offline/cola-venta.js";
import type { EstadoCobroSuscripcion } from "../src/db/schema-planes.js";
import { ctx } from "./helpers/ctx.js";

vi.mock("astro:middleware", () => ({
  defineMiddleware: <T>(fn: T) => fn,
}));

const { onRequest } = await import("../src/middleware.js");

const TENANT_A = "tenant-pv-a";
const SUB_DUENO = "pv-dueno-a";
const SUB_EMP = "pv-emp-a";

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

function pedir(cookie: string, path: string, method = "GET"): Request {
  return new Request(`http://x${path}`, { method, headers: { cookie } });
}

function sembrarSuscripcion(
  id: string,
  estadoCobro: EstadoCobroSuscripcion,
  fechaPrimerRechazo: Date | null = null,
): void {
  crearAlmacenSuscripciones().guardar(id, {
    id,
    tenantId: TENANT_A,
    planId: "basico",
    estado: "activa",
    desde: new Date(),
    hasta: null,
    planProgramado: null,
    proveedor: "mercadopago",
    proveedorRef: `mp-${id}`,
    estadoCobro,
    proximoCobro: null,
    fechaPrimerRechazo,
  });
}

describe("PRUEBA-01: bloqueo HTTP en Prueba vencida", () => {
  let cookieDueno = "";
  let cookieEmpleado = "";

  beforeEach(() => {
    resetStore();
    process.env.TENANT_MODE = "shared";
    const ayer = sumarDiasAR(fechaAR(), -1);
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
    cookieDueno = crearCookie(SUB_DUENO, TENANT_A, "dueno");
    cookieEmpleado = crearCookie(SUB_EMP, TENANT_A, "empleado");
  });

  afterEach(() => {
    delete process.env.TENANT_MODE;
    resetStore();
  });

  it("gateTenantDatos bloquea lectura y escritura con 403 diferenciando Dueño y Empleado", async () => {
    const lecturaDueno = gateTenantDatos(pedir(cookieDueno, "/api/products", "GET"), "/api/products");
    expect(lecturaDueno?.ok).toBe(false);
    if (lecturaDueno && !lecturaDueno.ok) {
      expect(lecturaDueno.respuesta.status).toBe(403);
      expect(await lecturaDueno.respuesta.json()).toEqual({ error: MENSAJE_PRUEBA_VENCIDA_DUENO });
    }

    const escrituraDueno = gateTenantDatos(pedir(cookieDueno, "/api/sales", "POST"), "/api/sales");
    expect(escrituraDueno?.ok).toBe(false);
    if (escrituraDueno && !escrituraDueno.ok) {
      expect(escrituraDueno.respuesta.status).toBe(403);
      expect(await escrituraDueno.respuesta.json()).toEqual({ error: MENSAJE_PRUEBA_VENCIDA_DUENO });
    }

    const syncEmp = gateTenantDatos(pedir(cookieEmpleado, "/api/sync/push", "POST"), "/api/sync/push");
    expect(syncEmp?.ok).toBe(false);
    if (syncEmp && !syncEmp.ok) {
      expect(syncEmp.respuesta.status).toBe(403);
      const body = (await syncEmp.respuesta.json()) as { error: string };
      expect(body.error).toBe(MENSAJE_PRUEBA_VENCIDA_EMPLEADO);
      expect(body.error).toBe("El acceso a este comercio está pausado. Consultá con el Dueño.");
      expect(body.error.toLowerCase()).not.toContain("pago");
      expect(body.error.toLowerCase()).not.toContain("mercado");
    }
  });

  it("onRequest bloquea operativas, deja pasar /api/plan/*, /api/billing/*, /api/auth/* y desbloquea al activar suscripción o extender trialHasta", async () => {
    const nextOk = async () => Response.json({ ok: true }, { status: 200 });

    // Operativa bloqueada (lectura y sync)
    const rProd = (await onRequest(
      ctx("http://x/api/products", { method: "GET", headers: { cookie: cookieDueno } }),
      nextOk,
    )) as Response;
    expect(rProd.status).toBe(403);
    expect(await rProd.json()).toEqual({ error: MENSAJE_PRUEBA_VENCIDA_DUENO });

    const rSync = (await onRequest(
      ctx("http://x/api/sync/push", { method: "POST", headers: { cookie: cookieEmpleado } }),
      nextOk,
    )) as Response;
    expect(rSync.status).toBe(403);
    expect(await rSync.json()).toEqual({ error: MENSAJE_PRUEBA_VENCIDA_EMPLEADO });

    // Suscripción pendiente sigue bloqueada
    sembrarSuscripcion("sub-pend", "pendiente");
    const rPend = (await onRequest(
      ctx("http://x/api/sales", { method: "POST", headers: { cookie: cookieDueno } }),
      nextOk,
    )) as Response;
    expect(rPend.status).toBe(403);

    // Rutas exentas pasan normalmente
    for (const ruta of [
      { path: "/api/plan/resumen", method: "GET" },
      { path: "/api/plan/suscribir", method: "POST" },
      { path: "/api/plan/cerrar-cuenta", method: "POST" },
      { path: "/api/billing/webhooks/mercadopago", method: "POST" },
      { path: "/api/auth/logout", method: "POST" },
      { path: "/api/auth/sesiones", method: "GET" },
    ]) {
      const rExenta = (await onRequest(
        ctx(`http://x${ruta.path}`, { method: ruta.method, headers: { cookie: cookieDueno } }),
        nextOk,
      )) as Response;
      expect(rExenta.status, `${ruta.method} ${ruta.path}`).toBe(200);
    }

    // Desbloqueo inmediato al pasar Suscripción a activa
    sembrarSuscripcion("sub-pend", "activa");
    const rActiva = (await onRequest(
      ctx("http://x/api/products", { method: "GET", headers: { cookie: cookieDueno } }),
      nextOk,
    )) as Response;
    expect(rActiva.status).toBe(200);

    // Gracia también habilita el comercio
    sembrarSuscripcion("sub-pend", "gracia", new Date());
    const rGracia = (await onRequest(
      ctx("http://x/api/sync/push", { method: "POST", headers: { cookie: cookieEmpleado } }),
      nextOk,
    )) as Response;
    expect(rGracia.status).toBe(200);

    // Si vuelve a no tener suscripción habilitante, pero se extiende trialHasta a futuro, desbloquea de inmediato
    crearAlmacenSuscripciones().mapaVivo().clear();
    const rRebloqueo = (await onRequest(
      ctx("http://x/api/sales", { method: "POST", headers: { cookie: cookieDueno } }),
      nextOk,
    )) as Response;
    expect(rRebloqueo.status).toBe(403);

    const manana = sumarDiasAR(fechaAR(), 1);
    control.tenants.get(TENANT_A)!.trialHasta = `${manana}T15:00:00.000Z`;
    const rExtendido = (await onRequest(
      ctx("http://x/api/sales", { method: "POST", headers: { cookie: cookieDueno } }),
      nextOk,
    )) as Response;
    expect(rExtendido.status).toBe(200);
  });

  it("aislamiento: comercio esDemo y otro comercio activo no se bloquean", async () => {
    const nextOk = async () => Response.json({ ok: true }, { status: 200 });
    const ayer = sumarDiasAR(fechaAR(), -1);
    control.tenants.set("tenant-demo", {
      id: "tenant-demo",
      nombreComercio: "Demo",
      slug: "demo",
      estado: "activo",
      plan: "demo",
      moneda: "ARS",
      ownerGoogleSub: "sub-demo",
      esDemo: true,
      trialHasta: `${ayer}T15:00:00.000Z`,
    });
    const cookieDemo = crearCookie("sub-demo", "tenant-demo", "dueno");
    const rDemo = (await onRequest(
      ctx("http://x/api/products", { method: "GET", headers: { cookie: cookieDemo } }),
      nextOk,
    )) as Response;
    expect(rDemo.status).toBe(200);

    const manana = sumarDiasAR(fechaAR(), 3);
    control.tenants.set("tenant-b", {
      id: "tenant-b",
      nombreComercio: "Activo B",
      slug: "activo-b",
      estado: "activo",
      plan: "basico",
      moneda: "ARS",
      ownerGoogleSub: "sub-b",
      esDemo: false,
      trialHasta: `${manana}T15:00:00.000Z`,
    });
    const cookieB = crearCookie("sub-b", "tenant-b", "dueno");
    const rB = (await onRequest(
      ctx("http://x/api/sales", { method: "POST", headers: { cookie: cookieB } }),
      nextOk,
    )) as Response;
    expect(rB.status).toBe(200);
  });

  it("sync offline de /venta: 403 corta la sincronización sin descartar la cola local y reanuda al activar", async () => {
    const nextOk = async () => Response.json({ resultado: "aplicada" }, { status: 200 });
    const item: ItemCola = {
      op_id: "op-pv-1",
      device_code: "POS-1",
      device_seq: 1,
      payload: { total: 1500 },
    };
    let cola: ItemCola[] = [item];

    const enviar = async (it: ItemCola) => {
      const res = (await onRequest(
        ctx("http://x/api/sync/push", {
          method: "POST",
          headers: { cookie: cookieEmpleado },
          body: { op_id: it.op_id, payload: it.payload },
        }),
        nextOk,
      )) as Response;
      return { status: res.status, cuerpo: await res.json() };
    };

    const resBloqueado = await sincronizarColaVenta({
      leer: () => cola,
      escribir: (nueva) => {
        cola = nueva;
      },
      enviar,
    });
    expect(resBloqueado.confirmados).toBe(0);
    expect(resBloqueado.pendientes).toBe(1);
    expect(resBloqueado.cortado).toBe(true);
    expect(cola).toHaveLength(1);
    expect(cola[0]?.op_id).toBe("op-pv-1");

    // Al activar suscripción, la cola sincroniza sin perder ventas
    sembrarSuscripcion("sub-sync", "activa");

    const resOk = await sincronizarColaVenta({
      leer: () => cola,
      escribir: (nueva) => {
        cola = nueva;
      },
      enviar,
    });
    expect(resOk.confirmados).toBe(1);
    expect(resOk.pendientes).toBe(0);
    expect(resOk.cortado).toBe(false);
    expect(cola).toHaveLength(0);
  });

  it("arranque en frío y fallo de base: consulta leerSuscripcionActiva dentro de conTenant y devuelve 503 ante BaseNoDisponible", async () => {
    const nextOk = async () => Response.json({ ok: true }, { status: 200 });
    const spy = vi.spyOn(planesRepo, "leerSuscripcionActiva");
    try {
      spy.mockResolvedValueOnce({
        id: "sub-db",
        tenantId: TENANT_A,
        planId: "basico",
        estado: "activa",
        desde: new Date(),
        hasta: null,
        planProgramado: null,
        origen: "mercadopago",
        proveedorRef: "mp-db",
        estadoCobro: "activa",
        proximoCobro: null,
        fechaPrimerRechazo: null,
      });
      const rOk = (await onRequest(
        ctx("http://x/api/products", { method: "GET", headers: { cookie: cookieDueno } }),
        nextOk,
      )) as Response;
      expect(rOk.status).toBe(200);
      expect(spy).toHaveBeenCalledWith(TENANT_A);

      spy.mockRejectedValueOnce(new BaseNoDisponible("sin conexion"));
      const r503 = (await onRequest(
        ctx("http://x/api/products", { method: "GET", headers: { cookie: cookieDueno } }),
        nextOk,
      )) as Response;
      expect(r503.status).toBe(503);
      expect(await r503.json()).toEqual({ error: "base_no_disponible" });
    } finally {
      spy.mockRestore();
    }
  });
});
