import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createHash, createHmac } from "node:crypto";
import { ctx } from "./helpers/ctx.js";
import { control, resetStore } from "../src/lib/store.js";
import { crearProveedorCobro, olvidarPlanesEnMemoria } from "../src/lib/repos/planes.js";
import { olvidarEventosMpEnMemoria } from "../src/lib/repos/mp-webhooks.js";
import {
  actualizarProspectoBot,
  obtenerProspectoPorPreapprovalId,
  registrarOActualizarProspecto,
} from "../src/lib/repos/prospectos.js";
import { listarConversionesOutbox } from "../src/lib/repos/conversiones-outbox.js";
import { POST as postMpWebhook } from "../src/pages/api/billing/webhooks/mercadopago.js";

const MP_SECRET = "mp-secret-ventas-10";
const AHORA_MS = Date.parse("2026-12-16T14:00:00.000Z");
const TS = String(Math.floor(AHORA_MS / 1000));

function sha256Hex(valor: string): string {
  return createHash("sha256").update(valor, "utf8").digest("hex");
}

function firmarMp(dataId: string, requestId = "req-v10-1") {
  const manifest = `id:${dataId.toLowerCase()};request-id:${requestId};ts:${TS};`;
  const v1 = createHmac("sha256", MP_SECRET).update(manifest, "utf8").digest("hex");
  return {
    "x-signature": `ts=${TS},v1=${v1}`,
    "x-request-id": requestId,
    "content-type": "application/json",
  };
}

function enviarWebhookMp(
  tipo: "subscription_preapproval" | "subscription_authorized_payment" | "payment",
  dataId: string,
  eventoId: string,
) {
  return postMpWebhook(
    ctx(`http://x/api/billing/webhooks/mercadopago?type=${tipo}&data.id=${dataId}`, {
      method: "POST",
      headers: firmarMp(dataId, `req-${eventoId}`),
      body: {
        id: eventoId,
        live_mode: true,
        type: tipo,
        date_created: new Date(AHORA_MS).toISOString(),
        user_id: 1,
        api_version: "v1",
        action: "updated",
        data: { id: dataId },
      },
    }),
  );
}

