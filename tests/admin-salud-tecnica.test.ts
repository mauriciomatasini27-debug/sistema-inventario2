import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ctx } from "./helpers/ctx.js";
import { sesionEnStore } from "./helpers/sesion.js";
import { control, resetStore } from "../src/lib/store.js";
import { adminStore, resetAdmin } from "../src/lib/admin-store.js";
import { crearAlmacenBotConsultas } from "../src/lib/repos/_almacen.js";
import {
  actualizarEventoOutboxConversion,
  encolarConversionSiNueva,
} from "../src/lib/repos/conversiones-outbox.js";
import {
  olvidarEventosMpEnMemoria,
  registrarErrorWebhookMp,
} from "../src/lib/repos/mp-webhooks.js";
import { mesAR } from "../src/lib/fecha-ar.js";
import {
  calcularSaludTecnicaAdmin,
  clasificarAlertaWa,
  redactarDetalleError,
} from "../src/modules/admin/salud-tecnica.js";
import type { EventoOutboxConversion } from "../src/modules/ventas/outbox-conversiones.js";
import { GET as getAdminSaludTecnica } from "../src/pages/api/admin/salud-tecnica.js";
import {
  crearPostReintentarOutbox,
  POST as postReintentarOutbox,
} from "../src/pages/api/admin/salud-tecnica/reintentar-outbox.js";

const ADMIN_SUB = "sub-admin-17";

describe("17: Salud técnica y Costos — núcleo puro", () => {
  it("clasifica umbrales de consumo mensual WhatsApp en normal (<800), amarilla (>=800) y roja (>=1000)", () => {
    expect(clasificarAlertaWa(0)).toBe("normal");
    expect(clasificarAlertaWa(799)).toBe("normal");
    expect(clasificarAlertaWa(800)).toBe("amarilla");
    expect(clasificarAlertaWa(999)).toBe("amarilla");
    expect(clasificarAlertaWa(1000)).toBe("roja");
    expect(clasificarAlertaWa(1450)).toBe("roja");
  });

  it("calcula consumo mensual ordenable por volumen, estado vacío y log unificado sin secretos ni PII", () => {
    const vacio = calcularSaludTecnicaAdmin({
      mes: "2026-12",
      tenants: [],
      usoMensualWa: new Map(),
      erroresOutbox: [],
      erroresMp: [],
    });
    expect(vacio.consumo_wa).toEqual([]);
    expect(vacio.errores).toEqual([]);
    expect(vacio.resumen).toEqual({
      comercios_con_consumo: 0,
      total_mensajes_mes: 0,
      alertas_amarillas: 0,
      alertas_rojas: 0,
      errores_recientes: 0,
      errores_reintentables: 0,
    });

    const outboxErr: EventoOutboxConversion = {
      id: "evt-1",
      destino: "meta_capi",
      tipoEvento: "StartTrial",
      claveIdempotencia: "StartTrial:pre-1:meta_capi",
      payload: {
        eventId: "ev-1",
        eventTimeIso: "2026-12-16T10:00:00.000Z",
        preapprovalId: "pre-1",
        tenantId: "t-1",
        prospectoId: null,
        planId: "plus",
        montoArs: null,
        moneda: "ARS",
        ctwaClid: null,
        gclid: null,
        fbclid: null,
        emailSha256: "hash-em",
        telefonoSha256: "hash-ph",
      },
      estado: "error",
      intentos: 5,
      proximoReintentoEn: null,
      ultimoError: "HTTP 500 con Bearer secreto_meta_123456 y dueno@kiosco.com",
      creadoEn: "2026-12-16T10:00:00.000Z",
      actualizadoEn: "2026-12-16T10:05:00.000Z",
    };

    const resDesc = calcularSaludTecnicaAdmin({
      mes: "2026-12",
      tenants: [
        { id: "t-1", nombre: "Kiosco Sol", slug: "kiosco-sol", plan: "plus", estado: "activo" },
        { id: "t-2", nombre: "Almacén Luna", slug: "almacen-luna", plan: "basico", estado: "activo" },
        { id: "t-3", nombre: "Bar Estrella", slug: "bar-estrella", plan: "pro", estado: "activo" },
      ],
      usoMensualWa: new Map([
        ["t-1", 800],
        ["t-2", 1200],
        ["t-3", 150],
      ]),
      erroresOutbox: [outboxErr],
      erroresMp: [
        {
          id: "mp-err-1",
          clave: "mp:payment:999",
          preapprovalId: "pre-999",
          tenantId: "t-2",
          estado: "mp_no_disponible",
          detalle: "HTTP 502 access_token=TEST-TOKEN-987654321",
          ocurridoEn: "2026-12-16T11:00:00.000Z",
        },
      ],
      ordenConsumo: "desc",
    });

    expect(resDesc.consumo_wa.map((c) => [c.tenant_id, c.mensajes_mes, c.alerta])).toEqual([
      ["t-2", 1200, "roja"],
      ["t-1", 800, "amarilla"],
      ["t-3", 150, "normal"],
    ]);
    expect(resDesc.resumen).toEqual({
      comercios_con_consumo: 3,
      total_mensajes_mes: 2150,
      alertas_amarillas: 1,
      alertas_rojas: 1,
      errores_recientes: 2,
      errores_reintentables: 1,
    });
    expect(resDesc.errores[0]?.id).toBe("mp-err-1");
    expect(resDesc.errores[0]?.reintentable).toBe(false);
    expect(resDesc.errores[0]?.detalle).not.toContain("TEST-TOKEN-987654321");
    expect(resDesc.errores[1]?.id).toBe("evt-1");
    expect(resDesc.errores[1]?.reintentable).toBe(true);
    expect(resDesc.errores[1]?.detalle).not.toContain("secreto_meta_123456");
    expect(resDesc.errores[1]?.detalle).not.toContain("dueno@kiosco.com");

    const resAsc = calcularSaludTecnicaAdmin({
      mes: "2026-12",
      tenants: [],
      usoMensualWa: new Map([
        ["t-1", 800],
        ["t-2", 1200],
      ]),
      erroresOutbox: [],
      erroresMp: [],
      ordenConsumo: "asc",
    });
    expect(resAsc.consumo_wa.map((c) => c.tenant_id)).toEqual(["t-1", "t-2"]);

    expect(redactarDetalleError("x-signature=ts=1,v1=abc123def456")).not.toContain("abc123def456");
  });
});

