import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it } from "vitest";
import { ctx } from "./helpers/ctx.js";
import { control, resetStore, type ControlTenant } from "../src/lib/store.js";
import { adminStore, resetAdmin } from "../src/lib/admin-store.js";
import { crearSesion } from "../src/modules/auth/sesiones.js";
import { crearAlmacenSuscripciones } from "../src/lib/repos/_almacen.js";
import { GET as GETTenants } from "../src/pages/api/admin/tenants.js";
import { POST as POSTExtenderPrueba } from "../src/pages/api/admin/tenants/extender-prueba.js";
import { esPruebaVencida } from "../src/modules/planes/prueba.js";
import { fechaAR, sumarDiasAR, type FechaAR } from "../src/lib/fecha-ar.js";
import {
  contarEstadosAdmin,
  estadoComercioAdmin,
} from "../src/modules/admin/suscripcion-vista.js";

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
    plan: "basico",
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

const HOY = "2026-12-14" as FechaAR;

describe("Ticket 08 (Slice 1): etiqueta Prueba vencida en Panel admin", () => {
  it("muestra 'Prueba vencida' para comercio real activo con trialHasta pasado y sin suscripción paga", () => {
    const badge = estadoComercioAdmin(
      {
        estado: "activo",
        es_demo: false,
        vencimiento: "2026-12-10T15:00:00.000Z",
        suscripcion: { estado_cobro: "prueba" },
      },
      HOY,
    );
    expect(badge).toEqual({ label: "Prueba vencida", cls: "warn" });
  });

  it("no confunde Prueba vencida con mora cuando la suscripción está en mora", () => {
    const badge = estadoComercioAdmin(
      {
        estado: "activo",
        es_demo: false,
        vencimiento: "2026-12-10T15:00:00.000Z",
        suscripcion: { estado_cobro: "mora" },
      },
      HOY,
    );
    expect(badge.label).toContain("En gracia");
  });

  it("muestra Activo si tiene suscripción activa aunque trialHasta sea pasado", () => {
    const badge = estadoComercioAdmin(
      {
        estado: "activo",
        es_demo: false,
        vencimiento: "2026-12-10T15:00:00.000Z",
        suscripcion: { estado_cobro: "activa" },
      },
      HOY,
    );
    expect(badge).toEqual({ label: "Activo", cls: "ok" });
  });

  it("no cuenta Prueba vencida dentro de En gracia en los contadores", () => {
    const conteo = contarEstadosAdmin(
      [
        {
          id: "t-pv",
          nombre: "PV",
          slug: "pv",
          estado: "activo",
          es_demo: false,
          vencimiento: "2026-12-10T15:00:00.000Z",
          suscripcion: { estado_cobro: "prueba" },
        },
        {
          id: "t-mora",
          nombre: "Mora",
          slug: "mora",
          estado: "activo",
          es_demo: false,
          vencimiento: "2026-12-10T15:00:00.000Z",
          suscripcion: { estado_cobro: "mora" },
        },
        {
          id: "t-ok",
          nombre: "OK",
          slug: "ok",
          estado: "activo",
          es_demo: false,
          vencimiento: "2026-12-20T15:00:00.000Z",
          suscripcion: { estado_cobro: "prueba" },
        },
      ],
      HOY,
    );
    expect(conteo).toEqual({ activos: 1, gracia: 1, suspendidos: 0, pruebaVencida: 1 });
  });

  it("maneja estado vacío sin errores", () => {
    expect(contarEstadosAdmin([], HOY)).toEqual({
      activos: 0,
      gracia: 0,
      suspendidos: 0,
      pruebaVencida: 0,
    });
  });
});