describe("10: Outbox de conversiones desde webhook MP (StartTrial y Subscribe/Purchase)", () => {
  const llamadasFetch: string[] = [];

  beforeEach(() => {
    resetStore();
    olvidarPlanesEnMemoria();
    olvidarEventosMpEnMemoria();
    llamadasFetch.length = 0;
    process.env.MP_WEBHOOK_SECRET = MP_SECRET;
    process.env.MP_ACCESS_TOKEN = "APP_USR-test-10";
    delete process.env.WHATSAPP_PHONE_NUMBER_ID;
    delete process.env.WHATSAPP_TOKEN;
    delete process.env.TENANT_MODE;
    delete process.env.CONTROL_DATABASE_URL;
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
    delete process.env.MP_WEBHOOK_SECRET;
    delete process.env.MP_ACCESS_TOKEN;
  });

  it("encola StartTrial idempotente al autorizar preapproval sin llamar a Meta ni Google", async () => {
    vi.useFakeTimers({ now: AHORA_MS });

    await registrarOActualizarProspecto({
      telefonoE164: "+5491155551234",
      atribucion: {
        ctwaClid: "ctwa-clid-10",
        gclid: "gclid-10",
        fbclid: "fbclid-10",
      },
    });
    await actualizarProspectoBot({
      telefonoE164: "+5491155551234",
      patch: {
        nombre: "Kiosco Sol",
        planElegido: "plus",
        email: " Dueno@Kiosco.COM ",
        preapprovalId: "pre-conv-1",
        estado: "link_mp_enviado",
      },
    });

    vi.stubGlobal("fetch", async (url: string | URL) => {
      const s = String(url);
      llamadasFetch.push(s);
      if (s.includes("/preapproval/pre-conv-1")) {
        return new Response(
          JSON.stringify({
            id: "pre-conv-1",
            status: "authorized",
            external_reference: "prospecto:ignorar",
            reason: "Plan plus",
            auto_recurring: { transaction_amount: 29900, currency_id: "ARS" },
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      throw new Error(`Fetch inesperado fuera de MP: ${s}`);
    });

    const r1 = await enviarWebhookMp("subscription_preapproval", "pre-conv-1", "evt-pre-1");
    expect(r1.status).toBe(200);

    const eventos = await listarConversionesOutbox();
    expect(eventos).toHaveLength(2);
    expect(eventos.map((e) => e.destino).sort()).toEqual(["google_data_manager", "meta_capi"]);

    for (const ev of eventos) {
      expect(ev.tipoEvento).toBe("StartTrial");
      expect(ev.estado).toBe("pendiente");
      expect(ev.intentos).toBe(0);
      expect(ev.proximoReintentoEn).toBeNull();
      expect(ev.ultimoError).toBeNull();
      expect(ev.payload.preapprovalId).toBe("pre-conv-1");
      expect(ev.payload.ctwaClid).toBe("ctwa-clid-10");
      expect(ev.payload.gclid).toBe("gclid-10");
      expect(ev.payload.fbclid).toBe("fbclid-10");
      expect(ev.payload.moneda).toBe("ARS");
      expect(ev.payload.emailSha256).toBe(sha256Hex("dueno@kiosco.com"));
      expect(ev.payload.telefonoSha256).toBe(sha256Hex("5491155551234"));
      expect(JSON.stringify(ev.payload)).not.toContain("dueno@kiosco.com");
      expect(JSON.stringify(ev.payload)).not.toContain("5491155551234");
    }

    // No hubo llamadas a Meta ni a Google
    expect(llamadasFetch.every((u) => u.includes("mercadopago.com"))).toBe(true);

    // Reenvío con otro eventoId no duplica StartTrial
    const r2 = await enviarWebhookMp("subscription_preapproval", "pre-conv-1", "evt-pre-2");
    expect(r2.status).toBe(200);
    expect(await listarConversionesOutbox()).toHaveLength(2);
  });

  it("encola Subscribe_Purchase con monto real en el primer cobro aprobado, convierte al prospecto y no duplica en cobros mensuales posteriores", async () => {
    vi.useFakeTimers({ now: AHORA_MS });

    await registrarOActualizarProspecto({
      telefonoE164: "+5491144440000",
      atribucion: { ctwaClid: "ctwa-99", gclid: "gclid-99" },
    });
    await actualizarProspectoBot({
      telefonoE164: "+5491144440000",
      patch: {
        nombre: "Almacén Norte",
        planElegido: "plus",
        email: "norte@ejemplo.com",
        preapprovalId: "pre-conv-2",
        estado: "link_mp_enviado",
      },
    });

    vi.stubGlobal("fetch", async (url: string | URL) => {
      const s = String(url);
      if (s.includes("/preapproval/pre-conv-2")) {
        return new Response(
          JSON.stringify({
            id: "pre-conv-2",
            status: "authorized",
            reason: "Plan plus",
            auto_recurring: { transaction_amount: 29900, currency_id: "ARS" },
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      if (s.includes("/authorized_payments/pay-1")) {
        return new Response(
          JSON.stringify({
            id: "pay-1",
            status: "approved",
            preapproval_id: "pre-conv-2",
            payment: { status: "approved", transaction_amount: 29900, currency_id: "ARS" },
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      if (s.includes("/authorized_payments/pay-2")) {
        return new Response(
          JSON.stringify({
            id: "pay-2",
            status: "approved",
            preapproval_id: "pre-conv-2",
            payment: { status: "approved", transaction_amount: 29900, currency_id: "ARS" },
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      if (s.includes("/v1/payments/pay-raw-1")) {
        return new Response(
          JSON.stringify({
            id: "pay-raw-1",
            status: "approved",
            preapproval_id: "pre-conv-2",
            transaction_amount: 29900,
            currency_id: "ARS",
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      throw new Error(`Fetch inesperado: ${s}`);
    });

    // 1. Autorización -> StartTrial (2 eventos)
    const rPre = await enviarWebhookMp("subscription_preapproval", "pre-conv-2", "evt-1");
    expect(rPre.status).toBe(200);
    expect(await listarConversionesOutbox({ tipoEvento: "StartTrial" })).toHaveLength(2);
    expect((await obtenerProspectoPorPreapprovalId("pre-conv-2"))?.estado).toBe("prueba_iniciada");

    // 2. Primer cobro real aprobado -> Subscribe_Purchase (2 eventos) + Prospecto convertido
    const rPay1 = await enviarWebhookMp("subscription_authorized_payment", "pay-1", "evt-2");
    expect(rPay1.status).toBe(200);

    const compras = await listarConversionesOutbox({ tipoEvento: "Subscribe_Purchase" });
    expect(compras).toHaveLength(2);
    for (const ev of compras) {
      expect(ev.payload.montoArs).toBe(29900);
      expect(ev.payload.moneda).toBe("ARS");
      expect(ev.payload.ctwaClid).toBe("ctwa-99");
      expect(ev.payload.gclid).toBe("gclid-99");
      expect(ev.payload.emailSha256).toBe(sha256Hex("norte@ejemplo.com"));
      expect(ev.payload.telefonoSha256).toBe(sha256Hex("5491144440000"));
    }

    const prospectoConvertido = await obtenerProspectoPorPreapprovalId("pre-conv-2");
    expect(prospectoConvertido?.estado).toBe("convertido");
    // No refresca la ventana de 24h de WhatsApp con un webhook de facturación
    expect(prospectoConvertido?.ultimoContactoEn).toBe(new Date(AHORA_MS).toISOString());

    // 3. Reenvío idempotente del primer cobro y notificación paralela `payment` no duplican
    const rPay1Dup = await enviarWebhookMp("subscription_authorized_payment", "pay-1", "evt-2-dup");
    expect(rPay1Dup.status).toBe(200);
    const rPayRaw = await enviarWebhookMp("payment", "pay-raw-1", "evt-raw-1");
    expect(rPayRaw.status).toBe(200);
    expect(await listarConversionesOutbox({ tipoEvento: "Subscribe_Purchase" })).toHaveLength(2);

    // 4. Segundo cobro mensual posterior no vuelve a disparar Subscribe_Purchase
    const rPay2 = await enviarWebhookMp("subscription_authorized_payment", "pay-2", "evt-3");
    expect(rPay2.status).toBe(200);
    expect(await listarConversionesOutbox({ tipoEvento: "Subscribe_Purchase" })).toHaveLength(2);
  });

  it("no encola Subscribe_Purchase ni convierte prospecto ante cobro rechazado", async () => {
    vi.useFakeTimers({ now: AHORA_MS });

    await registrarOActualizarProspecto({
      telefonoE164: "+5491133332222",
      atribucion: { ctwaClid: "ctwa-rej" },
    });
    await actualizarProspectoBot({
      telefonoE164: "+5491133332222",
      patch: {
        nombre: "Kiosco Oeste",
        planElegido: "basico",
        preapprovalId: "pre-rej-1",
        estado: "link_mp_enviado",
      },
    });

    vi.stubGlobal("fetch", async (url: string | URL) => {
      const s = String(url);
      if (s.includes("/preapproval/pre-rej-1")) {
        return new Response(
          JSON.stringify({ id: "pre-rej-1", status: "authorized", reason: "Plan basico" }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      if (s.includes("/authorized_payments/pay-rej-1")) {
        return new Response(
          JSON.stringify({
            id: "pay-rej-1",
            status: "rejected",
            status_detail: "cc_rejected_insufficient_amount",
            preapproval_id: "pre-rej-1",
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      throw new Error(`Fetch inesperado: ${s}`);
    });

    await enviarWebhookMp("subscription_preapproval", "pre-rej-1", "evt-pre-rej");
    const rRej = await enviarWebhookMp("subscription_authorized_payment", "pay-rej-1", "evt-pay-rej");
    expect(rRej.status).toBe(200);

    expect(await listarConversionesOutbox({ tipoEvento: "StartTrial" })).toHaveLength(2);
    expect(await listarConversionesOutbox({ tipoEvento: "Subscribe_Purchase" })).toHaveLength(0);
    expect((await obtenerProspectoPorPreapprovalId("pre-rej-1"))?.estado).toBe("prueba_iniciada");
  });

  it("usa atribución web y email del Dueño en alta OAuth sin prospecto previo", async () => {
    vi.useFakeTimers({ now: AHORA_MS });

    control.users.set("sub-web-1", {
      googleSub: "sub-web-1",
      email: "WebOwner@Ejemplo.com",
      emailVerificado: true,
    });
    control.tenants.set("tenant-web-1", {
      id: "tenant-web-1",
      nombreComercio: "Minimercado Web",
      slug: "minimercado-web",
      estado: "activo",
      plan: "plus",
      moneda: "ARS",
      ownerGoogleSub: "sub-web-1",
      esDemo: false,
      atribucion: {
        utmSource: "google",
        utmMedium: "cpc",
        utmCampaign: "search_kiosco",
        utmContent: null,
        utmTerm: null,
        gclid: "gclid-web-123",
        fbclid: "fbclid-web-456",
      },
    });
    await crearProveedorCobro().crearSuscripcion({ tenantId: "tenant-web-1", planId: "plus" });

    vi.stubGlobal("fetch", async (url: string | URL) => {
      const s = String(url);
      if (s.includes("/preapproval/pre-web-1")) {
        return new Response(
          JSON.stringify({
            id: "pre-web-1",
            status: "authorized",
            external_reference: "tenant-web-1",
            reason: "Plan plus",
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      if (s.includes("/v1/payments/pay-web-1")) {
        return new Response(
          JSON.stringify({
            id: "pay-web-1",
            status: "approved",
            preapproval_id: "pre-web-1",
            transaction_amount: 34900,
            currency_id: "ARS",
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      throw new Error(`Fetch inesperado: ${s}`);
    });

    const rPre = await enviarWebhookMp("subscription_preapproval", "pre-web-1", "evt-web-pre");
    expect(rPre.status).toBe(200);
    const rPay = await enviarWebhookMp("payment", "pay-web-1", "evt-web-pay");
    expect(rPay.status).toBe(200);

    const compras = await listarConversionesOutbox({ tipoEvento: "Subscribe_Purchase" });
    expect(compras).toHaveLength(2);
    for (const ev of compras) {
      expect(ev.payload.tenantId).toBe("tenant-web-1");
      expect(ev.payload.gclid).toBe("gclid-web-123");
      expect(ev.payload.fbclid).toBe("fbclid-web-456");
      expect(ev.payload.montoArs).toBe(34900);
      expect(ev.payload.emailSha256).toBe(sha256Hex("webowner@ejemplo.com"));
    }
  });

  it("maneja estado vacío sin atribución ni email en prospecto", async () => {
    vi.useFakeTimers({ now: AHORA_MS });

    await registrarOActualizarProspecto({ telefonoE164: "+5491177778888" });
    await actualizarProspectoBot({
      telefonoE164: "+5491177778888",
      patch: { planElegido: "basico", preapprovalId: "pre-vacio-1", estado: "link_mp_enviado" },
    });

    vi.stubGlobal("fetch", async () => {
      return new Response(
        JSON.stringify({ id: "pre-vacio-1", status: "authorized", reason: "Plan basico" }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    });

    const res = await enviarWebhookMp("subscription_preapproval", "pre-vacio-1", "evt-vacio-1");
    expect(res.status).toBe(200);
    const eventos = await listarConversionesOutbox({ tipoEvento: "StartTrial" });
    expect(eventos).toHaveLength(2);
    for (const ev of eventos) {
      expect(ev.payload.ctwaClid).toBeNull();
      expect(ev.payload.gclid).toBeNull();
      expect(ev.payload.fbclid).toBeNull();
      expect(ev.payload.emailSha256).toBeNull();
      expect(ev.payload.telefonoSha256).toBe(sha256Hex("5491177778888"));
    }
  });
});
