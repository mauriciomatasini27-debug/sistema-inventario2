import { createHmac, randomUUID } from "node:crypto";
import { eq, inArray } from "drizzle-orm";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { deliveryStatus, emailOutbox } from "../src/db/schema-email.js";
import { getTenantDb } from "../src/lib/db.js";
import { resetStore } from "../src/lib/store.js";
import { conTenant } from "../src/lib/tenant-mode.js";
import { verificar_firma_svix } from "../src/modules/email/entregabilidad.js";
import { ctx } from "./helpers/ctx.js";
import { POST } from "../src/pages/api/email/webhook.js";

// NE13: webhook Resend/Svix verificado e idempotente sobre Postgres real.

const SECRETO = `whsec_${Buffer.from("clave-webhook-de-prueba-32-bytes!!", "utf8").toString("base64")}`;

function firmar(raw: string, id: string, ts: number, secreto = SECRETO): string {
  const key = Buffer.from(secreto.replace(/^whsec_/, ""), "base64");
  const firma = createHmac("sha256", key).update(`${id}.${ts}.${raw}`).digest("base64");
  return `v1,${firma}`;
}

describe("NE13 firma Svix en puro", () => {
  const ahoraMs = 1_700_000_000_000;
  const ts = Math.floor(ahoraMs / 1000);
  const raw = '{"type":"email.delivered","data":{"email_id":"re_1"}}';
  const id = "msg_1";
  const valida = firmar(raw, id, ts);

  const verificar = (extra: Partial<Parameters<typeof verificar_firma_svix>[0]> = {}) =>
    verificar_firma_svix({
      rawBody: raw,
      secreto: SECRETO,
      svixId: id,
      svixTimestamp: String(ts),
      svixSignature: valida,
      ahoraMs,
      ...extra,
    });

  it("acepta una firma v1 válida", () => {
    expect(verificar()).toBe(true);
  });

  it("rechaza firma inválida, body alterado y headers faltantes", () => {
    expect(verificar({ svixSignature: "v1,AAAA" })).toBe(false);
    expect(verificar({ rawBody: `${raw} ` })).toBe(false);
    expect(verificar({ svixId: null })).toBe(false);
    expect(verificar({ svixTimestamp: null })).toBe(false);
    expect(verificar({ svixSignature: null })).toBe(false);
  });

  it("rechaza fuera de la tolerancia de 5 minutos", () => {
    expect(verificar({ ahoraMs: ahoraMs + 5 * 60_000 })).toBe(true);
    expect(verificar({ ahoraMs: ahoraMs + 5 * 60_000 + 1 })).toBe(false);
    expect(verificar({ ahoraMs: ahoraMs - 5 * 60_000 - 1 })).toBe(false);
  });

  it("acepta si una de varias firmas rotadas es válida", () => {
    const vieja = `v1,${Buffer.from("firma-vieja").toString("base64")}`;
    expect(verificar({ svixSignature: `${vieja} ${valida}` })).toBe(true);
    expect(verificar({ svixSignature: `v2,${valida.slice(3)}` })).toBe(false);
  });
});

const hayPG = Boolean(process.env.PG_TEST_URL_A);
const ENV_KEYS = ["TENANT_MODE", "TENANT_DATABASE_URL", "CONTROL_DATABASE_URL", "RESEND_WEBHOOK_SECRET"] as const;

interface Pedido {
  readonly peticion: Promise<Response>;
  readonly id: string;
}

function pedido(args: {
  tipo?: string;
  emailId?: string;
  id?: string;
  ts?: number;
  firma?: string | null;
  secreto?: string;
} = {}): Pedido {
  const id = args.id ?? `msg_${randomUUID()}`;
  const ts = args.ts ?? Math.floor(Date.now() / 1000);
  const raw =
    args.emailId === undefined && args.tipo === undefined
      ? JSON.stringify({ type: "email.delivered", data: { email_id: "re_inexistente" } })
      : JSON.stringify({ type: args.tipo ?? "email.delivered", data: { email_id: args.emailId ?? "re_inexistente" } });
  const firma = args.firma === undefined ? firmar(raw, id, ts, args.secreto ?? SECRETO) : args.firma;
  const headers: Record<string, string> = { "svix-id": id, "svix-timestamp": String(ts) };
  if (firma !== null) headers["svix-signature"] = firma;
  return {
    peticion: Promise.resolve(POST(ctx("http://x/api/email/webhook", { method: "POST", headers, body: raw }))),
    id,
  };
}

