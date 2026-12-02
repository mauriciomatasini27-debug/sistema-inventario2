import { createHmac } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { ctx } from "./helpers/ctx.js";
import { crearHandlerInbound, type DepsWebhookInbound } from "../src/pages/api/email/inbound.js";
import { BaseNoDisponible } from "../src/lib/server-db.js";

const SECRETO = `whsec_${Buffer.from("secreto-inbound-test-32-bytes-ok!").toString("base64")}`;

function firmarSvix(rawBody: string, svixId: string, ahoraSec: number): Record<string, string> {
  const clave = Buffer.from(SECRETO.replace(/^whsec_/, ""), "base64");
  const sig = createHmac("sha256", clave).update(`${svixId}.${ahoraSec}.${rawBody}`).digest("base64");
  return {
    "svix-id": svixId,
    "svix-timestamp": String(ahoraSec),
    "svix-signature": `v1,${sig}`,
  };
}

function limpiarEnv(): void {
  delete process.env.RESEND_INBOUND_WEBHOOK_SECRET;
  delete process.env.INBOUND_EMAIL_DOMAIN;
}

describe("webhook de ingesta por reenvío (/api/email/inbound)", () => {
  afterEach(limpiarEnv);

  it("falla cerrado con 503 si falta RESEND_INBOUND_WEBHOOK_SECRET", async () => {
    limpiarEnv();
    const POST = crearHandlerInbound();
    const r = await POST(ctx("http://x/api/email/inbound", { body: {} }));
    expect(r.status).toBe(503);
  });

  it("rechaza con 401 si la firma Svix es inválida", async () => {
    process.env.RESEND_INBOUND_WEBHOOK_SECRET = SECRETO;
    process.env.INBOUND_EMAIL_DOMAIN = "facturas.miapp.test";
    const POST = crearHandlerInbound();
    const r = await POST(
      ctx("http://x/api/email/inbound", {
        body: { type: "email.received", data: { email_id: "e1" } },
        headers: { "svix-id": "id-1", "svix-timestamp": String(Math.floor(Date.now() / 1000)), "svix-signature": "v1,mala" },
      }),
    );
    expect(r.status).toBe(401);
  });

  it("ignora con 200 eventos que no son email.received", async () => {
    process.env.RESEND_INBOUND_WEBHOOK_SECRET = SECRETO;
    process.env.INBOUND_EMAIL_DOMAIN = "facturas.miapp.test";
    const POST = crearHandlerInbound();
    const payload = JSON.stringify({ type: "email.delivered", data: { email_id: "e1" } });
    const headers = firmarSvix(payload, "svix-1", Math.floor(Date.now() / 1000));
    const r = await POST(ctx("http://x/api/email/inbound", { body: payload, headers }));
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ ok: true, ignored: true });
  });

  it("resuelve por received_for, encola como máximo 5 destinos y responde 202", async () => {
    process.env.RESEND_INBOUND_WEBHOOK_SECRET = SECRETO;
    process.env.INBOUND_EMAIL_DOMAIN = "facturas.miapp.test";
    const encolados: Array<{ tenantId: string; routeId: string; providerEmailId: string; messageId: string }> = [];
    const deps: DepsWebhookInbound = {
      resolverRuta: async (dir) => {
        const idx = Number(dir.split("+")[1]?.split("@")[0]);
        if (!Number.isFinite(idx) || idx === 99) return null;
        return { routeId: `route-${idx}`, tenantId: `tenant-${idx}` };
      },
      contarJobsUltimaHora: async () => 0,
      registrarAlertaRateLimit: async () => {},
      encolarJob: async (job) => {
        encolados.push(job);
        return { id: `job-${job.tenantId}`, nuevo: true };
      },
    };
    const POST = crearHandlerInbound(deps);
    const payload = JSON.stringify({
      type: "email.received",
      data: {
        email_id: "em-123",
        message_id: "<ABC-123@edenor.com.ar>",
        to: ["dueno@gmail.com"],
        received_for: [
          "servicios+1@facturas.miapp.test",
          "servicios+2@facturas.miapp.test",
          "servicios+3@facturas.miapp.test",
          "servicios+4@facturas.miapp.test",
          "servicios+5@facturas.miapp.test",
          "servicios+6@facturas.miapp.test",
          "ajeno@otrodominio.com",
        ],
      },
    });
    const headers = firmarSvix(payload, "svix-2", Math.floor(Date.now() / 1000));
    const r = await POST(ctx("http://x/api/email/inbound", { body: payload, headers }));
    expect(r.status).toBe(202);
    expect(encolados).toHaveLength(5);
    expect(encolados[0]).toEqual({
      tenantId: "tenant-1",
      routeId: "route-1",
      providerEmailId: "em-123",
      messageId: "abc-123@edenor.com.ar",
    });
  });

  it("responde 200 ignored y registra alerta si supera 60 correos/hora", async () => {
    process.env.RESEND_INBOUND_WEBHOOK_SECRET = SECRETO;
    process.env.INBOUND_EMAIL_DOMAIN = "facturas.miapp.test";
    const alertas: string[] = [];
    const encolados: unknown[] = [];
    const deps: DepsWebhookInbound = {
      resolverRuta: async () => ({ routeId: "route-1", tenantId: "tenant-1" }),
      contarJobsUltimaHora: async () => 60,
      registrarAlertaRateLimit: async (routeId) => {
        alertas.push(routeId);
      },
      encolarJob: async (job) => {
        encolados.push(job);
        return { id: "j1", nuevo: true };
      },
    };
    const POST = crearHandlerInbound(deps);
    const payload = JSON.stringify({
      type: "email.received",
      data: {
        email_id: "em-rate",
        message_id: "<spam@spam.test>",
        received_for: ["servicios+abc@facturas.miapp.test"],
      },
    });
    const headers = firmarSvix(payload, "svix-3", Math.floor(Date.now() / 1000));
    const r = await POST(ctx("http://x/api/email/inbound", { body: payload, headers }));
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ ok: true, ignored: true });
    expect(alertas).toEqual(["route-1"]);
    expect(encolados).toHaveLength(0);
  });

  it("responde 503 si la base no está disponible para permitir reintento", async () => {
    process.env.RESEND_INBOUND_WEBHOOK_SECRET = SECRETO;
    process.env.INBOUND_EMAIL_DOMAIN = "facturas.miapp.test";
    const deps: DepsWebhookInbound = {
      resolverRuta: async () => {
        throw new BaseNoDisponible();
      },
      contarJobsUltimaHora: async () => 0,
      registrarAlertaRateLimit: async () => {},
      encolarJob: async () => ({ id: "j1", nuevo: true }),
    };
    const POST = crearHandlerInbound(deps);
    const payload = JSON.stringify({
      type: "email.received",
      data: { email_id: "em-db", received_for: ["servicios+abc@facturas.miapp.test"] },
    });
    const headers = firmarSvix(payload, "svix-4", Math.floor(Date.now() / 1000));
    const r = await POST(ctx("http://x/api/email/inbound", { body: payload, headers }));
    expect(r.status).toBe(503);
  });
});