describe("Ticket 08 (Slice 2): GET /api/admin/tenants expone es_demo y prueba_vencida", () => {
  it("marca prueba_vencida=true solo para comercio real activo con trialHasta vencido", async () => {
    const hoy = fechaAR();
    const ayer = `${sumarDiasAR(hoy, -1)}T15:00:00.000Z`;
    const manana = `${sumarDiasAR(hoy, 1)}T15:00:00.000Z`;

    sembrarTenant("t-vencido", { trialHasta: ayer, esDemo: false });
    sembrarTenant("t-vigente", { trialHasta: manana, esDemo: false });
    sembrarTenant("t-demo", { trialHasta: ayer, esDemo: true });

    const plano = adminSesion("admin-1");
    const res = (await GETTenants(
      ctx("http://x/api/admin/tenants", { headers: { cookie: `__Host-sesion=${plano}` } }),
    )) as Response;
    expect(res.status).toBe(200);
    const body = (await res.json()) as { tenants: Array<Record<string, unknown>> };
    const porId = new Map(body.tenants.map((t) => [t["id"], t]));

    expect(porId.get("t-vencido")).toMatchObject({ es_demo: false, prueba_vencida: true });
    expect(porId.get("t-vigente")).toMatchObject({ es_demo: false, prueba_vencida: false });
    expect(porId.get("t-demo")).toMatchObject({ es_demo: true, prueba_vencida: false });
  });
});

