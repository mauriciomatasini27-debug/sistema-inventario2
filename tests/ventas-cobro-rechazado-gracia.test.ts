import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createHmac } from "node:crypto";
import { manifestFirmaMp } from "../src/lib/mp-webhook-firma.js";
import { ctx } from "./helpers/ctx.js";
import { control, resetStore } from "../src/lib/store.js";
import { adminStore } from "../src/lib/admin-store.js";
import {
  crearProveedorCobro,
  leerSuscripcionActiva,
  MORA_COBRO_DIAS,
  olvidarPlanesEnMemoria,
  planIncluye,
  vincularPreaprobacionTenant,
} from "../src/lib/repos/planes.js";
import { POST as postMpWebhook } from "../src/pages/api/billing/webhooks/mercadopago.js";
import { POST as postMoraDiaria } from "../src/pages/api/jobs/mora-diaria.js";
import {
  gateTenantDatos,
  MENSAJE_SUSPENDIDO,
  MENSAJE_SUSPENDIDO_NEUTRO,
} from "../src/lib/tenant-context.js";
import { cookieSesion, crearSesion } from "../src/modules/auth/sesiones.js";

const MS_DIA = 86_400_000;
const MP_SECRET = "mp-secret-07";

function entornoSinDb() {
  delete process.env.TENANT_MODE;
  delete process.env.TENANT_DATABASE_URL;
  delete process.env.CONTROL_DATABASE_URL;
  process.env.MP_WEBHOOK_SECRET = MP_SECRET;
  process.env.MP_ACCESS_TOKEN = "mp-test-token";
}

function firmarHeadersMp(dataId: string): Record<string, string> {
  const ts = String(Date.now());
  const reqId = `req-${dataId}`;
  const manifest = manifestFirmaMp(dataId, reqId, ts);
  const v1 = createHmac("sha256", MP_SECRET).update(manifest, "utf8").digest("hex");
  return {
    "x-signature": `ts=${ts},v1=${v1}`,
    "x-request-id": reqId,
    "content-type": "application/json",
  };
}

async function sembrarComercioSuscripcion(opts: {
  readonly tenantId: string;
  readonly preapprovalId: string;
  readonly nombreComercio: string;
  readonly ownerSub: string;
  readonly planId?: "basico" | "plus" | "pro";
  readonly telefonoDueno?: string;
}) {
  const planId = opts.planId ?? "plus";
  control.tenants.set(opts.tenantId, {
    id: opts.tenantId,
    nombreComercio: opts.nombreComercio,
    slug: opts.tenantId,
    estado: "activo",
    plan: planId,
    moneda: "ARS",
    ownerGoogleSub: opts.ownerSub,
    esDemo: false,
  });
  control.users.set(opts.ownerSub, {
    googleSub: opts.ownerSub,
    email: `${opts.ownerSub}@test.local`,
    nombre: opts.nombreComercio,
    emailVerificado: true,
  });
  control.memberships.set(`m-${opts.tenantId}-${opts.ownerSub}`, {
    id: `m-${opts.tenantId}-${opts.ownerSub}`,
    tenantId: opts.tenantId,
    googleSub: opts.ownerSub,
    rol: "dueno",
    permisos: [],
    estado: "activo",
  });
  if (opts.telefonoDueno) {
    control.botLinks.set(opts.telefonoDueno, {
      tenantId: opts.tenantId,
      googleSub: opts.ownerSub,
      estado: "verificado",
    });
  }
  await crearProveedorCobro().crearSuscripcion({
    tenantId: opts.tenantId,
    planId,
    origen: "mercadopago",
    proveedorRef: opts.preapprovalId,
  });
  vincularPreaprobacionTenant(opts.preapprovalId, opts.tenantId, planId);
}

