import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ctx } from "./helpers/ctx.js";
import { control, resetStore } from "../src/lib/store.js";
import { crearSesion } from "../src/modules/auth/sesiones.js";
import { crearProveedorCobro, olvidarPlanesEnMemoria } from "../src/lib/repos/planes.js";
import { registrarConsultaBot } from "../src/lib/repos/bot-consultas.js";
import { fechaAR, parseFechaAR } from "../src/lib/fecha-ar.js";
import { PLANES_EJEMPLO } from "../src/modules/planes/catalogo.js";
import { vistaPlan } from "../src/lib/plan-panel.js";
import { GET as getPlan } from "../src/pages/api/plan/resumen.js";

const HOY = new Date("2026-10-18T12:00:00.000Z");
const hoy = fechaAR(HOY);
const renovacion = parseFechaAR("2026-11-18")!;

function singleSinDb() {
  delete process.env.TENANT_MODE;
  delete process.env.TENANT_DATABASE_URL;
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
  control.memberships.set("m-1", {
    id: "m-1",
    tenantId: "t-1",
    googleSub: "g-1",
    rol: "dueno",
    permisos: [],
    estado: "activo",
  });
  control.memberships.set("m-2", {
    id: "m-2",
    tenantId: "t-1",
    googleSub: "g-3",
    rol: "empleado",
    permisos: [],
    estado: "activo",
  });
}

function sesion(sub: string, tenantId: string | null): string {
  const c = crearSesion({ googleSub: sub, tenantId, ahora: HOY });
  control.sessions.set(c.registro.idHash, {
    idHash: c.registro.idHash,
    googleSub: sub,
    tenantId,
    expiraAt: c.registro.expiraAt,
    expiraAbsoluta: c.registro.expiraAbsoluta,
    lastSeenAt: HOY.toISOString(),
  });
  return c.idPlano;
}

// Consultas del bot por WhatsApp (whatsapp_usage tipo consulta), la misma
// fuente que la tarjeta `Bot`; una del mes anterior en hora AR no cuenta.
async function consultasBot(cantidad: number) {
  for (let i = 0; i < cantidad; i++) {
    await registrarConsultaBot({
      tenantId: "t-1",
      numeroE164: "+5491100000000",
      wamid: `wamid.${i}`,
      ahoraMs: HOY.getTime() - i * 60_000,
    });
  }
  await registrarConsultaBot({
    tenantId: "t-1",
    numeroE164: "+5491100000000",
    wamid: "wamid.0",
    ahoraMs: HOY.getTime(),
  });
  await registrarConsultaBot({
    tenantId: "t-1",
    numeroE164: "+5491100000000",
    wamid: "wamid.septiembre",
    ahoraMs: Date.parse("2026-10-01T02:30:00.000Z"),
  });
}

function pedir(plano: string) {
  return getPlan(
    ctx("http://x/api/plan/resumen", {
      headers: { cookie: `__Host-sesion=${plano}` },
    }),
  );
}

function vista(planId: "basico" | "plus" | "pro" | null, mensajesWhatsappMes: number) {
  return vistaPlan({
    planId,
    catalogo: PLANES_EJEMPLO,
    consultasAsistenteMes: 0,
    mensajesWhatsappMes,
    hoy,
    renovacion,
  });
}

beforeEach(() => {
  vi.useFakeTimers({ now: HOY, toFake: ["Date"] });
  singleSinDb();
  resetStore();
  olvidarPlanesEnMemoria();
});

afterEach(() => {
  vi.useRealTimers();
  singleSinDb();
});

