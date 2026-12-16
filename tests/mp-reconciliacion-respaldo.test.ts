import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ctx } from "./helpers/ctx.js";
import { control, resetStore } from "../src/lib/store.js";
import { adminStore, resetAdmin } from "../src/lib/admin-store.js";
import { crearSesion } from "../src/modules/auth/sesiones.js";
import {
  crearProveedorCobro,
  leerSuscripcionActiva,
  olvidarPlanesEnMemoria,
  vincularPreaprobacionTenant,
} from "../src/lib/repos/planes.js";
import { olvidarEventosMpEnMemoria } from "../src/lib/repos/mp-webhooks.js";
import {
  actualizarProspectoBot,
  obtenerProspectoPorTelefono,
  registrarOActualizarProspecto,
} from "../src/lib/repos/prospectos.js";
import { POST as postReconciliarMp } from "../src/pages/api/jobs/reconciliar-mp.js";
import { POST as postSincronizarMp } from "../src/pages/api/admin/tenants/sincronizar-mp.js";

const JOB_SECRET = "job-secret-test";
const MP_TOKEN = "mp-access-token";
const ADMIN_SUB = "admin-mp-sync";

function adminCookieHeader(sub: string, conReauth = true): Record<string, string> {
  const ahora = new Date();
  const c = crearSesion({ googleSub: sub, tenantId: null, ahora });
  control.sessions.set(c.registro.idHash, {
    idHash: c.registro.idHash,
    googleSub: sub,
    tenantId: null,
    expiraAt: c.registro.expiraAt,
    expiraAbsoluta: c.registro.expiraAbsoluta,
    lastSeenAt: ahora.toISOString(),
    reauthAt: conReauth ? ahora.toISOString() : undefined,
  });
  return { cookie: `__Host-sesion=${c.idPlano}` };
}