function stubFetchMp(respuestas: Record<string, unknown>) {
  const llamadas: Array<{ url: string; init?: RequestInit }> = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      llamadas.push({ url, ...(init ? { init } : {}) });
      for (const [clave, body] of Object.entries(respuestas)) {
        if (url.includes(clave)) {
          return new Response(JSON.stringify(body), {
            status: 200,
            headers: { "content-type": "application/json" },
          });
        }
      }
      return new Response(JSON.stringify({ ok: true, messages: [{ id: "wamid.ok" }] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }),
  );
  return llamadas;
}

describe("VENTAS-07: aviso de Cobro rechazado y gracia de 7 días", () => {
  beforeEach(() => {
    resetStore();
    adminStore.moraRuns.clear();
    olvidarPlanesEnMemoria();
    entornoSinDb();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    delete process.env.WHATSAPP_PHONE_NUMBER_ID;
    delete process.env.WHATSAPP_TOKEN;
    delete process.env.WHATSAPP_PLANTILLAS_APROBADAS;
    delete process.env.JOBS_SECRET;
    delete process.env.TENANT_MODE;
  });

  it("Slice 1: ante Cobro rechazado en webhook MP persiste motivoRechazo, fechaPrimerRechazo y pasa a gracia por 7 días", async () => {
    vi.useFakeTimers();
    const t0 = new Date("2026-12-01T10:00:00.000Z");
    vi.setSystemTime(t0);

    const tenantId = "t-gracia-07";
    const preId = "pre-gracia-07";
    control.tenants.set(tenantId, {
      id: tenantId,
      nombreComercio: "Kiosco Sol",
      slug: "kiosco-sol",
      estado: "activo",
      plan: "plus",
      moneda: "ARS",
      ownerGoogleSub: "sub-dueno-07",
      esDemo: false,
    });
    await crearProveedorCobro().crearSuscripcion({
      tenantId,
      planId: "plus",
      origen: "mercadopago",
      proveedorRef: preId,
    });
    vincularPreaprobacionTenant(preId, tenantId, "plus");

    stubFetchMp({
      [`authorized_payments/pay-rej-01`]: {
        id: "pay-rej-01",
        preapproval_id: preId,
        status: "rejected",
        status_detail: "cc_rejected_insufficient_amount",
        transaction_amount: 15000,
        currency_id: "ARS",
      },
    });

    const res = await postMpWebhook(
      ctx("http://x/api/billing/webhooks/mercadopago?type=subscription_authorized_payment&data.id=pay-rej-01", {
        method: "POST",
        headers: firmarHeadersMp("pay-rej-01"),
        body: { id: "evt-rej-01", type: "subscription_authorized_payment", data: { id: "pay-rej-01" } },
      }),
    );

    expect(res.status).toBe(200);
    expect(MORA_COBRO_DIAS).toBe(7);

    const sub = await leerSuscripcionActiva(tenantId);
    expect(sub?.estadoCobro).toBe("gracia");
    expect(sub?.fechaPrimerRechazo).toEqual(t0);
    expect(sub?.motivoRechazo).toBe("cc_rejected_insufficient_amount");

    // A los 6 días sigue en gracia y con módulos pagos activos
    vi.setSystemTime(new Date(t0.getTime() + 6 * MS_DIA));
    expect((await leerSuscripcionActiva(tenantId))?.estadoCobro).toBe("gracia");
    expect(await planIncluye(tenantId, "bot_consulta")).toMatchObject({ incluida: true });

    // A los 7 días corridos pasa a mora y pausa módulos pagos
    vi.setSystemTime(new Date(t0.getTime() + 7 * MS_DIA));
    expect((await leerSuscripcionActiva(tenantId))?.estadoCobro).toBe("mora");
    expect(await planIncluye(tenantId, "bot_consulta")).toMatchObject({ incluida: false });
    expect(await planIncluye(tenantId, "nucleo")).toMatchObject({ incluida: true });
  });

  it("Slice 2: dispara aviso amigable por WhatsApp con plantilla UTILITY al Dueño y deduplica ante webhooks repetidos", async () => {
    vi.useFakeTimers();
    const t0 = new Date("2026-12-01T10:00:00.000Z");
    vi.setSystemTime(t0);

    process.env.WHATSAPP_PHONE_NUMBER_ID = "123456789";
    process.env.WHATSAPP_TOKEN = "wa-token-test";
    process.env.WHATSAPP_PLANTILLAS_APROBADAS = JSON.stringify({
      aviso_cobro_rechazado: "tpl_cobro_rechazado_01",
    });

    const tenantId = "t-wa-07";
    const preId = "pre-wa-07";
    const ownerSub = "sub-dueno-wa-07";
    const telDueno = "+5491155550707";
    control.tenants.set(tenantId, {
      id: tenantId,
      nombreComercio: "Almacén Norte",
      slug: "almacen-norte",
      estado: "activo",
      plan: "plus",
      moneda: "ARS",
      ownerGoogleSub: ownerSub,
      esDemo: false,
    });
    control.botLinks.set(telDueno, {
      tenantId,
      googleSub: ownerSub,
      estado: "verificado",
    });
    await crearProveedorCobro().crearSuscripcion({
      tenantId,
      planId: "plus",
      origen: "mercadopago",
      proveedorRef: preId,
    });
    vincularPreaprobacionTenant(preId, tenantId, "plus");

    const llamadas = stubFetchMp({
      "authorized_payments/pay-wa-1": {
        id: "pay-wa-1",
        preapproval_id: preId,
        status: "rejected",
        status_detail: "cc_rejected_insufficient_amount",
      },
      "authorized_payments/pay-wa-2": {
        id: "pay-wa-2",
        preapproval_id: preId,
        status: "rejected",
        status_detail: "cc_rejected_insufficient_amount",
      },
    });

    const r1 = await postMpWebhook(
      ctx("http://x/api/billing/webhooks/mercadopago?type=subscription_authorized_payment&data.id=pay-wa-1", {
        method: "POST",
        headers: firmarHeadersMp("pay-wa-1"),
        body: { id: "evt-wa-1", type: "subscription_authorized_payment", data: { id: "pay-wa-1" } },
      }),
    );
    expect(r1.status).toBe(200);

    const enviosWa1 = llamadas.filter((l) => l.url.includes("graph.facebook.com"));
    expect(enviosWa1).toHaveLength(1);
    const bodyWa = JSON.parse(String(enviosWa1[0]?.init?.body)) as {
      to: string;
      type: string;
      template: { name: string; language: { code: string }; components: Array<{ parameters: Array<{ text: string }> }> };
    };
    expect(bodyWa.to).toBe(telDueno);
    expect(bodyWa.type).toBe("template");
    expect(bodyWa.template.name).toBe("aviso_cobro_rechazado");
    expect(bodyWa.template.language.code).toBe("es_AR");
    expect(bodyWa.template.components[0]?.parameters[0]?.text).toBe("Almacén Norte");

    // Reenvío del mismo evento y un segundo evento de rechazo en el mismo ciclo de gracia: no spamea
    vi.setSystemTime(new Date(t0.getTime() + 2 * MS_DIA));
    const r2 = await postMpWebhook(
      ctx("http://x/api/billing/webhooks/mercadopago?type=subscription_authorized_payment&data.id=pay-wa-1", {
        method: "POST",
        headers: firmarHeadersMp("pay-wa-1"),
        body: { id: "evt-wa-1", type: "subscription_authorized_payment", data: { id: "pay-wa-1" } },
      }),
    );
    expect(r2.status).toBe(200);

    const r3 = await postMpWebhook(
      ctx("http://x/api/billing/webhooks/mercadopago?type=subscription_authorized_payment&data.id=pay-wa-2", {
        method: "POST",
        headers: firmarHeadersMp("pay-wa-2"),
        body: { id: "evt-wa-2", type: "subscription_authorized_payment", data: { id: "pay-wa-2" } },
      }),
    );
    expect(r3.status).toBe(200);

    const enviosWaTotal = llamadas.filter((l) => l.url.includes("graph.facebook.com"));
    expect(enviosWaTotal).toHaveLength(1);
    expect((await leerSuscripcionActiva(tenantId))?.fechaPrimerRechazo).toEqual(t0);
  });

  it("Slice 2: si falta plantilla aprobada o teléfono del Dueño, el webhook igual registra gracia sin fallar", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-01T10:00:00.000Z"));
    delete process.env.WHATSAPP_PLANTILLAS_APROBADAS;

    const tenantId = "t-sintpl-07";
    const preId = "pre-sintpl-07";
    control.tenants.set(tenantId, {
      id: tenantId,
      nombreComercio: "Kiosco Sin Tpl",
      slug: "kiosco-sin-tpl",
      estado: "activo",
      plan: "basico",
      moneda: "ARS",
      ownerGoogleSub: "sub-sintpl-07",
      esDemo: false,
    });
    await crearProveedorCobro().crearSuscripcion({
      tenantId,
      planId: "basico",
      origen: "mercadopago",
      proveedorRef: preId,
    });
    vincularPreaprobacionTenant(preId, tenantId, "basico");

    stubFetchMp({
      "payments/pay-sintpl": {
        id: "pay-sintpl",
        preapproval_id: preId,
        status: "rejected",
        status_detail: "cc_rejected_other_reason",
      },
    });

    const res = await postMpWebhook(
      ctx("http://x/api/billing/webhooks/mercadopago?type=payment&data.id=pay-sintpl", {
        method: "POST",
        headers: firmarHeadersMp("pay-sintpl"),
        body: { id: "evt-sintpl", type: "payment", data: { id: "pay-sintpl" } },
      }),
    );
    expect(res.status).toBe(200);
    const sub = await leerSuscripcionActiva(tenantId);
    expect(sub?.estadoCobro).toBe("gracia");
    expect(sub?.motivoRechazo).toBe("cc_rejected_other_reason");
  });

  it("Slice 3: cobro aprobado durante la gracia vuelve a activa, limpia rechazo y permite notificar en un ciclo futuro", async () => {
    vi.useFakeTimers();
    const t0 = new Date("2026-12-01T10:00:00.000Z");
    vi.setSystemTime(t0);

    process.env.WHATSAPP_PHONE_NUMBER_ID = "123456789";
    process.env.WHATSAPP_TOKEN = "wa-token-test";
    process.env.WHATSAPP_PLANTILLAS_APROBADAS = JSON.stringify({
      aviso_cobro_rechazado: "tpl_cobro_rechazado_01",
    });

    const tenantId = "t-reg-07";
    const preId = "pre-reg-07";
    const ownerSub = "sub-reg-07";
    const telDueno = "+5491155550799";
    control.tenants.set(tenantId, {
      id: tenantId,
      nombreComercio: "Ferretería Sur",
      slug: "ferreteria-sur",
      estado: "activo",
      plan: "plus",
      moneda: "ARS",
      ownerGoogleSub: ownerSub,
      esDemo: false,
    });
    control.botLinks.set(telDueno, {
      tenantId,
      googleSub: ownerSub,
      estado: "verificado",
    });
    await crearProveedorCobro().crearSuscripcion({
      tenantId,
      planId: "plus",
      origen: "mercadopago",
      proveedorRef: preId,
    });
    vincularPreaprobacionTenant(preId, tenantId, "plus");

    const llamadas = stubFetchMp({
      "authorized_payments/pay-reg-1": {
        id: "pay-reg-1",
        preapproval_id: preId,
        status: "rejected",
        status_detail: "cc_rejected_insufficient_amount",
      },
      "authorized_payments/pay-reg-ok": {
        id: "pay-reg-ok",
        preapproval_id: preId,
        status: "approved",
        transaction_amount: 15000,
        currency_id: "ARS",
      },
      "authorized_payments/pay-reg-2": {
        id: "pay-reg-2",
        preapproval_id: preId,
        status: "rejected",
        status_detail: "cc_rejected_call_for_authorize",
      },
    });

    await postMpWebhook(
      ctx("http://x/api/billing/webhooks/mercadopago?type=subscription_authorized_payment&data.id=pay-reg-1", {
        method: "POST",
        headers: firmarHeadersMp("pay-reg-1"),
        body: { id: "evt-reg-1", type: "subscription_authorized_payment", data: { id: "pay-reg-1" } },
      }),
    );
    expect((await leerSuscripcionActiva(tenantId))?.estadoCobro).toBe("gracia");

    // Día 3: llega cobro aprobado -> vuelve a activa y limpia rechazo
    vi.setSystemTime(new Date(t0.getTime() + 3 * MS_DIA));
    const rOk = await postMpWebhook(
      ctx("http://x/api/billing/webhooks/mercadopago?type=subscription_authorized_payment&data.id=pay-reg-ok", {
        method: "POST",
        headers: firmarHeadersMp("pay-reg-ok"),
        body: { id: "evt-reg-ok", type: "subscription_authorized_payment", data: { id: "pay-reg-ok" } },
      }),
    );
    expect(rOk.status).toBe(200);
    const subActiva = await leerSuscripcionActiva(tenantId);
    expect(subActiva?.estadoCobro).toBe("activa");
    expect(subActiva?.fechaPrimerRechazo).toBeNull();
    expect(subActiva?.motivoRechazo ?? null).toBeNull();

    // Un nuevo rechazo en el ciclo siguiente vuelve a enviar aviso
    const t2 = new Date(t0.getTime() + 33 * MS_DIA);
    vi.setSystemTime(t2);
    await postMpWebhook(
      ctx("http://x/api/billing/webhooks/mercadopago?type=subscription_authorized_payment&data.id=pay-reg-2", {
        method: "POST",
        headers: firmarHeadersMp("pay-reg-2"),
        body: { id: "evt-reg-2", type: "subscription_authorized_payment", data: { id: "pay-reg-2" } },
      }),
    );
    const subNuevoRechazo = await leerSuscripcionActiva(tenantId);
    expect(subNuevoRechazo?.estadoCobro).toBe("gracia");
    expect(subNuevoRechazo?.fechaPrimerRechazo).toEqual(t2);
    expect(subNuevoRechazo?.motivoRechazo).toBe("cc_rejected_call_for_authorize");
    expect(llamadas.filter((l) => l.url.includes("graph.facebook.com"))).toHaveLength(2);
  });

  it("Slice 3: evaluación diaria de mora pasa a solo lectura tras 7 días de gracia y regulariza con cobro aprobado", async () => {
    vi.useFakeTimers();
    const t0 = new Date("2026-12-01T10:00:00.000Z");
    vi.setSystemTime(t0);
    process.env.JOBS_SECRET = "job-secret-07";

    const tenantId = "t-mora-job-07";
    const preId = "pre-mora-job-07";
    const ownerSub = "sub-mora-job-07";
    control.tenants.set(tenantId, {
      id: tenantId,
      nombreComercio: "Kiosco Mora",
      slug: "kiosco-mora",
      estado: "activo",
      plan: "plus",
      moneda: "ARS",
      ownerGoogleSub: ownerSub,
      esDemo: false,
    });
    control.users.set(ownerSub, {
      googleSub: ownerSub,
      email: "dueno@kioscomora.test",
      nombre: "Dueño Mora",
      emailVerificado: true,
    });
    control.memberships.set(`m-${tenantId}-${ownerSub}`, {
      id: `m-${tenantId}-${ownerSub}`,
      tenantId,
      googleSub: ownerSub,
      rol: "dueno",
      permisos: [],
      estado: "activo",
    });
    await crearProveedorCobro().crearSuscripcion({
      tenantId,
      planId: "plus",
      origen: "mercadopago",
      proveedorRef: preId,
    });
    vincularPreaprobacionTenant(preId, tenantId, "plus");

    stubFetchMp({
      "authorized_payments/pay-mora-1": {
        id: "pay-mora-1",
        preapproval_id: preId,
        status: "rejected",
        status_detail: "cc_rejected_insufficient_amount",
      },
      "authorized_payments/pay-mora-ok": {
        id: "pay-mora-ok",
        preapproval_id: preId,
        status: "approved",
        transaction_amount: 15000,
        currency_id: "ARS",
      },
    });

    await postMpWebhook(
      ctx("http://x/api/billing/webhooks/mercadopago?type=subscription_authorized_payment&data.id=pay-mora-1", {
        method: "POST",
        headers: firmarHeadersMp("pay-mora-1"),
        body: { id: "evt-mora-1", type: "subscription_authorized_payment", data: { id: "pay-mora-1" } },
      }),
    );

    // Día 6: evaluación diaria NO suspende aún
    vi.setSystemTime(new Date(t0.getTime() + 6 * MS_DIA));
    const jobDia6 = await postMoraDiaria(
      ctx("http://x/api/jobs/mora-diaria", {
        method: "POST",
        headers: { "X-Job-Secret": "job-secret-07" },
      }),
    );
    expect(jobDia6.status).toBe(200);
    expect(control.tenants.get(tenantId)?.estado).toBe("activo");

    // Día 7: evaluación diaria suspende por mora (modo solo lectura) sin borrar datos
    vi.setSystemTime(new Date(t0.getTime() + 7 * MS_DIA));
    const jobDia7 = await postMoraDiaria(
      ctx("http://x/api/jobs/mora-diaria", {
        method: "POST",
        headers: { "X-Job-Secret": "job-secret-07" },
      }),
    );
    expect(jobDia7.status).toBe(200);
    const bodyJob7 = (await jobDia7.json()) as { aplicados: string[]; moraCobro: string[] };
    expect(bodyJob7.moraCobro).toContain(tenantId);
    expect(control.tenants.get(tenantId)?.estado).toBe("suspendido");
    expect(control.tenants.get(tenantId)?.suspensionTipo).toBe("mora");
    expect(await planIncluye(tenantId, "bot_consulta")).toMatchObject({ incluida: false });
    expect(await planIncluye(tenantId, "nucleo")).toMatchObject({ incluida: true });

    // Gate de datos: GET permitido (solo lectura), POST bloqueado con 403
    process.env.TENANT_MODE = "multi";
    const ahoraGate = new Date();
    const c = crearSesion({ googleSub: ownerSub, tenantId, ahora: ahoraGate });
    control.sessions.set(c.registro.idHash, {
      idHash: c.registro.idHash,
      googleSub: ownerSub,
      tenantId,
      expiraAt: c.registro.expiraAt,
      expiraAbsoluta: c.registro.expiraAbsoluta,
      lastSeenAt: ahoraGate.toISOString(),
      reauthAt: ahoraGate.toISOString(),
    });
    const cookie = cookieSesion(c.idPlano, c.registro.expiraAt, ahoraGate);
    const reqGet = new Request("http://x/api/products", {
      method: "GET",
      headers: { cookie },
    });
    const reqPost = new Request("http://x/api/products", {
      method: "POST",
      headers: { cookie },
    });
    expect(gateTenantDatos(reqGet, "/api/products")?.ok).toBe(true);
    const gatePost = gateTenantDatos(reqPost, "/api/products");
    expect(gatePost?.ok).toBe(false);
    if (gatePost && !gatePost.ok) {
      expect(gatePost.respuesta.status).toBe(403);
    }
    delete process.env.TENANT_MODE;

    // Llega cobro aprobado después de la mora -> vuelve a activa y reactiva el comercio
    const rOk = await postMpWebhook(
      ctx("http://x/api/billing/webhooks/mercadopago?type=subscription_authorized_payment&data.id=pay-mora-ok", {
        method: "POST",
        headers: firmarHeadersMp("pay-mora-ok"),
        body: { id: "evt-mora-ok", type: "subscription_authorized_payment", data: { id: "pay-mora-ok" } },
      }),
    );
    expect(rOk.status).toBe(200);
    expect((await leerSuscripcionActiva(tenantId))?.estadoCobro).toBe("activa");
    expect(control.tenants.get(tenantId)?.estado).toBe("activo");
    expect(control.tenants.get(tenantId)?.suspensionTipo).toBeUndefined();
    process.env.TENANT_MODE = "multi";
    expect(gateTenantDatos(reqPost, "/api/products")?.ok).toBe(true);
  });

  it("Bordes obligatorios: aislamiento de Tenant, rol Dueño vs Empleado y fallo de proveedor Meta", async () => {
    vi.useFakeTimers();
    const t0 = new Date("2026-12-01T10:00:00.000Z");
    vi.setSystemTime(t0);

    process.env.WHATSAPP_PHONE_NUMBER_ID = "123456789";
    process.env.WHATSAPP_TOKEN = "wa-token-test";
    process.env.WHATSAPP_PLANTILLAS_APROBADAS = JSON.stringify({
      aviso_cobro_rechazado: "tpl_cobro_rechazado_01",
    });
    process.env.JOBS_SECRET = "job-secret-07";

    const tenantA = "t-borde-a";
    const tenantB = "t-borde-b";
    const ownerA = "sub-owner-a";
    const empA = "sub-emp-a";
    await sembrarComercioSuscripcion({
      tenantId: tenantA,
      preapprovalId: "pre-borde-a",
      nombreComercio: "Comercio A",
      ownerSub: ownerA,
      telefonoDueno: "+5491155551111",
    });
    // Empleado vinculado por WhatsApp en tenant A: nunca debe recibir el aviso de cobro
    control.botLinks.set("+5491155552222", {
      tenantId: tenantA,
      googleSub: empA,
      estado: "verificado",
    });
    control.memberships.set(`m-${tenantA}-${empA}`, {
      id: `m-${tenantA}-${empA}`,
      tenantId: tenantA,
      googleSub: empA,
      rol: "empleado",
      permisos: [],
      estado: "activo",
    });

    await sembrarComercioSuscripcion({
      tenantId: tenantB,
      preapprovalId: "pre-borde-b",
      nombreComercio: "Comercio B",
      ownerSub: "sub-owner-b",
      telefonoDueno: "+5491155553333",
    });

    let falloMeta = true;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = typeof input === "string" ? input : input.toString();
        if (url.includes("authorized_payments/pay-borde-1") || url.includes("authorized_payments/pay-borde-2")) {
          return new Response(
            JSON.stringify({
              id: "pay-borde",
              preapproval_id: "pre-borde-a",
              status: "rejected",
              status_detail: "cc_rejected_insufficient_amount",
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          );
        }
        if (url.includes("graph.facebook.com")) {
          if (falloMeta) {
            return new Response(JSON.stringify({ error: "meta_down" }), { status: 500 });
          }
          return new Response(JSON.stringify({ messages: [{ id: "wamid.ok" }] }), { status: 200 });
        }
        return new Response("{}", { status: 404 });
      }),
    );

    // Fallo de Meta en primer rechazo: webhook responde 200, guarda gracia y no marca aviso enviado
    const r1 = await postMpWebhook(
      ctx("http://x/api/billing/webhooks/mercadopago?type=subscription_authorized_payment&data.id=pay-borde-1", {
        method: "POST",
        headers: firmarHeadersMp("pay-borde-1"),
        body: { id: "evt-borde-1", type: "subscription_authorized_payment", data: { id: "pay-borde-1" } },
      }),
    );
    expect(r1.status).toBe(200);
    expect((await leerSuscripcionActiva(tenantA))?.estadoCobro).toBe("gracia");
    expect((await leerSuscripcionActiva(tenantA))?.avisoRechazoEnviado).toBeFalsy();

    // Aislamiento: tenantB sigue activa
    expect((await leerSuscripcionActiva(tenantB))?.estadoCobro).toBe("activa");

    // Reintento cuando Meta se recupera: envía al Dueño (no al Empleado)
    falloMeta = false;
    const r2 = await postMpWebhook(
      ctx("http://x/api/billing/webhooks/mercadopago?type=subscription_authorized_payment&data.id=pay-borde-2", {
        method: "POST",
        headers: firmarHeadersMp("pay-borde-2"),
        body: { id: "evt-borde-2", type: "subscription_authorized_payment", data: { id: "pay-borde-2" } },
      }),
    );
    expect(r2.status).toBe(200);
    expect((await leerSuscripcionActiva(tenantA))?.avisoRechazoEnviado).toBe(true);

    // Día 7: mora suspende solo a tenantA; tenantB sigue activo
    vi.setSystemTime(new Date(t0.getTime() + 7 * MS_DIA));
    await postMoraDiaria(
      ctx("http://x/api/jobs/mora-diaria", {
        method: "POST",
        headers: { "X-Job-Secret": "job-secret-07" },
      }),
    );
    expect(control.tenants.get(tenantA)?.estado).toBe("suspendido");
    expect(control.tenants.get(tenantB)?.estado).toBe("activo");

    // Permisos por rol en solo lectura: Dueño ve MENSAJE_SUSPENDIDO, Empleado ve MENSAJE_SUSPENDIDO_NEUTRO
    process.env.TENANT_MODE = "multi";
    const ahoraGate = new Date();
    const sDueno = crearSesion({ googleSub: ownerA, tenantId: tenantA, ahora: ahoraGate });
    const sEmp = crearSesion({ googleSub: empA, tenantId: tenantA, ahora: ahoraGate });
    control.sessions.set(sDueno.registro.idHash, {
      idHash: sDueno.registro.idHash,
      googleSub: ownerA,
      tenantId: tenantA,
      expiraAt: sDueno.registro.expiraAt,
      expiraAbsoluta: sDueno.registro.expiraAbsoluta,
      lastSeenAt: ahoraGate.toISOString(),
      reauthAt: ahoraGate.toISOString(),
    });
    control.sessions.set(sEmp.registro.idHash, {
      idHash: sEmp.registro.idHash,
      googleSub: empA,
      tenantId: tenantA,
      expiraAt: sEmp.registro.expiraAt,
      expiraAbsoluta: sEmp.registro.expiraAbsoluta,
      lastSeenAt: ahoraGate.toISOString(),
      reauthAt: ahoraGate.toISOString(),
    });

    const gDueno = gateTenantDatos(
      new Request("http://x/api/products", {
        method: "POST",
        headers: { cookie: cookieSesion(sDueno.idPlano, sDueno.registro.expiraAt, ahoraGate) },
      }),
      "/api/products",
    );
    const gEmp = gateTenantDatos(
      new Request("http://x/api/products", {
        method: "POST",
        headers: { cookie: cookieSesion(sEmp.idPlano, sEmp.registro.expiraAt, ahoraGate) },
      }),
      "/api/products",
    );
    expect(gDueno?.ok).toBe(false);
    expect(gEmp?.ok).toBe(false);
    if (gDueno && !gDueno.ok) {
      expect(((await gDueno.respuesta.json()) as { error: string }).error).toBe(MENSAJE_SUSPENDIDO);
    }
    if (gEmp && !gEmp.ok) {
      expect(((await gEmp.respuesta.json()) as { error: string }).error).toBe(MENSAJE_SUSPENDIDO_NEUTRO);
    }
  });
});