describe("PLAN-S7 núcleo: renovación, cupo de WhatsApp y planes", () => {
  it("expone la fecha de renovación y los otros planes del catálogo", () => {
    const v = vista("plus", 0);
    expect(v.renovacion).toBe("2026-11-18");
    expect(v.otros_planes).toEqual([
      { id: "basico", nombre: "Básico", precio_mensual_ars: 20000 },
      { id: "pro", nombre: "Pro", precio_mensual_ars: 40000 },
    ]);
  });

  it("Básico informa el cupo de WhatsApp con usado, cupo y restante", () => {
    const v = vista("basico", 42);
    expect(v.whatsapp).toMatchObject({
      incluido: true,
      usado: 42,
      cupo: 100,
      restante: 58,
      sin_techo: false,
      agotado: false,
      porcentaje: 42,
      reinicia_el: "2026-11-01",
    });
  });

  it("si el cupo se pasa, el restante queda en 0 y no negativo", () => {
    const v = vista("basico", 130);
    expect(v.whatsapp.usado).toBe(130);
    expect(v.whatsapp.cupo).toBe(100);
    expect(v.whatsapp.restante).toBe(0);
    expect(v.whatsapp.porcentaje).toBe(100);
    expect(v.whatsapp.agotado).toBe(true);
  });

  it("sin techo definido lo dice en texto y no inventa un cupo", () => {
    const v = vista("plus", 7);
    expect(v.whatsapp).toMatchObject({
      incluido: true,
      usado: 7,
      cupo: null,
      restante: null,
      sin_techo: true,
      agotado: false,
      porcentaje: 0,
    });
    expect(v.whatsapp.explicacion).toContain("sin techo definido");
  });

  it("sin plan activo el WhatsApp no está incluido", () => {
    const v = vista(null, 0);
    expect(v.whatsapp.incluido).toBe(false);
    expect(v.whatsapp.explicacion).toContain("Sin plan activo");
    expect(v.otros_planes.map((p) => p.id)).toEqual(["basico", "plus", "pro"]);
  });
});

