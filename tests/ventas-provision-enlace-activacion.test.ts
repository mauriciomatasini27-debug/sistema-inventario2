import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createHash, createHmac } from "node:crypto";
import { ctx } from "./helpers/ctx.js";
import { control, resetStore } from "../src/lib/store.js";
import { leerSuscripcionActiva, olvidarPlanesEnMemoria } from "../src/lib/repos/planes.js";
import { tenantEnPruebaVencida } from "../src/lib/jobs-tenant.js";
import { esPruebaVencida } from "../src/modules/planes/prueba.js";
import { olvidarEventosMpEnMemoria } from "../src/lib/repos/mp-webhooks.js";
import {
  actualizarProspectoBot,
  obtenerProspectoPorPreapprovalId,
  registrarOActualizarProspecto,
} from "../src/lib/repos/prospectos.js";
import { POST as postMpWebhook } from "../src/pages/api/billing/webhooks/mercadopago.js";

const MP_SECRET = "mp-secret-ventas-05";
const AHORA_MS = Date.parse("2026-12-16T12:00:00.000Z");
const TS = String(Math.floor(AHORA_MS / 1000));

function firmarMp(dataId: string, requestId = "req-v05-1") {
  const manifest = `id:${dataId.toLowerCase()};request-id:${requestId};ts:${TS};`;
  const v1 = createHmac("sha256", MP_SECRET).update(manifest, "utf8").digest("hex");
  return {
    "x-signature": `ts=${TS},v1=${v1}`,
    "x-request-id": requestId,
    "content-type": "application/json",
  };
}

function eventoPreapprovalMp(preapprovalId: string, eventoId = `evt-${preapprovalId}`) {
  return postMpWebhook(
    ctx(`http://x/api/billing/webhooks/mercadopago?type=subscription_preapproval&data.id=${preapprovalId}`, {
      method: "POST",
      headers: firmarMp(preapprovalId),
      body: {
        id: eventoId,
        live_mode: true,
        type: "subscription_preapproval",
        date_created: new Date(AHORA_MS).toISOString(),
        user_id: 1,
        api_version: "v1",
        action: "updated",
        data: { id: preapprovalId },
      },
    }),
  );
}

