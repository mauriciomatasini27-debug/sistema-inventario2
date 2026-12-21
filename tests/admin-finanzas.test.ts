import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import postgres from "postgres";
import { ctx } from "./helpers/ctx.js";
import { asegurarBasePrivada } from "./helpers/pg-privada.js";
import { sesionEnStore } from "./helpers/sesion.js";
import { control, resetStore } from "../src/lib/store.js";
import { adminStore, resetAdmin } from "../src/lib/admin-store.js";
import { crearAlmacenSuscripciones } from "../src/lib/repos/_almacen.js";
import {
  crearProveedorCobro,
  leerSuscripcionActiva,
  olvidarMoraCobroEnMemoria,
  registrarCobroMpPorPreapproval,
  vincularPreaprobacionTenant,
} from "../src/lib/repos/planes.js";
import { olvidarEventosMpEnMemoria } from "../src/lib/repos/mp-webhooks.js";
import { crearPostMpWebhook } from "../src/pages/api/billing/webhooks/mercadopago.js";
import { GET as getAdminFinanzas } from "../src/pages/api/admin/finanzas.js";

const ADMIN_SUB = "sub-admin-14";

describe("14: Panel admin bloque Finanzas", () => {
  beforeEach(() => {
    resetStore();
    resetAdmin();
    crearAlmacenSuscripciones().mapaVivo().clear();
    olvidarEventosMpEnMemoria();
    process.env.ADMIN_ALLOWLIST_SUBS = ADMIN_SUB;
    delete process.env.CONTROL_DATABASE_URL;
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    delete process.env.MP_ACCESS_TOKEN;
    delete process.env.MP_WEBHOOK_SECRET;
    delete process.env.MP_WEBHOOK_ALLOW_TEST;
  });

  it("exige allowlist admin y maneja estado vacío limpiamente", async () => {
    const sinSesion = await getAdminFinanzas(ctx("http://x/api/admin/finanzas"));
    expect(sinSesion.status).toBe(403);

    const noAdminSid = sesionEnStore("sub-usuario-comun", null);
    const noAdmin = await getAdminFinanzas(
      ctx("http://x/api/admin/finanzas", { headers: { cookie: `__Host-sesion=${noAdminSid}` } }),
    );
    expect(noAdmin.status).toBe(403);

    const sid = sesionEnStore(ADMIN_SUB, null);
    const res = await getAdminFinanzas(
      ctx("http://x/api/admin/finanzas", { headers: { cookie: `__Host-sesion=${sid}` } }),
    );
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data).toMatchObject({
      mrr_proyectado_ars: 0,
      mrr_cobrado_real_ars: 0,
      conversion_30d: { total_pruebas: 0, convertidos: 0, tasa_pct: 0 },
      conversion_60d: { total_pruebas: 0, convertidos: 0, tasa_pct: 0 },
      cola_rechazados: [],
    });
  });

  it("calcula MRR proyectado sumando activa y gracia reales y excluyendo demo, prueba, mora y cancelada", async () => {
    const subs = crearAlmacenSuscripciones();

    // 1. Activa basico real ($20.000) -> suma
    control.tenants.set("t-act-basico", {
      id: "t-act-basico",
      nombreComercio: "Kiosco Activo",
      slug: "kiosco-activo",
      estado: "activo",
      plan: "basico",
      moneda: "ARS",
      ownerGoogleSub: "sub-1",
      esDemo: false,
    });
    subs.guardar("s-1", {
      id: "s-1",
      tenantId: "t-act-basico",
      planId: "basico",
      estado: "activa",
      estadoCobro: "activa",
      proveedor: "mercadopago",
      desde: new Date("2026-11-01T00:00:00Z"),
    });

    // 2. En gracia pro custom ($55.000) real -> suma
    control.tenants.set("t-gracia-pro", {
      id: "t-gracia-pro",
      nombreComercio: "Super Gracia",
      slug: "super-gracia",
      estado: "activo",
      plan: "pro",
      moneda: "ARS",
      ownerGoogleSub: "sub-2",
      esDemo: false,
    });
    subs.guardar("s-2", {
      id: "s-2",
      tenantId: "t-gracia-pro",
      planId: "pro",
      estado: "activa",
      estadoCobro: "gracia",
      proveedor: "mercadopago",
      precioMensualArsCustom: 55000,
      fechaPrimerRechazo: new Date("2026-12-14T00:00:00Z"),
      desde: new Date("2026-11-01T00:00:00Z"),
    });

    // 3. Demo activa -> NO suma
    control.tenants.set("t-demo", {
      id: "t-demo",
      nombreComercio: "Kiosco Demo",
      slug: "kiosco-demo",
      estado: "activo",
      plan: "plus",
      moneda: "ARS",
      ownerGoogleSub: "sub-3",
      esDemo: true,
    });
    subs.guardar("s-3", {
      id: "s-3",
      tenantId: "t-demo",
      planId: "plus",
      estado: "activa",
      estadoCobro: "activa",
      proveedor: "manual",
      desde: new Date("2026-11-01T00:00:00Z"),
    });

    // 4. En prueba -> NO suma
    control.tenants.set("t-prueba", {
      id: "t-prueba",
      nombreComercio: "Kiosco Prueba",
      slug: "kiosco-prueba",
      estado: "activo",
      plan: "plus",
      moneda: "ARS",
      ownerGoogleSub: "sub-4",
      esDemo: false,
    });
    subs.guardar("s-4", {
      id: "s-4",
      tenantId: "t-prueba",
      planId: "plus",
      estado: "activa",
      estadoCobro: "prueba",
      proveedor: "mercadopago",
      desde: new Date("2026-12-10T00:00:00Z"),
    });

    // 5. En mora -> NO suma
    control.tenants.set("t-mora", {
      id: "t-mora",
      nombreComercio: "Kiosco Mora",
      slug: "kiosco-mora",
      estado: "activo",
      plan: "plus",
      moneda: "ARS",
      ownerGoogleSub: "sub-5",
      esDemo: false,
    });
    subs.guardar("s-5", {
      id: "s-5",
      tenantId: "t-mora",
      planId: "plus",
      estado: "activa",
      estadoCobro: "mora",
      proveedor: "mercadopago",
      fechaPrimerRechazo: new Date("2026-12-01T00:00:00Z"),
      desde: new Date("2026-10-01T00:00:00Z"),
    });

    // 6. Cancelada -> NO suma
    control.tenants.set("t-cancelada", {
      id: "t-cancelada",
      nombreComercio: "Kiosco Cancelado",
      slug: "kiosco-cancelado",
      estado: "baja",
      plan: "plus",
      moneda: "ARS",
      ownerGoogleSub: "sub-6",
      esDemo: false,
    });
    subs.guardar("s-6", {
      id: "s-6",
      tenantId: "t-cancelada",
      planId: "plus",
      estado: "cancelada",
      estadoCobro: "cancelada",
      proveedor: "mercadopago",
      desde: new Date("2026-10-01T00:00:00Z"),
    });

    const sid = sesionEnStore(ADMIN_SUB, null);
    const res = await getAdminFinanzas(
      ctx("http://x/api/admin/finanzas", { headers: { cookie: `__Host-sesion=${sid}` } }),
    );
    expect(res.status).toBe(200);
    const data = (await res.json()) as { mrr_proyectado_ars: number };
    expect(data.mrr_proyectado_ars).toBe(75000);
  });

  it("calcula MRR cobrado real del mes calendario AR neteado de reversos y conversión 30/60 días", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-16T15:00:00Z")); // 2026-12-16 12:00 AR

    // Cohortes reales:
    // t-conv-30: creado hace 10 días -> en ventana 30d y 60d, convertido (cobro MP $30.000)
    control.tenants.set("t-conv-30", {
      id: "t-conv-30",
      nombreComercio: "Kiosco Conv 30",
      slug: "kiosco-conv-30",
      estado: "activo",
      plan: "plus",
      moneda: "ARS",
      ownerGoogleSub: "sub-c1",
      esDemo: false,
      creadoEn: "2026-12-06T12:00:00Z",
    });
    // t-no-conv-30: creado hace 20 días -> en ventana 30d y 60d, sin cobro
    control.tenants.set("t-no-conv-30", {
      id: "t-no-conv-30",
      nombreComercio: "Kiosco Sin Cobro",
      slug: "kiosco-sin-cobro",
      estado: "activo",
      plan: "prueba",
      moneda: "ARS",
      ownerGoogleSub: "sub-c2",
      esDemo: false,
      creadoEn: "2026-11-26T12:00:00Z",
    });
    // t-conv-50: creado hace 50 días -> solo en ventana 60d, convertido (cobro manual $20.000 en dic)
    control.tenants.set("t-conv-50", {
      id: "t-conv-50",
      nombreComercio: "Kiosco Conv 50",
      slug: "kiosco-conv-50",
      estado: "activo",
      plan: "basico",
      moneda: "ARS",
      ownerGoogleSub: "sub-c3",
      esDemo: false,
      creadoEn: "2026-10-27T12:00:00Z",
    });
    // t-demo-ignorar: demo creada hace 5 días -> excluida
    control.tenants.set("t-demo-ignorar", {
      id: "t-demo-ignorar",
      nombreComercio: "Demo",
      slug: "demo",
      estado: "activo",
      plan: "plus",
      moneda: "ARS",
      ownerGoogleSub: "sub-c4",
      esDemo: true,
      creadoEn: "2026-12-11T12:00:00Z",
    });

    // Cobro MP aprobado en diciembre AR: $30.000 (3_000_000 centavos)
    adminStore.asientos.set("a-mp-1", {
      id: "a-mp-1",
      tenantId: "t-conv-30",
      montoCentavos: 3_000_000n,
      medio: "mercadopago",
      referenciaExterna: "pay-1",
      idempotencyKey: "mp:cobro:pay-1",
      creadoPor: "mercadopago:webhook",
      creadoEn: "2026-12-08T14:00:00Z",
    });
    // Cobro manual en diciembre AR: $20.000 (2_000_000 centavos)
    adminStore.asientos.set("a-man-1", {
      id: "a-man-1",
      tenantId: "t-conv-50",
      montoCentavos: 2_000_000n,
      medio: "transferencia",
      referenciaExterna: "tr-1",
      idempotencyKey: "man-1",
      creadoPor: ADMIN_SUB,
      creadoEn: "2026-12-10T10:00:00Z",
    });
    // Cobro + reverso parcial en diciembre AR: +$10.000 y reverso -$10.000 => neto $0
    adminStore.asientos.set("a-err", {
      id: "a-err",
      tenantId: "t-conv-50",
      montoCentavos: 1_000_000n,
      medio: "efectivo",
      referenciaExterna: "ef-err",
      idempotencyKey: "man-err",
      creadoPor: ADMIN_SUB,
      creadoEn: "2026-12-11T10:00:00Z",
    });
    adminStore.asientos.set("a-rev", {
      id: "a-rev",
      tenantId: "t-conv-50",
      montoCentavos: 1_000_000n,
      medio: "efectivo",
      referenciaExterna: "ef-rev",
      idempotencyKey: "man-rev",
      asientoCompensatorioDe: "a-err",
      creadoPor: ADMIN_SUB,
      creadoEn: "2026-12-11T11:00:00Z",
    });
    // 2026-12-01T01:00:00Z es 2026-11-30 22:00 en AR -> mes anterior, NO suma en diciembre AR
    adminStore.asientos.set("a-nov-ar", {
      id: "a-nov-ar",
      tenantId: "t-conv-30",
      montoCentavos: 5_000_000n,
      medio: "mercadopago",
      referenciaExterna: "pay-nov",
      idempotencyKey: "mp:cobro:pay-nov",
      creadoPor: "mercadopago:webhook",
      creadoEn: "2026-12-01T01:00:00Z",
    });

    const sid = sesionEnStore(ADMIN_SUB, null);
    const res = await getAdminFinanzas(
      ctx("http://x/api/admin/finanzas", { headers: { cookie: `__Host-sesion=${sid}` } }),
    );
    expect(res.status).toBe(200);
    const data = (await res.json()) as {
      mes_ar: string;
      mrr_cobrado_real_ars: number;
      conversion_30d: { total_pruebas: number; convertidos: number; tasa_pct: number };
      conversion_60d: { total_pruebas: number; convertidos: number; tasa_pct: number };
    };
    expect(data.mes_ar).toBe("2026-12");
    expect(data.mrr_cobrado_real_ars).toBe(50000);
    expect(data.conversion_30d).toEqual({ dias: 30, total_pruebas: 2, convertidos: 1, tasa_pct: 50 });
    expect(data.conversion_60d).toEqual({ dias: 60, total_pruebas: 3, convertidos: 2, tasa_pct: 66.7 });
  });

  it("ordena cola prioritaria de cobros rechazados por urgencia con motivo, días restantes y WhatsApp", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-16T15:00:00Z"));
    const subs = crearAlmacenSuscripciones();

    control.tenants.set("t-gracia", {
      id: "t-gracia",
      nombreComercio: "Kiosco Gracia",
      slug: "kiosco-gracia",
      estado: "activo",
      plan: "plus",
      moneda: "ARS",
      ownerGoogleSub: "sub-g",
      esDemo: false,
    });
    subs.guardar("sub-g", {
      id: "sub-g",
      tenantId: "t-gracia",
      planId: "plus",
      estado: "activa",
      estadoCobro: "gracia",
      proveedor: "mercadopago",
      fechaPrimerRechazo: new Date("2026-12-13T15:00:00Z"), // hace 3 días -> 42 días restantes
      motivoRechazo: "cc_rejected_insufficient_amount",
    });
    control.botLinks.set("+5491144440001", {
      tenantId: "t-gracia",
      googleSub: "sub-g",
      estado: "verificado",
    });

    control.tenants.set("t-mora", {
      id: "t-mora",
      nombreComercio: "Kiosco Mora",
      slug: "kiosco-mora",
      estado: "activo",
      plan: "basico",
      moneda: "ARS",
      ownerGoogleSub: "sub-m",
      esDemo: false,
    });
    subs.guardar("sub-m", {
      id: "sub-m",
      tenantId: "t-mora",
      planId: "basico",
      estado: "activa",
      estadoCobro: "mora",
      proveedor: "mercadopago",
      fechaPrimerRechazo: new Date("2026-11-26T15:00:00Z"), // hace 20 días -> 25 días restantes
      motivoRechazo: "cc_rejected_call_for_authorize",
    });

    const sid = sesionEnStore(ADMIN_SUB, null);
    const res = await getAdminFinanzas(
      ctx("http://x/api/admin/finanzas", { headers: { cookie: `__Host-sesion=${sid}` } }),
    );
    expect(res.status).toBe(200);
    const data = (await res.json()) as {
      cola_rechazados: Array<{
        tenant_id: string;
        estado_cobro: string;
        motivo_rechazo: string | null;
        dias_restantes_baja: number;
        whatsapp_url: string | null;
      }>;
    };
    expect(data.cola_rechazados).toHaveLength(2);
    expect(data.cola_rechazados[0]).toMatchObject({
      tenant_id: "t-mora",
      estado_cobro: "mora",
      motivo_rechazo: "cc_rejected_call_for_authorize",
      dias_restantes_baja: 25,
      whatsapp_url: null,
    });
    expect(data.cola_rechazados[1]).toMatchObject({
      tenant_id: "t-gracia",
      estado_cobro: "gracia",
      motivo_rechazo: "cc_rejected_insufficient_amount",
      dias_restantes_baja: 42,
      whatsapp_url: "https://wa.me/5491144440001",
    });
  });

  it("registra cobros aprobados de Mercado Pago en el ledger y los suma en MRR cobrado real sin duplicar", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-16T15:00:00Z"));
    process.env.MP_ACCESS_TOKEN = "mp-tok-test";
    process.env.MP_WEBHOOK_ALLOW_TEST = "1";

    control.tenants.set("t-mp-real", {
      id: "t-mp-real",
      nombreComercio: "Kiosco MP Real",
      slug: "kiosco-mp-real",
      estado: "activo",
      plan: "plus",
      moneda: "ARS",
      ownerGoogleSub: "sub-mp-1",
      esDemo: false,
      creadoEn: "2026-12-10T12:00:00Z",
    });
    await crearProveedorCobro().crearSuscripcion({
      tenantId: "t-mp-real",
      planId: "plus",
      origen: "mercadopago",
      proveedorRef: "pre-mp-real",
    });
    vincularPreaprobacionTenant("pre-mp-real", "t-mp-real", "plus");

    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(
          JSON.stringify({
            id: "pay-mp-ok-1",
            preapproval_id: "pre-mp-real",
            status: "approved",
            transaction_amount: 30000,
            currency_id: "ARS",
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        ),
      ),
    );

    const postMp = crearPostMpWebhook({
      notificarSuscripcionActiva: async () => ({ emailEnviado: false, whatsappEnviado: false }),
      notificarSuscripcionMora: async () => ({ emailEnviado: false, whatsappEnviado: false }),
      cancelarPreaprobacion: async ({ preapprovalId }) => ({ ok: true, modo: "simulado", preapprovalId }),
    });

    const r1 = await postMp(
      ctx("http://x/api/billing/webhooks/mercadopago?type=subscription_authorized_payment&data.id=pay-mp-ok-1", {
        method: "POST",
        headers: { "x-test": "true", "content-type": "application/json" },
        body: { id: "evt-mp-ok-1", type: "subscription_authorized_payment", data: { id: "pay-mp-ok-1" } },
      }),
    );
    expect(r1.status).toBe(200);

    // Reintento del mismo pago -> idempotente
    const r2 = await postMp(
      ctx("http://x/api/billing/webhooks/mercadopago?type=subscription_authorized_payment&data.id=pay-mp-ok-1", {
        method: "POST",
        headers: { "x-test": "true", "content-type": "application/json" },
        body: { id: "evt-mp-ok-1", type: "subscription_authorized_payment", data: { id: "pay-mp-ok-1" } },
      }),
    );
    expect(r2.status).toBe(200);

    const sid = sesionEnStore(ADMIN_SUB, null);
    const res = await getAdminFinanzas(
      ctx("http://x/api/admin/finanzas", { headers: { cookie: `__Host-sesion=${sid}` } }),
    );
    expect(res.status).toBe(200);
    const data = (await res.json()) as {
      mrr_cobrado_real_ars: number;
      conversion_30d: { convertidos: number; total_pruebas: number; tasa_pct: number };
    };
    expect(data.mrr_cobrado_real_ars).toBe(30000);
    expect(data.conversion_30d).toEqual({ dias: 30, total_pruebas: 1, convertidos: 1, tasa_pct: 100 });
  });

  it("admin.astro cablea KPIs de Finanzas, cola de rechazados, WhatsApp y sincronización MP", () => {
    const html = readFileSync(resolve(import.meta.dirname, "../src/pages/admin.astro"), "utf8");
    expect(html).toContain("fin-mrr-proyectado");
    expect(html).toContain("fin-mrr-cobrado");
    expect(html).toContain("fin-conv-30d");
    expect(html).toContain("fin-conv-60d");
    expect(html).toContain("fin-rechazados-tabla");
    expect(html).toContain("fin-rechazados-vacio");
    expect(html).toContain("/api/admin/finanzas");
    expect(html).toContain("/api/admin/tenants/sincronizar-mp");
  });

  it("hace fallback al espejo en memoria si la base de control falla", async () => {
    control.tenants.set("t-fb-fin", {
      id: "t-fb-fin",
      nombreComercio: "Kiosco Fallback",
      slug: "kiosco-fallback",
      estado: "activo",
      plan: "pro",
      moneda: "ARS",
      ownerGoogleSub: "sub-fb",
      esDemo: false,
    });
    crearAlmacenSuscripciones().guardar("sub-fb", {
      id: "sub-fb",
      tenantId: "t-fb-fin",
      planId: "pro",
      estado: "activa",
      estadoCobro: "activa",
      proveedor: "mercadopago",
    });

    process.env.CONTROL_DATABASE_URL = "postgres://invalido:5432/noexiste";
    try {
      const sid = sesionEnStore(ADMIN_SUB, null);
      const res = await getAdminFinanzas(
        ctx("http://x/api/admin/finanzas", { headers: { cookie: `__Host-sesion=${sid}` } }),
      );
      expect(res.status).toBe(200);
      const data = (await res.json()) as { mrr_proyectado_ars: number };
      expect(data.mrr_proyectado_ars).toBe(40000);
    } finally {
      delete process.env.CONTROL_DATABASE_URL;
    }
  });
});

