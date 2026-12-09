import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createHmac } from "node:crypto";
import { ctx } from "./helpers/ctx.js";
import { control, resetStore } from "../src/lib/store.js";
import {
  crearProveedorCobro,
  leerSuscripcionActiva,
  olvidarPlanesEnMemoria,
  vincularPreaprobacionTenant,
} from "../src/lib/repos/planes.js";
import { olvidarEventosMpEnMemoria } from "../src/lib/repos/mp-webhooks.js";
import { crearPostMpWebhook } from "../src/pages/api/billing/webhooks/mercadopago.js";
import type { DatosSuscripcionOperador } from "../src/lib/notificador-operador.js";

const SECRETO = "mp-notif-secret";
const TOKEN = "mp-access-token";
const TENANT = "t-mp-notif";
const AHORA_MS = Date.parse("2026-12-09T12:00:00.000Z");
const MS_DIA = 86_400_000;

function singleSinDb() {
  delete process.env.TENANT_MODE;
  delete process.env.TENANT_DATABASE_URL;
  delete process.env["TENANT_DATABASE_URL_tenant-a"];
  delete process.env["TENANT_DATABASE_URL_tenant-b"];
}

function firmar(dataId: string, requestId = "req-notif") {
  const ts = String(Math.floor(Date.now() / 1000));
  const manifest = `id:${dataId.toLowerCase()};request-id:${requestId};ts:${ts};`;
  const v1 = createHmac("sha256", SECRETO).update(manifest, "utf8").digest("hex");
  return {
    "x-signature": `ts=${ts},v1=${v1}`,
    "x-request-id": requestId,
    "content-type": "application/json",
  };
}

function stubMp(respuestas: Record<string, unknown>) {
  vi.stubGlobal("fetch", async (url: unknown) => {
    const datos = respuestas[String(url)];
    if (datos === undefined) return { ok: false, status: 404, json: async () => ({}) };
    return { ok: true, status: 200, json: async () => datos };
  });
}

function eventoMp(
  handler: ReturnType<typeof crearPostMpWebhook>,
  tipo: string,
  dataId: string,
  eventoId = `evt-${dataId}`,
) {
  return handler(
    ctx(`http://x/api/billing/webhooks/mercadopago?type=${tipo}&data.id=${dataId}`, {
      method: "POST",
      headers: firmar(dataId),
      body: {
        id: eventoId,
        type: tipo,
        data: { id: dataId },
      },
    }),
  );
}

