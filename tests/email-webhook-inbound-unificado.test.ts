import { createHmac } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { ctx } from "./helpers/ctx.js";
import { crearHandlerWebhookEmail } from "../src/pages/api/email/webhook.js";
import type { DepsWebhookInbound } from "../src/pages/api/email/inbound.js";
import { BaseNoDisponible } from "../src/lib/server-db.js";

const SECRETO = `whsec_${Buffer.from("secreto-webhook-unificado-32-ok!").toString("base64")}`;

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
  delete process.env.RESEND_WEBHOOK_SECRET;
  delete process.env.INBOUND_EMAIL_DOMAIN;
}

describe("P10-140 · /api/email/webhook despacha email.received (plan Free Resend)", () => {
  afterEach(limpiarEnv);

  it("encola email.received verificado con RESEND_WEBHOOK_SECRET y responde 202", async () => {
    process.env.RESEND_WEBHOOK_SECRET = SECRETO;
    process.env.INBOUND_EMAIL_DOMAIN = "inbound.modoops.com.ar";
    const encolados: Array<{ tenantId: string; routeId: string; providerEmailId: string; messageId: string }> = [];
    const deps: DepsWebhookInbound = {
      resolverRuta: async (dir) =>
        dir === "servicios+abc@inbound.modoops.com.ar" ? { routeId: "r-1", tenantId: "t-1" } : null,
      contarJobsUltimaHora: async () => 0,
      registrarAlertaRateLimit: async () => {},
      encolarJob: async (job) => {
        encolados.push(job);
        return { id: "job-1", nuevo: true };
      },
    };
    const POST = crearHandlerWebhookEmail(deps);
    const payload = JSON.stringify({
      type: "email.received",
      data: {
        email_id: "em-900",
        message_id: "<FACT-900@proveedor.com.ar>",
        received_for: ["servicios+abc@inbound.modoops.com.ar"],
      },
    });
    const headers = firmarSvix(payload, "svix-inb-1", Math.floor(Date.now() / 1000));
    const r = await POST(ctx("http://x/api/email/webhook", { body: payload, headers }));
    expect(r.status).toBe(202);
    expect(await r.json()).toEqual({ ok: true, enqueued: 1 });
    expect(encolados).toEqual([
      { tenantId: "t-1", routeId: "r-1", providerEmailId: "em-900", messageId: "fact-900@proveedor.com.ar" },
    ]);
  });

  it("ignora email.received con 200 si falta INBOUND_EMAIL_DOMAIN", async () => {
    process.env.RESEND_WEBHOOK_SECRET = SECRETO;
    const POST = crearHandlerWebhookEmail();
    const payload = JSON.stringify({
      type: "email.received",
      data: { email_id: "em-901", received_for: ["servicios+abc@inbound.modoops.com.ar"] },
    });
    const headers = firmarSvix(payload, "svix-inb-2", Math.floor(Date.now() / 1000));
    const r = await POST(ctx("http://x/api/email/webhook", { body: payload, headers }));
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ ok: true, ignored: true });
  });

  it("propaga 503 si la base no está disponible al procesar email.received", async () => {
    process.env.RESEND_WEBHOOK_SECRET = SECRETO;
    process.env.INBOUND_EMAIL_DOMAIN = "inbound.modoops.com.ar";
    const deps: DepsWebhookInbound = {
      resolverRuta: async () => {
        throw new BaseNoDisponible("pg caída");
      },
      contarJobsUltimaHora: async () => 0,
      registrarAlertaRateLimit: async () => {},
      encolarJob: async () => ({ id: "x", nuevo: true }),
    };
    const POST = crearHandlerWebhookEmail(deps);
    const payload = JSON.stringify({
      type: "email.received",
      data: { email_id: "em-902", received_for: ["servicios+abc@inbound.modoops.com.ar"] },
    });
    const headers = firmarSvix(payload, "svix-inb-3", Math.floor(Date.now() / 1000));
    const r = await POST(ctx("http://x/api/email/webhook", { body: payload, headers }));
    expect(r.status).toBe(503);
  });

  it("rechaza con 401 email.received con firma Svix inválida", async () => {
    process.env.RESEND_WEBHOOK_SECRET = SECRETO;
    process.env.INBOUND_EMAIL_DOMAIN = "inbound.modoops.com.ar";
    const POST = crearHandlerWebhookEmail();
    const r = await POST(
      ctx("http://x/api/email/webhook", {
        body: { type: "email.received", data: { email_id: "em-903" } },
        headers: {
          "svix-id": "svix-inb-4",
          "svix-timestamp": String(Math.floor(Date.now() / 1000)),
          "svix-signature": "v1,invalida",
        },
      }),
    );
    expect(r.status).toBe(401);
  });
});
