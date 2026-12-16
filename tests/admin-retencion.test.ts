import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import postgres from "postgres";
import { ctx } from "./helpers/ctx.js";
import { asegurarBasePrivada } from "./helpers/pg-privada.js";
import { sesionEnStore } from "./helpers/sesion.js";
import { control, resetStore } from "../src/lib/store.js";
import { adminStore, resetAdmin } from "../src/lib/admin-store.js";
import { crearAlmacenBotModulos } from "../src/lib/repos/_almacen.js";
import {
  actualizarTelemetriaRetencion,
  leerTelemetriaRetencionAdminBatch,
} from "../src/lib/admin-db.js";
import { evaluarRetencionTenant, UMBRAL_INACTIVIDAD_DIAS } from "../src/modules/admin/retencion.js";
import { POST as postProducts } from "../src/pages/api/products.js";
import { PATCH as patchBotModulos } from "../src/pages/api/bot-modulos.js";
import { GET as getAdminTenants } from "../src/pages/api/admin/tenants.js";

const ADMIN_SUB = "sub-admin-16";

describe("16: Telemetría agregada y bloque Retención en Panel admin", () => {
  beforeEach(() => {
    resetStore();
    resetAdmin();
    crearAlmacenBotModulos().mapaVivo().clear();
    process.env.ADMIN_ALLOWLIST_SUBS = ADMIN_SUB;
    delete process.env.CONTROL_DATABASE_URL;
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-16T15:00:00.000Z"));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("calcula el umbral estricto de +5 días sin actividad solo para comercios reales activos o en prueba", () => {
    expect(UMBRAL_INACTIVIDAD_DIAS).toBe(5);
    const ahora = new Date("2026-12-16T15:00:00.000Z");

    // Exactamente 5 días (5 * 24h): NO está en riesgo
    const exacto5d = evaluarRetencionTenant({
      estado: "activo",
      esDemo: false,
      creadoEn: "2026-12-01T15:00:00.000Z",
      telemetria: {
        tenantId: "t-exacto-5d",
        ultimaActividadAt: "2026-12-11T15:00:00.000Z",
        cantidadProductos: 12,
        botsActivos: 2,
      },
      ahora,
    });
    expect(exacto5d).toEqual({
      ultima_actividad_at: "2026-12-11T15:00:00.000Z",
      dias_sin_actividad: 5,
      en_riesgo_inactividad: false,
      cantidad_productos: 12,
      bots_activos: 2,
    });

    // Más de 5 días (5 días + 1 segundo): SÍ está en riesgo
    const masDe5d = evaluarRetencionTenant({
      estado: "activo",
      esDemo: false,
      creadoEn: "2026-12-01T15:00:00.000Z",
      telemetria: {
        tenantId: "t-mas-5d",
        ultimaActividadAt: "2026-12-11T14:59:59.000Z",
        cantidadProductos: 8,
        botsActivos: 1,
      },
      ahora,
    });
    expect(masDe5d).toEqual({
      ultima_actividad_at: "2026-12-11T14:59:59.000Z",
      dias_sin_actividad: 5,
      en_riesgo_inactividad: true,
      cantidad_productos: 8,
      bots_activos: 1,
    });

    // Demo con >5 días sin actividad: NO se marca en riesgo
    const demoInactiva = evaluarRetencionTenant({
      estado: "activo",
      esDemo: true,
      creadoEn: "2026-12-01T15:00:00.000Z",
      telemetria: {
        tenantId: "t-demo",
        ultimaActividadAt: "2026-12-05T10:00:00.000Z",
        cantidadProductos: 5,
        botsActivos: 0,
      },
      ahora,
    });
    expect(demoInactiva.en_riesgo_inactividad).toBe(false);

    // Comercio suspendido o de baja con >5 días sin actividad: NO se marca en riesgo
    const suspendido = evaluarRetencionTenant({
      estado: "suspendido",
      esDemo: false,
      creadoEn: "2026-12-01T15:00:00.000Z",
      telemetria: {
        tenantId: "t-susp",
        ultimaActividadAt: "2026-12-01T10:00:00.000Z",
        cantidadProductos: 20,
        botsActivos: 3,
      },
      ahora,
    });
    expect(suspendido.en_riesgo_inactividad).toBe(false);

    // Sin actividad registrada pero creado hace >5 días: SÍ está en riesgo
    const sinActividadViejo = evaluarRetencionTenant({
      estado: "activo",
      esDemo: false,
      creadoEn: "2026-12-10T10:00:00.000Z",
      telemetria: null,
      ahora,
    });
    expect(sinActividadViejo).toEqual({
      ultima_actividad_at: null,
      dias_sin_actividad: 6,
      en_riesgo_inactividad: true,
      cantidad_productos: 0,
      bots_activos: 0,
    });

    // Sin actividad y sin creadoEn: no marca falso positivo
    const sinFechas = evaluarRetencionTenant({
      estado: "activo",
      esDemo: false,
      creadoEn: undefined,
      telemetria: null,
      ahora,
    });
    expect(sinFechas).toEqual({
      ultima_actividad_at: null,
      dias_sin_actividad: null,
      en_riesgo_inactividad: false,
      cantidad_productos: 0,
      bots_activos: 0,
    });
  });

  it("actualiza telemetría agregada operativa (ultima_actividad_at, cantidad_productos, bots_activos) sin exponer datos de negocio", async () => {
    const tenantId = "t-tel-1";
    control.tenants.set(tenantId, {
      id: tenantId,
      nombreComercio: "Kiosco Tel",
      slug: "kiosco-tel",
      estado: "activo",
      plan: "plus",
      moneda: "ARS",
      ownerGoogleSub: "sub-dueno-tel",
      esDemo: false,
    });
    control.memberships.set(`${tenantId}:sub-dueno-tel`, {
      id: "mem-tel-1",
      tenantId,
      googleSub: "sub-dueno-tel",
      rol: "dueno",
      permisos: [],
      estado: "activo",
    });

    const sidDueno = sesionEnStore("sub-dueno-tel", tenantId);

    // Alta de producto actualiza cantidad_productos y ultima_actividad_at sin guardar nombre ni precio en panel
    const rProd = await postProducts(
      ctx("http://x/api/products", {
        method: "POST",
        headers: {
          cookie: `__Host-sesion=${sidDueno}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({
          sku: "ALFAJOR-01",
          nombre: "Alfajor Triple Secreto",
          precio_centavos: 150000,
          sector: "golosinas",
        }),
      }),
    );
    expect(rProd.status).toBe(201);

    // Activar módulo de bot actualiza bots_activos y ultima_actividad_at
    vi.setSystemTime(new Date("2026-12-16T16:30:00.000Z"));
    const rBot = await patchBotModulos(
      ctx("http://x/api/bot-modulos", {
        method: "PATCH",
        headers: {
          cookie: `__Host-sesion=${sidDueno}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({ modulo: "rotacion", activo: false }),
      }),
    );
    expect(rBot.status).toBe(200);

    await actualizarTelemetriaRetencion(tenantId, {
      ultimaActividadAt: "2026-12-16T16:30:00.000Z",
    });

    const mapa = await leerTelemetriaRetencionAdminBatch([tenantId]);
    const tel = mapa.get(tenantId);
    expect(tel).toEqual({
      tenantId,
      ultimaActividadAt: "2026-12-16T16:30:00.000Z",
      cantidadProductos: 1,
      botsActivos: 5,
    });
    expect(Object.keys(adminStore.telemetriaRetencion.get(tenantId) ?? {}).sort()).toEqual([
      "botsActivos",
      "cantidadProductos",
      "tenantId",
      "ultimaActividadAt",
    ]);
  });

  it("protege GET /api/admin/tenants con allowlist, maneja estado vacío, proyecta retencion y filtra riesgo_inactividad=1", async () => {
    const sinSesion = await getAdminTenants(ctx("http://x/api/admin/tenants"));
    expect(sinSesion.status).toBe(403);

    const noAdminSid = sesionEnStore("sub-comun", null);
    const noAdmin = await getAdminTenants(
      ctx("http://x/api/admin/tenants", { headers: { cookie: `__Host-sesion=${noAdminSid}` } }),
    );
    expect(noAdmin.status).toBe(403);

    const adminSid = sesionEnStore(ADMIN_SUB, null);
    const vacio = await getAdminTenants(
      ctx("http://x/api/admin/tenants", { headers: { cookie: `__Host-sesion=${adminSid}` } }),
    );
    expect(vacio.status).toBe(200);
    expect(await vacio.json()).toEqual({ tenants: [] });

    // 1. Comercio real activo con >5 días sin actividad (en riesgo)
    control.tenants.set("t-riesgo", {
      id: "t-riesgo",
      nombreComercio: "Kiosco Dormido",
      slug: "kiosco-dormido",
      estado: "activo",
      plan: "basico",
      moneda: "ARS",
      ownerGoogleSub: "sub-d1",
      esDemo: false,
      creadoEn: "2026-12-01T10:00:00.000Z",
    });
    await actualizarTelemetriaRetencion("t-riesgo", {
      ultimaActividadAt: "2026-12-10T10:00:00.000Z",
      cantidadProductos: 14,
      botsActivos: 2,
    });

    // 2. Comercio real activo con actividad reciente (NO en riesgo)
    control.tenants.set("t-activo", {
      id: "t-activo",
      nombreComercio: "Kiosco Activo",
      slug: "kiosco-activo",
      estado: "activo",
      plan: "plus",
      moneda: "ARS",
      ownerGoogleSub: "sub-d2",
      esDemo: false,
      creadoEn: "2026-12-01T10:00:00.000Z",
    });
    await actualizarTelemetriaRetencion("t-activo", {
      ultimaActividadAt: "2026-12-15T10:00:00.000Z",
      cantidadProductos: 45,
      botsActivos: 4,
    });

    // 3. Demo vieja (NO en riesgo)
    control.tenants.set("t-demo-vieja", {
      id: "t-demo-vieja",
      nombreComercio: "Demo Vieja",
      slug: "demo-vieja",
      estado: "activo",
      plan: "demo",
      moneda: "ARS",
      ownerGoogleSub: "sub-d3",
      esDemo: true,
      creadoEn: "2026-12-01T10:00:00.000Z",
    });

    const resTodos = await getAdminTenants(
      ctx("http://x/api/admin/tenants", { headers: { cookie: `__Host-sesion=${adminSid}` } }),
    );
    expect(resTodos.status).toBe(200);
    const dataTodos = (await resTodos.json()) as {
      tenants: Array<{
        id: string;
        retencion: {
          ultima_actividad_at: string | null;
          dias_sin_actividad: number | null;
          en_riesgo_inactividad: boolean;
          cantidad_productos: number;
          bots_activos: number;
        };
      }>;
    };
    expect(dataTodos.tenants).toHaveLength(3);
    expect(dataTodos.tenants.find((t) => t.id === "t-riesgo")?.retencion).toEqual({
      ultima_actividad_at: "2026-12-10T10:00:00.000Z",
      dias_sin_actividad: 6,
      en_riesgo_inactividad: true,
      cantidad_productos: 14,
      bots_activos: 2,
    });
    expect(dataTodos.tenants.find((t) => t.id === "t-activo")?.retencion).toEqual({
      ultima_actividad_at: "2026-12-15T10:00:00.000Z",
      dias_sin_actividad: 1,
      en_riesgo_inactividad: false,
      cantidad_productos: 45,
      bots_activos: 4,
    });
    expect(dataTodos.tenants.find((t) => t.id === "t-demo-vieja")?.retencion.en_riesgo_inactividad).toBe(false);

    const resFiltro = await getAdminTenants(
      ctx("http://x/api/admin/tenants?riesgo_inactividad=1", {
        headers: { cookie: `__Host-sesion=${adminSid}` },
      }),
    );
    expect(resFiltro.status).toBe(200);
    const dataFiltro = (await resFiltro.json()) as { tenants: Array<{ id: string }> };
    expect(dataFiltro.tenants.map((t) => t.id)).toEqual(["t-riesgo"]);
  });

  it("cablea la pestaña Comercios y Retención en admin.astro con última actividad, insignia +5d, productos, bots activos y filtro rápido", () => {
    const html = readFileSync(fileURLToPath(new URL("../src/pages/admin.astro", import.meta.url)), "utf8");
    expect(html).toContain("n-riesgo-inactividad");
    expect(html).toContain("filtro-riesgo-inactividad");
    expect(html).toContain("Última actividad");
    expect(html).toContain("Productos");
    expect(html).toContain("Bots activos");
    expect(html).toContain("en_riesgo_inactividad");
    expect(html).toContain("En riesgo (+5d)");
    expect(html).toContain("cantidad_productos");
    expect(html).toContain("bots_activos");
  });

  it("no pisa bots_activos de tenantBotModules al registrar productos y cae limpio ante fallo de DB", async () => {
    const tenantId = "t-bots-fallback";
    crearAlmacenBotModulos().guardar(tenantId, {
      tenantId,
      activos: ["rotacion", "vencimientos", "flujo_caja"],
    });

    await actualizarTelemetriaRetencion(tenantId, {
      incrementarProductos: 2,
      ultimaActividadAt: "2026-12-16T14:00:00.000Z",
    });

    // Simular fallo de DB con URL inalcanzable: debe resolver sin lanzar y conservar respaldo en memoria
    process.env.CONTROL_DATABASE_URL = "postgres://postgres@127.0.0.1:59999/no_existe";
    const mapa = await leerTelemetriaRetencionAdminBatch([tenantId]);
    expect(mapa.get(tenantId)).toEqual({
      tenantId,
      ultimaActividadAt: "2026-12-16T14:00:00.000Z",
      cantidadProductos: 2,
      botsActivos: 3,
    });
  });
});

const PG_URL_A = process.env.PG_TEST_URL_A;

describe.skipIf(!PG_URL_A)("16: persistencia durable de telemetría de retención en Postgres (0071)", () => {
  let sql: ReturnType<typeof postgres> | null = null;
  let dbUrl = "";

  beforeAll(async () => {
    dbUrl = await asegurarBasePrivada("admin_retencion_0071", PG_URL_A!);
    sql = postgres(dbUrl, { max: 1 });
  });

  afterAll(async () => {
    await sql?.end();
    delete process.env.TENANT_DATABASE_URL;
    delete process.env.CONTROL_DATABASE_URL;
  });

  beforeEach(() => {
    resetStore();
    resetAdmin();
    crearAlmacenBotModulos().mapaVivo().clear();
    process.env.ADMIN_ALLOWLIST_SUBS = ADMIN_SUB;
    process.env.TENANT_DATABASE_URL = dbUrl;
    process.env.CONTROL_DATABASE_URL = dbUrl;
  });

  afterEach(() => {
    delete process.env.TENANT_DATABASE_URL;
    delete process.env.CONTROL_DATABASE_URL;
  });

  it("persiste ultima_actividad_at, cantidad_productos y bots_activos en tenant_health_signals y sobrevive vaciar adminStore", async () => {
    if (!sql) throw new Error("sin cliente PG");
    const tenantId = randomUUID();
    control.tenants.set(tenantId, {
      id: tenantId,
      nombreComercio: "Kiosco Retención PG",
      slug: `kiosco-ret-${tenantId.slice(0, 8)}`,
      estado: "activo",
      plan: "plus",
      moneda: "ARS",
      ownerGoogleSub: `sub-owner-${tenantId}`,
      esDemo: false,
      creadoEn: "2026-12-01T10:00:00.000Z",
    });

    await actualizarTelemetriaRetencion(tenantId, {
      ultimaActividadAt: "2026-12-10T12:00:00.000Z",
      cantidadProductos: 14,
      botsActivos: 3,
    });

    // Un incremento posterior sin pasar botsActivos conserva bots_activos y suma a cantidad_productos en DB.
    await actualizarTelemetriaRetencion(tenantId, {
      ultimaActividadAt: "2026-12-10T13:30:00.000Z",
      incrementarProductos: 2,
    });

    // Simular reinicio de proceso: vaciar por completo adminStore.
    resetAdmin();
    expect(adminStore.telemetriaRetencion.size).toBe(0);

    const mapa = await leerTelemetriaRetencionAdminBatch([tenantId]);
    expect(mapa.get(tenantId)).toEqual({
      tenantId,
      ultimaActividadAt: "2026-12-10T13:30:00.000Z",
      cantidadProductos: 16,
      botsActivos: 3,
    });

    const sid = sesionEnStore(ADMIN_SUB, null);
    const res = await getAdminTenants(
      ctx("http://x/api/admin/tenants", { headers: { cookie: `__Host-sesion=${sid}` } }),
    );
    expect(res.status).toBe(200);
    const data = (await res.json()) as {
      tenants: Array<{
        id: string;
        retencion: {
          ultima_actividad_at: string | null;
          cantidad_productos: number;
          bots_activos: number;
          en_riesgo_inactividad: boolean;
        };
      }>;
    };
    const fila = data.tenants.find((t) => t.id === tenantId);
    expect(fila?.retencion).toMatchObject({
      ultima_actividad_at: "2026-12-10T13:30:00.000Z",
      cantidad_productos: 16,
      bots_activos: 3,
      en_riesgo_inactividad: true,
    });
  });
});