describe("Ticket 08 (Slice 3): POST /api/admin/tenants/extender-prueba", () => {
  it("rechaza operador fuera de allowlist con 403", async () => {
    sembrarTenant("t-1");
    const plano = adminSesion("no-admin");
    const res = (await POSTExtenderPrueba(
      ctx("http://x/api/admin/tenants/extender-prueba", {
        method: "POST",
        headers: { "content-type": "application/json", cookie: `__Host-sesion=${plano}` },
        body: JSON.stringify({ tenant_id: "t-1", dias: 7, motivo: "Extensión comercial" }),
      }),
    )) as Response;
    expect(res.status).toBe(403);
  });

  it("valida rango razonable de días y motivo obligatorio (422)", async () => {
    sembrarTenant("t-1");
    const plano = adminSesion("admin-1");

    for (const payload of [
      { tenant_id: "t-1", dias: 0, motivo: "Corto" },
      { tenant_id: "t-1", dias: 91, motivo: "Muy largo" },
      { tenant_id: "t-1", dias: 7, motivo: "   " },
    ]) {
      const res = (await POSTExtenderPrueba(
        ctx("http://x/api/admin/tenants/extender-prueba", {
          method: "POST",
          headers: { "content-type": "application/json", cookie: `__Host-sesion=${plano}` },
          body: JSON.stringify(payload),
        }),
      )) as Response;
      expect(res.status).toBe(422);
    }
  });

  it("rechaza con 409 si el comercio está en estado baja", async () => {
    const hoy = fechaAR();
    sembrarTenant("t-baja", {
      estado: "baja",
      trialHasta: `${sumarDiasAR(hoy, -35)}T15:00:00.000Z`,
    });
    const plano = adminSesion("admin-1");
    const res = (await POSTExtenderPrueba(
      ctx("http://x/api/admin/tenants/extender-prueba", {
        method: "POST",
        headers: { "content-type": "application/json", cookie: `__Host-sesion=${plano}` },
        body: JSON.stringify({ tenant_id: "t-baja", dias: 7, motivo: "Reintento" }),
      }),
    )) as Response;
    expect(res.status).toBe(409);
  });

  it("extiende trialHasta desde hoy si estaba vencida, audita el cambio y desbloquea de inmediato", async () => {
    const hoy = fechaAR();
    const anterior = `${sumarDiasAR(hoy, -5)}T15:00:00.000Z`;
    sembrarTenant("t-pv", { trialHasta: anterior, esDemo: false });
    expect(esPruebaVencida({ esDemo: false, trialHasta: anterior, estadoCobro: null })).toBe(true);

    const plano = adminSesion("admin-1");
    const res = (await POSTExtenderPrueba(
      ctx("http://x/api/admin/tenants/extender-prueba", {
        method: "POST",
        headers: { "content-type": "application/json", cookie: `__Host-sesion=${plano}` },
        body: JSON.stringify({
          tenant_id: "t-pv",
          dias: 7,
          motivo: "Cliente pidió unos días más para probar",
        }),
      }),
    )) as Response;
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    const esperadaAR = sumarDiasAR(hoy, 7);
    expect(body).toMatchObject({
      tenant_id: "t-pv",
      fecha_anterior: anterior,
      nueva_fecha: esperadaAR,
      dias: 7,
      prueba_vencida: false,
    });

    const tenantActualizado = control.tenants.get("t-pv");
    expect(tenantActualizado?.trialHasta).toBe(`${esperadaAR}T15:00:00.000Z`);
    expect(
      esPruebaVencida({
        esDemo: false,
        trialHasta: tenantActualizado?.trialHasta,
        estadoCobro: null,
      }),
    ).toBe(false);

    const acto = adminStore.actos.find((a) => a.actoKind === "prueba_extendida");
    expect(acto).toBeDefined();
    expect(acto?.actorGoogleSub).toBe("admin-1");
    expect(acto?.tenantId).toBe("t-pv");
    expect(acto?.detalle).toMatchObject({
      kind: "prueba_extendida",
      tenantId: "t-pv",
      fechaAnterior: anterior,
      nuevaFecha: `${esperadaAR}T15:00:00.000Z`,
      dias: 7,
      motivo: "Cliente pidió unos días más para probar",
    });
  });

  it("suma días sobre trialHasta cuando todavía está vigente", async () => {
    const hoy = fechaAR();
    const vigente = `${sumarDiasAR(hoy, 3)}T15:00:00.000Z`;
    sembrarTenant("t-vig", { trialHasta: vigente, esDemo: false });

    const plano = adminSesion("admin-1");
    const res = (await POSTExtenderPrueba(
      ctx("http://x/api/admin/tenants/extender-prueba", {
        method: "POST",
        headers: { "content-type": "application/json", cookie: `__Host-sesion=${plano}` },
        body: JSON.stringify({ tenant_id: "t-vig", dias: 10, motivo: "Bonificación" }),
      }),
    )) as Response;
    expect(res.status).toBe(200);
    const esperadaAR = sumarDiasAR(hoy, 13);
    expect(control.tenants.get("t-vig")?.trialHasta).toBe(`${esperadaAR}T15:00:00.000Z`);
  });

  it("responde 404 si el tenant no existe", async () => {
    const plano = adminSesion("admin-1");
    const res = (await POSTExtenderPrueba(
      ctx("http://x/api/admin/tenants/extender-prueba", {
        method: "POST",
        headers: { "content-type": "application/json", cookie: `__Host-sesion=${plano}` },
        body: JSON.stringify({ tenant_id: "inexistente", dias: 7, motivo: "Prueba" }),
      }),
    )) as Response;
    expect(res.status).toBe(404);
  });

  it("revierte trialHasta y responde 503 si falla la persistencia con CONTROL_DATABASE_URL", async () => {
    const hoy = fechaAR();
    const anterior = `${sumarDiasAR(hoy, -2)}T15:00:00.000Z`;
    sembrarTenant("t-db-err", { trialHasta: anterior, esDemo: false });
    process.env.CONTROL_DATABASE_URL = "postgres://127.0.0.1:1/invalido";
    try {
      const plano = adminSesion("admin-1");
      const res = (await POSTExtenderPrueba(
        ctx("http://x/api/admin/tenants/extender-prueba", {
          method: "POST",
          headers: { "content-type": "application/json", cookie: `__Host-sesion=${plano}` },
          body: JSON.stringify({ tenant_id: "t-db-err", dias: 7, motivo: "Fallo DB" }),
        }),
      )) as Response;
      expect(res.status).toBe(503);
      expect(control.tenants.get("t-db-err")?.trialHasta).toBe(anterior);
      expect(adminStore.actos.find((a) => a.actoKind === "prueba_extendida")).toBeUndefined();
    } finally {
      delete process.env.CONTROL_DATABASE_URL;
    }
  });
});

describe("Ticket 08 (Slice 4): cableado en src/pages/admin.astro", () => {
  const html = readFileSync("src/pages/admin.astro", "utf8");

  it("usa estadoComercioAdmin y contarEstadosAdmin para separar Prueba vencida de mora", () => {
    expect(html).toContain("estadoComercioAdmin");
    expect(html).toContain("contarEstadosAdmin");
  });

  it("incluye acción y formulario de extensión de prueba hacia /api/admin/tenants/extender-prueba", () => {
    expect(html).toContain('data-abrir="extender_prueba"');
    expect(html).toContain('id="form-extender-prueba"');
    expect(html).toContain("/api/admin/tenants/extender-prueba");
  });
});
