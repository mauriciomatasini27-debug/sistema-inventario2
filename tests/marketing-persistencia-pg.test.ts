import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createHash, createHmac, randomUUID } from "node:crypto";
import { eq, inArray } from "drizzle-orm";
import { ctx } from "./helpers/ctx.js";
import { sesionEnStore } from "./helpers/sesion.js";
import { getControlDb } from "../src/lib/db.js";
import { mpPreapprovalTenants, mpWebhookEvents, provisionJobs, tenantDatabases, tenants, users } from "../src/db/schema.js";
import { conversionOutbox, prospects } from "../src/db/schema-planes.js";
import {
  asegurarAltaPendiente,
  listarYSincronizarTenantsControl,
  persistirAltaAdmin,
} from "../src/lib/control-db.js";
import { leerProspectosAdminBatch } from "../src/lib/admin-db.js";
import {
  actualizarEventoOutboxConversion,
  encolarConversionSiNueva,
  listarConversionesOutbox,
  listarConversionesOutboxListas,
  obtenerConversionOutboxPorId,
} from "../src/lib/repos/conversiones-outbox.js";
import {
  actualizarProspectoBot,
  listarProspectosPendientesPreapproval,
  obtenerProspectoPorId,
  obtenerProspectoPorPreapprovalId,
  obtenerProspectoPorTelefono,
  obtenerProspectoPorTenantId,
  registrarOActualizarProspecto,
} from "../src/lib/repos/prospectos.js";
import {
  listarErroresWebhookMp,
  olvidarEventosMpEnMemoria,
  registrarErrorWebhookMp,
} from "../src/lib/repos/mp-webhooks.js";
import { BaseNoDisponible } from "../src/lib/server-db.js";
import { control, resetStore } from "../src/lib/store.js";
import { resetAdmin } from "../src/lib/admin-store.js";
import { POST as postMpWebhook } from "../src/pages/api/billing/webhooks/mercadopago.js";
import { POST as postDespacharConversiones } from "../src/pages/api/jobs/despachar-conversiones.js";
import { GET as getAdminEmbudo } from "../src/pages/api/admin/embudo.js";
import { GET as getAdminSaludTecnica } from "../src/pages/api/admin/salud-tecnica.js";
import { crearPostReintentarOutbox } from "../src/pages/api/admin/salud-tecnica/reintentar-outbox.js";

const PG_URL = process.env.PG_TEST_URL_A;
const MP_SECRET = "mp-secret-pg-0082";
const ADMIN_SUB = "sub-admin-pg-0082";

function sha256Hex(valor: string): string {
  return createHash("sha256").update(valor, "utf8").digest("hex");
}

function firmarMp(dataId: string, requestId: string, tsSec: number) {
  const manifest = `id:${dataId.toLowerCase()};request-id:${requestId};ts:${tsSec};`;
  const v1 = createHmac("sha256", MP_SECRET).update(manifest, "utf8").digest("hex");
  return {
    "x-signature": `ts=${tsSec},v1=${v1}`,
    "x-request-id": requestId,
    "content-type": "application/json",
  };
}