describe("17: GET /api/admin/salud-tecnica", () => {
  beforeEach(() => {
    resetStore();
    resetAdmin();
    olvidarEventosMpEnMemoria();
    process.env.ADMIN_ALLOWLIST_SUBS = ADMIN_SUB;
    delete process.env.CONTROL_DATABASE_URL;
    delete process.env.TENANT_DATABASE_URL;
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("exige allowlist admin, valida orden y devuelve consumo mensual WA + log unificado de errores", async () => {
    const sinSesion = await getAdminSaludTecnica(ctx("http://x/api/admin/salud-tecnica"));
    expect(sinSesion.status).toBe(403);

    const noAdminSid = sesionEnStore("sub-comun", null);
    const noAdmin = await getAdminSaludTecnica(
      ctx("http://x/api/admin/salud-tecnica", { headers: { cookie: `__Host-sesion=${noAdminSid}` } }),
    );
    expect(noAdmin.status).toBe(403);

    const sid = sesionEnStore(ADMIN_SUB, null);
    const ordenInvalido = await getAdminSaludTecnica(
      ctx("http://x/api/admin/salud-tecnica?orden=random", { headers: { cookie: `__Host-sesion=${sid}` } }),
    );
    expect(ordenInvalido.status).toBe(422);

    control.tenants.set("t-a", {
      id: "t-a",
      nombreComercio: "Kiosco A",
      slug: "kiosco-a",
      plan: "plus",
      estado: "activo",
      moneda: "ARS",
      ownerGoogleSub: "sub-a",
      esDemo: false,
      creadoEn: new Date().toISOString(),
    });
    control.tenants.set("t-b", {
      id: "t-b",
      nombreComercio: "Kiosco B",
      slug: "kiosco-b",
      plan: "basico",
      estado: "activo",
      moneda: "ARS",
      ownerGoogleSub: "sub-b",
      esDemo: false,
      creadoEn: new Date().toISOString(),
    });

    const ahoraMs = Date.now();
    const almacenWa = crearAlmacenBotConsultas();
    for (let i = 0; i < 805; i++) {
      almacenWa.guardar(`wamid-a-${i}`, { tenantId: "t-a", creadoEnMs: ahoraMs });
    }
    for (let i = 0; i < 1020; i++) {
      almacenWa.guardar(`wamid-b-${i}`, { tenantId: "t-b", creadoEnMs: ahoraMs });
    }

    const { evento: evMeta } = await encolarConversionSiNueva({
      destino: "meta_capi",
      tipoEvento: "StartTrial",
      payload: {
        eventId: "ev-meta-1",
        eventTimeIso: "2026-12-16T09:00:00.000Z",
        preapprovalId: "pre-meta-1",
        tenantId: "t-a",
        prospectoId: null,
        planId: "plus",
        montoArs: null,
        moneda: "ARS",
        ctwaClid: null,
        gclid: null,
        fbclid: null,
        emailSha256: "hash-e",
        telefonoSha256: "hash-p",
      },
      ahoraIso: "2026-12-16T09:00:00.000Z",
    });
    await actualizarEventoOutboxConversion({
      claveIdempotencia: evMeta.claveIdempotencia,
      estado: "error",
      intentos: 5,
      proximoReintentoEn: null,
      ultimoError: "HTTP 500 meta error",
      actualizadoEn: "2026-12-16T09:10:00.000Z",
    });

    registrarErrorWebhookMp({
      clave: "mp:payment:42",
      preapprovalId: "pre-mp-42",
      tenantId: "t-b",
      estado: "mp_no_disponible",
      detalle: "MP timeout",
      ocurridoEn: "2026-12-16T10:00:00.000Z",
    });

    const res = await getAdminSaludTecnica(
      ctx("http://x/api/admin/salud-tecnica?orden=asc", { headers: { cookie: `__Host-sesion=${sid}` } }),
    );
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.mes).toBe(mesAR(ahoraMs));
    expect(data.orden_consumo).toBe("asc");
    expect(data.consumo_wa.map((c: { tenant_id: string; mensajes_mes: number; alerta: string }) => [
      c.tenant_id,
      c.mensajes_mes,
      c.alerta,
    ])).toEqual([
      ["t-a", 805, "amarilla"],
      ["t-b", 1020, "roja"],
    ]);
    expect(data.errores.length).toBe(2);
    expect(data.errores[0]?.origen).toBe("mercadopago_webhook");
    expect(data.errores[1]?.origen).toBe("meta_capi");
    expect(data.errores[1]?.reintentable).toBe(true);
  });
});

describe("17: POST /api/admin/salud-tecnica/reintentar-outbox", () => {
  beforeEach(() => {
    resetStore();
    resetAdmin();
    olvidarEventosMpEnMemoria();
    process.env.ADMIN_ALLOWLIST_SUBS = ADMIN_SUB;
    delete process.env.CONTROL_DATABASE_URL;
    delete process.env.TENANT_DATABASE_URL;
    delete process.env.META_PIXEL_ID;
    delete process.env.META_CAPI_ACCESS_TOKEN;
    delete process.env.GOOGLE_DATA_MANAGER_ACCESS_TOKEN;
    delete process.env.GOOGLE_ADS_CUSTOMER_ID;
    delete process.env.GOOGLE_ADS_CONVERSION_ACTION_START_TRIAL;
    delete process.env.GOOGLE_ADS_CONVERSION_ACTION_PURCHASE;
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("exige allowlist, reauth reciente, valida payload y audita reintento manual de outbox", async () => {
    const sinReauthSid = sesionEnStore(ADMIN_SUB, null, new Date(Date.now() - 10 * 60_000));
    const sinReauth = await postReintentarOutbox(
      ctx("http://x/api/admin/salud-tecnica/reintentar-outbox", {
        method: "POST",
        headers: { cookie: `__Host-sesion=${sinReauthSid}`, "content-type": "application/json" },
        body: JSON.stringify({ evento_id: "ev-1" }),
      }),
    );
    expect(sinReauth.status).toBe(401);
    const bodyReauth = await sinReauth.json();
    expect(bodyReauth.codigo).toBe("reauth_requerida");

    const sid = sesionEnStore(ADMIN_SUB, null);
    const invalido = await postReintentarOutbox(
      ctx("http://x/api/admin/salud-tecnica/reintentar-outbox", {
        method: "POST",
        headers: { cookie: `__Host-sesion=${sid}`, "content-type": "application/json" },
        body: JSON.stringify({ evento_id: "" }),
      }),
    );
    expect(invalido.status).toBe(422);

    const noExiste = await postReintentarOutbox(
      ctx("http://x/api/admin/salud-tecnica/reintentar-outbox", {
        method: "POST",
        headers: { cookie: `__Host-sesion=${sid}`, "content-type": "application/json" },
        body: JSON.stringify({ evento_id: "no-existe" }),
      }),
    );
    expect(noExiste.status).toBe(404);

    const { evento } = await encolarConversionSiNueva({
      destino: "meta_capi",
      tipoEvento: "StartTrial",
      payload: {
        eventId: "ev-retry-1",
        eventTimeIso: "2026-12-16T09:00:00.000Z",
        preapprovalId: "pre-retry-1",
        tenantId: "t-retry",
        prospectoId: null,
        planId: "plus",
        montoArs: null,
        moneda: "ARS",
        ctwaClid: null,
        gclid: null,
        fbclid: null,
        emailSha256: "hash-em",
        telefonoSha256: "hash-ph",
      },
      ahoraIso: "2026-12-16T09:00:00.000Z",
    });
    await actualizarEventoOutboxConversion({
      claveIdempotencia: evento.claveIdempotencia,
      estado: "error",
      intentos: 5,
      proximoReintentoEn: null,
      ultimoError: "HTTP 500 previo",
      actualizadoEn: "2026-12-16T09:10:00.000Z",
    });

    const sinCred = await postReintentarOutbox(
      ctx("http://x/api/admin/salud-tecnica/reintentar-outbox", {
        method: "POST",
        headers: { cookie: `__Host-sesion=${sid}`, "content-type": "application/json" },
        body: JSON.stringify({ evento_id: evento.id }),
      }),
    );
    expect(sinCred.status).toBe(503);
    expect(adminStore.actos.at(-1)?.actoKind).toBe("outbox_reintentado");

    process.env.META_PIXEL_ID = "pixel-123";
    process.env.META_CAPI_ACCESS_TOKEN = "meta-secret-token-xyz";

    const postOk = crearPostReintentarOutbox({
      fetchFn: async () => ({ ok: true, status: 200, json: async () => ({ events_received: 1 }) }),
    });
    const okRes = await postOk(
      ctx("http://x/api/admin/salud-tecnica/reintentar-outbox", {
        method: "POST",
        headers: { cookie: `__Host-sesion=${sid}`, "content-type": "application/json" },
        body: JSON.stringify({ evento_id: evento.id }),
      }),
    );
    expect(okRes.status).toBe(200);
    const okData = await okRes.json();
    expect(okData.ok).toBe(true);
    expect(okData.estado).toBe("enviado");

    const ultimoActo = adminStore.actos.at(-1);
    expect(ultimoActo?.actoKind).toBe("outbox_reintentado");
    expect(ultimoActo?.tenantId).toBe("t-retry");
    expect(ultimoActo?.detalle).toEqual({
      kind: "outbox_reintentado",
      eventoId: evento.id,
      destino: "meta_capi",
      resultado: "enviado",
      tenantId: "t-retry",
    });

    const yaEnviado = await postOk(
      ctx("http://x/api/admin/salud-tecnica/reintentar-outbox", {
        method: "POST",
        headers: { cookie: `__Host-sesion=${sid}`, "content-type": "application/json" },
        body: JSON.stringify({ evento_id: evento.id }),
      }),
    );
    expect(yaEnviado.status).toBe(409);

    const { evento: evGoogle } = await encolarConversionSiNueva({
      destino: "google_data_manager",
      tipoEvento: "Subscribe_Purchase",
      payload: {
        eventId: "ev-gdm-1",
        eventTimeIso: "2026-12-16T09:00:00.000Z",
        preapprovalId: "pre-gdm-1",
        tenantId: "t-gdm",
        prospectoId: null,
        planId: "pro",
        montoArs: 50000,
        moneda: "ARS",
        ctwaClid: null,
        gclid: "gclid-1",
        fbclid: null,
        emailSha256: "hash-em-2",
        telefonoSha256: null,
      },
      ahoraIso: "2026-12-16T09:00:00.000Z",
    });
    await actualizarEventoOutboxConversion({
      claveIdempotencia: evGoogle.claveIdempotencia,
      estado: "error",
      intentos: 5,
      proximoReintentoEn: null,
      ultimoError: "HTTP 503 previo",
      actualizadoEn: "2026-12-16T09:10:00.000Z",
    });

    process.env.GOOGLE_DATA_MANAGER_ACCESS_TOKEN = "gdm-secret-token";
    process.env.GOOGLE_ADS_CUSTOMER_ID = "1234567890";
    process.env.GOOGLE_ADS_CONVERSION_ACTION_START_TRIAL = "111";
    process.env.GOOGLE_ADS_CONVERSION_ACTION_PURCHASE = "222";

    const postFallo = crearPostReintentarOutbox({
      fetchFn: async () => ({ ok: false, status: 500, json: async () => ({ error: "upstream error" }) }),
    });
    const falloRes = await postFallo(
      ctx("http://x/api/admin/salud-tecnica/reintentar-outbox", {
        method: "POST",
        headers: { cookie: `__Host-sesion=${sid}`, "content-type": "application/json" },
        body: JSON.stringify({ evento_id: evGoogle.id }),
      }),
    );
    expect(falloRes.status).toBe(502);
    expect(adminStore.actos.at(-1)?.detalle).toEqual({
      kind: "outbox_reintentado",
      eventoId: evGoogle.id,
      destino: "google_data_manager",
      resultado: "error",
      tenantId: "t-gdm",
    });
  });
});

describe("17: Cableado UI #panel-salud en src/pages/admin.astro", () => {
  it("expone tabla de consumo WhatsApp con alertas, ordenamiento, log de errores y botón de reintento", () => {
    const astro = readFileSync(new URL("../src/pages/admin.astro", import.meta.url), "utf8");
    expect(astro).toContain('id="panel-salud"');
    expect(astro).toContain('id="salud-wa-tabla"');
    expect(astro).toContain('id="salud-wa-orden"');
    expect(astro).toContain('id="salud-errores-tabla"');
    expect(astro).toContain("/api/admin/salud-tecnica");
    expect(astro).toContain("/api/admin/salud-tecnica/reintentar-outbox");
  });
});
