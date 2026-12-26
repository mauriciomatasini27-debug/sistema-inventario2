import { beforeEach, describe, expect, it } from "vitest";
import { ctx } from "./helpers/ctx.js";
import { control, resetStore, type ControlTenant } from "../src/lib/store.js";
import { adminStore, resetAdmin } from "../src/lib/admin-store.js";
import { crearSesion } from "../src/modules/auth/sesiones.js";
import { crearAlmacenSuscripciones } from "../src/lib/repos/_almacen.js";
import { GET as GETTenants } from "../src/pages/api/admin/tenants.js";
import { POST as POSTPlan } from "../src/pages/api/admin/tenants/plan.js";

function adminSesion(sub: string): string {
  const ahora = new Date();
  const c = crearSesion({ googleSub: sub, tenantId: null, ahora });
  control.sessions.set(c.registro.idHash, {
    idHash: c.registro.idHash,
    googleSub: sub,
    tenantId: null,
    expiraAt: c.registro.expiraAt,
    expiraAbsoluta: c.registro.expiraAbsoluta,
    lastSeenAt: ahora.toISOString(),
    reauthAt: ahora.toISOString(),
  });
  return c.idPlano;
}

function sembrarTenant(id: string, extra: Partial<ControlTenant> = {}): void {
  control.tenants.set(id, {
    id,
    nombreComercio: `Comercio ${id}`,
    slug: id,
    estado: "activo",
    plan: "plus",
    moneda: "ARS",
    ownerGoogleSub: "dueno-1",
    esDemo: false,
    ...extra,
  });
}

beforeEach(() => {
  resetStore();
  resetAdmin();
  crearAlmacenSuscripciones().mapaVivo().clear();
  process.env.ADMIN_ALLOWLIST_SUBS = "admin-1";
  delete process.env.CONTROL_DATABASE_URL;
});

describe("Ticket 10: GET /api/admin/tenants incluye suscripcion", () => {
  it("devuelve suscripcion completa para tenant con Mercado Pago y cambio programado", async () => {
    sembrarTenant("t-mp", { plan: "plus" });
    const proximo = new Date("2027-01-15T00:00:00.000Z");
    const hasta = new Date("2027-02-01T03:00:00.000Z");
    crearAlmacenSuscripciones().guardar("sub-1", {
      id: "sub-1",
      tenantId: "t-mp",
      planId: "plus",
      estado: "activa",
      estadoCobro: "gracia",
      proveedor: "mercadopago",
      proveedorRef: "preapp-xyz-123",
      proximoCobro: proximo,
      planProgramado: "basico",
      hasta,
    });

    const plano = adminSesion("admin-1");
    const res = (await GETTenants(
      ctx("http://x/api/admin/tenants", { headers: { cookie: `__Host-sesion=${plano}` } }),
    )) as Response;
    expect(res.status).toBe(200);
    const body = (await res.json()) as { tenants: Array<Record<string, unknown>> };
    expect(body.tenants).toHaveLength(1);
    expect(body.tenants[0]?.["suscripcion"]).toMatchObject({
      plan: "plus",
      estado_cobro: "gracia",
      origen: "mercadopago",
      proximo_cobro: proximo.toISOString(),
      plan_programado: "basico",
      fecha_cambio: hasta.toISOString(),
      proveedor_ref: "preapp-xyz-123",
    });
  });

  it("deriva suscripcion canonica cuando no hay fila en subscriptions (demo/prueba, basico, mora)", async () => {
    sembrarTenant("t-demo", { plan: "demo", esDemo: true, trialHasta: "2027-01-10T00:00:00.000Z" });
    sembrarTenant("t-base", { plan: "base", esDemo: false });
    sembrarTenant("t-mora", { plan: "plus", estado: "suspendido", suspensionTipo: "mora" });

    const plano = adminSesion("admin-1");
    const res = (await GETTenants(
      ctx("http://x/api/admin/tenants", { headers: { cookie: `__Host-sesion=${plano}` } }),
    )) as Response;
    expect(res.status).toBe(200);
    const body = (await res.json()) as { tenants: Array<Record<string, unknown>> };
    const porId = new Map(body.tenants.map((t) => [t["id"], t["suscripcion"]]));

    expect(porId.get("t-demo")).toMatchObject({
      plan: "prueba",
      estado_cobro: "prueba",
      origen: "manual",
      proximo_cobro: "2027-01-10T00:00:00.000Z",
      plan_programado: null,
      fecha_cambio: null,
      proveedor_ref: null,
    });
    expect(porId.get("t-base")).toMatchObject({
      plan: "basico",
      estado_cobro: "activa",
      origen: "manual",
      proximo_cobro: null,
      plan_programado: null,
      fecha_cambio: null,
      proveedor_ref: null,
    });
    expect(porId.get("t-mora")).toMatchObject({
      plan: "plus",
      estado_cobro: "mora",
      origen: "manual",
      proximo_cobro: null,
      plan_programado: null,
      fecha_cambio: null,
      proveedor_ref: null,
    });
  });

  it("aplica plan_programado si fecha_cambio ya paso", async () => {
    sembrarTenant("t-roll", { plan: "plus" });
    crearAlmacenSuscripciones().guardar("sub-roll", {
      id: "sub-roll",
      tenantId: "t-roll",
      planId: "plus",
      estado: "activa",
      estadoCobro: "activa",
      proveedor: "manual",
      planProgramado: "basico",
      hasta: new Date("2020-01-01T03:00:00.000Z"),
    });

    const plano = adminSesion("admin-1");
    const res = (await GETTenants(
      ctx("http://x/api/admin/tenants", { headers: { cookie: `__Host-sesion=${plano}` } }),
    )) as Response;
    expect(res.status).toBe(200);
    const body = (await res.json()) as { tenants: Array<Record<string, unknown>> };
    expect(body.tenants[0]?.["suscripcion"]).toMatchObject({
      plan: "basico",
      plan_programado: null,
      fecha_cambio: null,
    });
  });
});