describe("PLAN-S7 GET /api/plan/resumen: solo Dueño y cupos", () => {
  it("el empleado recibe 403 sin datos del plan", async () => {
    comercio();
    await crearProveedorCobro().crearSuscripcion({
      tenantId: "t-1",
      planId: "plus",
    });
    const plano = sesion("g-3", "t-1");
    const r = await pedir(plano);
    expect(r.status).toBe(403);
    expect(await r.json()).toEqual({
      error: "Solo el Dueño puede ver el plan.",
    });
  });

  it("el Dueño ve la renovación, el precio en ARS y el cupo de WhatsApp usado en el mes", async () => {
    comercio();
    await crearProveedorCobro().crearSuscripcion({
      tenantId: "t-1",
      planId: "plus",
    });
    await consultasBot(20);
    const plano = sesion("g-1", "t-1");
    const r = await pedir(plano);
    expect(r.status).toBe(200);
    const body = (await r.json()) as {
      renovacion: string;
      precio_mensual_ars: number;
      whatsapp: Record<string, unknown>;
      otros_planes: Array<{ id: string; nombre: string; precio_mensual_ars: number }>;
    };
    expect(body.renovacion).toBe("2026-11-18");
    expect(body.precio_mensual_ars).toBe(30000);
    expect(body.whatsapp).toEqual({
      incluido: true,
      usado: 20,
      cupo: 50,
      restante: 30,
      sin_techo: false,
      agotado: false,
      porcentaje: 40,
      reinicia_el: "2026-11-01",
      explicacion: "",
    });
    expect(body.otros_planes).toEqual([
      { id: "basico", nombre: "Básico", precio_mensual_ars: 20000 },
      { id: "pro", nombre: "Pro", precio_mensual_ars: 40000 },
    ]);
  });

  it("con Básico el Dueño ve cupo 0 de WhatsApp y precio 20000 ARS", async () => {
    comercio();
    await crearProveedorCobro().crearSuscripcion({
      tenantId: "t-1",
      planId: "basico",
    });
    const plano = sesion("g-1", "t-1");
    const body = (await (await pedir(plano)).json()) as {
      precio_mensual_ars: number;
      whatsapp: Record<string, unknown>;
    };
    expect(body.precio_mensual_ars).toBe(20000);
    expect(body.whatsapp).toMatchObject({
      usado: 0,
      cupo: 0,
      restante: 0,
      sin_techo: false,
      agotado: true,
    });
    expect(String(body.whatsapp["explicacion"])).toContain("Llegaste al cupo de WhatsApp");
  });

  it("en período de prueba expone prueba activa, días restantes y no se mezcla con otro comercio", async () => {
    comercio();
    control.tenants.get("t-1")!.trialHasta = "2026-11-01T15:00:00.000Z";
    control.tenants.set("t-otro", {
      id: "t-otro",
      nombreComercio: "Otro",
      slug: "otro",
      estado: "activo",
      plan: "base",
      moneda: "ARS",
      ownerGoogleSub: "g-otro",
      esDemo: false,
      trialHasta: "2026-10-01T15:00:00.000Z",
    });

    const plano = sesion("g-1", "t-1");
    const r = await pedir(plano);
    expect(r.status).toBe(200);
    const body = (await r.json()) as {
      plan_id: string | null;
      prueba: { en_prueba: boolean; dias_restantes: number; prueba_vencida: boolean; hasta: string | null };
    };
    expect(body.plan_id).toBeNull();
    expect(body.prueba).toEqual({
      en_prueba: true,
      dias_restantes: 14,
      prueba_vencida: false,
      hasta: "2026-11-01",
    });
  });

  it("con prueba vencida sin suscripción activa expone prueba_vencida true", async () => {
    comercio();
    control.tenants.get("t-1")!.trialHasta = "2026-10-10T15:00:00.000Z";

    const plano = sesion("g-1", "t-1");
    const r = await pedir(plano);
    expect(r.status).toBe(200);
    const body = (await r.json()) as {
      plan_id: string | null;
      prueba: { en_prueba: boolean; dias_restantes: number; prueba_vencida: boolean; hasta: string | null };
    };
    expect(body.plan_id).toBeNull();
    expect(body.prueba).toEqual({
      en_prueba: false,
      dias_restantes: 0,
      prueba_vencida: true,
      hasta: "2026-10-10",
    });
  });

  it("con suscripción activa deja en_prueba y prueba_vencida en false aunque exista trialHasta", async () => {
    comercio();
    control.tenants.get("t-1")!.trialHasta = "2026-10-10T15:00:00.000Z";
    await crearProveedorCobro().crearSuscripcion({
      tenantId: "t-1",
      planId: "plus",
    });

    const plano = sesion("g-1", "t-1");
    const r = await pedir(plano);
    expect(r.status).toBe(200);
    const body = (await r.json()) as {
      plan_id: string | null;
      prueba: { en_prueba: boolean; dias_restantes: number; prueba_vencida: boolean; hasta: string | null };
    };
    expect(body.plan_id).toBe("plus");
    expect(body.prueba).toEqual({
      en_prueba: false,
      dias_restantes: 0,
      prueba_vencida: false,
      hasta: null,
    });
  });

  it("con suscripción pendiente y trialHasta vencido mantiene prueba_vencida true y conserva el link de MP", async () => {
    comercio();
    control.tenants.get("t-1")!.trialHasta = "2026-10-10T15:00:00.000Z";
    await crearProveedorCobro().crearSuscripcion({
      tenantId: "t-1",
      planId: "plus",
      origen: "mercadopago",
      estadoCobro: "pendiente",
      mpInitPointPendiente: "https://www.mercadopago.com.ar/subscriptions/checkout?preapproval_id=pend-1",
    });

    const plano = sesion("g-1", "t-1");
    const r = await pedir(plano);
    expect(r.status).toBe(200);
    const body = (await r.json()) as {
      prueba: { en_prueba: boolean; dias_restantes: number; prueba_vencida: boolean; hasta: string | null };
      mp_init_point_pendiente?: string;
    };
    expect(body.prueba).toEqual({
      en_prueba: false,
      dias_restantes: 0,
      prueba_vencida: true,
      hasta: "2026-10-10",
    });
    expect(body.mp_init_point_pendiente).toBe(
      "https://www.mercadopago.com.ar/subscriptions/checkout?preapproval_id=pend-1",
    );
  });

  it("con suscripción en gracia evita prueba_vencida", async () => {
    comercio();
    control.tenants.get("t-1")!.trialHasta = "2026-10-10T15:00:00.000Z";
    await crearProveedorCobro().crearSuscripcion({
      tenantId: "t-1",
      planId: "plus",
      origen: "mercadopago",
      estadoCobro: "gracia",
    });

    const plano = sesion("g-1", "t-1");
    const r = await pedir(plano);
    expect(r.status).toBe(200);
    const body = (await r.json()) as {
      prueba: { en_prueba: boolean; dias_restantes: number; prueba_vencida: boolean; hasta: string | null };
    };
    expect(body.prueba).toEqual({
      en_prueba: false,
      dias_restantes: 0,
      prueba_vencida: false,
      hasta: null,
    });
  });

  it("con comercio esDemo y trialHasta vencido nunca marca prueba_vencida", async () => {
    comercio();
    const t = control.tenants.get("t-1")!;
    t.esDemo = true;
    t.trialHasta = "2026-10-10T15:00:00.000Z";

    const plano = sesion("g-1", "t-1");
    const r = await pedir(plano);
    expect(r.status).toBe(200);
    const body = (await r.json()) as {
      prueba: { en_prueba: boolean; dias_restantes: number; prueba_vencida: boolean; hasta: string | null };
    };
    expect(body.prueba).toEqual({
      en_prueba: false,
      dias_restantes: 0,
      prueba_vencida: false,
      hasta: null,
    });
  });
});
