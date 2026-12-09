import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ctx } from "./helpers/ctx.js";
import { control, resetStore } from "../src/lib/store.js";
import { crearSesion } from "../src/modules/auth/sesiones.js";
import { PLANES_ARS, planDe } from "../src/modules/planes/catalogo.js";
import {
  crearProveedorCobro,
  leerCatalogo,
  olvidarPlanesEnMemoria,
  planIncluye,
} from "../src/lib/repos/planes.js";
import { POST as postSuscribir } from "../src/pages/api/plan/suscribir.js";
import { GET as getResumen } from "../src/pages/api/plan/resumen.js";

const AHORA_MS = Date.parse("2026-11-21T12:00:00.000Z");

function singleSinDb() {
  delete process.env.TENANT_MODE;
  delete process.env.TENANT_DATABASE_URL;
  delete process.env["TENANT_DATABASE_URL_tenant-a"];
  delete process.env["TENANT_DATABASE_URL_tenant-b"];
}

function comercio() {
  control.tenants.set("t-1", {
    id: "t-1",
    nombreComercio: "Kiosco",
    slug: "kiosco",
    estado: "activo",
    plan: "base",
    moneda: "ARS",
    ownerGoogleSub: "g-1",
    esDemo: false,
  });
  control.users.set("g-1", {
    googleSub: "g-1",
    email: "dueno@test.com",
    emailVerificado: true,
  });
  control.memberships.set("m-1", {
    id: "m-1",
    tenantId: "t-1",
    googleSub: "g-1",
    rol: "dueno",
    permisos: [],
    estado: "activo",
  });
}

function sesion(sub: string, tenantId: string | null): string {
  const ahora = new Date(AHORA_MS);
  const c = crearSesion({ googleSub: sub, tenantId, ahora });
  control.sessions.set(c.registro.idHash, {
    idHash: c.registro.idHash,
    googleSub: sub,
    tenantId,
    expiraAt: c.registro.expiraAt,
    expiraAbsoluta: c.registro.expiraAbsoluta,
    lastSeenAt: ahora.toISOString(),
  });
  return c.idPlano;
}