describe.skipIf(!hayPG)("NE13 webhook Resend/Svix en Postgres", () => {
  const tenantA = randomUUID();
  const tenantB = randomUUID();
  const outboxIds: string[] = [];
  const snap: Partial<Record<string, string | undefined>> = {};

  beforeEach(() => {
    for (const k of ENV_KEYS) snap[k] = process.env[k];
    process.env.TENANT_MODE = "shared";
    process.env.TENANT_DATABASE_URL = process.env.PG_TEST_URL_A;
    delete process.env.CONTROL_DATABASE_URL;
    process.env.RESEND_WEBHOOK_SECRET = SECRETO;
    resetStore();
  });

  afterEach(() => {
    for (const k of ENV_KEYS) {
      const v = snap[k];
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  });

  afterAll(async () => {
    if (!hayPG) return;
    process.env.TENANT_MODE = "shared";
    process.env.TENANT_DATABASE_URL = process.env.PG_TEST_URL_A;
    for (const t of [tenantA, tenantB]) {
      await conTenant(t, async () => {
        const db = getTenantDb();
        if (outboxIds.length) {
          await db.delete(deliveryStatus).where(inArray(deliveryStatus.outboxId, outboxIds));
          await db.delete(emailOutbox).where(inArray(emailOutbox.id, outboxIds));
        }
      });
    }
    resetStore();
  });

  async function encolar(tenantId: string, providerMessageId: string): Promise<string> {
    const id = randomUUID();
    outboxIds.push(id);
    await conTenant(tenantId, () =>
      getTenantDb()
        .insert(emailOutbox)
        .values({
          id,
          tenantId,
          destinatario: `dest-${id}@ejemplo.com`,
          asunto: "Asunto",
          htmlCiphertext: "<p>hola</p>",
          textoCiphertext: "hola",
          idempotencyKey: `k-${id}`,
          estado: "enviado",
          providerMessageId,
        }),
    );
    return id;
  }

  async function fila(tenantId: string, id: string) {
    const [f] = await conTenant(tenantId, () => getTenantDb().select().from(emailOutbox).where(eq(emailOutbox.id, id)));
    return f!;
  }

  async function eventos(tenantId: string, outboxId: string) {
    return conTenant(tenantId, () =>
      getTenantDb().select().from(deliveryStatus).where(eq(deliveryStatus.outboxId, outboxId)),
    );
  }

  it("email.delivered marca entregado en delivery_status y email_outbox", async () => {
    const emailId = `re_${randomUUID()}`;
    const outboxId = await encolar(tenantA, emailId);
    const { peticion, id } = pedido({ tipo: "email.delivered", emailId });
    const r = await peticion;
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({ ok: true });
    expect(await fila(tenantA, outboxId)).toMatchObject({ estado: "entregado" });
    const ev = await eventos(tenantA, outboxId);
    expect(ev).toHaveLength(1);
    expect(ev[0]).toMatchObject({ evento: "entregado", providerEventId: id, tenantId: tenantA });
  });

  it("email.delivery_delayed marca demorado", async () => {
    const emailId = `re_${randomUUID()}`;
    const outboxId = await encolar(tenantA, emailId);
    const r = await pedido({ tipo: "email.delivery_delayed", emailId }).peticion;
    expect(r.status).toBe(200);
    expect(await fila(tenantA, outboxId)).toMatchObject({ estado: "demorado" });
    expect((await eventos(tenantA, outboxId))[0]).toMatchObject({ evento: "demorado" });
  });

  it("reintento con el mismo svix-id responde 200 sin duplicar", async () => {
    const emailId = `re_${randomUUID()}`;
    const outboxId = await encolar(tenantA, emailId);
    const id = `msg_${randomUUID()}`;
    expect((await pedido({ tipo: "email.delivered", emailId, id }).peticion).status).toBe(200);
    const r2 = await pedido({ tipo: "email.delivered", emailId, id }).peticion;
    expect(r2.status).toBe(200);
    expect(await eventos(tenantA, outboxId)).toHaveLength(1);
  });

  it("email_id desconocido se ignora con 200 sin escribir", async () => {
    const { peticion, id } = pedido({ tipo: "email.delivered", emailId: `re_${randomUUID()}` });
    const r = await peticion;
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ ok: true, ignored: true });
    const filas = await conTenant(tenantA, () =>
      getTenantDb().select().from(deliveryStatus).where(eq(deliveryStatus.providerEventId, id)),
    );
    expect(filas).toHaveLength(0);
  });

  it("un tipo de evento no mapeado se ignora sin escribir", async () => {
    const emailId = `re_${randomUUID()}`;
    const outboxId = await encolar(tenantA, emailId);
    const r = await pedido({ tipo: "email.opened", emailId }).peticion;
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ ok: true, ignored: true });
    expect(await eventos(tenantA, outboxId)).toHaveLength(0);
  });

  it("no toca el outbox de otro comercio", async () => {
    const emailId = `re_${randomUUID()}`;
    const outboxB = await encolar(tenantB, emailId);
    const outboxA = await encolar(tenantA, `re_${randomUUID()}`);
    const r = await pedido({ tipo: "email.delivered", emailId }).peticion;
    expect(r.status).toBe(200);
    expect(await fila(tenantB, outboxB)).toMatchObject({ estado: "entregado" });
    expect(await fila(tenantA, outboxA)).toMatchObject({ estado: "enviado" });
    expect((await eventos(tenantB, outboxB))[0]).toMatchObject({ tenantId: tenantB });
  });

  it("sin RESEND_WEBHOOK_SECRET falla cerrado con 503", async () => {
    delete process.env.RESEND_WEBHOOK_SECRET;
    const r = await pedido({ tipo: "email.delivered" }).peticion;
    expect(r.status).toBe(503);
  });

  it("sin firma, firma inválida o expirada responde 401", async () => {
    expect((await pedido({ firma: null }).peticion).status).toBe(401);
    expect((await pedido({ firma: "v1,AAAA" }).peticion).status).toBe(401);
    expect((await pedido({ ts: Math.floor(Date.now() / 1000) - 301 }).peticion).status).toBe(401);
  });
});