describe("05: Provisión pendiente de reclamo y Enlace de activación al autorizar preapproval", () => {
  const enviadosWa: Array<Record<string, unknown>> = [];

  beforeEach(() => {
    resetStore();
    olvidarPlanesEnMemoria();
    olvidarEventosMpEnMemoria();
    enviadosWa.length = 0;
    process.env.MP_WEBHOOK_SECRET = MP_SECRET;
    process.env.MP_ACCESS_TOKEN = "APP_USR-test-05";
    process.env.WHATSAPP_PHONE_NUMBER_ID = "pn-ventas-05";
    process.env.WHATSAPP_TOKEN = "tok-ventas-05";
    delete process.env.WHATSAPP_PLANTILLAS_APROBADAS;
    delete process.env.TENANT_MODE;
    delete process.env.CONTROL_DATABASE_URL;
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
    delete process.env.MP_WEBHOOK_SECRET;
    delete process.env.MP_ACCESS_TOKEN;
    delete process.env.WHATSAPP_PHONE_NUMBER_ID;
    delete process.env.WHATSAPP_TOKEN;
    delete process.env.WHATSAPP_PLANTILLAS_APROBADAS;
  });

  it("crea Tenant pendiente de reclamo, Suscripción MP en prueba 14d, Enlace de activación hasheado y envía bienvenida dentro de 24h", async () => {
    vi.useFakeTimers({ now: AHORA_MS });

    const creado = await registrarOActualizarProspecto({
      telefonoE164: "+5491155551234",
      ahoraMs: AHORA_MS - 60 * 60 * 1000,
    });
    await actualizarProspectoBot({
      telefonoE164: "+5491155551234",
      patch: {
        nombre: "Kiosco El Sol",
        rubro: "kiosco",
        planElegido: "plus",
        email: "dueno@elsol.com",
        estado: "link_mp_enviado",
        pasoBot: "link_mp_enviado",
        preapprovalId: "pre-bot-001",
        preapprovalInitPoint: "https://www.mercadopago.com.ar/subscriptions/checkout?preapproval_id=pre-bot-001",
      },
      ahoraMs: AHORA_MS - 30 * 60 * 1000,
    });

    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        if (url === "https://api.mercadopago.com/preapproval/pre-bot-001") {
          return new Response(
            JSON.stringify({
              id: "pre-bot-001",
              status: "authorized",
              external_reference: `prospecto:${creado.id}`,
              reason: "ModoOps Plan Plus",
            }),
            { status: 200 },
          );
        }
        const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
        enviadosWa.push(body);
        return new Response(JSON.stringify({ messages: [{ id: "wamid-bienvenida-1" }] }), { status: 200 });
      }),
    );

    const res = await eventoPreapprovalMp("pre-bot-001", "evt-bot-1");
    expect(res.status).toBe(200);
    const json = (await res.json()) as { tipo: string; id: string; estado: string };
    expect(json).toEqual({ tipo: "subscription_preapproval", id: "pre-bot-001", estado: "authorized" });

    const prospecto = await obtenerProspectoPorPreapprovalId("pre-bot-001");
    expect(prospecto?.estado).toBe("prueba_iniciada");
    expect(prospecto?.tenantId).toBeTruthy();

    const tenantId = prospecto!.tenantId!;
    const tenant = control.tenants.get(tenantId);
    expect(tenant).toBeDefined();
    expect(tenant?.nombreComercio).toBe("Kiosco El Sol");
    expect(tenant?.plan).toBe("plus");
    expect(tenant?.ownerGoogleSub).toBe("pendiente:dueno@elsol.com");
    expect(tenant?.trialHasta).toBeTruthy();

    const sub = await leerSuscripcionActiva(tenantId);
    expect(sub).not.toBeNull();
    expect(sub?.planId).toBe("plus");
    expect(sub?.estado).toBe("activa");
    expect(sub?.origen).toBe("mercadopago");
    expect(sub?.proveedorRef).toBe("pre-bot-001");
    expect(sub?.estadoCobro).toBe("prueba");

    expect(enviadosWa).toHaveLength(1);
    const waBody = enviadosWa[0] as {
      to: string;
      type: string;
      text?: { body: string };
    };
    expect(waBody.to).toBe("+5491155551234");
    expect(waBody.type).toBe("text");
    const matchLink = waBody.text?.body.match(/https?:\/\/[^\s]+invitation_token=([A-Za-z0-9_-]+)/);
    expect(matchLink).not.toBeNull();
    const tokenPlano = matchLink![1]!;
    const hashEsperado = createHash("sha256").update(tokenPlano, "utf8").digest("hex");

    const invitacion = control.invitations.get(hashEsperado);
    expect(invitacion).toBeDefined();
    expect(invitacion?.tenantId).toBe(tenantId);
    expect(invitacion?.rol).toBe("dueno");
    expect(invitacion?.estado).toBe("pendiente");
    expect(invitacion?.email).toBe("dueno@elsol.com");
    expect(invitacion?.telefonoE164).toBe("+5491155551234");
    expect(JSON.stringify([...control.invitations.values()])).not.toContain(tokenPlano);
  });

  it("es idempotente ante reenvíos del webhook de Mercado Pago (mismo eventoId y distinto eventoId)", async () => {
    vi.useFakeTimers({ now: AHORA_MS });

    const creado = await registrarOActualizarProspecto({
      telefonoE164: "+5491155552222",
      ahoraMs: AHORA_MS - 60 * 60 * 1000,
    });
    await actualizarProspectoBot({
      telefonoE164: "+5491155552222",
      patch: {
        nombre: "Ferretería Norte",
        planElegido: "basico",
        email: "norte@test.com",
        estado: "link_mp_enviado",
        pasoBot: "link_mp_enviado",
        preapprovalId: "pre-bot-idem",
      },
      ahoraMs: AHORA_MS - 30 * 60 * 1000,
    });

    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        if (url === "https://api.mercadopago.com/preapproval/pre-bot-idem") {
          return new Response(
            JSON.stringify({
              id: "pre-bot-idem",
              status: "authorized",
              external_reference: `prospecto:${creado.id}`,
              reason: "ModoOps Plan Básico",
            }),
            { status: 200 },
          );
        }
        const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
        enviadosWa.push(body);
        return new Response(JSON.stringify({ messages: [{ id: "wamid-idem-1" }] }), { status: 200 });
      }),
    );

    const r1 = await eventoPreapprovalMp("pre-bot-idem", "evt-idem-1");
    expect(r1.status).toBe(200);
    expect(control.tenants.size).toBe(1);
    expect(control.invitations.size).toBe(1);
    expect(enviadosWa).toHaveLength(1);

    const r2 = await eventoPreapprovalMp("pre-bot-idem", "evt-idem-1");
    expect(r2.status).toBe(200);
    expect((await r2.json()) as { duplicado?: boolean }).toMatchObject({ duplicado: true });

    const r3 = await eventoPreapprovalMp("pre-bot-idem", "evt-idem-2");
    expect(r3.status).toBe(200);
    expect(control.tenants.size).toBe(1);
    expect(control.invitations.size).toBe(1);
    expect(enviadosWa).toHaveLength(1);
  });

  it("fuera de ventana de 24h envía plantilla UTILITY aprobada con el enlace de activación", async () => {
    vi.useFakeTimers({ now: AHORA_MS });
    process.env.WHATSAPP_PLANTILLAS_APROBADAS = JSON.stringify({
      bienvenida_activacion: "tpl_id_bienvenida_123",
    });

    const creado = await registrarOActualizarProspecto({
      telefonoE164: "+5491155553333",
      ahoraMs: AHORA_MS - 25 * 60 * 60 * 1000,
    });
    await actualizarProspectoBot({
      telefonoE164: "+5491155553333",
      patch: {
        nombre: "Almacén Sur",
        planElegido: "plus",
        email: "sur@test.com",
        estado: "link_mp_enviado",
        pasoBot: "link_mp_enviado",
        preapprovalId: "pre-bot-24h",
      },
      ahoraMs: AHORA_MS - 25 * 60 * 60 * 1000,
    });

    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        if (url === "https://api.mercadopago.com/preapproval/pre-bot-24h") {
          return new Response(
            JSON.stringify({
              id: "pre-bot-24h",
              status: "authorized",
              external_reference: `prospecto:${creado.id}`,
              reason: "ModoOps Plan Plus",
            }),
            { status: 200 },
          );
        }
        const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
        enviadosWa.push(body);
        return new Response(JSON.stringify({ messages: [{ id: "wamid-tpl-1" }] }), { status: 200 });
      }),
    );

    const res = await eventoPreapprovalMp("pre-bot-24h", "evt-24h-1");
    expect(res.status).toBe(200);
    expect(enviadosWa).toHaveLength(1);

    const waBody = enviadosWa[0] as {
      type: string;
      template?: {
        name: string;
        language: { code: string };
        components: Array<{ type: string; parameters: Array<{ type: string; text: string }> }>;
      };
    };
    expect(waBody.type).toBe("template");
    expect(waBody.template?.name).toBe("bienvenida_activacion");
    expect(waBody.template?.language.code).toBe("es_AR");
    const params = waBody.template?.components[0]?.parameters.map((p) => p.text) ?? [];
    expect(params[0]).toBe("Almacén Sur");
    expect(params[1]).toBe("Plus");
    expect(params[2]).toMatch(/invitation_token=/);
  });

  it("fuera de ventana 24h sin plantilla aprobada o ante fallo de envío WhatsApp no falla la provisión", async () => {
    vi.useFakeTimers({ now: AHORA_MS });

    const creadoSinTpl = await registrarOActualizarProspecto({
      telefonoE164: "+5491155554444",
      ahoraMs: AHORA_MS - 30 * 60 * 60 * 1000,
    });
    await actualizarProspectoBot({
      telefonoE164: "+5491155554444",
      patch: {
        nombre: "Kiosco Sin Tpl",
        planElegido: "basico",
        email: "sintpl@test.com",
        estado: "link_mp_enviado",
        pasoBot: "link_mp_enviado",
        preapprovalId: "pre-bot-sintpl",
      },
      ahoraMs: AHORA_MS - 30 * 60 * 60 * 1000,
    });

    const creadoFalloWa = await registrarOActualizarProspecto({
      telefonoE164: "+5491155555555",
      ahoraMs: AHORA_MS - 10 * 60 * 1000,
    });
    await actualizarProspectoBot({
      telefonoE164: "+5491155555555",
      patch: {
        nombre: "Kiosco Fallo WA",
        planElegido: "basico",
        email: "fallowa@test.com",
        estado: "link_mp_enviado",
        pasoBot: "link_mp_enviado",
        preapprovalId: "pre-bot-fallowa",
      },
      ahoraMs: AHORA_MS - 10 * 60 * 1000,
    });

    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url === "https://api.mercadopago.com/preapproval/pre-bot-sintpl") {
          return new Response(
            JSON.stringify({
              id: "pre-bot-sintpl",
              status: "authorized",
              external_reference: `prospecto:${creadoSinTpl.id}`,
            }),
            { status: 200 },
          );
        }
        if (url === "https://api.mercadopago.com/preapproval/pre-bot-fallowa") {
          return new Response(
            JSON.stringify({
              id: "pre-bot-fallowa",
              status: "authorized",
              external_reference: `prospecto:${creadoFalloWa.id}`,
            }),
            { status: 200 },
          );
        }
        return new Response(JSON.stringify({ error: "cloud_api_down" }), { status: 500 });
      }),
    );

    const rSinTpl = await eventoPreapprovalMp("pre-bot-sintpl", "evt-sintpl-1");
    expect(rSinTpl.status).toBe(200);
    const pSinTpl = await obtenerProspectoPorPreapprovalId("pre-bot-sintpl");
    expect(pSinTpl?.estado).toBe("prueba_iniciada");
    expect(pSinTpl?.tenantId).toBeTruthy();

    const rFalloWa = await eventoPreapprovalMp("pre-bot-fallowa", "evt-fallowa-1");
    expect(rFalloWa.status).toBe(200);
    const pFalloWa = await obtenerProspectoPorPreapprovalId("pre-bot-fallowa");
    expect(pFalloWa?.estado).toBe("prueba_iniciada");
    expect(pFalloWa?.tenantId).toBeTruthy();
  });

  it("convive con Prueba vencida: prueba respaldada por preapproval MP no vence como alta web sin tarjeta", async () => {
    vi.useFakeTimers({ now: AHORA_MS });

    const creado = await registrarOActualizarProspecto({
      telefonoE164: "+5491155556666",
      ahoraMs: AHORA_MS - 10 * 60 * 1000,
    });
    await actualizarProspectoBot({
      telefonoE164: "+5491155556666",
      patch: {
        nombre: "Kiosco Convivencia",
        planElegido: "plus",
        email: "convivencia@test.com",
        estado: "link_mp_enviado",
        pasoBot: "link_mp_enviado",
        preapprovalId: "pre-bot-convive",
      },
      ahoraMs: AHORA_MS - 10 * 60 * 1000,
    });

    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url === "https://api.mercadopago.com/preapproval/pre-bot-convive") {
          return new Response(
            JSON.stringify({
              id: "pre-bot-convive",
              status: "authorized",
              external_reference: `prospecto:${creado.id}`,
            }),
            { status: 200 },
          );
        }
        return new Response(JSON.stringify({ messages: [{ id: "wamid-conv-1" }] }), { status: 200 });
      }),
    );

    const res = await eventoPreapprovalMp("pre-bot-convive", "evt-conv-1");
    expect(res.status).toBe(200);

    const prospecto = await obtenerProspectoPorPreapprovalId("pre-bot-convive");
    const tenantId = prospecto!.tenantId!;
    const tenant = control.tenants.get(tenantId)!;

    const dia16Ms = AHORA_MS + 16 * 86_400_000;
    vi.setSystemTime(dia16Ms);

    expect(await tenantEnPruebaVencida(tenantId)).toBe(false);
    expect(
      esPruebaVencida({
        esDemo: false,
        trialHasta: tenant.trialHasta,
        estadoCobro: "prueba",
        origen: "mercadopago",
        ahora: dia16Ms,
      }),
    ).toBe(false);
    expect(
      esPruebaVencida({
        esDemo: false,
        trialHasta: tenant.trialHasta,
        estadoCobro: "prueba",
        origen: "manual",
        ahora: dia16Ms,
      }),
    ).toBe(true);
  });
});