describe("Ticket 01: catálogo de planes en ARS y cupos WhatsApp", () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: AHORA_MS, toFake: ["Date"] });
    singleSinDb();
    resetStore();
    olvidarPlanesEnMemoria();
    process.env.MP_ACCESS_TOKEN = "mp-test-token";
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    delete process.env.MP_ACCESS_TOKEN;
  });

  it("PLANES_ARS expone Básico/Plus/Pro con precios 20000/30000/40000 ARS y cupos WhatsApp 0/50/150", () => {
    expect(PLANES_ARS.map((p) => p.id)).toEqual(["basico", "plus", "pro"]);
    expect(PLANES_ARS.map((p) => p.precioMensualArs)).toEqual([20000, 30000, 40000]);
    expect(PLANES_ARS.map((p) => p.cupos.bot_consulta)).toEqual([0, 50, 150]);
    for (const p of PLANES_ARS) expect(p.ejemplo).toBe(false);
    expect(planDe(PLANES_ARS, "basico").nombre).toBe("Básico");
    expect(planDe(PLANES_ARS, "plus").nombre).toBe("Plus");
    expect(planDe(PLANES_ARS, "pro").nombre).toBe("Pro");
  });

  it("leerCatalogo y planIncluye devuelven los precios ARS y cupos WhatsApp 0/50/150", async () => {
    const catalogo = await leerCatalogo();
    expect(catalogo.map((p) => p.precioMensualArs)).toEqual([20000, 30000, 40000]);
    expect(catalogo.map((p) => p.cupos.bot_consulta)).toEqual([0, 50, 150]);

    const cobro = crearProveedorCobro();
    await cobro.crearSuscripcion({ tenantId: "t-ars-1", planId: "basico" });
    expect(await planIncluye("t-ars-1", "bot_consulta")).toEqual({
      incluida: true,
      cupo: 0,
      planId: "basico",
    });

    await cobro.crearSuscripcion({ tenantId: "t-ars-1", planId: "plus" });
    expect(await planIncluye("t-ars-1", "bot_consulta")).toEqual({
      incluida: true,
      cupo: 50,
      planId: "plus",
    });

    await cobro.crearSuscripcion({ tenantId: "t-ars-1", planId: "pro" });
    expect(await planIncluye("t-ars-1", "bot_consulta")).toEqual({
      incluida: true,
      cupo: 150,
      planId: "pro",
    });
  });

  it("POST /api/plan/suscribir envía transaction_amount en ARS para basico/plus/pro", async () => {
    comercio();
    const plano = sesion("g-1", "t-1");
    const llamados: Array<{ transaction_amount: number; currency_id: string }> = [];
    vi.stubGlobal("fetch", async (_url: unknown, init: { body?: string } = {}) => {
      const parsed = JSON.parse(init.body ?? "{}") as {
        auto_recurring: { transaction_amount: number; currency_id: string };
      };
      llamados.push(parsed.auto_recurring);
      return {
        ok: true,
        status: 200,
        json: async () => ({ id: `pre-${llamados.length}`, init_point: "https://mp/checkout" }),
      };
    });

    for (const [plan, montoEsperado] of [
      ["basico", 20000],
      ["plus", 30000],
      ["pro", 40000],
    ] as const) {
      const r = (await postSuscribir(
        ctx("http://x/api/plan/suscribir", {
          method: "POST",
          headers: { cookie: `__Host-sesion=${plano}` },
          body: { plan },
        }),
      )) as Response;
      expect(r.status).toBe(201);
      expect(llamados.at(-1)).toMatchObject({
        transaction_amount: montoEsperado,
        currency_id: "ARS",
      });
    }
  });

  it("GET /api/plan/resumen devuelve precios en ARS y cupos WhatsApp del catálogo actualizado", async () => {
    comercio();
    const plano = sesion("g-1", "t-1");

    const sinPlan = (await getResumen(
      ctx("http://x/api/plan/resumen", { headers: { cookie: `__Host-sesion=${plano}` } }),
    )) as Response;
    expect(sinPlan.status).toBe(200);
    const bodySinPlan = (await sinPlan.json()) as Record<string, unknown>;
    expect(bodySinPlan["precio_mensual_ars"]).toBeNull();
    expect(bodySinPlan["es_catalogo_ejemplo"]).toBe(false);
    expect(bodySinPlan["otros_planes"]).toEqual([
      { id: "basico", nombre: "Básico", precio_mensual_ars: 20000 },
      { id: "plus", nombre: "Plus", precio_mensual_ars: 30000 },
      { id: "pro", nombre: "Pro", precio_mensual_ars: 40000 },
    ]);

    await crearProveedorCobro().crearSuscripcion({ tenantId: "t-1", planId: "plus" });
    const conPlus = (await getResumen(
      ctx("http://x/api/plan/resumen", { headers: { cookie: `__Host-sesion=${plano}` } }),
    )) as Response;
    expect(conPlus.status).toBe(200);
    const bodyPlus = (await conPlus.json()) as Record<string, unknown>;
    expect(bodyPlus["plan_id"]).toBe("plus");
    expect(bodyPlus["precio_mensual_ars"]).toBe(30000);
    expect(bodyPlus["es_catalogo_ejemplo"]).toBe(false);
    expect(bodyPlus["whatsapp"]).toMatchObject({
      incluido: true,
      cupo: 50,
      restante: 50,
      sin_techo: false,
    });
    expect(bodyPlus["otros_planes"]).toEqual([
      { id: "basico", nombre: "Básico", precio_mensual_ars: 20000 },
      { id: "pro", nombre: "Pro", precio_mensual_ars: 40000 },
    ]);
  });
});