describe.skipIf(!PG_URL)("Marketing PG (0082): prospects, tenants.atribucion y mp_webhook_events.detalle", () => {
  const telefonosCreados: string[] = [];
  const tenantsCreados: string[] = [];
  const usersCreados: string[] = [];
  const clavesMpCreadas: string[] = [];
  const clavesOutboxCreadas: string[] = [];
  const preapprovalsCreados: string[] = [];

  beforeEach(() => {
    resetStore();
    resetAdmin();
    olvidarEventosMpEnMemoria();
    process.env.CONTROL_DATABASE_URL = PG_URL!;
    process.env.TENANT_DATABASE_URL = PG_URL!;
    delete process.env.TENANT_MODE;
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    delete process.env.CONTROL_DATABASE_URL;
    delete process.env.TENANT_DATABASE_URL;
    delete process.env.TENANT_MODE;
    delete process.env.MP_WEBHOOK_SECRET;
    delete process.env.MP_ACCESS_TOKEN;
    delete process.env.JOBS_SECRET;
    delete process.env.META_PIXEL_ID;
    delete process.env.META_CAPI_ACCESS_TOKEN;
    delete process.env.ADMIN_ALLOWLIST_SUBS;
  });

  afterAll(async () => {
    process.env.CONTROL_DATABASE_URL = PG_URL!;
    const db = getControlDb();
    if (telefonosCreados.length > 0) {
      await db.delete(prospects).where(inArray(prospects.telefonoE164, telefonosCreados));
    }
    if (clavesOutboxCreadas.length > 0) {
      await db.delete(conversionOutbox).where(inArray(conversionOutbox.claveIdempotencia, clavesOutboxCreadas));
    }
    if (clavesMpCreadas.length > 0) {
      await db.delete(mpWebhookEvents).where(inArray(mpWebhookEvents.clave, clavesMpCreadas));
    }
    if (preapprovalsCreados.length > 0) {
      await db
        .delete(mpPreapprovalTenants)
        .where(inArray(mpPreapprovalTenants.preapprovalId, preapprovalsCreados));
    }
    if (tenantsCreados.length > 0) {
      await db.delete(provisionJobs).where(inArray(provisionJobs.tenantId, tenantsCreados));
      await db.delete(tenantDatabases).where(inArray(tenantDatabases.tenantId, tenantsCreados));
      await db.delete(tenants).where(inArray(tenants.id, tenantsCreados));
    }
    if (usersCreados.length > 0) {
      await db.delete(users).where(inArray(users.googleSub, usersCreados));
    }
    delete process.env.CONTROL_DATABASE_URL;
  });

  it("persiste Prospecto en Postgres, conserva primera atribución y sobrevive a resetStore()", async () => {
    const sufijo = randomUUID().replace(/\D/g, "").slice(0, 8).padEnd(8, "7");
    const telefono = `+54911${sufijo}`;
    const preapprovalId = `pre-pg-${randomUUID()}`;
    const tenantId = randomUUID();
    telefonosCreados.push(telefono);

    const primero = await registrarOActualizarProspecto({
      telefonoE164: telefono,
      atribucion: {
        ctwaClid: "ctwa-primero",
        utmSource: "meta",
        utmCampaign: "camp-invierno",
        gclid: "gclid-primero",
        anuncioMetadatos: {
          sourceUrl: "https://fb.me/ad1",
          sourceId: "ad-1",
          sourceType: "ad",
          headline: "Controlá tu kiosco",
          body: null,
          mediaType: "image",
          imageUrl: null,
          videoUrl: null,
          thumbnailUrl: null,
        },
      },
      ahoraMs: Date.parse("2026-12-20T12:00:00.000Z"),
    });

    // Segundo contacto intenta pisar atribución existente: debe conservar la primera y completar campos vacíos.
    await registrarOActualizarProspecto({
      telefonoE164: telefono,
      atribucion: {
        ctwaClid: "ctwa-segundo-ignorado",
        utmSource: "google",
        fbclid: "fbclid-nuevo",
      },
      ahoraMs: Date.parse("2026-12-20T13:00:00.000Z"),
    });

    await actualizarProspectoBot({
      telefonoE164: telefono,
      patch: {
        nombre: "Kiosco Patagonia",
        rubro: "kiosco",
        planElegido: "plus",
        email: "dueno@patagonia.ar",
        preapprovalId,
        preapprovalInitPoint: "https://mp.test/init",
        pasoBot: "link_mp_enviado",
        estado: "link_mp_enviado",
      },
      ahoraMs: Date.parse("2026-12-20T13:05:00.000Z"),
    });

    // Simulamos reinicio completo del proceso (RAM vacía).
    resetStore();

    const porTel = await obtenerProspectoPorTelefono(telefono);
    expect(porTel).not.toBeNull();
    expect(porTel?.id).toBe(primero.id);
    expect(porTel?.ctwaClid).toBe("ctwa-primero");
    expect(porTel?.utmSource).toBe("meta");
    expect(porTel?.fbclid).toBe("fbclid-nuevo");
    expect(porTel?.anuncioMetadatos?.headline).toBe("Controlá tu kiosco");
    expect(porTel?.nombre).toBe("Kiosco Patagonia");
    expect(porTel?.planElegido).toBe("plus");
    expect(porTel?.pasoBot).toBe("link_mp_enviado");

    const porId = await obtenerProspectoPorId(primero.id);
    expect(porId?.telefonoE164).toBe(telefono);

    const porPre = await obtenerProspectoPorPreapprovalId(preapprovalId);
    expect(porPre?.id).toBe(primero.id);

    const pendientes = await listarProspectosPendientesPreapproval();
    expect(pendientes.some((p) => p.id === primero.id)).toBe(true);

    const adminBatch = await leerProspectosAdminBatch();
    expect(adminBatch.some((p) => p.id === primero.id && p.ctwaClid === "ctwa-primero")).toBe(true);

    // Asociamos tenantId y verificamos búsqueda por tenantId tras otro resetStore().
    await actualizarProspectoBot({
      telefonoE164: telefono,
      patch: { tenantId, estado: "prueba_iniciada" },
      preservarUltimoContacto: true,
    });
    resetStore();

    const porTenant = await obtenerProspectoPorTenantId(tenantId);
    expect(porTenant?.id).toBe(primero.id);
    expect(porTenant?.estado).toBe("prueba_iniciada");
  });

  it("persiste y rehidrata tenants.atribucion en asegurarAltaPendiente y persistirAltaAdmin", async () => {
    const db = getControlDb();
    const ownerSub = `sub-atrib-${randomUUID()}`;
    const tenantWebId = randomUUID();
    const tenantBotId = randomUUID();
    usersCreados.push(ownerSub);
    tenantsCreados.push(tenantWebId, tenantBotId);

    await db.insert(users).values({
      googleSub: ownerSub,
      email: `${ownerSub}@kiosco.ar`,
      emailVerificado: true,
    });

    const atribWeb = {
      utmSource: "google",
      utmMedium: "cpc",
      utmCampaign: "kioscos-amba",
      utmContent: "ad-1",
      utmTerm: "sistema kiosco",
      gclid: "gclid-alta-web",
      fbclid: null,
    } as const;

    const okWeb = await asegurarAltaPendiente({
      id: tenantWebId,
      nombreComercio: "Kiosco Web Atrib",
      slug: `kiosco-web-${tenantWebId.slice(0, 8)}`,
      plan: "basico",
      moneda: "ARS",
      ownerGoogleSub: ownerSub,
      esDemo: false,
      rubro: "kiosco",
      requestKey: `req-${tenantWebId}`,
      database: `db_${tenantWebId.slice(0, 8)}`,
      jobId: randomUUID(),
      atribucion: atribWeb,
    });
    expect(okWeb).toBe(true);

    const atribBot = {
      utmSource: "meta",
      utmMedium: "paid_social",
      utmCampaign: "ctwa-ar",
      utmContent: null,
      utmTerm: null,
      gclid: null,
      fbclid: "fbclid-bot-1",
    } as const;

    const okBot = await persistirAltaAdmin({
      id: tenantBotId,
      nombreComercio: "Kiosco Bot Atrib",
      slug: `kiosco-bot-${tenantBotId.slice(0, 8)}`,
      plan: "plus",
      moneda: "ARS",
      esDemo: false,
      atribucion: atribBot,
    });
    expect(okBot).toBe(true);

    // Vaciamos RAM y rehidratamos desde Postgres.
    resetStore();
    await listarYSincronizarTenantsControl();

    expect(control.tenants.get(tenantWebId)?.atribucion).toEqual(atribWeb);
    expect(control.tenants.get(tenantBotId)?.atribucion).toEqual(atribBot);

    const [fila] = await db.select({ atribucion: tenants.atribucion }).from(tenants).where(eq(tenants.id, tenantWebId));
    expect(fila?.atribucion).toEqual(atribWeb);
  });

  it("persiste mp_webhook_events.detalle redactado y lo lee tras limpiar memoria", async () => {
    const clave = `mp:err:pg:${randomUUID()}`;
    const preapprovalId = `pre-err-${randomUUID()}`;
    clavesMpCreadas.push(clave);

    registrarErrorWebhookMp({
      clave,
      preapprovalId,
      estado: "mp_no_disponible",
      detalle: "HTTP 502 con Bearer secreto_oculto_999999 para dueno@kiosco.ar",
    });

    // Esperamos que el write-through best-effort persista en Postgres.
    await new Promise((r) => setTimeout(r, 150));
    olvidarEventosMpEnMemoria();

    const errores = await listarErroresWebhookMp(50);
    const encontrado = errores.find((e) => e.clave === clave);
    expect(encontrado).toBeDefined();
    expect(encontrado?.detalle).toContain("HTTP 502");
    expect(encontrado?.detalle).toContain("[REDACTED]");
    expect(encontrado?.detalle).not.toContain("secreto_oculto_999999");
    expect(encontrado?.detalle).not.toContain("dueno@kiosco.ar");
  });

  it("persiste conversion_outbox idempotente, respeta backoff y sobrevive a resetStore()", async () => {
    const preId = `pre-outbox-${randomUUID()}`;
    const clave = `StartTrial:${preId}:meta_capi`;
    clavesOutboxCreadas.push(clave);

    const primero = await encolarConversionSiNueva({
      destino: "meta_capi",
      tipoEvento: "StartTrial",
      payload: {
        eventId: `StartTrial:${preId}`,
        eventTimeIso: "2026-12-20T15:00:00.000Z",
        preapprovalId: preId,
        tenantId: null,
        prospectoId: null,
        planId: "plus",
        montoArs: null,
        moneda: "ARS",
        ctwaClid: "ctwa-outbox-1",
        gclid: null,
        fbclid: null,
        emailSha256: sha256Hex("test@kiosco.ar"),
        telefonoSha256: null,
      },
      ahoraIso: "2026-12-20T15:00:00.000Z",
    });
    expect(primero.encolado).toBe(true);

    // Duplicado con la misma clave devuelve encolado=false y mismo id.
    const dup = await encolarConversionSiNueva({
      destino: "meta_capi",
      tipoEvento: "StartTrial",
      payload: primero.evento.payload,
      ahoraIso: "2026-12-20T15:01:00.000Z",
    });
    expect(dup.encolado).toBe(false);
    expect(dup.evento.id).toBe(primero.evento.id);

    // Programamos reintento futuro y limpiamos memoria.
    await actualizarEventoOutboxConversion({
      claveIdempotencia: clave,
      estado: "pendiente",
      intentos: 1,
      proximoReintentoEn: "2026-12-20T15:05:00.000Z",
      ultimoError: "HTTP 500",
      actualizadoEn: "2026-12-20T15:01:00.000Z",
    });
    resetStore();

    const antes = await listarConversionesOutboxListas({
      destino: "meta_capi",
      ahoraMs: Date.parse("2026-12-20T15:04:00.000Z"),
    });
    expect(antes.some((e) => e.id === primero.evento.id)).toBe(false);

    const vencido = await listarConversionesOutboxListas({
      destino: "meta_capi",
      ahoraMs: Date.parse("2026-12-20T15:06:00.000Z"),
    });
    const encontrado = vencido.find((e) => e.id === primero.evento.id);
    expect(encontrado).toBeDefined();
    expect(encontrado?.intentos).toBe(1);
    expect(encontrado?.ultimoError).toBe("HTTP 500");

    const porId = await obtenerConversionOutboxPorId(primero.evento.id);
    expect(porId?.claveIdempotencia).toBe(clave);
  });

  it("webhook MP en frío lee atribución y email desde Postgres y encola Subscribe_Purchase en conversion_outbox", async () => {
    const db = getControlDb();
    const ownerSub = `sub-mp-cold-${randomUUID()}`;
    const tenantId = randomUUID();
    const preId = `pre-cold-${randomUUID()}`;
    const payId = `pay-cold-${randomUUID()}`;
    const evtId = `evt-cold-${randomUUID()}`;
    usersCreados.push(ownerSub);
    tenantsCreados.push(tenantId);
    preapprovalsCreados.push(preId);
    clavesMpCreadas.push(`mp:payment:${evtId}:${payId}`);
    clavesOutboxCreadas.push(
      `Subscribe_Purchase:${preId}:meta_capi`,
      `Subscribe_Purchase:${preId}:google_data_manager`,
    );

    await db.insert(users).values({
      googleSub: ownerSub,
      email: "ColdOwner@Kiosco.ar",
      emailVerificado: true,
    });
    await db.insert(tenants).values({
      id: tenantId,
      nombreComercio: "Kiosco Cold Start",
      slug: `kiosco-cold-${tenantId.slice(0, 8)}`,
      estado: "activo",
      plan: "plus",
      moneda: "ARS",
      ownerGoogleSub: ownerSub,
      esDemo: false,
      atribucion: {
        utmSource: "google",
        utmMedium: "cpc",
        utmCampaign: "cold-start",
        utmContent: null,
        utmTerm: null,
        gclid: "gclid-cold-pg",
        fbclid: "fbclid-cold-pg",
      },
    });
    await db.insert(mpPreapprovalTenants).values({
      preapprovalId: preId,
      tenantId,
      planId: "plus",
    });

    // Proceso arranca en frío: RAM completamente vacía.
    resetStore();
    olvidarEventosMpEnMemoria();
    process.env.MP_WEBHOOK_SECRET = MP_SECRET;
    process.env.MP_ACCESS_TOKEN = "APP_USR-cold-test";

    vi.stubGlobal("fetch", async (url: string | URL) => {
      if (String(url).includes(`/v1/payments/${payId}`)) {
        return new Response(
          JSON.stringify({
            id: payId,
            status: "approved",
            preapproval_id: preId,
            transaction_amount: 30000,
            currency_id: "ARS",
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      throw new Error(`Fetch inesperado: ${String(url)}`);
    });

    const tsSec = Math.floor(Date.now() / 1000);
    const res = await postMpWebhook(
      ctx(`http://x/api/billing/webhooks/mercadopago?type=payment&data.id=${payId}`, {
        method: "POST",
        headers: firmarMp(payId, `req-${evtId}`, tsSec),
        body: { id: evtId, type: "payment", data: { id: payId } },
      }),
    );
    expect(res.status).toBe(200);

    resetStore();
    const compras = (await listarConversionesOutbox({ tipoEvento: "Subscribe_Purchase" })).filter(
      (e) => e.payload.preapprovalId === preId,
    );
    expect(compras).toHaveLength(2);
    for (const ev of compras) {
      expect(ev.payload.tenantId).toBe(tenantId);
      expect(ev.payload.gclid).toBe("gclid-cold-pg");
      expect(ev.payload.fbclid).toBe("fbclid-cold-pg");
      expect(ev.payload.montoArs).toBe(30000);
      expect(ev.payload.emailSha256).toBe(sha256Hex("coldowner@kiosco.ar"));
    }
  });

  it("webhook MP tolera limpiamente que prospecto y tenants.atribucion no estén en Postgres (alta degradada a memoria)", async () => {
    const preId = `pre-degradado-${randomUUID()}`;
    const payId = `pay-degradado-${randomUUID()}`;
    const evtId = `evt-degradado-${randomUUID()}`;
    clavesMpCreadas.push(`mp:payment:${evtId}:${payId}`);
    clavesOutboxCreadas.push(
      `Subscribe_Purchase:${preId}:meta_capi`,
      `Subscribe_Purchase:${preId}:google_data_manager`,
    );

    // Ni el tenant ni el prospecto existen en Postgres (simulando alta degradada a memoria o perdida).
    process.env.MP_WEBHOOK_SECRET = MP_SECRET;
    process.env.MP_ACCESS_TOKEN = "APP_USR-degradado-test";

    vi.stubGlobal("fetch", async (url: string | URL) => {
      if (String(url).includes(`/v1/payments/${payId}`)) {
        return new Response(
          JSON.stringify({
            id: payId,
            status: "approved",
            preapproval_id: preId,
            transaction_amount: 20000,
            currency_id: "ARS",
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      throw new Error(`Fetch inesperado: ${String(url)}`);
    });

    const tsSec = Math.floor(Date.now() / 1000);
    const res = await postMpWebhook(
      ctx(`http://x/api/billing/webhooks/mercadopago?type=payment&data.id=${payId}`, {
        method: "POST",
        headers: firmarMp(payId, `req-${evtId}`, tsSec),
        body: { id: evtId, type: "payment", data: { id: payId } },
      }),
    );
    expect(res.status).toBe(200);

    resetStore();
    const compras = (await listarConversionesOutbox({ tipoEvento: "Subscribe_Purchase" })).filter(
      (e) => e.payload.preapprovalId === preId,
    );
    expect(compras).toHaveLength(2);
    for (const ev of compras) {
      expect(ev.payload.montoArs).toBe(20000);
      expect(ev.payload.gclid).toBeNull();
      expect(ev.payload.ctwaClid).toBeNull();
      expect(ev.payload.prospectoId).toBeNull();
    }
  });

  it("falla cerrado (BaseNoDisponible / 503) en conversion_outbox y job despachar-conversiones cuando Postgres cae", async () => {
    process.env.CONTROL_DATABASE_URL = "postgres://postgres@127.0.0.1:1/invalida";
    process.env.JOBS_SECRET = "job-secret-pg-fail";
    process.env.META_PIXEL_ID = "pixel-fail";
    process.env.META_CAPI_ACCESS_TOKEN = "meta-token-fail";

    await expect(
      encolarConversionSiNueva({
        destino: "meta_capi",
        tipoEvento: "StartTrial",
        payload: {
          eventId: "StartTrial:pre-fail-db",
          eventTimeIso: "2026-12-20T16:00:00.000Z",
          preapprovalId: "pre-fail-db",
          tenantId: null,
          prospectoId: null,
          planId: "basico",
          montoArs: null,
          moneda: "ARS",
          ctwaClid: null,
          gclid: null,
          fbclid: null,
          emailSha256: null,
          telefonoSha256: null,
        },
      }),
    ).rejects.toBeInstanceOf(BaseNoDisponible);

    const resJob = await postDespacharConversiones(
      ctx("http://x/api/jobs/despachar-conversiones", {
        method: "POST",
        headers: { "X-Job-Secret": "job-secret-pg-fail" },
      }),
    );
    expect(resJob.status).toBe(503);
    const bodyJob = (await resJob.json()) as { error: string };
    expect(bodyJob.error).toBe("base_no_disponible");

    // Webhook MP también responde 503 y libera el reclamo para que el reintento de MP encole al volver DB.
    const preRetry = `pre-mp-503-${randomUUID()}`;
    const payRetry = `pay-mp-503-${randomUUID()}`;
    const evtRetry = `evt-mp-503-${randomUUID()}`;
    clavesMpCreadas.push(`mp:payment:${evtRetry}:${payRetry}`, `mp:payment:${payRetry}`);
    clavesOutboxCreadas.push(
      `Subscribe_Purchase:${preRetry}:meta_capi`,
      `Subscribe_Purchase:${preRetry}:google_data_manager`,
    );
    process.env.MP_WEBHOOK_SECRET = MP_SECRET;
    process.env.MP_ACCESS_TOKEN = "APP_USR-503-test";
    vi.stubGlobal("fetch", async (url: string | URL) => {
      if (String(url).includes(`/v1/payments/${payRetry}`)) {
        return new Response(
          JSON.stringify({
            id: payRetry,
            status: "approved",
            preapproval_id: preRetry,
            transaction_amount: 25000,
            currency_id: "ARS",
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      throw new Error(`Fetch inesperado: ${String(url)}`);
    });

    const tsSec = Math.floor(Date.now() / 1000);
    const resMpFail = await postMpWebhook(
      ctx(`http://x/api/billing/webhooks/mercadopago?type=payment&data.id=${payRetry}`, {
        method: "POST",
        headers: firmarMp(payRetry, `req-${evtRetry}`, tsSec),
        body: { id: evtRetry, type: "payment", data: { id: payRetry } },
      }),
    );
    expect(resMpFail.status).toBe(503);

    // /api/admin/salud-tecnica también responde 503 controlado ante caída de DB.
    process.env.ADMIN_ALLOWLIST_SUBS = ADMIN_SUB;
    const sidFail = sesionEnStore(ADMIN_SUB, null);
    const resSaludFail = await getAdminSaludTecnica(
      ctx("http://x/api/admin/salud-tecnica", { headers: { cookie: `__Host-sesion=${sidFail}` } }),
    );
    expect(resSaludFail.status).toBe(503);

    // Recuperada Postgres, el reintento del mismo webhook MP encola Subscribe_Purchase.
    process.env.CONTROL_DATABASE_URL = PG_URL!;
    const resMpRetry = await postMpWebhook(
      ctx(`http://x/api/billing/webhooks/mercadopago?type=payment&data.id=${payRetry}`, {
        method: "POST",
        headers: firmarMp(payRetry, `req-${evtRetry}`, tsSec),
        body: { id: evtRetry, type: "payment", data: { id: payRetry } },
      }),
    );
    expect(resMpRetry.status).toBe(200);
    const encolados = (await listarConversionesOutbox({ tipoEvento: "Subscribe_Purchase" })).filter(
      (e) => e.payload.preapprovalId === preRetry,
    );
    expect(encolados).toHaveLength(2);
  });

  it("endpoints /api/admin/embudo, /api/admin/salud-tecnica y reintentar-outbox operan desde Postgres tras resetStore()", async () => {
    const sufijo = randomUUID().replace(/\D/g, "").slice(0, 8).padEnd(8, "9");
    const telefono = `+54911${sufijo}`;
    const preId = `pre-admin-pg-${randomUUID()}`;
    const claveOutbox = `StartTrial:${preId}:meta_capi`;
    telefonosCreados.push(telefono);
    clavesOutboxCreadas.push(claveOutbox);

    await registrarOActualizarProspecto({
      telefonoE164: telefono,
      atribucion: { ctwaClid: "ctwa-admin-pg", utmCampaign: "camp-admin-pg" },
    });
    await actualizarProspectoBot({
      telefonoE164: telefono,
      patch: { nombre: "Despensa Admin PG", estado: "demo_vista", pasoBot: "demo_completada" },
    });

    const { evento } = await encolarConversionSiNueva({
      destino: "meta_capi",
      tipoEvento: "StartTrial",
      payload: {
        eventId: `StartTrial:${preId}`,
        eventTimeIso: "2026-12-20T17:00:00.000Z",
        preapprovalId: preId,
        tenantId: null,
        prospectoId: null,
        planId: "plus",
        montoArs: null,
        moneda: "ARS",
        ctwaClid: "ctwa-admin-pg",
        gclid: null,
        fbclid: null,
        emailSha256: null,
        telefonoSha256: null,
      },
    });
    await actualizarEventoOutboxConversion({
      claveIdempotencia: claveOutbox,
      estado: "error",
      intentos: 5,
      proximoReintentoEn: null,
      ultimoError: "HTTP 502 previo",
      actualizadoEn: "2026-12-20T17:05:00.000Z",
    });

    // Vaciamos toda la RAM y creamos solo la sesión admin.
    resetStore();
    resetAdmin();
    process.env.ADMIN_ALLOWLIST_SUBS = ADMIN_SUB;
    process.env.META_PIXEL_ID = "pixel-admin-pg";
    process.env.META_CAPI_ACCESS_TOKEN = "meta-token-admin-pg";
    const sid = sesionEnStore(ADMIN_SUB, null);

    const resEmbudo = await getAdminEmbudo(
      ctx("http://x/api/admin/embudo", { headers: { cookie: `__Host-sesion=${sid}` } }),
    );
    expect(resEmbudo.status).toBe(200);
    const embudo = (await resEmbudo.json()) as {
      prospectos_calientes: Array<{ telefono_e164: string; nombre: string | null }>;
    };
    expect(embudo.prospectos_calientes.some((p) => p.telefono_e164 === telefono)).toBe(true);

    const resSalud = await getAdminSaludTecnica(
      ctx("http://x/api/admin/salud-tecnica", { headers: { cookie: `__Host-sesion=${sid}` } }),
    );
    expect(resSalud.status).toBe(200);
    const salud = (await resSalud.json()) as {
      errores: Array<{ evento_id: string | null; estado: string }>;
    };
    expect(salud.errores.some((e) => e.evento_id === evento.id && e.estado === "error")).toBe(true);

    const postReintentar = crearPostReintentarOutbox({
      fetchFn: async () => ({ ok: true, status: 200, json: async () => ({ events_received: 1 }) }),
    });
    const resRetry = await postReintentar(
      ctx("http://x/api/admin/salud-tecnica/reintentar-outbox", {
        method: "POST",
        headers: { cookie: `__Host-sesion=${sid}`, "content-type": "application/json" },
        body: JSON.stringify({ evento_id: evento.id }),
      }),
    );
    expect(resRetry.status).toBe(200);

    // Confirmamos persistencia en Postgres tras otro resetStore().
    resetStore();
    const recargado = await obtenerConversionOutboxPorId(evento.id);
    expect(recargado?.estado).toBe("enviado");
    expect(recargado?.intentos).toBe(6);
  });
});