describe("Ticket 10: POST /api/admin/tenants/plan override manual auditado", () => {
  it("pisa suscripcion mercadopago activa a origen manual y audita tenia_mercadopago_activo=true", async () => {
    sembrarTenant("t-mp", { plan: "base" });
    crearAlmacenSuscripciones().guardar("sub-mp", {
      id: "sub-mp",
      tenantId: "t-mp",
      planId: "basico",
      estado: "activa",
      estadoCobro: "gracia",
      proveedor: "mercadopago",
      proveedorRef: "mp-preapp-99",
      planProgramado: "basico",
    });

    const plano = adminSesion("admin-1");
    const res = (await POSTPlan(
      ctx("http://x/api/admin/tenants/plan", {
        method: "POST",
        body: { tenant_id: "t-mp", plan: "plus", motivo: "bonificacion soporte" },
        headers: { cookie: `__Host-sesion=${plano}` },
      }),
    )) as Response;
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body).toMatchObject({
      tenant_id: "t-mp",
      plan: "plus",
      de: "base",
      origen: "manual",
      tenia_mercadopago_activo: true,
    });

    const sub = crearAlmacenSuscripciones().obtener("sub-mp");
    expect(sub?.planId).toBe("plus");
    expect(sub?.proveedor).toBe("manual");
    expect(sub?.planProgramado).toBeNull();
    expect(sub?.estadoCobro).toBe("activa");

    const acto = adminStore.actos.find((a) => a.actoKind === "cambio_plan");
    expect(acto?.detalle).toMatchObject({
      kind: "cambio_plan",
      tenantId: "t-mp",
      de: "base",
      a: "plus",
      origen: "manual",
      tenia_mercadopago_activo: true,
      motivo: "bonificacion soporte",
    });
  });

  it("audita origen manual y tenia_mercadopago_activo=false cuando no habia mercadopago activo", async () => {
    sembrarTenant("t-man", { plan: "base" });
    const plano = adminSesion("admin-1");
    const res = (await POSTPlan(
      ctx("http://x/api/admin/tenants/plan", {
        method: "POST",
        body: { tenant_id: "t-man", plan: "plus" },
        headers: { cookie: `__Host-sesion=${plano}` },
      }),
    )) as Response;
    expect(res.status).toBe(200);
    const acto = adminStore.actos.find((a) => a.actoKind === "cambio_plan");
    expect(acto?.detalle).toMatchObject({
      kind: "cambio_plan",
      tenantId: "t-man",
      de: "base",
      a: "plus",
      origen: "manual",
      tenia_mercadopago_activo: false,
    });
  });

  it("permite override manual al mismo plan cuando el tenant tiene mercadopago activo", async () => {
    sembrarTenant("t-mp-mismo", { plan: "plus" });
    crearAlmacenSuscripciones().guardar("sub-mp-mismo", {
      id: "sub-mp-mismo",
      tenantId: "t-mp-mismo",
      planId: "plus",
      estado: "activa",
      estadoCobro: "activa",
      proveedor: "mercadopago",
      proveedorRef: "mp-preapp-mismo",
    });

    const plano = adminSesion("admin-1");
    const res = (await POSTPlan(
      ctx("http://x/api/admin/tenants/plan", {
        method: "POST",
        body: { tenant_id: "t-mp-mismo", plan: "plus", motivo: "pasar a manual" },
        headers: { cookie: `__Host-sesion=${plano}` },
      }),
    )) as Response;
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body).toMatchObject({
      tenant_id: "t-mp-mismo",
      plan: "plus",
      de: "plus",
      origen: "manual",
      tenia_mercadopago_activo: true,
    });
    expect(body["ya"]).toBeUndefined();

    const sub = crearAlmacenSuscripciones().obtener("sub-mp-mismo");
    expect(sub?.proveedor).toBe("manual");
    expect(sub?.estadoCobro).toBe("activa");

    const acto = adminStore.actos.find((a) => a.actoKind === "cambio_plan");
    expect(acto?.detalle).toMatchObject({
      kind: "cambio_plan",
      tenantId: "t-mp-mismo",
      de: "plus",
      a: "plus",
      origen: "manual",
      tenia_mercadopago_activo: true,
      motivo: "pasar a manual",
    });
  });

  it("permite activar abono manual al mismo plan cuando el comercio esta en prueba gratis", async () => {
    sembrarTenant("t-prueba-mismo", { plan: "plus" });
    crearAlmacenSuscripciones().guardar("sub-prueba-mismo", {
      id: "sub-prueba-mismo",
      tenantId: "t-prueba-mismo",
      planId: "plus",
      estado: "activa",
      estadoCobro: "prueba",
      proveedor: "manual",
    });

    const plano = adminSesion("admin-1");
    const res = (await POSTPlan(
      ctx("http://x/api/admin/tenants/plan", {
        method: "POST",
        body: { tenant_id: "t-prueba-mismo", plan: "plus", motivo: "activar abono manual" },
        headers: { cookie: `__Host-sesion=${plano}` },
      }),
    )) as Response;
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body).toMatchObject({
      tenant_id: "t-prueba-mismo",
      plan: "plus",
      de: "plus",
      origen: "manual",
    });
    expect(body["ya"]).toBeUndefined();

    const sub = crearAlmacenSuscripciones().obtener("sub-prueba-mismo");
    expect(sub?.proveedor).toBe("manual");
    expect(sub?.estadoCobro).toBe("activa");

    const acto = adminStore.actos.find((a) => a.actoKind === "cambio_plan");
    expect(acto?.detalle).toMatchObject({
      kind: "cambio_plan",
      tenantId: "t-prueba-mismo",
      de: "plus",
      a: "plus",
      origen: "manual",
      motivo: "activar abono manual",
    });
  });

  it("mantiene control por allowlist y 404 si el tenant no existe", async () => {
    const visitante = adminSesion("visitante");
    const rDenegado = (await POSTPlan(
      ctx("http://x/api/admin/tenants/plan", {
        method: "POST",
        body: { tenant_id: "t1", plan: "plus" },
        headers: { cookie: `__Host-sesion=${visitante}` },
      }),
    )) as Response;
    expect(rDenegado.status).toBe(403);

    const admin = adminSesion("admin-1");
    const rNoExiste = (await POSTPlan(
      ctx("http://x/api/admin/tenants/plan", {
        method: "POST",
        body: { tenant_id: "no-existe", plan: "plus" },
        headers: { cookie: `__Host-sesion=${admin}` },
      }),
    )) as Response;
    expect(rNoExiste.status).toBe(404);
  });

  it("Plan Pro usa null para cupo ilimitado y rechaza el centinela -1", async () => {
    sembrarTenant("t-pro-null", { plan: "plus" });
    const admin = adminSesion("admin-1");

    const rBad = (await POSTPlan(
      ctx("http://x/api/admin/tenants/plan", {
        method: "POST",
        body: { tenant_id: "t-pro-null", plan: "pro", cupo_empleados_custom: -1 },
        headers: { cookie: `__Host-sesion=${admin}` },
      }),
    )) as Response;
    expect(rBad.status).toBe(422);

    const rOk = (await POSTPlan(
      ctx("http://x/api/admin/tenants/plan", {
        method: "POST",
        body: {
          tenant_id: "t-pro-null",
          plan: "pro",
          precio_mensual_ars_custom: 90000,
          cupo_empleados_custom: null,
        },
        headers: { cookie: `__Host-sesion=${admin}` },
      }),
    )) as Response;
    expect(rOk.status).toBe(200);
    const body = (await rOk.json()) as Record<string, unknown>;
    expect(body["cupo_empleados_custom"]).toBeNull();
    expect(body["precio_mensual_ars_custom"]).toBe(90000);
  });
});