const PG_URL_A = process.env.PG_TEST_URL_A;

describe.skipIf(!PG_URL_A)("14: persistencia durable de subscriptions.motivo_rechazo en Postgres", () => {
  let sql: ReturnType<typeof postgres> | null = null;
  let dbUrl = "";

  beforeAll(async () => {
    dbUrl = await asegurarBasePrivada("admin_finanzas_motivo_rechazo", PG_URL_A!);
    sql = postgres(dbUrl, { max: 1 });
  });

  afterAll(async () => {
    await sql?.end();
    delete process.env.TENANT_DATABASE_URL;
    delete process.env.CONTROL_DATABASE_URL;
    delete process.env.TENANT_MODE;
  });

  beforeEach(() => {
    resetStore();
    resetAdmin();
    crearAlmacenSuscripciones().mapaVivo().clear();
    olvidarMoraCobroEnMemoria();
    process.env.ADMIN_ALLOWLIST_SUBS = ADMIN_SUB;
    delete process.env.TENANT_MODE;
    process.env.TENANT_DATABASE_URL = dbUrl;
    process.env.CONTROL_DATABASE_URL = dbUrl;
  });

  afterEach(() => {
    delete process.env.TENANT_DATABASE_URL;
    delete process.env.CONTROL_DATABASE_URL;
  });

  it("persiste motivo_rechazo en DB, sobrevive reinicio de memoria en /api/admin/finanzas y se limpia al regularizar", async () => {
    if (!sql) throw new Error("sin cliente PG");
    const tenantId = randomUUID();
    const preId = `pre-db-${tenantId}`;
    const ownerSub = `sub-owner-${tenantId}`;
    await sql`
      INSERT INTO tenants (id, nombre_comercio, slug, plan, estado)
      VALUES (${tenantId}, 'Kiosco DB Motivo', ${`kiosco-db-${tenantId.slice(0, 8)}`}, 'plus', 'activo')
    `;
    control.tenants.set(tenantId, {
      id: tenantId,
      nombreComercio: "Kiosco DB Motivo",
      slug: `kiosco-db-${tenantId.slice(0, 8)}`,
      estado: "activo",
      plan: "plus",
      moneda: "ARS",
      ownerGoogleSub: ownerSub,
      esDemo: false,
    });

    await crearProveedorCobro().crearSuscripcion({
      tenantId,
      planId: "plus",
      origen: "mercadopago",
      proveedorRef: preId,
    });
    vincularPreaprobacionTenant(preId, tenantId, "plus");

    const tRechazo = new Date(Date.now() - 2 * 24 * 3600 * 1000);
    await registrarCobroMpPorPreapproval({
      preapprovalId: preId,
      estado: "gracia",
      occurredAt: tRechazo.toISOString(),
      motivoRechazo: "cc_rejected_insufficient_amount",
    });

    // Un segundo rechazo sin motivo no borra el motivo previo en DB.
    await registrarCobroMpPorPreapproval({
      preapprovalId: preId,
      estado: "gracia",
      occurredAt: new Date(Date.now() - 1 * 24 * 3600 * 1000).toISOString(),
    });

    // Simula reinicio del proceso: se vacía todo el espejo en memoria.
    crearAlmacenSuscripciones().mapaVivo().clear();
    olvidarMoraCobroEnMemoria();

    const leida = await leerSuscripcionActiva(tenantId);
    expect(leida?.estadoCobro).toBe("gracia");
    expect(leida?.motivoRechazo).toBe("cc_rejected_insufficient_amount");

    // Vuelve a vaciar memoria para verificar lectura directa de admin-db en /api/admin/finanzas.
    crearAlmacenSuscripciones().mapaVivo().clear();
    const sid = sesionEnStore(ADMIN_SUB, null);
    const res = await getAdminFinanzas(
      ctx("http://x/api/admin/finanzas", { headers: { cookie: `__Host-sesion=${sid}` } }),
    );
    expect(res.status).toBe(200);
    const data = (await res.json()) as {
      cola_rechazados: Array<{ tenant_id: string; estado_cobro: string; motivo_rechazo: string | null }>;
    };
    const item = data.cola_rechazados.find((x) => x.tenant_id === tenantId);
    expect(item).toMatchObject({
      tenant_id: tenantId,
      estado_cobro: "gracia",
      motivo_rechazo: "cc_rejected_insufficient_amount",
    });

    // Cobro aprobado posterior limpia motivo_rechazo en DB.
    vincularPreaprobacionTenant(preId, tenantId, "plus");
    await registrarCobroMpPorPreapproval({
      preapprovalId: preId,
      estado: "activo",
      occurredAt: new Date("2026-12-16T15:00:00Z").toISOString(),
    });

    crearAlmacenSuscripciones().mapaVivo().clear();
    olvidarMoraCobroEnMemoria();
    const reactivada = await leerSuscripcionActiva(tenantId);
    expect(reactivada?.estadoCobro).toBe("activa");
    expect(reactivada?.motivoRechazo ?? null).toBeNull();
  });
});