describe("08: Reconciliación de respaldo MP — POST /api/jobs/reconciliar-mp", () => {
  beforeEach(() => {
    resetStore();
    resetAdmin();
    olvidarPlanesEnMemoria();
    olvidarEventosMpEnMemoria();
    process.env.JOBS_SECRET = JOB_SECRET;
    process.env.MP_ACCESS_TOKEN = MP_TOKEN;
    process.env.ADMIN_ALLOWLIST_SUBS = ADMIN_SUB;
    delete process.env.CONTROL_DATABASE_URL;
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    delete process.env.JOBS_SECRET;
    delete process.env.MP_ACCESS_TOKEN;
    delete process.env.ADMIN_ALLOWLIST_SUBS;
  });

  it("rechaza con 403 cuando falta o es inválido X-Job-Secret", async () => {
    const res = await postReconciliarMp(
      ctx("https://app.test/api/jobs/reconciliar-mp", { method: "POST" }),
    );
    expect(res.status).toBe(403);

    const resBad = await postReconciliarMp(
      ctx("https://app.test/api/jobs/reconciliar-mp", {
        method: "POST",
        headers: { "X-Job-Secret": "otro" },
      }),
    );
    expect(resBad.status).toBe(403);
  });

  it("reconcilia pendiente y gracia (sin cambios, autorizada/activa, rechazada/cancelada) y continúa ante fallo de red", async () => {
    control.tenants.set("t-pend-sin-cambio", {
      id: "t-pend-sin-cambio",
      slug: "pend-sin-cambio",
      nombreComercio: "Sin Cambio",
      plan: "basico",
      estado: "activo",
      moneda: "ARS",
      ownerGoogleSub: "dueno-1",
      esDemo: false,
    });
    control.tenants.set("t-gracia-ok", {
      id: "t-gracia-ok",
      slug: "gracia-ok",
      nombreComercio: "Gracia OK",
      plan: "plus",
      estado: "activo",
      moneda: "ARS",
      ownerGoogleSub: "dueno-1",
      esDemo: false,
    });
    control.tenants.set("t-pend-rechazada", {
      id: "t-pend-rechazada",
      slug: "pend-rechazada",
      nombreComercio: "Pend Rechazada",
      plan: "basico",
      estado: "activo",
      moneda: "ARS",
      ownerGoogleSub: "dueno-1",
      esDemo: false,
    });
    control.tenants.set("t-gracia-red", {
      id: "t-gracia-red",
      slug: "gracia-red",
      nombreComercio: "Gracia Red",
      plan: "basico",
      estado: "activo",
      moneda: "ARS",
      ownerGoogleSub: "dueno-1",
      esDemo: false,
    });

    const cobro = crearProveedorCobro();
    await cobro.crearSuscripcion({
      tenantId: "t-pend-sin-cambio",
      planId: "basico",
      origen: "mercadopago",
      estadoCobro: "pendiente",
      proveedorRef: "pre-pend-1",
    });
    vincularPreaprobacionTenant("pre-pend-1", "t-pend-sin-cambio", "basico");

    await cobro.crearSuscripcion({
      tenantId: "t-gracia-ok",
      planId: "plus",
      origen: "mercadopago",
      estadoCobro: "gracia",
      proveedorRef: "pre-gracia-ok",
    });
    vincularPreaprobacionTenant("pre-gracia-ok", "t-gracia-ok", "plus");

    await cobro.crearSuscripcion({
      tenantId: "t-pend-rechazada",
      planId: "basico",
      origen: "mercadopago",
      estadoCobro: "pendiente",
      proveedorRef: "pre-rechazada",
    });
    vincularPreaprobacionTenant("pre-rechazada", "t-pend-rechazada", "basico");

    await cobro.crearSuscripcion({
      tenantId: "t-gracia-red",
      planId: "basico",
      origen: "mercadopago",
      estadoCobro: "gracia",
      proveedorRef: "pre-red",
    });
    vincularPreaprobacionTenant("pre-red", "t-gracia-red", "basico");

    vi.stubGlobal("fetch", async (url: string) => {
      if (url.endsWith("/pre-pend-1")) {
        return Response.json({ id: "pre-pend-1", status: "pending", external_reference: "t-pend-sin-cambio" });
      }
      if (url.endsWith("/pre-gracia-ok")) {
        return Response.json({
          id: "pre-gracia-ok",
          status: "authorized",
          external_reference: "t-gracia-ok",
          reason: "Plan plus",
        });
      }
      if (url.endsWith("/pre-rechazada")) {
        return Response.json({
          id: "pre-rechazada",
          status: "cancelled",
          external_reference: "t-pend-rechazada",
        });
      }
      if (url.endsWith("/pre-red")) {
        throw new Error("ECONNRESET");
      }
      return new Response("not found", { status: 404 });
    });

    const res = await postReconciliarMp(
      ctx("https://app.test/api/jobs/reconciliar-mp", {
        method: "POST",
        headers: { "X-Job-Secret": JOB_SECRET },
      }),
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      procesadas: number;
      actualizadas: number;
      sin_cambios: number;
      fallos: Array<{ preapproval_id: string; motivo: string }>;
    };

    expect(body.procesadas).toBe(4);
    expect(body.actualizadas).toBe(2);
    expect(body.sin_cambios).toBe(1);
    expect(body.fallos).toEqual([{ preapproval_id: "pre-red", motivo: "red" }]);

    expect((await leerSuscripcionActiva("t-pend-sin-cambio"))?.estadoCobro).toBe("pendiente");
    expect((await leerSuscripcionActiva("t-gracia-ok"))?.estadoCobro).toBe("activa");
    expect(await leerSuscripcionActiva("t-pend-rechazada")).toBeNull();
    expect((await leerSuscripcionActiva("t-gracia-red"))?.estadoCobro).toBe("gracia");
  });

  it("reconcilia un prospecto pendiente de preapproval cuando MP ya lo autorizó y es idempotente", async () => {
    await registrarOActualizarProspecto({ telefonoE164: "+5491155551234" });
    await actualizarProspectoBot({
      telefonoE164: "+5491155551234",
      patch: {
        estado: "link_mp_enviado",
        nombre: "Kiosco Sol",
        rubro: "kiosco",
        planElegido: "plus",
        email: "sol@kiosco.test",
        preapprovalId: "pre-prosp-1",
      },
    });

    vi.stubGlobal("fetch", async (url: string) => {
      if (url.endsWith("/pre-prosp-1")) {
        return Response.json({
          id: "pre-prosp-1",
          status: "authorized",
          reason: "Plan plus",
          auto_recurring: { transaction_amount: 25000, currency_id: "ARS" },
        });
      }
      return new Response("not found", { status: 404 });
    });

    const res = await postReconciliarMp(
      ctx("https://app.test/api/jobs/reconciliar-mp", {
        method: "POST",
        headers: { "X-Job-Secret": JOB_SECRET },
      }),
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as { procesadas: number; actualizadas: number; fallos: unknown[] };
    expect(body).toEqual({ procesadas: 1, actualizadas: 1, sin_cambios: 0, fallos: [] });

    const prospecto = await obtenerProspectoPorTelefono("+5491155551234");
    expect(prospecto?.tenantId).toBeTruthy();
    expect((await leerSuscripcionActiva(prospecto!.tenantId!))?.estadoCobro).toBe("prueba");

    // Segunda corrida: ya no aparece pendiente de reclamo ni en gracia
    const res2 = await postReconciliarMp(
      ctx("https://app.test/api/jobs/reconciliar-mp", {
        method: "POST",
        headers: { "X-Job-Secret": JOB_SECRET },
      }),
    );
    expect(res2.status).toBe(200);
    expect(await res2.json()).toEqual({ procesadas: 0, actualizadas: 0, sin_cambios: 0, fallos: [] });
  });
});

describe("08: Reconciliación manual MP — POST /api/admin/tenants/sincronizar-mp", () => {
  beforeEach(() => {
    resetStore();
    resetAdmin();
    olvidarPlanesEnMemoria();
    olvidarEventosMpEnMemoria();
    process.env.MP_ACCESS_TOKEN = MP_TOKEN;
    process.env.ADMIN_ALLOWLIST_SUBS = ADMIN_SUB;
    delete process.env.CONTROL_DATABASE_URL;
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    delete process.env.MP_ACCESS_TOKEN;
    delete process.env.ADMIN_ALLOWLIST_SUBS;
  });

  it("exige allowlist (403) y reauth reciente (401)", async () => {
    const res403 = await postSincronizarMp(
      ctx("https://app.test/api/admin/tenants/sincronizar-mp", {
        method: "POST",
        headers: adminCookieHeader("otro-sub"),
        body: { tenant_id: "t-1" },
      }),
    );
    expect(res403.status).toBe(403);

    const res401 = await postSincronizarMp(
      ctx("https://app.test/api/admin/tenants/sincronizar-mp", {
        method: "POST",
        headers: adminCookieHeader(ADMIN_SUB, false),
        body: { tenant_id: "t-1" },
      }),
    );
    expect(res401.status).toBe(401);
    const body401 = (await res401.json()) as { codigo?: string };
    expect(body401.codigo).toBe("reauth_requerida");
  });

  it("responde 404 para tenant desconocido, 409 sin suscripción MP y 503 sin credenciales MP", async () => {
    const headers = adminCookieHeader(ADMIN_SUB, true);

    const r404 = await postSincronizarMp(
      ctx("https://app.test/api/admin/tenants/sincronizar-mp", {
        method: "POST",
        headers,
        body: { tenant_id: "t-inexistente" },
      }),
    );
    expect(r404.status).toBe(404);

    control.tenants.set("t-sin-mp", {
      id: "t-sin-mp",
      slug: "sin-mp",
      nombreComercio: "Sin MP",
      plan: "basico",
      estado: "activo",
      moneda: "ARS",
      ownerGoogleSub: "dueno-1",
      esDemo: false,
    });
    const r409 = await postSincronizarMp(
      ctx("https://app.test/api/admin/tenants/sincronizar-mp", {
        method: "POST",
        headers,
        body: { tenant_id: "t-sin-mp" },
      }),
    );
    expect(r409.status).toBe(409);

    const cobro = crearProveedorCobro();
    await cobro.crearSuscripcion({
      tenantId: "t-sin-mp",
      planId: "basico",
      origen: "mercadopago",
      estadoCobro: "pendiente",
      proveedorRef: "pre-sin-cred",
    });
    delete process.env.MP_ACCESS_TOKEN;
    const r503 = await postSincronizarMp(
      ctx("https://app.test/api/admin/tenants/sincronizar-mp", {
        method: "POST",
        headers,
        body: { tenant_id: "t-sin-mp" },
      }),
    );
    expect(r503.status).toBe(503);
    expect(await r503.json()).toMatchObject({ motivo: "sin_credenciales" });
  });

  it("sincroniza con MP (sin cambios, autorizada/activa, rechazada y fallo de red) y registra en admin_audit_log", async () => {
    control.tenants.set("t-sync-1", {
      id: "t-sync-1",
      slug: "sync-1",
      nombreComercio: "Sync 1",
      plan: "plus",
      estado: "activo",
      moneda: "ARS",
      ownerGoogleSub: "dueno-1",
      esDemo: false,
    });
    const cobro = crearProveedorCobro();
    await cobro.crearSuscripcion({
      tenantId: "t-sync-1",
      planId: "plus",
      origen: "mercadopago",
      estadoCobro: "gracia",
      proveedorRef: "pre-sync-1",
    });
    vincularPreaprobacionTenant("pre-sync-1", "t-sync-1", "plus");

    let modo: "pending" | "authorized" | "cancelled" | "red" = "pending";
    vi.stubGlobal("fetch", async () => {
      if (modo === "red") throw new Error("network down");
      return Response.json({
        id: "pre-sync-1",
        status: modo,
        external_reference: "t-sync-1",
        reason: "Plan plus",
      });
    });

    const headers = adminCookieHeader(ADMIN_SUB, true);

    // 1) Sin cambios (pending)
    const rPend = await postSincronizarMp(
      ctx("https://app.test/api/admin/tenants/sincronizar-mp", {
        method: "POST",
        headers,
        body: { tenant_id: "t-sync-1" },
      }),
    );
    expect(rPend.status).toBe(200);
    expect((await leerSuscripcionActiva("t-sync-1"))?.estadoCobro).toBe("gracia");

    // 2) Transición a autorizada/activa
    modo = "authorized";
    const rAuth = await postSincronizarMp(
      ctx("https://app.test/api/admin/tenants/sincronizar-mp", {
        method: "POST",
        headers,
        body: { tenant_id: "t-sync-1" },
      }),
    );
    expect(rAuth.status).toBe(200);
    expect((await leerSuscripcionActiva("t-sync-1"))?.estadoCobro).toBe("activa");

    // 3) Fallo de red
    modo = "red";
    const rRed = await postSincronizarMp(
      ctx("https://app.test/api/admin/tenants/sincronizar-mp", {
        method: "POST",
        headers,
        body: { tenant_id: "t-sync-1" },
      }),
    );
    expect(rRed.status).toBe(502);
    expect(await rRed.json()).toMatchObject({ motivo: "red" });

    // 4) Transición a rechazada/cancelada
    modo = "cancelled";
    const rCancel = await postSincronizarMp(
      ctx("https://app.test/api/admin/tenants/sincronizar-mp", {
        method: "POST",
        headers,
        body: { tenant_id: "t-sync-1" },
      }),
    );
    expect(rCancel.status).toBe(200);
    expect(await leerSuscripcionActiva("t-sync-1")).toBeNull();

    const actosSync = adminStore.actos.filter((a) => a.actoKind === "mp_sincronizado");
    expect(actosSync.length).toBe(3);
    expect(actosSync.map((a) => (a.detalle as { estadoMp: string }).estadoMp)).toEqual([
      "pending",
      "authorized",
      "cancelled",
    ]);
  });

  it("cablea el botón Sincronizar con MP en src/pages/admin.astro", () => {
    const html = readFileSync("src/pages/admin.astro", "utf8");
    expect(html).toContain('id="btn-sincronizar-mp"');
    expect(html).toContain("Sincronizar con MP");
    expect(html).toContain("/api/admin/tenants/sincronizar-mp");
  });
});
