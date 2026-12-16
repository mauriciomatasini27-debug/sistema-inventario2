import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createHmac } from "node:crypto";
import { ctx } from "./helpers/ctx.js";
import { resetStore } from "../src/lib/store.js";
import { cuerpoPreaprobacionMp } from "../src/modules/planes/proveedor.js";
import { POST as postWebhook } from "../src/pages/api/whatsapp/webhook.js";
import {
  obtenerProspectoPorPreapprovalId,
  obtenerProspectoPorTelefono,
} from "../src/lib/repos/prospectos.js";

process.env.WHATSAPP_APP_SECRET = "test-secret-preapproval-bot";

let wamidN = 0;

function firmar(raw: string): string {
  return `sha256=${createHmac("sha256", process.env.WHATSAPP_APP_SECRET!).update(raw).digest("hex")}`;
}

async function postMensaje(from: string, contenido: Record<string, unknown>) {
  wamidN += 1;
  const raw = JSON.stringify({
    entry: [
      {
        changes: [
          {
            value: {
              messages: [
                {
                  id: `wamid-mp-${wamidN}`,
                  from,
                  timestamp: String(Math.floor(Date.now() / 1000)),
                  ...contenido,
                },
              ],
            },
          },
        ],
      },
    ],
  });
  return postWebhook(
    ctx("http://x/api/whatsapp/webhook", {
      method: "POST",
      headers: { "x-hub-signature-256": firmar(raw), "content-type": "application/json" },
      body: raw,
    }),
  );
}

async function postTexto(from: string, texto: string) {
  return postMensaje(from, { type: "text", text: { body: texto } });
}

async function postBoton(from: string, botonId: string) {
  return postMensaje(from, {
    type: "interactive",
    interactive: {
      type: "button_reply",
      button_reply: { id: botonId, title: "Opción" },
    },
  });
}

async function llegarAEsperandoEmail(from: string, nombre: string, planBotonId: "ventas:plan:basico" | "ventas:plan:plus") {
  await postTexto(from, "Hola");
  await postTexto(from, nombre);
  await postBoton(from, "ventas:rubro:kiosco");
  await postBoton(from, "ventas:demo:resumen");
  await postBoton(from, planBotonId);
}

