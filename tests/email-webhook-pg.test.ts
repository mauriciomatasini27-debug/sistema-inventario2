import { createHmac, randomUUID } from "node:crypto";
import { eq, inArray } from "drizzle-orm";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { deliveryStatus, emailOutbox, emailSuppressions } from "../src/db/schema-email.js";
import { getTenantDb } from "../src/lib/db.js";
import { resetStore } from "../src/lib/store.js";
import { conTenant } from "../src/lib/tenant-mode.js";
import { hash_email, verificar_firma_svix } from "../src/modules/email/entregabilidad.js";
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
  bounce?: { type?: string };
} = {}): Pedido {
  const id = args.id ?? `msg_${randomUUID()}`;
  const ts = args.ts ?? Math.floor(Date.now() / 1000);
  const data: Record<string, unknown> = { email_id: args.emailId ?? "re_inexistente" };
  if (args.bounce !== undefined) data.bounce = args.bounce;
  const raw = JSON.stringify({ type: args.tipo ?? "email.delivered", data });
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
  const hashes: string[] = [];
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
        if (hashes.length) await db.delete(emailSuppressions).where(inArray(emailSuppressions.emailHash, hashes));
      });
    }
    resetStore();
  });

  async function encolar(tenantId: string, providerMessageId: string, destinatario?: string): Promise<string> {
    const id = randomUUID();
    const para = destinatario ?? `dest-${id}@ejemplo.com`;
    outboxIds.push(id);
    hashes.push(hash_email(para));
    await conTenant(tenantId, () =>
      getTenantDb()
        .insert(emailOutbox)
        .values({
          id,
          tenantId,
          destinatario: para,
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

  async function supresion(tenantId: string, email: string) {
    const h = hash_email(email);
    if (!hashes.includes(h)) hashes.push(h);
    const [s] = await conTenant(tenantId, () =>
      getTenantDb().select().from(emailSuppressions).where(eq(emailSuppressions.emailHash, h)),
    );
    return s ?? null;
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

  describe("supresión automática NE13.4/NE13.5", () => {
    const dias = 24 * 3600_000;

    it("un rebote permanente suprime la dirección con motivo duro", async () => {
      const emailId = `re_${randomUUID()}`;
      const para = `duro-${randomUUID()}@ejemplo.com`;
      const outboxId = await encolar(tenantA, emailId, para);
      const r = await pedido({ tipo: "email.bounced", emailId, bounce: { type: "Permanent" } }).peticion;
      expect(r.status).toBe(200);
      expect(await fila(tenantA, outboxId)).toMatchObject({ estado: "duro" });
      expect((await eventos(tenantA, outboxId))[0]).toMatchObject({ evento: "duro" });
      expect(await supresion(tenantA, para)).toMatchObject({ motivo: "duro", hasta: null });
    });

    it("tres rebotes temporales en 7 días suprimen 7 días; dos no alcanzan", async () => {
      const para = `blando-${randomUUID()}@ejemplo.com`;
      for (let i = 0; i < 2; i++) {
        const emailId = `re_${randomUUID()}`;
        await encolar(tenantA, emailId, para);
        expect((await pedido({ tipo: "email.bounced", emailId, bounce: { type: "Temporary" } }).peticion).status).toBe(200);
      }
      expect(await supresion(tenantA, para)).toBeNull();

      const emailId = `re_${randomUUID()}`;
      await encolar(tenantA, emailId, para);
      const antes = Date.now();
      expect((await pedido({ tipo: "email.bounced", emailId, bounce: { type: "Temporary" } }).peticion).status).toBe(200);
      const s = await supresion(tenantA, para);
      expect(s?.motivo).toBe("blando_temporal");
      const hasta = s?.hasta?.getTime() ?? 0;
      expect(hasta).toBeGreaterThanOrEqual(antes + 7 * dias - 60_000);
      expect(hasta).toBeLessThanOrEqual(Date.now() + 7 * dias + 60_000);
    });

    it("los blandos fuera de la ventana de 7 días no cuentan", async () => {
      const para = `viejo-${randomUUID()}@ejemplo.com`;
      const viejo = new Date(Date.now() - 8 * dias);
      for (let i = 0; i < 2; i++) {
        const outboxId = await encolar(tenantA, `re_${randomUUID()}`, para);
        await conTenant(tenantA, () =>
          getTenantDb().insert(deliveryStatus).values({ tenantId: tenantA, outboxId, evento: "blando", createdAt: viejo }),
        );
      }
      const emailId = `re_${randomUUID()}`;
      await encolar(tenantA, emailId, para);
      expect((await pedido({ tipo: "email.bounced", emailId, bounce: { type: "Temporary" } }).peticion).status).toBe(200);
      expect(await supresion(tenantA, para)).toBeNull();
    });

    it("una queja suprime con motivo queja", async () => {
      const emailId = `re_${randomUUID()}`;
      const para = `queja-${randomUUID()}@ejemplo.com`;
      await encolar(tenantA, emailId, para);
      expect((await pedido({ tipo: "email.complained", emailId }).peticion).status).toBe(200);
      expect(await supresion(tenantA, para)).toMatchObject({ motivo: "queja", hasta: null });
    });

    it("un duro escala un blando temporal y la queja no se degrada a duro", async () => {
      const para = `escala-${randomUUID()}@ejemplo.com`;
      for (let i = 0; i < 3; i++) {
        const emailId = `re_${randomUUID()}`;
        await encolar(tenantA, emailId, para);
        await pedido({ tipo: "email.bounced", emailId, bounce: { type: "Temporary" } }).peticion;
      }
      expect((await supresion(tenantA, para))?.motivo).toBe("blando_temporal");

      const duro = `re_${randomUUID()}`;
      await encolar(tenantA, duro, para);
      await pedido({ tipo: "email.bounced", emailId: duro, bounce: { type: "Permanent" } }).peticion;
      expect(await supresion(tenantA, para)).toMatchObject({ motivo: "duro", hasta: null });

      const queja = `re_${randomUUID()}`;
      await encolar(tenantA, queja, para);
      await pedido({ tipo: "email.complained", emailId: queja }).peticion;
      expect(await supresion(tenantA, para)).toMatchObject({ motivo: "queja", hasta: null });

      const otroDuro = `re_${randomUUID()}`;
      await encolar(tenantA, otroDuro, para);
      await pedido({ tipo: "email.bounced", emailId: otroDuro, bounce: { type: "Permanent" } }).peticion;
      expect(await supresion(tenantA, para)).toMatchObject({ motivo: "queja", hasta: null });
    });

    it("un bounce con type desconocido se ignora sin escribir", async () => {
      const emailId = `re_${randomUUID()}`;
      const para = `raro-${randomUUID()}@ejemplo.com`;
      const outboxId = await encolar(tenantA, emailId, para);
      const r = await pedido({ tipo: "email.bounced", emailId, bounce: { type: "Rareza" } }).peticion;
      expect(r.status).toBe(200);
      expect(await r.json()).toEqual({ ok: true, ignored: true });
      expect(await eventos(tenantA, outboxId)).toHaveLength(0);
      expect(await supresion(tenantA, para)).toBeNull();
    });

    it("un reintento del mismo svix-id no cuenta dos veces el blando", async () => {
      const para = `reintento-${randomUUID()}@ejemplo.com`;
      const emailId = `re_${randomUUID()}`;
      const id = `msg_${randomUUID()}`;
      await encolar(tenantA, emailId, para);
      await pedido({ tipo: "email.bounced", emailId, id, bounce: { type: "Temporary" } }).peticion;
      await pedido({ tipo: "email.bounced", emailId, id, bounce: { type: "Temporary" } }).peticion;
      expect(await supresion(tenantA, para)).toBeNull();
    });

    it("un entregado entre blandos corta la racha de 3 seguidos", async () => {
      const para = `racha-${randomUUID()}@ejemplo.com`;
      for (const tipo of ["email.bounced", "email.bounced", "email.delivered", "email.bounced"] as const) {
        const emailId = `re_${randomUUID()}`;
        await encolar(tenantA, emailId, para);
        const body = tipo === "email.bounced" ? { tipo, emailId, bounce: { type: "Temporary" } } : { tipo, emailId };
        await pedido(body).peticion;
      }
      expect(await supresion(tenantA, para)).toBeNull();
    });
  });
});