describe("Ticket 09: notificación al operador desde webhook MP", () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: AHORA_MS, toFake: ["Date"] });
    singleSinDb();
    resetStore();
    olvidarPlanesEnMemoria();
    olvidarEventosMpEnMemoria();
    process.env.MP_WEBHOOK_SECRET = SECRETO;
    process.env.MP_ACCESS_TOKEN = TOKEN;
    delete process.env.NODE_ENV;
    control.tenants.set(TENANT, {
      id: TENANT,
      nombreComercio: "Kiosco La Esquina",
      slug: "kiosco-la-esquina",
      estado: "activo",
      plan: "base",
      moneda: "ARS",
      ownerGoogleSub: "g-1",
      esDemo: false,
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    delete process.env.MP_WEBHOOK_SECRET;
    delete process.env.MP_ACCESS_TOKEN;
    delete process.env.NODE_ENV;
  });

  it("notifica al operador al confirmarse una suscripción (activa) y no en reintento idempotente", async () => {
    const activas: DatosSuscripcionOperador[] = [];
    const moras: DatosSuscripcionOperador[] = [];
    const handler = crearPostMpWebhook({
      notificarSuscripcionActiva: async (datos) => {
        activas.push(datos);
        return { emailEnviado: true, whatsappEnviado: false };
      },
      notificarSuscripcionMora: async (datos) => {
        moras.push(datos);
        return { emailEnviado: true, whatsappEnviado: false };
      },
    });

    const preId = "pre-activa-1";
    stubMp({
      [`https://api.mercadopago.com/preapproval/${preId}`]: {
        id: preId,
        status: "authorized",
        external_reference: TENANT,
        reason: "Plan plus",
        auto_recurring: { transaction_amount: 35, currency_id: "ARS" },
      },
    });

    const r1 = (await eventoMp(handler, "subscription_preapproval", preId, "evt-1")) as Response;
    expect(r1.status).toBe(200);
    expect(activas).toHaveLength(1);
    expect(activas[0]).toMatchObject({
      tenantId: TENANT,
      nombreComercio: "Kiosco La Esquina",
      plan: "plus",
      monto: "ARS 35",
      referencia: preId,
    });
    expect(moras).toHaveLength(0);

    // Reintento idempotente del mismo evento: no vuelve a notificar
    const r2 = (await eventoMp(handler, "subscription_preapproval", preId, "evt-1")) as Response;
    expect(r2.status).toBe(200);
    expect(await r2.json()).toEqual({ duplicado: true, key: "subscription_preapproval:evt-1" });
    expect(activas).toHaveLength(1);
  });

  it("notifica mora al operador tras rechazo vencido a 14 días (y no mientras está en gracia)", async () => {
    const activas: DatosSuscripcionOperador[] = [];
    const moras: DatosSuscripcionOperador[] = [];
    const handler = crearPostMpWebhook({
      notificarSuscripcionActiva: async (datos) => {
        activas.push(datos);
        return { emailEnviado: true, whatsappEnviado: false };
      },
      notificarSuscripcionMora: async (datos) => {
        moras.push(datos);
        return { emailEnviado: true, whatsappEnviado: false };
      },
    });

    const preId = "pre-mora-notif";
    vincularPreaprobacionTenant(preId, TENANT);
    await crearProveedorCobro().crearSuscripcion({ tenantId: TENANT, planId: "pro" });

    stubMp({
      [`https://api.mercadopago.com/authorized_payments/pay-1`]: {
        id: "pay-1",
        status: "rejected",
        preapproval_id: preId,
        transaction_amount: 59,
        currency_id: "ARS",
        payment: { status: "rejected" },
      },
      [`https://api.mercadopago.com/authorized_payments/pay-2`]: {
        id: "pay-2",
        status: "rejected",
        preapproval_id: preId,
        transaction_amount: 59,
        currency_id: "ARS",
        payment: { status: "rejected" },
      },
      [`https://api.mercadopago.com/authorized_payments/pay-3`]: {
        id: "pay-3",
        status: "approved",
        preapproval_id: preId,
        transaction_amount: 59,
        currency_id: "ARS",
        payment: { status: "approved" },
      },
    });

    // Primer rechazo: entra en gracia (< 14 días), no notifica mora todavía
    const r1 = (await eventoMp(handler, "subscription_authorized_payment", "pay-1", "evt-pay-1")) as Response;
    expect(r1.status).toBe(200);
    expect(moras).toHaveLength(0);

    // 14 días después, segundo rechazo: pasa a mora y notifica al operador
    vi.setSystemTime(new Date(AHORA_MS + 14 * MS_DIA));
    const r2 = (await eventoMp(handler, "subscription_authorized_payment", "pay-2", "evt-pay-2")) as Response;
    expect(r2.status).toBe(200);
    expect(moras).toHaveLength(1);
    expect(moras[0]).toMatchObject({
      tenantId: TENANT,
      nombreComercio: "Kiosco La Esquina",
      plan: "pro",
      monto: "ARS 59",
      referencia: preId,
    });

    // Pago aprobado posterior: recupera a activa y notifica activa
    const r3 = (await eventoMp(handler, "subscription_authorized_payment", "pay-3", "evt-pay-3")) as Response;
    expect(r3.status).toBe(200);
    expect(activas).toHaveLength(1);
    expect(activas[0]).toMatchObject({
      tenantId: TENANT,
      nombreComercio: "Kiosco La Esquina",
      plan: "pro",
      referencia: preId,
    });
  });

  it("un error en el notificador nunca provoca 5xx ni revierte la persistencia", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const handler = crearPostMpWebhook({
      notificarSuscripcionActiva: async () => {
        throw new Error("fallo catastrófico de email/wa");
      },
      notificarSuscripcionMora: async () => {
        throw new Error("fallo catastrófico de mora");
      },
    });

    const preId = "pre-best-effort";
    stubMp({
      [`https://api.mercadopago.com/preapproval/${preId}`]: {
        id: preId,
        status: "authorized",
        external_reference: TENANT,
        reason: "Plan plus",
      },
    });

    const r = (await eventoMp(handler, "subscription_preapproval", preId, "evt-be-1")) as Response;
    expect(r.status).toBe(200);
    expect(await leerSuscripcionActiva(TENANT)).toMatchObject({
      tenantId: TENANT,
      planId: "plus",
      estado: "activa",
    });
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });
});