describe("04: Generación de preapproval MP con free_trial de 14 días", () => {
  const enviadosWa: Array<Record<string, unknown>> = [];
  const llamadasMp: Array<{ url: string; body: Record<string, unknown>; auth: string | null }> = [];

  function stubFetchConMp(
    handlerMp: (url: string, init?: RequestInit) => Promise<Response> | Response,
  ) {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        if (url.startsWith("https://api.mercadopago.com/preapproval")) {
          return handlerMp(url, init);
        }
        const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
        if (body["status"] !== "read") enviadosWa.push(body);
        return new Response(JSON.stringify({ messages: [{ id: `wamid-out-${enviadosWa.length}` }] }), { status: 200 });
      }),
    );
  }

  beforeEach(() => {
    resetStore();
    enviadosWa.length = 0;
    llamadasMp.length = 0;
    process.env.WHATSAPP_PHONE_NUMBER_ID = "pn-mp-1";
    process.env.WHATSAPP_TOKEN = "tok-mp-1";
    process.env.MP_ACCESS_TOKEN = "APP_USR-secret-mp-token";
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    delete process.env.WHATSAPP_PHONE_NUMBER_ID;
    delete process.env.WHATSAPP_TOKEN;
    delete process.env.MP_ACCESS_TOKEN;
  });

  it("cuerpoPreaprobacionMp sin freeTrialDays mantiene intacto el payload sin free_trial", () => {
    const body = cuerpoPreaprobacionMp({
      tenantId: "t-123",
      planId: "basico",
      montoArs: 20000,
      payerEmail: "dueno@comercio.com",
      backUrl: "https://app.modoops.com/panel/ajustes?seccion=plan",
    });

    expect(body["external_reference"]).toBe("t-123");
    expect(body["auto_recurring"]).toEqual({
      frequency: 1,
      frequency_type: "months",
      transaction_amount: 20000,
      currency_id: "ARS",
    });
  });

  it("cuerpoPreaprobacionMp con freeTrialDays: 14 incluye free_trial de 14 días y externalReference propio", () => {
    const body = cuerpoPreaprobacionMp({
      tenantId: "p-1",
      externalReference: "prospecto:p-1",
      planId: "plus",
      montoArs: 30000,
      payerEmail: "prospecto@comercio.com",
      backUrl: "https://app.modoops.com/",
      freeTrialDays: 14,
    });

    expect(body["external_reference"]).toBe("prospecto:p-1");
    expect(body["auto_recurring"]).toEqual({
      frequency: 1,
      frequency_type: "months",
      transaction_amount: 30000,
      currency_id: "ARS",
      free_trial: {
        frequency: 14,
        frequency_type: "days",
      },
    });
  });

  it("al capturar el email para Básico o Plus genera preapproval MP con free_trial 14d, envía init_point aclarando débito/dinero en cuenta y pasa a link_mp_enviado", async () => {
    stubFetchConMp(async (url, init) => {
      const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
      const headers = new Headers(init?.headers);
      llamadasMp.push({ url, body, auth: headers.get("authorization") });
      return new Response(
        JSON.stringify({
          id: "pre-bot-001",
          init_point: "https://www.mercadopago.com.ar/subscriptions/checkout?preapproval_id=pre-bot-001",
        }),
        { status: 201 },
      );
    });

    await llegarAEsperandoEmail("5491155550101", "Lucía", "ventas:plan:plus");
    enviadosWa.length = 0;

    const res = await postTexto("5491155550101", "lucia@kiosco.com.ar");
    expect(res.status).toBe(200);
    const json = (await res.json()) as { ok: boolean; accion: string; etapa: string; enviado: boolean };
    expect(json.ok).toBe(true);
    expect(json.accion).toBe("ventas_bot");
    expect(json.etapa).toBe("link_mp_enviado");
    expect(json.enviado).toBe(true);

    expect(llamadasMp).toHaveLength(1);
    expect(llamadasMp[0]?.url).toBe("https://api.mercadopago.com/preapproval");
    expect(llamadasMp[0]?.auth).toBe("Bearer APP_USR-secret-mp-token");
    expect(llamadasMp[0]?.body["payer_email"]).toBe("lucia@kiosco.com.ar");
    expect(llamadasMp[0]?.body["auto_recurring"]).toMatchObject({
      frequency: 1,
      frequency_type: "months",
      transaction_amount: 30000,
      currency_id: "ARS",
      free_trial: {
        frequency: 14,
        frequency_type: "days",
      },
    });

    expect(enviadosWa).toHaveLength(1);
    const textoWa = (enviadosWa[0]?.["text"] as { body: string }).body;
    expect(textoWa).toContain("https://www.mercadopago.com.ar/subscriptions/checkout?preapproval_id=pre-bot-001");
    expect(textoWa).toMatch(/14 días sin cargo|14 días gratis/i);
    expect(textoWa).toMatch(/dinero en cuenta/i);
    expect(textoWa).toMatch(/débito/i);

    const prospecto = await obtenerProspectoPorTelefono("+5491155550101");
    expect(prospecto?.estado).toBe("link_mp_enviado");
    expect(prospecto?.pasoBot).toBe("link_mp_enviado");
    expect(prospecto?.preapprovalId).toBe("pre-bot-001");
    expect(prospecto?.preapprovalInitPoint).toBe(
      "https://www.mercadopago.com.ar/subscriptions/checkout?preapproval_id=pre-bot-001",
    );

    const porPreapproval = await obtenerProspectoPorPreapprovalId("pre-bot-001");
    expect(porPreapproval?.id).toBe(prospecto?.id);

    // Reingreso en link_mp_enviado reenvía el link existente sin volver a llamar a MP
    enviadosWa.length = 0;
    const resReingreso = await postTexto("5491155550101", "Me pasás el link otra vez?");
    expect(resReingreso.status).toBe(200);
    expect(llamadasMp).toHaveLength(1);
    expect(enviadosWa).toHaveLength(1);
    expect((enviadosWa[0]?.["text"] as { body: string }).body).toContain(
      "https://www.mercadopago.com.ar/subscriptions/checkout?preapproval_id=pre-bot-001",
    );
  });

  it("si Mercado Pago responde error HTTP, informa amigablemente sin perder datos ni exponer secretos y permite reintentar", async () => {
    let fallarMp = true;
    stubFetchConMp(async () => {
      if (fallarMp) {
        return new Response(JSON.stringify({ message: "internal_secret_detail" }), { status: 500 });
      }
      return new Response(
        JSON.stringify({
          id: "pre-bot-retry-1",
          init_point: "https://www.mercadopago.com.ar/subscriptions/checkout?preapproval_id=pre-bot-retry-1",
        }),
        { status: 201 },
      );
    });

    await llegarAEsperandoEmail("5491155550102", "Mateo", "ventas:plan:basico");
    enviadosWa.length = 0;

    const resFallo = await postTexto("5491155550102", "mateo@almacen.ar");
    expect(resFallo.status).toBe(200);
    const jsonFallo = (await resFallo.json()) as { ok: boolean; accion: string; etapa: string };
    expect(jsonFallo.ok).toBe(true);
    expect(jsonFallo.etapa).toBe("email_capturado");

    expect(enviadosWa).toHaveLength(1);
    const textoFallo = (enviadosWa[0]?.["text"] as { body: string }).body;
    expect(textoFallo).toMatch(/no pudimos generar el enlace/i);
    expect(textoFallo).not.toContain("APP_USR-secret-mp-token");
    expect(textoFallo).not.toContain("internal_secret_detail");
    expect(textoFallo).not.toContain("500");

    let prospecto = await obtenerProspectoPorTelefono("+5491155550102");
    expect(prospecto?.nombre).toBe("Mateo");
    expect(prospecto?.rubro).toBe("kiosco");
    expect(prospecto?.planElegido).toBe("basico");
    expect(prospecto?.email).toBe("mateo@almacen.ar");
    expect(prospecto?.estado).toBe("demo_vista");
    expect(prospecto?.pasoBot).toBe("email_capturado");
    expect(prospecto?.preapprovalId).toBeNull();

    // Reintento cuando MP vuelve a estar disponible
    fallarMp = false;
    enviadosWa.length = 0;
    const resRetry = await postTexto("5491155550102", "Reintentar");
    expect(resRetry.status).toBe(200);
    const jsonRetry = (await resRetry.json()) as { etapa: string };
    expect(jsonRetry.etapa).toBe("link_mp_enviado");

    prospecto = await obtenerProspectoPorTelefono("+5491155550102");
    expect(prospecto?.estado).toBe("link_mp_enviado");
    expect(prospecto?.preapprovalId).toBe("pre-bot-retry-1");
    expect((enviadosWa[0]?.["text"] as { body: string }).body).toContain(
      "https://www.mercadopago.com.ar/subscriptions/checkout?preapproval_id=pre-bot-retry-1",
    );
  });

  it("si Mercado Pago falla por error de red, informa amigablemente sin exponer detalles técnicos ni perder datos", async () => {
    stubFetchConMp(async () => {
      throw new Error("ECONNREFUSED secret-host");
    });

    await llegarAEsperandoEmail("5491155550103", "Valeria", "ventas:plan:basico");
    enviadosWa.length = 0;

    const res = await postTexto("5491155550103", "valeria@ferre.ar");
    expect(res.status).toBe(200);
    const json = (await res.json()) as { ok: boolean; etapa: string };
    expect(json.ok).toBe(true);
    expect(json.etapa).toBe("email_capturado");

    expect(enviadosWa).toHaveLength(1);
    const texto = (enviadosWa[0]?.["text"] as { body: string }).body;
    expect(texto).toMatch(/no pudimos generar el enlace/i);
    expect(texto).not.toContain("ECONNREFUSED");
    expect(texto).not.toContain("secret-host");

    const prospecto = await obtenerProspectoPorTelefono("+5491155550103");
    expect(prospecto?.planElegido).toBe("basico");
    expect(prospecto?.email).toBe("valeria@ferre.ar");
    expect(prospecto?.preapprovalId).toBeNull();
    expect(prospecto?.estado).toBe("demo_vista");
  });
});
